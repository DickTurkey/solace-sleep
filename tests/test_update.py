"""New versions of the bedroom program: nothing half, nothing at night, and always a way back."""
import hashlib, http.server, json, os, sys, tempfile, threading, unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from hub_stub import ROOT, load_hub

sys.path.insert(0, str(ROOT / "hub"))
import solace_update as u

hub_mod = load_hub()


class Releases(http.server.BaseHTTPRequestHandler):
    files, cut = {}, set()

    def do_GET(self):
        name = self.path.rsplit("/", 1)[-1]
        body = self.files.get(name)
        if body is None:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body[: len(body) // 2] if name in self.cut else body)

    def log_message(self, *a):
        pass


class Update(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="solace-update-"))
        os.environ["LOCALAPPDATA"] = str(self.dir)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Releases)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        os.environ["SOLACE_TEST_RELEASES"] = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.install = self.dir / "Programs"
        self.install.mkdir()
        (self.install / "SolaceHub.exe").write_bytes(b"old")
        self.sleep, u.time.sleep = u.time.sleep, lambda s: None
        self.running = "old"
        self.works = {"old", "new"}
        self.real = {k: getattr(u, k) for k in ("stop_hub", "start_hub", "answers", "self_test")}
        u.stop_hub = self.stop
        u.start_hub = lambda d: setattr(self, "running", (d / "SolaceHub.exe").read_text())
        u.answers = lambda build, within=0: self.running in self.works
        self.asked = (u.status, u.alive)
        u.status = lambda timeout=2.0: {"hubBuild": {"old": 1, "new": 2}[self.running]} if self.running in self.works else None
        u.alive = lambda: u.status() is not None
        self.night = False

    def tearDown(self):
        for k, v in self.real.items():
            setattr(u, k, v)
        u.time.sleep = self.sleep
        u.status, u.alive = self.asked
        self.server.shutdown()
        self.server.server_close()

    def stop(self, patience=0, polite=False):
        if polite and self.night:
            return False
        self.running = None
        return True

    def release(self, build=2, cut=()):
        body = {n: (n.encode() + b"x" * 200_000) for n in u.FILES}
        Releases.files = {**body, "hub.json": json.dumps({"build": build, "files": {n: {"sha256": hashlib.sha256(b).hexdigest(), "size": len(b)} for n, b in body.items()}}).encode()}
        Releases.cut = set(cut)
        return body

    def folder(self):
        f = self.dir / "SolaceSleep" / "update"
        f.mkdir(parents=True)
        (f / "SolaceHub.exe").write_text("new")
        (f / "SolaceSleep.exe").write_text("starter")
        u.write_json(f / "plan.json", {"build": 2, "from": 1, "dir": str(self.install)})
        return f

    def test_whole_download(self):
        body = self.release()
        new = u.newest()
        path = u.fetch(new["build"], "SolaceHub.exe", new["files"]["SolaceHub.exe"], self.dir)
        self.assertEqual(path.read_bytes(), body["SolaceHub.exe"])

    def test_half_download_is_refused(self):
        self.release(cut={"SolaceHub.exe"})
        new = u.newest()
        with self.assertRaises(Exception):
            u.fetch(2, "SolaceHub.exe", new["files"]["SolaceHub.exe"], self.dir)
        self.assertFalse((self.dir / "SolaceHub.exe").exists())

    def test_wrong_file_is_refused(self):
        self.release()
        new = u.newest()
        Releases.files["SolaceHub.exe"] = b"y" * len(Releases.files["SolaceHub.exe"])
        with self.assertRaises(RuntimeError):
            u.fetch(2, "SolaceHub.exe", new["files"]["SolaceHub.exe"], self.dir)

    def test_nothing_newer(self):
        self.release(build=1)
        self.assertIsNone(u.prepare(1, self.install))

    def test_a_version_that_fails_its_own_test_is_never_tried_again(self):
        self.release()

        def fails(*a, **k):
            raise RuntimeError("The new version did not start.")

        u.self_test = fails
        with self.assertRaises(RuntimeError):
            u.prepare(1, self.install)
        self.assertEqual(self.running, "old")
        with self.assertRaisesRegex(RuntimeError, "skipped"):
            u.prepare(1, self.install)

    def test_a_virus_scanner_in_the_way_is_not_the_fault_of_the_new_version(self):
        real, tries = u.subprocess.run, []

        def locked(*a, **k):
            tries.append(1)
            raise PermissionError(13, "The process cannot access the file because it is being used by another process")

        u.subprocess.run, u.time.sleep, sleep = locked, lambda s: None, u.time.sleep
        self.addCleanup(lambda: (setattr(u.subprocess, "run", real), setattr(u.time, "sleep", sleep)))
        u.self_test = self.real["self_test"]
        self.release()
        with self.assertRaisesRegex(RuntimeError, "try again"):
            u.prepare(1, self.install)
        self.assertGreater(len(tries), 20)
        self.assertEqual(u.result().get("bad") or [], [], "it may be tried again")

    def test_a_locked_file_is_waited_for(self):
        real, left = u.os.replace, [3]

        def busy(a, b):
            if left[0]:
                left[0] -= 1
                raise PermissionError(13, "locked")
            real(a, b)

        u.os.replace, u.time.sleep, sleep = busy, lambda s: None, u.time.sleep
        self.addCleanup(lambda: (setattr(u.os, "replace", real), setattr(u.time, "sleep", sleep)))
        (self.dir / "a").write_text("x")
        u._copy(self.dir / "a", self.dir / "b")
        self.assertEqual((self.dir / "b").read_text(), "x")

    def test_other_addresses_are_ignored(self):
        os.environ["SOLACE_TEST_RELEASES"] = "https://evil.example"
        self.assertEqual(u._base(), u.RELEASES)

    def test_swap(self):
        self.assertTrue(u.swap(self.folder()))
        self.assertEqual((self.running, (self.install / "SolaceHub.before.exe").read_text()), ("new", "old"))
        self.assertTrue(u.result()["ok"])

    def test_back_when_the_new_one_does_not_answer(self):
        self.works = {"old"}
        self.assertFalse(u.swap(self.folder()))
        self.assertEqual((self.running, (self.install / "SolaceHub.exe").read_text()), ("old", "old"))
        self.assertEqual((u.result()["ok"], u.result()["bad"]), (False, [2]))
        self.assertEqual((self.install / "SolaceHub.before.exe").read_text(), "old", "there is still a spare one")
        self.running = None
        (self.install / "SolaceHub.exe").unlink()
        self.assertTrue(u.start_safe(self.install), "a program that was taken away comes back")

    def test_a_night_that_began_meanwhile_goes_first(self):
        self.night = True
        self.assertFalse(u.swap(self.folder()))
        self.assertEqual((self.running, (self.install / "SolaceHub.exe").read_text()), ("old", "old"))
        self.assertEqual(u.result().get("bad"), None)

    def test_power_cut_in_the_middle(self):
        (self.install / "SolaceHub.exe").rename(self.install / "SolaceHub.before.exe")
        self.assertTrue(u.mend(self.install))
        self.assertEqual((self.install / "SolaceHub.exe").read_text(), "old")

    def cut_off(self, exe):
        """The power goes during the swap: the old one is already aside, exe is what stands in its place."""
        f = self.folder()
        (self.install / "SolaceHub.exe").rename(self.install / "SolaceHub.before.exe")
        (self.install / "SolaceHub.next.exe").write_text("new")
        if exe:
            (self.install / "SolaceHub.next.exe").rename(self.install / "SolaceHub.exe")
        u.write_json(f / "swapping.json", {"build": 2, "from": 1})
        self.running = None

    def test_power_cut_before_the_new_one_was_in_place(self):
        self.cut_off(exe=False)
        self.assertTrue(u.start_safe(self.install))
        self.assertEqual((self.running, u.result().get("bad"), u._swapping().exists()), ("old", None, False))

    def test_power_cut_before_the_new_one_proved_itself(self):
        self.cut_off(exe=True)
        self.assertTrue(u.start_safe(self.install))
        self.assertEqual((self.running, u.result()["ok"], u._swapping().exists()), ("new", True, False))

    def test_power_cut_and_the_new_one_does_not_work(self):
        self.cut_off(exe=True)
        self.works = {"old"}
        self.assertTrue(u.start_safe(self.install))
        self.assertEqual((self.running, u.result()["bad"], u._swapping().exists()), ("old", [2], False))

    def test_a_running_program_is_left_alone(self):
        u.start_hub = lambda d: self.fail("started twice")
        self.assertTrue(u.start_safe(self.install))

    def test_after_the_installer(self):
        (self.install / "SolaceHub.exe").rename(self.install / "SolaceHub.before.exe")
        (self.install / "SolaceHub.exe").write_text("broken")
        u.start_checked(self.install)
        self.assertEqual(self.running, "old")


