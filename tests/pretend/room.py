"""
A pretend bedroom for trying the real page with the real bedroom program: pretend lamps, heater, TV and sleeper,
its own clock that can run fast or jump, no sound, no network except this computer.

    nice python3 tests/pretend/room.py            (port 8765)
    nice node tests/pretend/site.mjs              (port 8799, then open http://localhost:8799/enter)

GET  /pretend            clock, what the devices were told, and what they are doing
EMPTY=1 starts with nothing set up: two lamps in the house, a puck, a TV and a plug wait to be found.

POST /pretend            {"to": "2026-12-26T21:05", "speed": 20, "sleep": "...", "wake": "...", "band": true, "heater": 0|1|2, "puck": true}
"""
import asyncio, base64, json, math, os, random, struct, sys, time, urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from hub_stub import load_hub

real_time = time.time
hub = load_hub()


class Clock:
    def __init__(self):
        self.base, self.real, self.speed, self.fixed = datetime(2026, 12, 26, 20, 40).timestamp(), real_time(), 1.0, None

    def __call__(self):
        return self.fixed if self.fixed is not None else self.base + (real_time() - self.real) * self.speed

    def set(self, to=None, speed=None):
        now = self()
        self.base, self.real = (now if to is None else to), real_time()
        self.speed = self.speed if speed is None else float(speed)


clock = Clock()
hub.time.time = clock


class FakeDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        return cls.fromtimestamp(clock(), tz)


hub.datetime = FakeDatetime
stamp = lambda s: datetime.fromisoformat(s).timestamp()


class Sleeper:
    """Awake until `sleep`, then 95 minute rounds of light, deep and REM, with a turn now and then, until `wake`."""

    def __init__(self):
        self.sleep = self.wake = None
        self.on = True
        self.rng = random.Random(4)
        self.beat = 0.0
        self.turn_at, self.turn = 0.0, 0.0
        self.deep, self.rem, self.shape = 1.0, 1.0, 1.0  # more or less of it, and how different the stages look

    def stage(self, t):
        if not self.sleep or t < self.sleep or (self.wake and t >= self.wake):
            return "awake"
        into = (t - self.sleep) / 60
        if 200 < into < 206:
            return "awake"
        round_no, at = divmod(into, 95)
        rem_from = 95 - (8 + 7 * min(round_no, 4)) * self.rem
        deep_to = 18 + max(0, 34 - 12 * round_no) * self.deep
        return "rem" if at > rem_from else "deep" if 18 < at < deep_to else "light"

    def beats(self, t):
        s, g, out = self.stage(t), self.rng.gauss, []
        if self.beat < t - 3:
            self.beat = t - 1
        if s != "awake" and t > self.turn_at:
            self.turn, self.turn_at = 1.0, t + self.rng.uniform(300, 1500)
        while self.beat < t:
            b = self.beat
            pulse = {"awake": 68, "light": 55, "deep": 54, "rem": 58}[s]
            if self.sleep and s == "light":
                pulse += 9 * math.exp(-(t - self.sleep) / 300)
            breath = {"awake": 20, "light": 34, "deep": 44, "rem": 16}[s]
            slow = {"awake": 40, "light": 28, "deep": 28 - 20 * self.shape, "rem": 28 + 34 * self.shape}[s]
            rr = 60000 / (pulse * (1 + 0.22 * self.turn)) + breath * math.sin(2 * math.pi * b / 4.2) + slow * math.sin(2 * math.pi * b / 11) + g(0, 9)
            self.turn *= 0.9
            self.beat += rr / 1000
            out.append(rr)
        return out


who = Sleeper()


class Room:
    """What the pretend devices did, and a heater that behaves like his."""

    def __init__(self):
        self.log, self.heater, self.puck = [], 0, True

    def note(self, what, **more):
        self.log.append({"at": datetime.fromtimestamp(clock()).strftime("%H:%M:%S"), "what": what, **more})
        del self.log[:-400]

    def ir(self, slot):
        if slot == "fireplace_heat_1":
            self.heater = 0 if self.heater == 1 else 1
        elif slot == "fireplace_heat_2":
            self.heater = 0 if self.heater == 2 else 2
        elif slot in ("fireplace_heat_on", "fireplace_heat_off"):
            self.heater = 0 if self.heater else 2
        elif slot in ("heater_on", "heater_off"):
            self.heater = 2 if slot == "heater_on" else 0
        self.note(f"remote {slot}")
        return {"ok": True, "slotKey": slot}


