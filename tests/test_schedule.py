"""Changing something by hand never costs him the schedule, also when the page is gone."""
import asyncio, sys, types, unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from hub_stub import load_hub

hub = load_hub()
MIN = 60


class Clock:
    def __init__(self, t): self.t = t
    def __call__(self): return self.t
    def on(self, minutes): self.t += minutes * MIN


def at(h, m, day=0):
    return (datetime(2026, 12, 26, h, m) + timedelta(days=day)).timestamp()


PLAN = {k: v * 1000 for k, v in dict(
    winddownAt=at(21, 0), bedAt=at(22, 30), wakeAt=at(6, 20, 1), sunriseAt=at(6, 5, 1), heatOnAt=at(6, 0, 1),
    downstairsOnAt=at(6, 5, 1), wakeSoundAt=at(6, 18, 1), wakeSoundMaxAt=at(6, 38, 1), heatOffAt=at(7, 20, 1),
    downstairsOffAt=at(7, 20, 1), allOffAt=at(7, 20, 1), finishAt=at(7, 25, 1)).items()}
SETTINGS = {"lightEnabled": True, "heatEnabled": True, "heatSource": "fireplace_only", "downstairsHeatEnabled": True,
            "masterAllOffEnabled": True, "masterAllOffTime": "07:20", "wakeWindowStart": "06:20", "sunriseMaxPct": 100}