class When(unittest.TestCase):
    def test_only_well_after_waking(self):
        hub = hub_mod.SolaceBedroomHub()
        days = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
        for wake, yes, no in (("06:20", ("09:00", "15:30"), ("03:00", "06:20", "08:00", "17:00", "21:30", "23:59")), ("15:00", ("18:00", "23:00"), ("07:30", "12:00", "15:30", "02:00"))):
            hub.settings = {"wakeWindowStart": wake, "weeklySchedule": {d: {"wakeTime": wake} for d in days}}
            for t in yes + no:
                self.assertEqual(hub._good_time_for_update(datetime.fromisoformat(f"2026-12-29T{t}")), t in yes, (wake, t))

    def test_tonight_only_counts(self):
        hub = hub_mod.SolaceBedroomHub()
        hub.settings = {"wakeWindowStart": "06:20", "tonightWakeOverride": {"forDate": "2026-12-29", "wakeTime": "11:00"}}
        self.assertFalse(hub._good_time_for_update(datetime.fromisoformat("2026-12-29T10:00")))
        self.assertTrue(hub._good_time_for_update(datetime.fromisoformat("2026-12-29T14:00")))

    def test_reasons_to_wait(self):
        hub = hub_mod.SolaceBedroomHub()
        hub_mod.sys = type(sys)("sys")
        hub_mod.sys.frozen, hub_mod.sys.platform = True, "win32"
        try:
            self.assertIsNone(hub.why_no_update())
            hub.heat.on = True
            self.assertIn("heater", hub.why_no_update())
            hub.heat.on = False
            hub.sleep_session_active = True
            self.assertIn("night", hub.why_no_update())
        finally:
            hub_mod.sys = sys


if __name__ == "__main__":
    unittest.main()