room = Room()


class Puck:
    """Answers like the real one. The code of a button is simply its name, so the real sending code runs."""

    timeout = 10

    def auth(self):
        if not room.puck:
            raise OSError("no answer")

    def send_data(self, code):
        self.auth()
        room.ir(code.decode())


def code(slot):
    return {"slotKey": slot, "label": slot, "deviceGroup": "", "codeB64": base64.b64encode(slot.encode()).decode()}


EMPTY = bool(os.environ.get("EMPTY"))
HOUSE = {"b1": {"mac": "b1", "label": "Bedside", "ip": "0.0.0.0", "target": b""}, "k1": {"mac": "k1", "label": "Kitchen", "ip": "0.0.0.0", "target": b""}}


def empty(app):
    app.settings.clear()
    app.lifx.lights, app.puck.device, app.puck.ip, app.kasa.plugs, app.kasa.cat_plug_ip, app.roku.ip = {}, None, None, {}, None, None
    app.puck.codes.clear()
    app.lifx.discover_sync = lambda *a: [app.lifx.lights.update({m: dict(v)}) for m, v in HOUSE.items() if m not in app.lifx.elsewhere]
    app.lifx.show_red_sync = lambda mac: (room.note("lamp shows red", lamp=HOUSE[mac]["label"]), True)[1]
    app.config.pop("hub_token", None)


async def looks_for(app, command, payload):
    if command == "discover_puck":
        app.puck.device, app.puck.ip = Puck(), "10.0.0.5"
        return {"ok": True, "puck": {"ip": app.puck.ip}}
    if command == "discover_plugs":
        app.kasa.plugs = {"10.0.0.7": {"ip": "10.0.0.7", "alias": "Fan", "isOn": False}}
        return {"ok": True, "plugs": list(app.kasa.plugs.values())}
    if command == "plug_set":
        app.kasa.plugs[payload["ip"]]["isOn"] = payload["on"]
        return {"ok": True}
    if command == "discover_roku":
        app.roku.ip, app.roku.name, app.roku.last_power_mode = "10.0.0.8", "Bedroom TV", "PowerOn"
        return {"ok": True, "roku": {"ip": app.roku.ip}}


class Screen:
    """A pretend Windows, where there is none: POST /pretend {"screenOff": true}."""
    dark = False
    hold_pc = lambda self: True
    hold_screen = lambda self, on: True


