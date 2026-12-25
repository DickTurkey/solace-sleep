"""The fireplace heater: a pretend heater with one button, and everything that used to go wrong."""
import asyncio, sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from hub_stub import load_hub

hub = load_hub()
MIN = 60


class Heater:
    def __init__(self):
        self.on = False
        self.t = 1_800_000_000.0
        self.answers = "yes"  # yes | no | maybe-pressed | maybe-lost
        self.delay = 0.0
        self.presses = 0
        self.saved = None
        self.level = 0
        self.script = []

    async def press(self):
        await asyncio.sleep(self.delay)
        if self.answers in ("yes", "maybe-pressed"):
            self.on = not self.on
            self.presses += 1
        return {"ok": self.answers == "yes", "sent": self.answers.split("-")[0]}

    async def press_level(self, n):
        """The real remote, as he tried it: I and II turn it on, switch it over, or turn it off."""
        await asyncio.sleep(self.delay)
        ans = self.script.pop(0) if self.script else self.answers
        if ans in ("yes", "maybe-pressed"):
            self.presses += 1
            self.level = 0 if self.level == n else n
            self.on = self.level > 0
        return {"ok": ans == "yes", "sent": ans.split("-")[0]}

    def guard(self, saved=None, levels=False):
        g = hub.HeatGuard(self.press, None, saved, clock=lambda: self.t, press_level=self.press_level if levels else None)
        g.GAP_SEC = 0
        g._save = lambda: setattr(self, "saved", dict(g.to_save()))
        return g


class Puck:
    """Presses buttons of pretend devices. A slot counts as learned when it is in `slots`."""

    def __init__(self, slots, device):
        self.codes = {k: {"codeB64": "AA=="} for k in slots}
        self.device, self.sent, self.answers = device, [], "yes"

    def press_toggle_sync(self, slot):
        self.sent.append(slot)
        if self.answers != "no":
            self.device(slot)
        return {"ok": self.answers == "yes", "sent": self.answers}

    def send_slot_sync(self, slot):
        return self.press_toggle_sync(slot)


class OtherHeater(unittest.IsolatedAsyncioTestCase):
    """A heater whose remote has one button for on and another for off."""

    async def test_on_and_off_are_certain_and_a_lost_press_is_repeated(self):
        state, answers, sent = {"on": False}, [], []

        async def press(turning):
            sent.append(turning)
            a = answers.pop(0) if answers else "yes"
            if a != "no":
                state["on"] = turning == "on"
            return {"ok": a == "yes", "sent": a}

        async def flip():
            raise AssertionError("the flip button is not for this heater")

        g = hub.HeatGuard(flip, None, None, press_exact=press)
        g.GAP_SEC = 0
        self.assertTrue(g.certain)
        answers[:] = ["no", "yes"]
        await g.start(85)
        self.assertEqual((state["on"], g.on, sent), (True, True, ["on", "on"]))
        answers[:] = ["maybe", "yes"]
        await g.stop()
        self.assertEqual((state["on"], g.on), (False, False))
        await g.stop(make_sure=True)
        self.assertFalse(state["on"], "off twice is still off")
        self.assertEqual(sent[-1], "off")


