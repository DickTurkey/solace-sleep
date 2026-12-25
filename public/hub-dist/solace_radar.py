#!/usr/bin/env python3
"""
solace_radar.py - The other way to see somebody sleep: a small radar next to the bed (Seeed Studio MR60BHA2).

It comes with ready firmware that speaks the ESPHome protocol on the home Wi-Fi, so nothing has to be flashed.
What it gives: is somebody there, the pulse and the breaths per minute, both averaged by the radar itself.
What it does not give: single heart beats and turns. So the morning report has less in it than with an armband.
Written from the maker's published code and tried against a pretend radar, not against a real one.
"""

import asyncio
import json
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

PORT = 6053
STALE_SEC = 20  # the radar has not said a pulse for this long: then there is none
SERVICE = "_esphomelib._tcp.local."


def role(name: str, kind: str) -> Optional[str]:
    n = name.lower()
    if "heart" in n:
        return "hr"
    if "breath" in n or "respirat" in n:
        return "br"
    if kind.startswith("Binary") and any(w in n for w in ("person", "target", "presence", "people", "occupan")):
        return "there"
    return None


class Radar:
    def __init__(self, file: Path, seen: Callable[[bool, Optional[float], Optional[float]], None], line: Callable[[bool, Optional[str]], None]):
        self._file, self._seen, self._line = file, seen, line
        self._new = asyncio.Event()
        self.problem: Optional[str] = None
        self.device: Dict[str, Any] = {}
        try:
            self.device = json.loads(file.read_text("utf-8"))
        except Exception:
            pass

    def use(self, ip: str, name: str = "", port: int = PORT):
        self.device = {"ip": ip, "name": name, "port": port}
        try:
            self._file.write_text(json.dumps(self.device), "utf-8")
        except Exception as exc:
            print(f"[Radar] Could not save: {exc}")
        self._new.set()

    async def find(self, wait: float = 4.0) -> List[Dict[str, Any]]:
        """Radars on this network. Other ESPHome devices are not listed."""
        try:
            from zeroconf import IPVersion
            from zeroconf.asyncio import AsyncServiceBrowser, AsyncServiceInfo, AsyncZeroconf
        except ImportError:
            return []
        names: set = set()
        zc = AsyncZeroconf()
        try:
            browser = AsyncServiceBrowser(zc.zeroconf, SERVICE, handlers=[lambda zeroconf, service_type, name, state_change: names.add(name)])
            await asyncio.sleep(wait)
            out = []
            for name in names:
                info = AsyncServiceInfo(SERVICE, name)
                if "mr60bha" in name.lower() and await info.async_request(zc.zeroconf, 1500):
                    ips = info.parsed_addresses(IPVersion.V4Only)
                    if ips:
                        out.append({"ip": ips[0], "name": name.split(".")[0], "port": info.port or PORT})
            await browser.async_cancel()
            return out
        except Exception as exc:
            print(f"[Radar] Search note: {exc}")
            return []
        finally:
            await zc.async_close()

    async def run_forever(self):
        misses = 0
        while True:
            self._new.clear()
            if self.device.get("ip"):
                misses = 0 if await self._stay() else misses + 1
                if misses and misses % 4 == 0 and self.device.get("name"):  # the router may have given it another address
                    for d in await self.find():
                        if d["name"] == self.device["name"] and d["ip"] != self.device["ip"]:
                            self.use(d["ip"], d["name"], d["port"])
            try:
                await asyncio.wait_for(self._new.wait(), 6)
            except asyncio.TimeoutError:
                pass

    async def _stay(self) -> bool:
        """Connected until the line breaks. True when it worked at all."""
        try:
            from aioesphomeapi import APIClient
        except ImportError:
            self.problem = "This copy of the program is missing its part for the radar. Install Solace again."
            return False
        gone = asyncio.Event()
        client = APIClient(self.device["ip"], int(self.device.get("port") or PORT), None, client_info="solace")
        now: Dict[str, Any] = {"hr": None, "hr_at": 0.0, "br": None, "br_at": 0.0, "there": None}

        async def stopped(_expected: bool):
            gone.set()

        def on_state(st):
            what = keys.get(st.key)
            if what is None or getattr(st, "missing_state", False):
                return
            if what == "there":
                now["there"] = bool(st.state)
            else:
                v = float(st.state)
                now[what], now[f"{what}_at"] = (v if v > 0 else None), time.monotonic()

        try:
            await asyncio.wait_for(client.connect(on_stop=stopped, log_errors=False), 12)
            entities, _ = await client.list_entities_services()
            keys = {e.key: r for e in entities if (r := role(f"{e.name} {e.object_id}", type(e).__name__))}
            if "hr" not in keys.values():
                self.problem = "This device does not send a pulse. It has to be the breathing and heartbeat radar, MR60BHA2."
                return False
            client.subscribe_states(on_state)
            self.problem = None
            self._line(True, self.device.get("name") or "Radar")
            while not gone.is_set() and not self._new.is_set():
                t = time.monotonic()
                fresh = lambda k: now[k] if t - now[f"{k}_at"] < STALE_SEC else None
                self._seen(now["there"] is not False and fresh("hr") is not None, fresh("hr"), fresh("br"))
                try:
                    await asyncio.wait_for(gone.wait(), 1.0)
                except asyncio.TimeoutError:
                    pass
            return True
        except Exception as exc:
            kind = type(exc).__name__
            self.problem = "The radar only talks to the home system it was set up with. Reset it, then set it up here." if "Encryption" in kind else "The radar does not answer."
            print(f"[Radar] {kind}")
            return False
        finally:
            self._line(False, None)
            try:
                await client.disconnect(force=True)
            except Exception:
                pass