def make():
    app = hub.SolaceBedroomHub()
    if not sys.platform.startswith("win"):
        app.awake._api = Screen()
    app.config.update(cloud_url="http://localhost:8799")
    app.lifx.lights = {"a": {"label": "Bedside", "ip": "0.0.0.0"}}
    app.lifx.set_hsbk = lambda h, s, b, k, **kw: room.note("lamp", bri=round(b, 1), hue=round(h), sat=round(s))
    app.lifx.set_power = lambda on, *a, **kw: room.note("lamp on" if on else "lamp off")
    app.lifx.enforce_cycle_sync = lambda: None
    for slot in ("fireplace_heat_1", "fireplace_heat_2", "ac_off", "ac_sleep_cool", "ac_winter_hold", "ac_heat_on", "ac_display_off", "downstairs_heat_on", "downstairs_heat_off"):
        app.puck.codes[slot] = code(slot)
    app.puck.device, app.puck.ip = Puck(), "10.0.0.5"
    app.heat._clock = app.night._clock = clock
    app.puck.discover_sync = lambda *a, **kw: None  # never look for the real devices on this network
    app.puck.send_slot_sync = room.ir
    app.puck.learn_button_sync = lambda slot, label="", group="", *a: (app.puck.codes.update({slot: code(slot)}), {"ok": True, **code(slot)})[1]
    app.kasa.plugs = {"10.0.0.7": {"ip": "10.0.0.7", "alias": "Cat pad", "isOn": False}}
    app.kasa.cat_plug_ip = "10.0.0.7"

    async def plug(on, ip=""):
        app.kasa.plugs["10.0.0.7"]["isOn"] = on
        room.note(f"cat bed {'on' if on else 'off'}")
        return {"ok": True}
    app.kasa.set_cat_pad = plug
    app.roku.ip, app.roku.name, app.roku.last_power_mode = "10.0.0.8", "Bedroom TV", "PowerOn"

    if EMPTY:
        empty(app)

    async def run(command, payload, real=app._run_command):
        if EMPTY and (found := await looks_for(app, command, payload)):
            room.note(command)
            return found
        if command in ("roku_key", "tv_power_off", "tv_night_mode_on", "tv_morning_restore"):
            key = payload.get("key") or ("PowerOff" if command == "tv_power_off" else command)
            if key.startswith("Power"):
                app.roku.last_power_mode = key
            room.note(f"tv {key}")
            return {"ok": True}
        if command in ("pandora_play", "pandora_stop"):
            app.pandora.active = command == "pandora_play"
            app._emit_pc_ui_event("stop_sleep_audio", {"reason": "Starting Pandora" if app.pandora.active else "Pandora stopped"})
            room.note(command)
            return {"ok": True}
        if command == "volume_set":
            app.audio_ctrl.volume_pct = int(payload.get("volumePct", 50))
            room.note("pc volume", pct=app.audio_ctrl.volume_pct)
            return {"ok": True}
        if command == "volume_mute_toggle":
            app.audio_ctrl.muted = not app.audio_ctrl.muted
            return {"ok": True}
        if command == "self_update" and room.updates:
            room.note(command)

            async def go(how):
                app.update_state = "fetching"
                await asyncio.sleep(4)
                app.update_state = ""
                if how == "ok":
                    hub.HUB_BUILD, app.update_note = 2099010101, ""
                else:
                    app.update_note = how
            asyncio.create_task(go(room.updates.pop(0)))
            return {"ok": True}
        if command.startswith(("media_", "discover_", "windows_quiet", "self_update", "turn_screen")):
            room.note(command)
            return {"ok": True}
        if command == "night_state" and not payload.get("ended"):
            return await real(command, payload)
        room.note(f"> {command}", **({"by": "schedule"} if False else {}))
        return await real(command, payload)
    app._run_command = run
    room.updates = []
    app.audio_ctrl.set_windows_quiet_mode_sync = lambda q: {"ok": True}
    app.audio_ctrl.volume_pct, app.audio_ctrl.muted = 35, False
    app.wake_sound.start = lambda *a: (setattr(app.wake_sound, "playing", True), room.note("PC rings"))[1]
    app.wake_sound.stop = lambda *a: app.wake_sound.playing and (setattr(app.wake_sound, "playing", False), room.note("PC stops ringing"))[1]
    hub.open_app_window = lambda url: (room.note("opens the app window"), True)[1]
    return app


app = None
fed = 0


def feed(until):
    """One armband message per second of pretend time."""
    global fed
    band = app.armband
    fed = max(fed, int(until) - 12 * 3600)
    while fed < int(until):
        fed += 1
        clock.fixed = float(fed)
        band.connected = who.on is not None
        if who.on is None:
            continue
        rr = who.beats(fed) if who.on else []
        hr = int(round(60000 / (sum(rr) / len(rr)))) if rr else 0
        flags = 0x04 | (0x02 if who.on else 0) | (0x10 if rr else 0)
        band._parse_hr(0, bytearray([flags, hr]) + b"".join(struct.pack("<H", int(round(r * 1.024))) for r in rr))
    clock.fixed = None


async def body_loop():
    while True:
        try:
            feed(clock())
        except Exception as e:
            clock.fixed = None
            print("sleeper:", repr(e))
        await asyncio.sleep(0.4)


