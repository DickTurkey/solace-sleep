"""The PC itself stays awake, its screen only for a night."""
import subprocess, sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from test_schedule import Base, at, hub


class Windows:
    def __init__(self):
        self.pc, self.screen, self.asked, self.answers = False, False, [], True

    def hold_pc(self):
        self.pc = self.answers
        return self.answers

    def hold_screen(self, on):
        self.asked.append(on)
        if self.answers:
            self.screen = on
        return self.answers


class Awake(unittest.TestCase):
    def setUp(self):
        self.t, self.night, self.windows = 1000.0, False, Windows()
        self.awake = hub.StayAwake(lambda: self.night, self.windows, lambda: self.t)

    def after(self, seconds):
        for _ in range(int(seconds // 5)):
            self.t += 5
            self.awake.check()

    def test_by_day_the_screen_is_free_and_the_pc_stays_awake(self):
        self.awake.check()
        self.assertEqual((self.windows.pc, self.windows.screen), (True, False), "from the first moment")
        self.after(24 * 3600)
        self.assertEqual((self.windows.pc, self.windows.screen), (True, False))
        self.assertEqual(self.windows.asked, [False], "asked once, not every few seconds")

    def test_holds_the_screen_the_whole_night_and_lets_go_after(self):
        self.awake.check()
        self.night = True
        self.awake.check()
        self.assertTrue(self.windows.screen, "at once when a night starts")
        self.after(9 * 3600)
        self.assertEqual(self.windows.asked, [False, True], "never let go in between")
        self.night = False
        self.after(590)
        self.assertTrue(self.windows.screen)
        self.after(20)
        self.assertEqual((self.windows.pc, self.windows.screen), (True, False))

    def test_the_screen_stays_on_when_in_doubt(self):
        self.awake.check()
        self.awake._night = lambda: 1 / 0
        self.after(3600)
        self.assertTrue(self.windows.screen)

    def test_asks_again_when_windows_did_not_take_it(self):
        self.windows.answers, self.night = False, True
        self.after(20)
        self.assertEqual((self.windows.pc, self.windows.screen), (False, False))
        self.windows.answers = True
        self.after(5)
        self.assertEqual((self.windows.pc, self.windows.screen), (True, True))

    @unittest.skipUnless(sys.platform.startswith("win"), "asks the real Windows")
    def test_real_windows(self):
        def held():
            out, now, by = subprocess.run(["powercfg", "/requests"], capture_output=True, text=True, check=True).stdout, "", set()
            for line in out.splitlines():
                if line.rstrip().endswith(":") and line.strip()[:-1].isupper():
                    now = line.strip()[:-1]
                elif "Solace Sleep" in line:
                    by.add(now)
            return by
        power = hub._WindowsPower()
        self.assertTrue(power.hold_screen(False), "nothing held yet")
        self.assertTrue(power.hold_pc())
        self.assertIn("SYSTEM", held())
        self.assertNotIn("DISPLAY", held())
        self.assertTrue(power.hold_screen(True))
        self.assertIn("DISPLAY", held())
        self.assertTrue(power.hold_screen(False))
        self.assertNotIn("DISPLAY", held())
        self.assertIn("SYSTEM", held())


class WholeProgram(Base):
    """The real program with a pretend bedroom: one evening, night and day, asked every five minutes."""

    def make(self):
        super().make()
        self.windows = Windows()
        self.app.awake = hub.StayAwake(self.app.night_needs_screen, self.windows, self.clock)
        self.app.awake.check()

    def through(self, until, want, what):
        while self.clock.t < until:
            self.clock.on(5)
            self.app.awake.check()
            when = f"{what}, {hub.datetime.fromtimestamp(self.clock.t):%H:%M}"
            self.assertTrue(self.windows.pc, when)
            self.assertEqual(self.windows.screen, want, when)

    async def test_evening_night_and_day(self):
        self.clock.t = at(18, 0)
        self.make()
        self.through(at(21, 30), False, "evening")
        await self.page()
        self.assertTrue(self.windows.screen, "at once when the night starts")
        # the page never reports again, and the program itself starts anew in the middle
        self.through(at(3, 0, 1), True, "night")
        self.make()
        self.assertTrue(self.windows.screen, "at once after a restart")
        self.through(at(7, 20, 1), True, "night after a restart")
        self.clock.t = at(7, 40, 1)
        self.app.awake.check()
        self.through(at(12, 0, 1), False, "day")

    async def test_heat_by_day_does_not_keep_the_screen_on(self):
        self.app.heat.on = True
        self.app.timers["light"] = self.clock.t + 3600
        self.through(self.clock.t + 1800, False, "heat and a timer")


if __name__ == "__main__":
    unittest.main()
