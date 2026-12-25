"""The armband reader: real numbers or nothing."""
import math, random, struct, sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from hub_stub import load_hub

hub = load_hub()


class Clock:
    def __init__(self): self.t = 1_800_000_000.0
    def time(self): return self.t


def packet(hr, rrs=(), contact=True):
    flags = 0x04 | (0x02 if contact else 0) | (0x10 if rrs else 0)
    return bytearray([flags, hr]) + b"".join(struct.pack("<H", int(round(r * 1.024))) for r in rrs)


def run(breaths, depth, noise, seconds=150, pulse=58, rng=None, with_rr=True, band=None, clock=None):
    rng = rng or random.Random(1)
    clock = clock or Clock(); hub.time.time = clock.time
    band = band or hub.CoospoArmbandMonitor()
    base = 60000 / pulse
    beat, pending, out = clock.t, [], []
    end = clock.t + seconds
    while clock.t < end:
        clock.t += 1.0
        while beat <= clock.t:
            rr = base + depth * math.sin(2 * math.pi * breaths / 60 * beat) + rng.gauss(0, noise)
            beat += rr / 1000; pending.append(rr)
        band._parse_hr(0, packet(int(round(60000 / (pending[-1] if pending else base))), pending if with_rr else ()))
        pending = []
        out.append(band.br)
    return band, clock, out


class Armband(unittest.TestCase):
    def setUp(self): self.real = hub.time.time
    def tearDown(self): hub.time.time = self.real

    def test_breathing_is_right_when_shown(self):
        shown = 0
        for rate in (8, 10, 12, 14, 16, 18, 20, 22):
            for depth in (25, 40):
                for seed in range(4):
                    _, _, out = run(rate, depth, 8, rng=random.Random(seed))
                    if out[-1] is not None:
                        shown += 1
                        self.assertLess(abs(out[-1] - rate), 1.3, f"true {rate}, shown {out[-1]}")
        self.assertGreater(shown, 50, f"shown {shown} of 64")

    def test_no_breathing_from_noise(self):
        false = 0
        for seed in range(60):
            _, _, out = run(0, 0, 25, seconds=100, rng=random.Random(seed))
            false += out[-1] is not None
        self.assertLessEqual(false, 4, f"{false} of 60")

    def test_old_beats_do_not_look_live(self):
        band, clock, _ = run(14, 35, 8)
        self.assertIsNotNone(band.rmssd)
        run(14, 35, 8, seconds=30, with_rr=False, band=band, clock=clock)
        self.assertIsNone(band.rmssd); self.assertIsNone(band.br); self.assertIsNotNone(band.hr)

    def test_one_early_beat_does_not_change_much(self):
        band, clock, _ = run(14, 30, 6); before = band.rmssd
        band._parse_hr(0, packet(75, [600])); clock.t += 1
        band._parse_hr(0, packet(50, [1450])); clock.t += 1
        band._parse_hr(0, packet(58, [1030]))
        self.assertLess(abs(band.rmssd - before), 6)

    def test_band_off(self):
        band, clock, _ = run(14, 30, 6)
        clock.t += 1; band._parse_hr(0, packet(0, contact=False))
        self.assertFalse(band.present); self.assertIsNone(band.hr); self.assertIsNone(band.br); self.assertIsNone(band.rmssd)
        self.assertGreaterEqual(len(band.epochs), 4)

    def test_stirs_are_counted_once_and_slow_rises_are_not(self):
        f = hub.StirFinder(); got = []; t = 0
        rng = random.Random(4)
        def feed(values):
            nonlocal t
            for v in values:
                t += 1; k = f.add(float(t), int(round(v)))
                if k: got.append(k)
        calm = lambda n, at=54: [at + rng.gauss(0, 0.8) for _ in range(n)]
        feed(calm(120)); feed([57, 61, 63, 62, 59, 56]); feed(calm(120))          # one arm: 16%
        feed([60, 66, 70, 71, 68, 62, 57]); feed(calm(120))                        # whole body: 30%
        feed([54 + i * 8 / 600 for i in range(600)])                               # a dream: slow rise over 10 minutes
        self.assertEqual(got, ["stir", "big"])
        feed([64, 68] + calm(90, 72))                                              # up, and stays up
        self.assertEqual(got, ["stir", "big", "awake"])

    def test_two_rises_close_together_are_one(self):
        f = hub.StirFinder(); got = []
        seq = [54] * 90 + [60, 63, 60, 55] + [54] * 8 + [60, 63, 60, 55] + [54] * 60
        for i, v in enumerate(seq):
            k = f.add(float(i), v)
            if k: got.append(k)
        self.assertEqual(got, ["stir"])

    def test_five_minute_values_follow_the_beats(self):
        def night(slow, fast, noise, seed=2):
            rng = random.Random(seed); t, out = 0.0, []
            while t < 300:
                rr = 1100 + slow * math.sin(2 * math.pi * 0.08 * t) + fast * math.sin(2 * math.pi * 0.25 * t) + rng.gauss(0, noise)
                t += rr / 1000; out.append((t, rr))
            return hub.beat_values(out)
        dream, deep = night(90, 20, 15), night(15, 45, 12)
        self.assertGreater(dream["lfhf"], 2); self.assertLess(deep["lfhf"], 0.5)
        self.assertGreater(dream["sdnn"], deep["sdnn"]); self.assertGreater(dream["r1"], deep["r1"] + 0.1)
        self.assertEqual(hub.beat_values([(i, 1000) for i in range(20)]), {})

    def test_blocks_carry_the_new_values_only_when_beats_come(self):
        band, clock, _ = run(14, 40, 10, seconds=420)
        self.assertIn("sdnn", band.epochs[-1])
        band, clock, _ = run(14, 40, 10, seconds=420, with_rr=False)
        self.assertNotIn("sdnn", band.epochs[-1]); self.assertIsNotNone(band.epochs[-1]["hr"])


if __name__ == "__main__":
    unittest.main()