class TvByRemote(unittest.IsolatedAsyncioTestCase):
    def tv(self, *slots, on=False, saved=None):
        self.state = {"on": on}

        def device(slot):
            self.state["on"] = not self.state["on"] if slot == "tv_power" else slot == "tv_on"

        self.now = 1_800_000_000.0
        self.puck = Puck(slots, device)
        return hub.RemoteTv(self.puck, None, saved, clock=lambda: self.now)

    async def test_a_dark_tv_is_never_turned_on_by_turning_it_off(self):
        t = self.tv("tv_power", on=False)
        res = await t.power(False)
        self.assertFalse(res["ok"])
        self.assertEqual(self.puck.sent, [], "nobody said the TV is on, so nothing is pressed")
        t.confirm(False)
        await t.power(False)
        self.assertEqual(self.puck.sent, [])

    async def test_off_goes_out_once_when_a_person_said_it_is_on(self):
        t = self.tv("tv_power", on=True)
        t.confirm(True)
        await t.power(False)
        await t.power(False)
        self.assertEqual((self.puck.sent, self.state["on"]), (["tv_power"], False))

    async def test_no_answer_after_the_press_means_it_is_not_known_any_more(self):
        t = self.tv("tv_power", on=True)
        t.confirm(True)
        self.puck.answers = "maybe"
        await t.power(False)
        self.assertIsNone(t.on)
        await t.power(False)
        self.assertEqual(self.puck.sent, ["tv_power"], "it is not pressed a second time")

    async def test_puck_not_reached_keeps_what_was_known_so_it_can_try_again(self):
        t = self.tv("tv_power", on=True)
        t.confirm(True)
        self.puck.answers = "no"
        await t.power(False)
        self.puck.answers = "yes"
        await t.power(False)
        self.assertFalse(self.state["on"])

    async def test_yesterdays_answer_does_not_count(self):
        t = self.tv("tv_power", on=False)
        t.confirm(True)
        self.now += 17 * 3600
        await t.power(False)
        self.assertEqual(self.puck.sent, [])

    async def test_a_real_off_button_needs_no_answer(self):
        t = self.tv("tv_on", "tv_off", on=True)
        self.assertTrue(t.certain)
        await t.power(False)
        self.assertFalse(self.state["on"])
        again = hub.RemoteTv(self.puck, None, t.to_save(), clock=lambda: self.now)
        self.assertFalse(again.on)


