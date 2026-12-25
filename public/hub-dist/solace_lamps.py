#!/usr/bin/env python3
"""
solace_lamps.py - Lamps of other brands on the home Wi-Fi: Philips Hue (through its bridge), WiZ, Govee and Kasa.

The LIFX controller in solace_hub.py works out what the light should be at any moment. The lamps here follow it:
follow() looks every second and tells a lamp only when its light should be different. So there is one plan for
the light, whatever brand hangs in the lamp. Nothing leaves the house, and no brand account is used.

Written from the makers' and the open libraries' descriptions and tried against pretend lamps, not against real ones.
That is why the guided setup asks a person to look at the lamp before it is used at night.
"""

import asyncio
import colorsys
import json
import math
import socket
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from aiohttp import ClientSession, ClientTimeout

WIZ_PORT = 38899
GOVEE_SCAN, GOVEE_ANSWER, GOVEE_PORT = 4001, 4002, 4003
GOVEE_GROUP = "239.255.255.250"
MDNS = ("224.0.0.251", 5353)
RETRY_SEC = 12
CATCH_UP_SEC = 20


def white_of(kelvin: float) -> tuple:
    """How a white of that warmth looks as a color (Tanner Helland's curve), 0 to 1."""
    t = max(10.0, min(400.0, kelvin / 100))
    r = 255 if t <= 66 else 329.7 * (t - 60) ** -0.1332
    g = 99.47 * math.log(t) - 161.12 if t <= 66 else 288.12 * (t - 60) ** -0.0755
    b = 255 if t >= 66 else 0 if t <= 19 else 138.52 * math.log(t - 10) - 305.04
    return tuple(max(0.0, min(255.0, c)) / 255 for c in (r, g, b))


def rgb(want: Dict[str, Any]) -> tuple:
    """
    The color alone, 0 to 255. How bright it is travels separately.
    A half saturated color is that color in WARM white. Mixed with plain white it would be full of blue in the evening.
    """
    sat = min(100, want["sat"]) / 100
    mix = [c * sat + w * (1 - sat) for c, w in zip(colorsys.hsv_to_rgb((want["hue"] % 360) / 360, 1, 1), white_of(want["kel"]))]
    return tuple(round(c / max(mix) * 255) for c in mix)


def is_white(want: Dict[str, Any]) -> bool:
    return want["sat"] < 10


def differs(a: Optional[Dict[str, Any]], b: Dict[str, Any], exact: bool) -> bool:
    if a is None or a["power"] != b["power"]:
        return True
    if not b["power"]:
        return False
    gap = abs(a["bri"] - b["bri"])
    if exact:
        return gap > 0.05 or abs(a["hue"] - b["hue"]) > 0.5 or abs(a["sat"] - b["sat"]) > 0.5 or (is_white(b) and abs(a["kel"] - b["kel"]) > 20)
    return gap >= max(1.0, 0.04 * b["bri"]) or abs(a["hue"] - b["hue"]) > 3 or abs(a["sat"] - b["sat"]) > 4 or (is_white(b) and abs(a["kel"] - b["kel"]) > 120)


async def udp(ip: str, port: int, message: Dict[str, Any], wait: float = 1.0, tries: int = 3) -> Optional[Dict[str, Any]]:
    """Sends a small message and gives the answer, or None. Asks again when nothing comes back."""
    loop = asyncio.get_running_loop()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setblocking(False)
    try:
        sock.connect((ip, port))
        for _ in range(tries):
            await loop.sock_sendall(sock, json.dumps(message).encode())
            try:
                return json.loads(await asyncio.wait_for(loop.sock_recv(sock, 4096), wait))
            except (asyncio.TimeoutError, ValueError):
                continue
    except OSError:
        pass
    finally:
        sock.close()
    return None


