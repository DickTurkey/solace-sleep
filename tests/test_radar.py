"""The radar against a pretend one that speaks the real protocol. Needs aioesphomeapi: skipped where it is not installed."""
import asyncio, sys, tempfile, unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "hub"))
import solace_radar as R

try:
    from aioesphomeapi import api_pb2 as pb
except ImportError:
    pb = None


def varint(n):
    out = b""
    while True:
        out += bytes([n & 127 | (128 if n > 127 else 0)])
        n >>= 7
        if not n:
            return out


class PretendRadar:
    """The names are the ones the maker's firmware shows in the reviews: heart rate, respiratory rate, person information."""

    def __init__(self, pulse=True):
        self.pulse, self.lines = pulse, []

    async def start(self):
        self.server = await asyncio.start_server(self.talk, "127.0.0.1", 0)
        return self.server.sockets[0].getsockname()[1]

    def send(self, w, kind, m):
        b = m.SerializeToString()
        w.write(b"\0" + varint(len(b)) + varint(kind) + b)

    async def number(self, r):
        n = shift = 0
        while True:
            b = (await r.readexactly(1))[0]
            n |= (b & 127) << shift
            if b < 128:
                return n
            shift += 7

    async def talk(self, r, w):
        self.lines.append(w)
        try:
            while True:
                await r.readexactly(1)
                size, kind = await self.number(r), await self.number(r)
                await r.readexactly(size)
                if kind == 1:
                    self.send(w, 2, pb.HelloResponse(api_version_major=1, api_version_minor=10, server_info="pretend", name="seeedstudio-mr60bha2-kit"))
                if kind == 3:
                    self.send(w, 4, pb.AuthenticationResponse())
                if kind == 9:
                    self.send(w, 10, pb.DeviceInfoResponse(name="seeedstudio-mr60bha2-kit", mac_address="AA:BB:CC:DD:EE:FF"))
                if kind == 11:
                    self.send(w, 12, pb.ListEntitiesBinarySensorResponse(key=1, name="Person Information", object_id="person_information"))
                    if self.pulse:
                        self.send(w, 16, pb.ListEntitiesSensorResponse(key=2, name="Real-time heart rate", object_id="real-time_heart_rate"))
                        self.send(w, 16, pb.ListEntitiesSensorResponse(key=3, name="Real-time respiratory rate", object_id="real-time_respiratory_rate"))
                    self.send(w, 16, pb.ListEntitiesSensorResponse(key=4, name="Distance to detection object", object_id="distance"))
                    self.send(w, 19, pb.ListEntitiesDoneResponse())
                if kind == 7:
                    self.send(w, 8, pb.PingResponse())
                if kind == 5:
                    self.send(w, 6, pb.DisconnectResponse())
        except (asyncio.IncompleteReadError, ConnectionError):
            pass

    def says(self, there=None, hr=None, br=None):
        w = self.lines[-1]
        if there is not None:
            self.send(w, 21, pb.BinarySensorStateResponse(key=1, state=there))
        if hr is not None:
            self.send(w, 25, pb.SensorStateResponse(key=2, state=hr))
        if br is not None:
            self.send(w, 25, pb.SensorStateResponse(key=3, state=br))


async def until(ok, sec=6):
    for _ in range(int(sec * 20)):
        if ok():
            return True
        await asyncio.sleep(0.05)
    return False


@unittest.skipIf(pb is None, "aioesphomeapi is not here")
class RadarTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.seen, self.line = [], []
        self.file = Path(tempfile.mkdtemp()) / "radar.json"
        self.r = R.Radar(self.file, lambda *a: self.seen.append(a), lambda *a: self.line.append(a))

    async def test_pulse_breath_and_an_empty_bed(self):
        dev = PretendRadar()
        self.r.use("127.0.0.1", "seeedstudio-mr60bha2-kit", await dev.start())
        job = asyncio.ensure_future(self.r.run_forever())
        self.assertTrue(await until(lambda: (True, "seeedstudio-mr60bha2-kit") in self.line))
        await asyncio.sleep(0.2)
        dev.says(True, 61.4, 14.0)
        self.assertTrue(await until(lambda: self.seen and self.seen[-1][0] is True and round(self.seen[-1][1], 1) == 61.4 and self.seen[-1][2] == 14.0))
        dev.says(False, 0.0, 0.0)
        self.assertTrue(await until(lambda: self.seen[-1] == (False, None, None)), "out of bed")
        dev.says(True, 63.0)
        self.assertTrue(await until(lambda: self.seen[-1][0] is True))
        self.r_stale, R.STALE_SEC = R.STALE_SEC, 0.5
        self.assertTrue(await until(lambda: self.seen[-1][0] is False), "an old pulse is not repeated for ever")
        R.STALE_SEC = self.r_stale
        dev.lines[-1].close()
        self.assertTrue(await until(lambda: self.line[-1] == (False, None)))
        self.assertTrue(await until(lambda: self.line[-1][0] is True, 12), "it comes back by itself")
        job.cancel()
        await asyncio.gather(job, return_exceptions=True)
        self.assertIn("mr60bha2", self.file.read_text())

    async def test_another_device_is_refused_with_a_reason(self):
        dev = PretendRadar(pulse=False)
        self.r.use("127.0.0.1", "fall", await dev.start())
        self.assertFalse(await self.r._stay())
        self.assertIn("MR60BHA2", self.r.problem)


class Radar_in_the_program(unittest.TestCase):
    def test_it_takes_the_place_of_the_armband_and_claims_no_turns(self):
        sys.path.insert(0, str(Path(__file__).parent))
        from hub_stub import load_hub

        hub = load_hub()
        m = hub.radar_monitor(hub.RADAR_FILE)
        t = {"now": 1_800_000_000.0}
        real, hub.time.time = hub.time.time, lambda: t["now"]
        try:
            for i in range(95):
                m._seen(True, 60.0 + (20 if 40 < i < 50 else 0), 14.2)
                t["now"] += 1
        finally:
            hub.time.time = real
        self.assertEqual((m.hr, m.br, m.rmssd, m.present), (60, 14.2, None, True))
        self.assertGreaterEqual(len(m.epochs), 2)
        self.assertFalse(any(k in e for e in m.epochs for k in ("big", "stir", "awake")))
        m._seen(False, None, None)
        self.assertEqual((m.present, m.hr), (False, None))


if __name__ == "__main__":
    unittest.main()