class Heat(unittest.IsolatedAsyncioTestCase):
    async def test_own_timer_then_all_off_leaves_it_off(self):
        h = Heater(); g = h.guard()
        await g.start(85)
        self.assertTrue(h.on)
        h.t += 86 * MIN
        await g.check()
        self.assertFalse(h.on); self.assertFalse(g.on)
        await g.stop()
        self.assertFalse(h.on, "a second off must not turn it on")
        await g.start(80)
        self.assertTrue(h.on, "the next warm-up works")

    async def test_two_offs_at_the_same_moment(self):
        h = Heater(); g = h.guard(); await g.start(85); h.delay = 0.05
        await asyncio.gather(g.stop(), g.stop(), g.stop())
        self.assertFalse(h.on); self.assertEqual(h.presses, 2)

    async def test_two_ons_and_off_while_going_on(self):
        h = Heater(); g = h.guard(); h.delay = 0.05
        await asyncio.gather(g.start(85), g.start(85))
        self.assertTrue(h.on)
        g2h = Heater(); g2 = g2h.guard(); g2h.delay = 0.05
        await asyncio.gather(g2.start(85), g2.stop())
        self.assertFalse(g2h.on)

    async def test_puck_away_keeps_trying(self):
        h = Heater(); g = h.guard(); await g.start(10); h.answers = "no"
        h.t += 11 * MIN
        for _ in range(4):
            await g.check(); h.t += 31
        self.assertTrue(h.on); self.assertIn("still on", g.note)
        h.answers = "yes"; await g.check()
        self.assertFalse(h.on); self.assertEqual(g.note, "")

    async def test_restart_keeps_the_off_time(self):
        h = Heater(); g = h.guard(); await g.start(80); h.t += 20 * MIN
        g = h.guard(h.saved)
        self.assertTrue(g.on)
        await g.check(); self.assertTrue(h.on)
        h.t += 61 * MIN; await g.check(); self.assertFalse(h.on)

    async def test_no_answer_keeps_working_and_says_so(self):
        h = Heater(); g = h.guard(); await g.start(80); h.answers = "maybe-pressed"
        r = await g.stop()
        self.assertTrue(r["ok"]); self.assertFalse(h.on); self.assertIn("may still be on", g.note)
        h.answers = "yes"; await g.start(80); self.assertTrue(h.on); self.assertEqual(g.note, "")

    async def test_longest_time(self):
        h = Heater(); g = h.guard(); await g.start(600)  # asked for far too long: three hours, and then off by itself
        h.t += 179 * MIN; await g.check(); self.assertTrue(h.on)
        h.t += 2 * MIN; await g.check(); self.assertFalse(h.on)

    async def test_on_by_hand_early_does_not_cut_the_morning_heat_short(self):
        for levels in (False, True):
            h = Heater(); g = h.guard(levels=levels); await g.start(180)   # 4:30, by hand
            h.t += 90 * MIN; await g.start(85)                              # 6:00, the schedule
            h.t += 79 * MIN; await g.check(); self.assertTrue(h.on)         # 7:19
            await g.stop(); self.assertFalse(h.on)

    async def test_pulse_does_not_end_the_morning_heat(self):
        h = Heater(); g = h.guard(); await g.start(80, "heat"); await g.start(4, "pulse", extend=False)
        await g.stop(only_why="pulse"); self.assertTrue(h.on)
        h.t += 5 * MIN; await g.check(); self.assertTrue(h.on)

    async def test_hours_late_does_not_press(self):
        h = Heater(); g = h.guard(); await g.start(80); h.on = False; h.t += 5 * 3600
        g = h.guard(h.saved); await g.check()
        self.assertFalse(h.on); self.assertIn("may still be on", g.note)

    async def test_one_and_two_are_certain_from_every_start(self):
        for start in (0, 1, 2):
            for strength in (1, 2):
                h = Heater(); g = h.guard(levels=True); g.level = strength
                h.level = start; h.on = start > 0  # his own remote did this, the app knows nothing
                await g.start(80); self.assertEqual(h.level, strength); self.assertTrue(g.on)
                h.level = start; h.on = start > 0; h.t += 600
                await g.stop(); self.assertEqual(h.level, 0); self.assertFalse(g.on)
                h.level = start; h.on = start > 0; h.t += 600
                await g.stop(make_sure=True); self.assertEqual(h.level, 0, "All off, while the app thought it was off")

    async def test_a_lost_press_is_done_over(self):
        for broken in (["no"], ["yes", "no"], ["yes", "maybe-lost"], ["yes", "maybe-pressed"], ["yes", "yes", "no"], ["yes", "yes", "maybe-lost"], ["maybe-pressed", "maybe-lost"]):
            for start in (0, 1, 2):
                h = Heater(); g = h.guard(levels=True); h.level = start; h.script = list(broken)
                await g.start(80); self.assertEqual((h.level, g.on, g.note), (2, True, ""), (broken, start))
                h.t += 600; h.script = list(broken)
                await g.stop(); self.assertEqual((h.level, g.on, g.note), (0, False, ""), (broken, start))

    async def test_puck_gone_halfway_through_off(self):
        h = Heater(); g = h.guard(levels=True); await g.start(80); h.t += 600
        h.script = ["yes"]; h.answers = "no"
        r = await g.stop(); self.assertFalse(r["ok"]); self.assertTrue(g.on)
        h.answers = "yes"; h.t += 31; await g.check()
        self.assertEqual((h.level, g.on), (0, False))

    async def test_restart_halfway_through_off(self):
        h = Heater(); g = h.guard(levels=True); await g.start(80); h.t += 600
        saved = {**g.to_save(), "pressing": "off", "off_at": h.t}; h.level = 1
        g = h.guard(saved, levels=True); await g.check()
        self.assertEqual((h.level, g.on), (0, False))

    async def test_no_needless_beeps(self):
        h = Heater(); g = h.guard(levels=True)
        await g.start(80); n = h.presses; self.assertEqual(n, 2)
        await g.start(80); await g.start(4, "pulse", extend=False); self.assertEqual(h.presses, n)
        h.delay = 0.01
        await asyncio.gather(g.stop(), g.stop(make_sure=True), g.stop(make_sure=True))
        self.assertEqual((h.level, h.presses), (0, n + 3))

    async def test_hours_late_is_no_problem_then(self):
        h = Heater(); g = h.guard(levels=True); await g.start(80); h.level = 0; h.t += 5 * 3600
        g = h.guard(h.saved, levels=True); await g.check()
        self.assertEqual((h.level, g.on), (0, False))