async def shout(targets: List[tuple], payload: bytes, wait: float, bind: tuple = ("", 0), group: str = "") -> List[tuple]:
    """Asks everybody at once and collects (address, answer) for a while."""
    loop = asyncio.get_running_loop()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    sock.setblocking(False)
    got: List[tuple] = []
    try:
        sock.bind(bind)
        end = loop.time() + wait
        for again in range(2):
            for t in targets:
                try:
                    sock.sendto(payload, t)
                except OSError:
                    pass
            until = end if again else loop.time() + wait / 2
            while loop.time() < until:
                try:
                    data, addr = await asyncio.wait_for(loop.sock_recvfrom(sock, 4096), max(0.05, until - loop.time()))
                    got.append((addr[0], data))
                except (asyncio.TimeoutError, OSError):
                    break
    except OSError as exc:
        print(f"[Lamps] Search note: {exc}")
    finally:
        sock.close()
    return got


class OtherLamps:
    """What is known about each lamp: {id, brand, name, ip, use}. Only lamps with use=True are ever touched."""

    def __init__(self, target: Callable[[], Optional[Dict[str, Any]]], file: Path, my_ip: Callable[[], Optional[str]] = lambda: None):
        self._target = target
        self._file = file
        self._my_ip = my_ip
        self._kick = asyncio.Event()
        self._state: Dict[str, Dict[str, Any]] = {}  # id -> {sent, ok, at}
        self._kasa: Dict[str, Any] = {}
        self._lock = asyncio.Lock()
        self.hue: Dict[str, Any] = {}
        self.locked: List[str] = []  # Kasa and Tapo devices that want the maker's account
        self.lamps: Dict[str, Dict[str, Any]] = {}
        try:
            d = json.loads(file.read_text("utf-8"))
            self.hue = d.get("hue") or {}
            self.lamps = {x["id"]: x for x in d.get("lamps") or []}
        except Exception:
            pass

    def _save(self):
        try:
            tmp = self._file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"hue": self.hue, "lamps": list(self.lamps.values())}, indent=2), "utf-8")
            tmp.replace(self._file)
        except Exception as exc:
            print(f"[Lamps] Could not save: {exc}")

    @property
    def used(self) -> List[Dict[str, Any]]:
        return [x for x in self.lamps.values() if x.get("use")]

    def out(self) -> Dict[str, Any]:
        """For the page. No addresses of accounts and no keys in it."""
        return {
            "lamps": [{"id": x["id"], "brand": x["brand"], "name": x["name"], "use": bool(x.get("use")), "ok": self._state.get(x["id"], {}).get("ok")} for x in self.lamps.values()],
            "hueBridge": "ready" if self.hue.get("key") else "found" if self.hue.get("ip") else None,
            "locked": self.locked,
        }

    # ---------- finding ----------

    def _around(self, port: int) -> List[tuple]:
        ip = self._my_ip() or ""
        out = [("255.255.255.255", port)]
        if ip.count(".") == 3:
            out.insert(0, (ip.rsplit(".", 1)[0] + ".255", port))
        return out

    def _add(self, brand: str, key: str, ip: str, name: str, **more):
        id_ = f"{brand}:{key}"
        old = self.lamps.get(id_, {})
        self.lamps[id_] = {"use": False, **old, "id": id_, "brand": brand, "ip": ip, "name": old.get("name") or name, **more}

    async def find(self) -> Dict[str, Any]:
        async with self._lock:
            await asyncio.gather(self._find_wiz(), self._find_govee(), self._find_hue(), self._find_kasa())
            self._save()
        return self.out()

    async def _find_wiz(self):
        for ip, data in await shout(self._around(WIZ_PORT), b'{"method":"getPilot","params":{}}', 1.6):
            try:
                mac = json.loads(data)["result"]["mac"]
            except (ValueError, KeyError, TypeError):
                continue
            if f"wiz:{mac}" in self.lamps and self.lamps[f"wiz:{mac}"]["ip"] == ip:
                continue
            conf = ((await udp(ip, WIZ_PORT, {"method": "getModelConfig", "params": {}}, 0.6, 2)) or {}).get("result") or {}
            self._add("wiz", mac, ip, f"WiZ lamp {mac[-4:]}", lowest=int(conf.get("minDimLevel") or 10))

    async def _find_govee(self):
        ask = json.dumps({"msg": {"cmd": "scan", "data": {"account_topic": "reserve"}}}).encode()
        for ip, data in await shout([(GOVEE_GROUP, GOVEE_SCAN), *self._around(GOVEE_SCAN)], ask, 1.6, bind=("", GOVEE_ANSWER)):
            try:
                d = json.loads(data)["msg"]["data"]
                self._add("govee", d["device"], str(d.get("ip") or ip), f"Govee {d.get('sku') or 'lamp'}")
            except (ValueError, KeyError, TypeError):
                continue

    async def _find_hue(self):
        # A question over mDNS: who is a Hue bridge? Whoever answers with its name in it is one.
        ask = b"\0\0\0\0\0\1\0\0\0\0\0\0\x04_hue\x04_tcp\x05local\0\0\x0c\x80\x01"
        found = [ip for ip, data in await shout([MDNS], ask, 1.6) if b"_hue" in data and data[2:3] and data[2] & 0x80]
        if found and self.hue.get("ip") not in found:
            self.hue["ip"] = found[0]
        if self.hue.get("key"):
            await self._hue_lamps()

    async def _find_kasa(self):
        try:
            from kasa import Discover, DeviceType, Module
        except ImportError:
            return
        self.locked = []
        try:
            found = await Discover.discover(discovery_timeout=3)
        except Exception as exc:
            print(f"[Lamps] Kasa search note: {exc}")
            return
        for ip, dev in found.items():
            try:
                await dev.update()
                if dev.device_type in (DeviceType.Bulb, DeviceType.LightStrip) and Module.Light in dev.modules:
                    self._kasa[ip] = dev
                    self._add("kasa", dev.device_id or dev.mac, ip, dev.alias or "Kasa lamp")
            except Exception as exc:
                if type(exc).__name__ == "AuthenticationError":
                    self.locked.append(str(getattr(dev, "model", "") or ip))

    # ---------- the Hue bridge: its round button has to be pressed once ----------

    async def _hue(self, method: str, path: str, body: Any = None) -> Any:
        # The bridge signs its own certificate, so there is nobody who could vouch for it. It is an address at home.
        async with ClientSession(timeout=ClientTimeout(total=4)) as sess:
            async with sess.request(method, f"https://{self.hue['ip']}/api{path}", json=body, ssl=False) as r:
                return await r.json(content_type=None)

    async def hue_link(self) -> Dict[str, Any]:
        if not self.hue.get("ip"):
            await self._find_hue()
        if not self.hue.get("ip"):
            return {"ok": False, "message": "No Hue bridge found. Is it plugged into the router, and is this PC on the same network?"}
        for _ in range(15):
            try:
                res = (await self._hue("POST", "", {"devicetype": "solace#bedroom"}))[0]
            except Exception:
                return {"ok": False, "message": "The Hue bridge did not answer."}
            if "success" in res:
                self.hue["key"] = res["success"]["username"]
                await self._hue_lamps()
                self._save()
                return {"ok": True, **self.out()}
            if (res.get("error") or {}).get("type") != 101:  # 101: the button was not pressed yet
                return {"ok": False, "message": "The Hue bridge said no. Try again."}
            await asyncio.sleep(2)
        return {"ok": False, "message": "I did not see the button. Press the round button on the Hue bridge, then try again."}

    async def _hue_lamps(self):
        try:
            rows = await self._hue("GET", f"/{self.hue['key']}/lights")
        except Exception as exc:
            print(f"[Lamps] Hue note: {exc}")
            return
        if isinstance(rows, list):  # the bridge was reset: it does not know this program any more
            self.hue.pop("key", None)
            return
        for n, row in rows.items():
            s = row.get("state") or {}
            self._add("hue", str(row.get("uniqueid") or n), self.hue["ip"], str(row.get("name") or f"Hue lamp {n}"), number=n, color="xy" in s or "hue" in s, white="ct" in s)

    # ---------- telling ----------

    async def _tell(self, lamp: Dict[str, Any], want: Dict[str, Any], fade: float) -> bool:
        try:
            return bool(await getattr(self, f"_tell_{lamp['brand']}")(lamp, want, fade))
        except Exception as exc:
            print(f"[Lamps] {lamp['name']}: {type(exc).__name__}")
            return False

    async def _tell_hue(self, lamp, want, fade):
        body: Dict[str, Any] = {"on": want["power"], "transitiontime": round(fade * 10)}
        if want["power"]:
            body["bri"] = max(1, min(254, round(want["bri"] * 2.54)))
            if is_white(want) and lamp.get("white"):
                body["ct"] = max(153, min(500, round(1e6 / want["kel"])))
            elif lamp.get("color"):
                r, g, b = [(c / 255 / 12.92) if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb(want)]
                x, y, z = r * 0.4124 + g * 0.3576 + b * 0.1805, r * 0.2126 + g * 0.7152 + b * 0.0722, r * 0.0193 + g * 0.1192 + b * 0.9505
                body["xy"] = [round(x / (x + y + z), 4), round(y / (x + y + z), 4)]
            elif lamp.get("white"):
                body["ct"] = 500  # the warmest it has
        res = await self._hue("PUT", f"/{self.hue['key']}/lights/{lamp['number']}/state", body)
        return any("success" in x for x in res)

    async def _tell_wiz(self, lamp, want, fade):
        p: Dict[str, Any] = {"state": want["power"]}
        if want["power"]:
            low = max(1, int(lamp.get("lowest") or 10))
            p["dimming"] = max(low, min(100, round(want["bri"])))
            if is_white(want):
                p["temp"] = max(2200, min(6500, int(want["kel"])))
            else:
                # Darker than its own lowest step: turn the color itself down as well.
                part = min(1.0, want["bri"] / low)
                p["r"], p["g"], p["b"] = (max(1 if c else 0, round(c * part)) for c in rgb(want))
        res = await udp(lamp["ip"], WIZ_PORT, {"method": "setPilot", "params": p})
        return bool(((res or {}).get("result") or {}).get("success"))

    async def _tell_govee(self, lamp, want, fade):
        async def say(cmd, data):
            loop = asyncio.get_running_loop()
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setblocking(False)
            try:
                await loop.sock_sendto(sock, json.dumps({"msg": {"cmd": cmd, "data": data}}).encode(), (lamp["ip"], GOVEE_PORT))
            finally:
                sock.close()
            await asyncio.sleep(0.08)

        # It does not answer an order, so it gets each one twice, and then says how it is.
        for _ in range(2):
            if want["power"]:
                r, g, b = rgb(want)
                white = is_white(want)
                await say("colorwc", {"color": {"r": 0 if white else r, "g": 0 if white else g, "b": 0 if white else b}, "colorTemInKelvin": max(2000, min(9000, int(want["kel"]))) if white else 0})
                await say("brightness", {"value": max(1, min(100, round(want["bri"])))})
            await say("turn", {"value": 1 if want["power"] else 0})
        got = await shout([(lamp["ip"], GOVEE_PORT)], b'{"msg":{"cmd":"devStatus","data":{}}}', 1.0, bind=("", GOVEE_ANSWER))
        for _ip, data in got:
            try:
                return bool(json.loads(data)["msg"]["data"]["onOff"]) == want["power"]
            except (ValueError, KeyError, TypeError):
                continue
        return False

    async def _tell_kasa(self, lamp, want, fade):
        from kasa import Discover, Module

        dev = self._kasa.get(lamp["ip"])
        if dev is None:
            dev = await Discover.discover_single(lamp["ip"], discovery_timeout=3)
            if dev is None:
                return False
            await dev.update()
            self._kasa[lamp["ip"]] = dev
        try:
            light = dev.modules[Module.Light]
            if not want["power"]:
                await dev.turn_off()
                return True
            bri, ms = max(1, min(100, round(want["bri"]))), round(fade * 1000)
            if not is_white(want) and light.has_feature("hsv"):
                h, sat, _ = colorsys.rgb_to_hsv(*(c / 255 for c in rgb(want)))
                await light.set_hsv(round(h * 360) % 360, round(sat * 100), bri, transition=ms)
            elif light.has_feature("color_temp"):
                f = light.get_feature("color_temp")
                await light.set_color_temp(int(max(f.minimum_value, min(f.maximum_value, want["kel"]))), brightness=bri, transition=ms)
            else:
                await light.set_brightness(bri, transition=ms)
            if not dev.is_on:
                await dev.turn_on()
                await dev.update()
            return True
        except Exception:
            self._kasa.pop(lamp["ip"], None)  # look for it again next time
            raise

    # ---------- following ----------

    def kick(self):
        """The light was just changed: do not wait for the next second."""
        self._kick.set()

    async def step(self, now: float, target: Optional[Dict[str, Any]] = None) -> int:
        """Tells every lamp that should be different. Gives how many were told."""
        want = target or self._target()
        if not want:
            return 0
        want = {"power": bool(want["power"]) and want["bri"] > 0, "hue": float(want["hue"]), "sat": float(want["sat"]), "bri": float(want["bri"]), "kel": int(want["kel"])}
        due = []
        for lamp in self.used:
            st = self._state.setdefault(lamp["id"], {"sent": None, "ok": None, "at": 0.0})
            if st["ok"] is False:
                go = now - st["at"] >= RETRY_SEC or differs(st["sent"], want, False)
            else:
                go = differs(st["sent"], want, False) or (differs(st["sent"], want, True) and now - st["at"] >= CATCH_UP_SEC)
            if go:
                due.append((lamp, st))
        if not due:
            return 0

        async def one(lamp, st):
            first = st["sent"] is None or st["sent"]["power"] != want["power"]
            st.update(sent=want, at=now)
            st["ok"] = await self._tell(lamp, want, 0.8 if first else 1.0)

        await asyncio.gather(*(one(*x) for x in due))
        return len(due)

    async def follow(self):
        while True:
            try:
                await asyncio.wait_for(self._kick.wait(), 1.0)
            except asyncio.TimeoutError:
                pass
            self._kick.clear()
            if self.used:
                await self.step(time.time())

    async def use(self, id_: str, on: bool) -> Dict[str, Any]:
        lamp = self.lamps.get(id_)
        if not lamp:
            return {"ok": False, "message": "I do not know that lamp any more. Search again."}
        lamp["use"] = bool(on)
        self._state.pop(id_, None)
        self._save()
        return {"ok": True, **self.out()}

    async def show(self, id_: str) -> Dict[str, Any]:
        """For the setup: goes deep red, then dim red, so a person can say whether it was this one and how dark it gets."""
        lamp = self.lamps.get(id_)
        if not lamp:
            return {"ok": False, "message": "I do not know that lamp any more. Search again."}
        red = {"power": True, "hue": 0.0, "sat": 100.0, "bri": 60.0, "kel": 1500}
        if not await self._tell(lamp, red, 0.5):
            return {"ok": False, "message": f"{lamp['name']} did not answer."}
        await asyncio.sleep(2.5)
        ok = await self._tell(lamp, {**red, "bri": 1.0}, 0.8)
        self._state[id_] = {"sent": {**red, "bri": 1.0}, "ok": ok, "at": time.time()}
        return {"ok": ok}
