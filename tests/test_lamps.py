"""Lamps of other brands against pretend ones on this computer. Needs aiohttp: skipped where it is not installed."""
import asyncio, json, socket, ssl, sys, tempfile, unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "hub"))
try:
    import solace_lamps as L
    from aiohttp import web
except ImportError:
    L = None

RED1 = {"power": True, "hue": 0.0, "sat": 100.0, "bri": 1.0, "kel": 1500}
CANDLE = {"power": True, "hue": 30.0, "sat": 38.0, "bri": 30.0, "kel": 1900}
DAY = {"power": True, "hue": 38.0, "sat": 0.0, "bri": 100.0, "kel": 5000}
OFF = {"power": False, "hue": 0.0, "sat": 0.0, "bri": 0.0, "kel": 1500}


class Udp(asyncio.DatagramProtocol):
    def __init__(self, answer):
        self.answer, self.got = answer, []

    def connection_made(self, t):
        self.t = t

    def datagram_received(self, data, addr):
        m = json.loads(data)
        self.got.append(m)
        out = self.answer(m)
        if out:
            self.t.sendto(json.dumps(out[0]).encode(), (addr[0], out[1] or addr[1]))


async def listen(answer, port=0):
    loop = asyncio.get_running_loop()
    t, p = await loop.create_datagram_endpoint(lambda: Udp(answer), local_addr=("127.0.0.1", port))
    return t, p, t.get_extra_info("sockname")[1]