class WholeProgram(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        hub.RUNTIME_STATE_FILE.unlink(missing_ok=True)
        self.h = Heater()
        self.app = hub.SolaceBedroomHub()
        self.app.puck.send_slot_sync = lambda slot: {"ok": True, "slotKey": slot}
        self.app.heat._press = self.h.press
        async def ok(*a, **k): return {"ok": True}
        self.app.roku.power_off = ok
        self.app.kasa.set_cat_pad = ok
        self.app.lifx.set_power = lambda *a, **k: None

    async def test_morning_with_both_offs(self):
        run = self.app.execute_command
        await run("preheat_start", {"source": "fireplace_only", "autoOffMin": 85})
        self.assertTrue(self.h.on); self.h.delay = 0.05
        await asyncio.gather(run("preheat_off", {"source": "fireplace_only"}), run("master_all_off", {}))
        self.assertFalse(self.h.on)
        self.assertFalse(self.app.get_status_dict()["fireplaceHeatActive"])

    async def test_all_off_without_heat_ticked_keeps_the_timer(self):
        run = self.app.execute_command
        await run("preheat_start", {})
        await run("master_all_off", {"targets": {"heat": False}})
        self.assertTrue(self.h.on); self.assertIsNotNone(self.app.heat.off_at)

    async def test_paired_button_test_is_tracked(self):
        run = self.app.execute_command
        await run("send_ir", {"slotKey": "fireplace_heat_on"})
        self.assertTrue(self.h.on); self.assertIsNotNone(self.app.heat.off_at)
        self.assertFalse((await run("self_update", {})).get("ok"))
        await run("ac_sleep_cool", {"displayOff": False})
        self.assertFalse(self.h.on, "no heating while cooling")


    async def test_levels_only_count_when_both_are_paired(self):
        run = self.app.execute_command
        self.app.puck.codes = {"fireplace_heat_1": {"codeB64": "AAAA"}}
        self.assertFalse(self.app.get_status_dict()["heatCertain"])
        self.app.puck.codes["fireplace_heat_2"] = {"codeB64": "AAAA"}
        self.assertTrue(self.app.get_status_dict()["heatCertain"])
        self.app.heat._press_level = self.h.press_level; self.app.heat.GAP_SEC = 0
        self.app.settings["heatStrength"] = 1
        await run("preheat_start", {}); self.assertEqual(self.h.level, 1)
        self.app.heat._sure_at = 0
        self.h.level = 0; self.app.heat.on = False; self.h.level = 2
        await run("preheat_off", {"makeSure": True}); self.assertEqual(self.h.level, 0)


class OnePress(unittest.TestCase):
    def puck(self, first_answers=True, reply=True):
        class Dev:
            timeout = 10; mac = b"1"; sent = 0
            def get_fwversion(s):
                if not first_answers: raise OSError("away")
                return 1
            auth = get_fwversion
            def send_data(s, raw):
                assert s.timeout < 1; s.sent += 1
                if not reply: raise OSError("no reply")
        p = hub.BestConPuckController(); d = Dev()
        p.codes = {"fireplace_heat_on": {"codeB64": "AAAA", "deviceGroup": "fireplace"}}
        p.device = d; p.pucks = {"x": d}; p.discover_sync = lambda *_: None
        return p, d

    def test_sent_once(self):
        p, d = self.puck(); self.assertEqual(p.press_toggle_sync("fireplace_heat_off")["sent"], "yes"); self.assertEqual((d.sent, d.timeout), (1, 10))
        p, d = self.puck(reply=False); self.assertEqual(p.press_toggle_sync("fireplace_heat_on")["sent"], "maybe"); self.assertEqual(d.sent, 1)
        p, d = self.puck(first_answers=False); self.assertEqual(p.press_toggle_sync("fireplace_heat_on")["sent"], "no"); self.assertEqual(d.sent, 0)


if __name__ == "__main__":
    unittest.main()