async def cloud_loop():
    """The program's own line to the website, without aiohttp."""
    loop = asyncio.get_running_loop()

    def call(path, data):
        req = urllib.request.Request("http://localhost:8799" + path, json.dumps(data).encode(), {"content-type": "application/json", "authorization": f"Bearer {app.config.get('hub_token')}"})
        return json.load(urllib.request.urlopen(req, timeout=5))
    while True:
        await asyncio.sleep(1.5)
        if not app.config.get("hub_token"):
            continue
        try:
            beat = lambda: call("/api/hub/heartbeat", {"status": app.get_status_dict(include_live_hr=False)})
            d = await loop.run_in_executor(None, beat)
            app.cloud_at = clock()
            if d.get("settings"):
                app._save_cached_settings(d["settings"])
            app.settings_updated_at = d.get("settingsUpdatedAt") or app.settings_updated_at
            for c in d.get("commands", []):
                r = await app.execute_command(c["commandType"], c.get("payload") or {}, source="phone")
                await loop.run_in_executor(None, lambda: call(f"/api/hub/command/{c['id']}/complete", {"ok": bool(r.get("ok", True)), "result": r}))
            if d.get("commands"):
                await loop.run_in_executor(None, beat)
        except Exception as e:
            print("website:", repr(e)[:120])


async def night_loop():
    while True:
        await asyncio.sleep(2)
        try:
            app.awake.check()
            app.screen_try.step()
            await app.night.stand_in()
            await app.run_due_timers()
            await app.heat.tick() if hasattr(app.heat, "tick") else None
        except Exception as e:
            print("night:", repr(e))


def show():
    return {"clock": {"base": clock.base, "real": clock.real, "speed": clock.speed}, "now": datetime.fromtimestamp(clock()).isoformat(timespec="seconds"),
            "stage": who.stage(clock()), "heater": room.heater, "light": app.light_out(), "night": app.night.out(), "screen": {"off": app.awake.dark, "held": app.awake.screen, "pcRings": app.wake_sound.playing, "pageAge": round(clock() - app.page_seen_at, 1)}, "rows": len(app.armband.epochs), "log": room.log[-60:]}


async def answer(method, path, data):
    if path == "/pretend":
        if method == "POST":
            if data.get("sleep"): who.sleep = stamp(data["sleep"])
            if data.get("wake"): who.wake = stamp(data["wake"])
            if "band" in data: who.on = data["band"]
            if "heater" in data: room.heater = data["heater"]
            if "puck" in data: room.puck = data["puck"]
            if "updates" in data: hub.HUB_BUILD, room.updates, app.update_note = 1 + 2026122500, data["updates"], ""  # an older program, and how each update goes: "ok" or the error
            if "screenOff" in data: app.awake._api.dark = bool(data["screenOff"])
            if "dark" in data: app.screen_try.ok = bool(data["dark"])
            if data.get("clear"): room.log.clear()
            to = stamp(data["to"]) if data.get("to") else None
            if to: feed(to)
            clock.set(to, data.get("speed"))
            if to: app.screen_try._stepped = to  # a jump of the clock is no PC that fell asleep
        return show()
    if path == "/status":
        app.page_seen_at = clock()
        return app.get_status_dict()
    if path == "/command":
        return await app.execute_command(data.get("commandType", ""), data.get("payload") or {})
    if path == "/settings":
        app._save_cached_settings(data.get("settings", data))
        return {"ok": True}
    if path == "/pair":
        app.config["hub_token"] = data.get("hubToken")
        return {"ok": True}
    if path == "/night-rows":
        return {"epochs": app.armband.epochs}
    return {"ok": False}


async def serve(r, w):
    try:
        method, path, _ = (await r.readline()).decode().split(" ", 2)
        head = {}
        while (line := (await r.readline()).decode().strip()):
            k, v = line.split(":", 1)
            head[k.lower()] = v.strip()
        raw = await r.readexactly(int(head.get("content-length", 0)))
        out = b"" if method == "OPTIONS" else json.dumps(await answer(method, path.split("?")[0], json.loads(raw or b"{}"))).encode()
        w.write((f"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {len(out)}\r\nconnection: close\r\n"
                 f"access-control-allow-origin: {head.get('origin', '*')}\r\naccess-control-allow-headers: Content-Type\r\naccess-control-allow-methods: GET, POST, OPTIONS\r\n"
                 "access-control-allow-private-network: true\r\n\r\n").encode() + out)
        await w.drain()
    except Exception as e:
        print("http:", repr(e)[:200])
    finally:
        w.close()


async def main():
    global app
    app = make()
    server = await asyncio.start_server(serve, "127.0.0.1", 8765)
    print("pretend bedroom on 8765")
    await asyncio.gather(server.serve_forever(), body_loop(), cloud_loop(), night_loop())


if __name__ == "__main__":
    asyncio.run(main())