class Base(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        for f in (hub.RUNTIME_STATE_FILE, hub.NIGHT_FILE): f.unlink(missing_ok=True)
        self.real = hub.time.time
        self.clock = Clock(at(21, 30)); hub.time.time = self.clock
        self.make()

    def make(self):
        self.app = hub.SolaceBedroomHub()
        self.app.night._clock = self.clock
        self.app.settings = dict(SETTINGS)
        self.lamp, self.sent, self.done = [], [], []
        l = self.app.lifx
        l.set_hsbk = lambda h, s, b, k, **kw: self.lamp.append(round(b, 1))
        l.set_power = lambda on, *a, **kw: self.lamp.append("on" if on else "off")
        for name in ("start_sunset", "start_sunrise"):
            def make(n, real):
                def go(**kw):
                    self.sent.append((n, kw)); real(**kw)
                return go
            setattr(l, name, make(name, getattr(l, name)))
        self.app.audio_ctrl.set_windows_quiet_mode_sync = lambda q: {"ok": True}
        real = self.app._run_command
        async def run(command, payload):
            self.done.append(command)
            if command.startswith(("light_", "sun", "schedule", "timer", "pc_night", "night_state")):
                return await real(command, payload)
            return {"ok": True}
        self.app._run_command = run

    async def asyncTearDown(self):
        self.app.lifx.cancel_ramp(); hub.time.time = self.real

    async def page(self, **more):
        return await self.app.execute_command("night_state", {"id": "n1", "plan": PLAN, "done": {}, "view": {}, **more})


class ByHand(Base):
    async def test_light_by_hand_then_back(self):
        await self.page()
        await self.app.execute_command("sunset_start", {"durationMin": 90, "initialProgress": 0.33, "startBriPct": 45, "auto": True})
        self.assertFalse(self.app.light_out()["byHand"])
        self.clock.on(20)
        await self.app.execute_command("light_set", {"brightnessPct": 80, "warmthPct": 40}, source="phone")
        self.assertTrue(self.app.light_out()["byHand"])
        self.assertEqual(self.app.ui_events[-1]["action"], "changed_by_hand")
        self.assertFalse(self.app.lifx._enforce_cycle, "his setting is not fought over")
        self.clock.on(10)  # the page is gone meanwhile
        res = await self.app.execute_command("schedule_resume", {"what": "light"}, source="phone")
        self.assertTrue(res["ok"]); self.assertFalse(self.app.light_out()["byHand"])
        name, kw = self.sent[-1]
        self.assertEqual(name, "start_sunset")
        self.assertAlmostEqual(kw["initial_progress"], 0.33 + 30 / 90, places=2)

    async def test_page_there_gets_the_request(self):
        await self.page()
        await self.app.execute_command("schedule_resume", {"what": "all"}, source="phone")
        self.assertEqual(self.app.ui_events[-1]["payload"], {"op": "back_to_schedule", "what": None})

    async def test_every_event_arrives(self):
        for i in range(5):
            await self.app.execute_command("pc_night", {"op": "volume", "pct": i}, source="phone")
        self.assertEqual([e["payload"]["pct"] for e in self.app.ui_events], [0, 1, 2, 3, 4])

    async def test_hold_survives_restart(self):
        await self.page()
        await self.app.execute_command("sunset_start", {"durationMin": 90, "auto": True})
        await self.app.execute_command("light_off", {}, source="phone")
        self.make()
        self.assertTrue(self.app.light_by_hand); self.assertTrue(self.app.night.running())
        self.clock.on(30)
        await self.app.execute_command("schedule_resume", {"what": "light"})
        self.assertEqual(self.sent[-1][0], "start_sunset")

    async def test_nothing_scheduled_changes_nothing(self):
        res = await self.app.execute_command("schedule_resume", {"what": "light"})
        self.assertTrue(res.get("nothingScheduled")); self.assertEqual(self.lamp, [])


class PageGone(Base):
    async def night(self, until, step=1):
        while self.clock.t < until:
            self.clock.on(step)
            await self.app.night.stand_in()
            await self.app.run_due_timers()

    async def test_the_morning_happens_without_the_page(self):
        await self.page()
        await self.night(at(5, 59, 1))
        self.assertEqual([c for c in self.done if c != "night_state"], [], "nothing before its time")
        await self.night(at(6, 19, 1))
        self.assertIn("preheat_start", self.done); self.assertIn("sunrise_start", self.done); self.assertIn("downstairs_heat_on", self.done)
        self.assertTrue(self.app.wake_sound.playing); self.assertTrue(self.app.night.out()["ringing"])
        await self.app.execute_command("pc_night", {"op": "stop_alarm", "id": "n1"}, source="phone")
        self.assertFalse(self.app.wake_sound.playing)
        await self.night(at(7, 30, 1))
        self.assertFalse(self.app.wake_sound.playing, "stays off")
        for c in ("light_set", "preheat_off", "downstairs_heat_off", "master_all_off"):
            self.assertEqual(self.done.count(c), 1, c)
        self.assertEqual(self.done.count("preheat_start"), 1)

    async def test_quiet_while_the_page_is_there(self):
        while self.clock.t < at(6, 30, 1):
            self.clock.on(1); await self.page(); await self.app.night.stand_in()
        self.assertEqual(set(self.done), {"night_state"})

    async def test_does_not_repeat_what_the_page_did(self):
        self.clock.t = at(6, 10, 1)
        await self.page(done={"heatOn": 1, "sunriseLight": 1, "downstairsOn": 1})
        await self.night(at(6, 19, 1))
        self.assertNotIn("preheat_start", self.done); self.assertNotIn("sunrise_start", self.done)
        self.assertTrue(self.app.wake_sound.playing)

    async def test_ended_night_stays_ended(self):
        await self.page(); await self.page(ended=True)
        await self.night(at(8, 0, 1), step=5)
        self.assertEqual(set(self.done), {"night_state"})

    async def test_alarm_ends_by_itself(self):
        self.app.settings.update(masterAllOffEnabled=False)
        self.clock.t = at(6, 17, 1); await self.page()
        await self.night(at(6, 22, 1)); self.assertTrue(self.app.wake_sound.playing)
        await self.night(at(6, 45, 1)); self.assertFalse(self.app.wake_sound.playing)


class Timers(Base):
    async def test_off_in_thirty_minutes(self):
        await self.app.execute_command("timer_set", {"what": "tv", "minutes": 30})
        self.clock.on(29); await self.app.run_due_timers(); self.assertNotIn("tv_power_off", self.done)
        self.make(); self.clock.on(2); await self.app.run_due_timers()
        self.assertEqual(self.done.count("tv_power_off"), 1, "also after a restart")
        self.clock.on(60); await self.app.run_due_timers(); self.assertEqual(self.done.count("tv_power_off"), 1)

    async def test_unknown_and_clear(self):
        self.assertFalse((await self.app.execute_command("timer_set", {"what": "door", "minutes": 5}))["ok"])
        await self.app.execute_command("timer_set", {"what": "light", "minutes": 5})
        await self.app.execute_command("timer_clear", {"what": "light"})
        self.clock.on(10); await self.app.run_due_timers(); self.assertNotIn("light_off", self.done)


class DailyClock(Base):
    def day(self, when):
        class Now(datetime):
            @classmethod
            def now(cls, tz=None): return datetime.fromtimestamp(self.clock.t)
        self.clock.t = when; hub.datetime = Now

    async def asyncTearDown(self):
        hub.datetime = datetime; await super().asyncTearDown()

    async def test_all_off_when_the_pc_woke_late(self):
        self.app.settings["weekendSleepInEnabled"] = False
        self.day(at(7, 41, 2)); await self.app.scheduler.tick_once(); await self.app.scheduler.tick_once()
        self.assertEqual(self.done.count("master_all_off"), 1)

    async def test_one_night_wake_moves_it(self):
        self.app.settings.update(weekendSleepInEnabled=False, tonightWakeOverride={"forDate": "2026-12-28", "wakeTime": "08:20"})
        self.day(at(7, 21, 2)); await self.app.scheduler.tick_once(); self.assertNotIn("master_all_off", self.done)
        self.day(at(9, 21, 2)); await self.app.scheduler.tick_once(); self.assertIn("master_all_off", self.done)

    async def test_daily_times_wait_during_a_night(self):
        self.app.settings["deviceSchedules"] = {"tv": {"enabled": True, "onTime": "22:00", "days": "all"}, "catPad": {"enabled": True, "onTime": "22:00", "days": "all"}}
        ran = []
        async def ev(k, on, s): ran.append(k)
        self.app.scheduler._run_device_event = ev
        self.day(at(22, 0)); await self.page(); await self.app.scheduler.tick_once()
        self.assertEqual(ran, ["catPad"])


class WhoMayTalk(Base):
    async def test_only_the_own_site(self):
        got = {}
        class App:
            def __init__(self, middlewares=()): got["mw"] = middlewares[0]; self.router = types.SimpleNamespace(add_get=lambda *a: None, add_post=lambda *a: None)
        class Resp:
            def __init__(self, status=200): self.status, self.headers = status, {}
        hub.web.Application, hub.web.Response = App, Resp
        self.app.build_http_app()
        async def ok(_r): return Resp()
        async def ask(method="POST", **h):
            headers = {"Host": "localhost:8765", **{k.replace("_", "-"): v for k, v in h.items()}}
            return (await got["mw"](types.SimpleNamespace(headers=headers, method=method), ok)).status
        self.assertEqual(await ask(Origin="https://solacesleep.us"), 200)
        self.assertEqual(await ask(Origin="http://localhost:8787"), 200)
        self.assertEqual(await ask(), 200)
        self.assertEqual(await ask(Origin="https://evil.example"), 403)
        self.assertEqual(await ask(Origin="https://solacesleep.us.evil.example"), 403)
        self.assertEqual(await ask(Origin="null"), 403)
        self.assertEqual(await ask(Host="evil.example"), 403)
        self.assertEqual(await ask(Sec_Fetch_Site="cross-site"), 403)

    async def test_update_only_from_the_own_address(self):
        self.assertFalse(self.app.pair_cloud("https://evil.example", "solace_hub_x")["ok"])


class WakeFile(unittest.TestCase):
    def test_soft_start_and_not_clipping(self):
        import array, wave
        p = hub.WakeSound.make_file(hub.TEST_FOLDER / "w.wav")
        with wave.open(str(p)) as w: a = array.array("h", w.readframes(w.getnframes()))
        self.assertLess(max(map(abs, a)), 16000); self.assertGreater(max(map(abs, a)), 12000)
        self.assertLess(abs(a[0] - a[-1]), 900, "loops without a click")


class FromThePhone(Base):
    async def test_begin_sleep_opens_the_page_and_is_picked_up_once(self):
        opened = []
        real, hub.open_app_window = hub.open_app_window, lambda url: opened.append(url) or True
        try:
            res = await self.app.execute_command("pc_night", {"op": "start"}, source="phone")
            self.assertTrue(res["opened"]); self.assertEqual(len(opened), 1)
            self.assertIsNotNone(self.app.get_status_dict()["startWanted"])
            await self.app.execute_command("night_state", {"id": "n1", "plan": PLAN, "done": {}, "view": {"state": "winddown"}})
            self.assertIsNone(self.app.get_status_dict()["startWanted"])
            res = await self.app.execute_command("pc_night", {"op": "start"}, source="phone")
            self.assertTrue(res["already"]); self.assertEqual(len(opened), 1)
        finally:
            hub.open_app_window = real

    async def test_an_unanswered_start_is_forgotten(self):
        self.app.page_seen_at = self.clock()
        await self.app.execute_command("pc_night", {"op": "start"}, source="phone")
        self.clock.on(3)
        self.assertIsNone(self.app.get_status_dict()["startWanted"])

    async def test_yesterdays_popup_can_not_silence_today(self):
        await self.app.execute_command("night_state", {"id": "n2", "plan": PLAN, "done": {}, "view": {}})
        await self.app.execute_command("pc_night", {"op": "stop_alarm", "id": "n1_abc"}, source="phone")
        self.assertIsNone(self.app.night.alarm_off_id)
        await self.app.execute_command("pc_night", {"op": "stop_alarm", "id": "n2_abc"}, source="phone")
        self.assertEqual(self.app.night.alarm_off_id, "n2")

    async def test_end_from_the_phone_works_without_the_page(self):
        await self.app.execute_command("night_state", {"id": "n3", "plan": PLAN, "done": {}, "view": {}})
        self.clock.on(5)
        await self.app.execute_command("pc_night", {"op": "stop"}, source="phone")
        self.assertFalse(self.app.night.running())
        self.assertIn("windows_quiet_off", self.done)

    async def test_all_off_at_night_keeps_the_alarm_and_the_night(self):
        await self.app.execute_command("night_state", {"id": "n4", "plan": PLAN, "done": {}, "view": {"state": "winddown"}})
        self.app.windows_quiet_active = True
        await self.app.execute_command("master_all_off", {"targets": {k: k == "light" for k in ("heat", "ac", "downstairs", "bedPad", "catPad", "light", "tv", "music")}}, source="phone")
        st = self.app.get_status_dict()
        self.assertTrue(st["night"]["running"]); self.assertTrue(st["light"]["byHand"]); self.assertTrue(st["windowsQuietActive"])
        self.assertEqual((st["lastUiEvent"]["action"], st["lastUiEvent"]["payload"]["what"]), ("changed_by_hand", "all"))


if __name__ == "__main__":
    unittest.main()