@unittest.skipIf(L is None, "aiohttp is not here")
class Lamps(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.want = None
        self.file = Path(tempfile.mkdtemp()) / "lamps.json"
        self.o = L.OtherLamps(lambda: self.want, self.file)

    def test_evening_colors_have_no_blue_in_them(self):
        self.assertEqual(L.rgb(RED1), (255, 0, 0))
        r, g, b = L.rgb(CANDLE)
        self.assertEqual(r, 255)
        self.assertLess(b, 20, "warm white, not plain white, is what a pale color is mixed with")
        self.assertLess(g, 160)

    async def test_wiz(self):
        lowest = 10
        t, lamp, port = await listen(lambda m: ({"method": m["method"], "result": {"success": True}}, None))
        L.WIZ_PORT = port
        self.o._add("wiz", "aabb", "127.0.0.1", "WiZ", lowest=lowest)
        self.assertEqual(await self.o.step(0, RED1), 0, "nothing is touched before a person said yes")
        await self.o.use("wiz:aabb", True)
        for w in (RED1, DAY, OFF):
            self.assertEqual(await self.o.step(0, w), 1)
        red, day, off = (m["params"] for m in lamp.got)
        self.assertEqual((red["dimming"], red["g"], red["b"]), (10, 0, 0))
        self.assertLessEqual(red["r"], 26, "darker than its lowest step by turning the color down")
        self.assertEqual((day["dimming"], day["temp"], "r" in day), (100, 5000, False))
        self.assertEqual(off, {"state": False})
        t.close()

    async def test_it_does_not_talk_all_the_time_and_tries_again_after_silence(self):
        quiet = {"on": False}
        t, lamp, port = await listen(lambda m: None if quiet["on"] else ({"result": {"success": True}}, None))
        L.WIZ_PORT = port
        self.o._add("wiz", "aabb", "127.0.0.1", "WiZ", lowest=1)
        await self.o.use("wiz:aabb", True)
        n = 0
        for sec in range(600):  # ten minutes of a slow sunset
            n += await self.o.step(sec, {"power": True, "hue": 20.0, "sat": 60.0, "bri": 40 - sec / 60, "kel": 2000})
        self.assertLess(n, 45)
        self.assertGreater(n, 5)
        self.assertEqual(await self.o.step(700, {**CANDLE, "bri": 30.2}), 1)
        self.assertEqual(await self.o.step(701, {**CANDLE, "bri": 30.2}), 0)
        quiet["on"] = True
        real, L.udp = L.udp, lambda *a: real(*a[:3], 0.02, 1)
        await self.o.step(702, OFF)
        self.assertFalse(self.o.out()["lamps"][0]["ok"])
        quiet["on"] = False
        self.assertEqual(await self.o.step(705, OFF), 0)
        self.assertEqual(await self.o.step(716, OFF), 1, "back on the wall switch: it gets its light")
        self.assertTrue(self.o.out()["lamps"][0]["ok"])
        L.udp = real
        t.close()

    async def test_govee(self):
        state = {"on": 0}

        def answer(m):
            c = m["msg"]["cmd"]
            if c == "turn":
                state["on"] = m["msg"]["data"]["value"]
            return ({"msg": {"cmd": "devStatus", "data": {"onOff": state["on"]}}}, L.GOVEE_ANSWER) if c == "devStatus" else None

        L.GOVEE_ANSWER = 24002
        t, lamp, port = await listen(answer)
        L.GOVEE_PORT = port
        self.o._add("govee", "x", "127.0.0.1", "Govee")
        await self.o.use("govee:x", True)
        await self.o.step(0, RED1)
        self.assertTrue(self.o.out()["lamps"][0]["ok"])
        by = {m["msg"]["cmd"]: m["msg"]["data"] for m in lamp.got}
        self.assertEqual(by["colorwc"], {"color": {"r": 255, "g": 0, "b": 0}, "colorTemInKelvin": 0})
        self.assertEqual(by["brightness"], {"value": 1})
        await self.o.step(1, DAY)
        self.assertEqual({m["msg"]["cmd"]: m["msg"]["data"] for m in lamp.got}["colorwc"]["colorTemInKelvin"], 5000)
        await self.o.step(2, OFF)
        self.assertEqual(state["on"], 0)
        t.close()

    async def test_hue(self):
        asked, sent, pressed = [], [], {"yes": False}

        async def make(r):
            asked.append(await r.json())
            return web.json_response([{"success": {"username": "KEY"}}] if pressed["yes"] else [{"error": {"type": 101, "description": "link button not pressed"}}])

        async def lights(r):
            return web.json_response({"1": {"name": "Bed", "uniqueid": "a", "state": {"on": True, "bri": 3, "hue": 1, "sat": 1, "xy": [0, 0], "ct": 300}}, "2": {"name": "Hall", "uniqueid": "b", "state": {"on": True, "bri": 3, "ct": 300}}})

        async def put(r):
            sent.append((r.match_info["n"], await r.json()))
            return web.json_response([{"success": {}}])

        app = web.Application()
        app.router.add_post("/api", make)
        app.router.add_get("/api/KEY/lights", lights)
        app.router.add_put("/api/KEY/lights/{n}/state", put)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]
        real = self.o._hue

        async def plain(method, path, body=None):  # the same call without the bridge's own certificate
            async with L.ClientSession() as s, s.request(method, f"http://127.0.0.1:{port}/api{path}", json=body) as r:
                return await r.json(content_type=None)

        self.o._hue = plain
        self.o.hue = {"ip": "127.0.0.1"}
        naps = []

        async def nap(sec):
            naps.append(sec)
            pressed["yes"] = len(naps) >= 3

        L.asyncio.sleep, was = nap, L.asyncio.sleep
        try:
            self.assertTrue((await self.o.hue_link())["ok"])
        finally:
            L.asyncio.sleep = was
        self.assertEqual(asked[0], {"devicetype": "solace#bedroom"})
        self.assertNotIn("KEY", json.dumps(self.o.out()))
        await self.o.use("hue:a", True)
        await self.o.step(0, RED1)
        n, red = sent[-1]
        self.assertEqual((n, red["on"], red["bri"]), ("1", True, 3))
        self.assertGreater(red["xy"][0], 0.63)
        await self.o.step(1, DAY)
        self.assertEqual((sent[-1][1]["bri"], sent[-1][1]["ct"]), (254, 200))
        await self.o.step(2, OFF)
        self.assertFalse(sent[-1][1]["on"])
        self.assertEqual({n for n, _ in sent}, {"1"}, "the lamp in the hall is left alone")
        await runner.cleanup()
        again = L.OtherLamps(lambda: None, self.file)
        self.assertEqual([x["id"] for x in again.used], ["hue:a"], "remembered after a restart")

    async def test_kasa_words_are_the_ones_of_the_real_library(self):
        try:
            from kasa.interfaces import Light
            from kasa import Discover
        except ImportError:
            self.skipTest("python-kasa is not here")
        import inspect
        self.assertIn("brightness", inspect.signature(Light.set_color_temp).parameters)
        self.assertEqual(list(inspect.signature(Light.set_hsv).parameters)[1:4], ["hue", "saturation", "value"])
        self.assertIn("discovery_timeout", inspect.signature(Discover.discover).parameters)


if __name__ == "__main__":
    unittest.main()
