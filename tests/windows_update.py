"""
Real updates on a real Windows machine (GitHub's). Not for a PC in use: it installs and removes Solace.
Starts from the version the bedroom PC has, and from the installer that is out today.
"""
import hashlib, http.server, json, os, subprocess, sys, threading, time, urllib.request, winreg
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "SolaceSleep"
DATA = Path(os.environ["LOCALAPPDATA"]) / "SolaceSleep"
BUILD = int(os.environ["BUILD"])
OUT_TODAY = "https://github.com/DickTurkey/solace-sleep/releases/latest/download/SolaceSleepSetup.exe"
SILENT = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART"
served = {}
bad = []


class Releases(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = served.get(self.path.rsplit("/", 1)[-1])
        if body is None:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body[: len(body) // 3] if served.get("cut") else body)

    def log_message(self, *a):
        pass


def say(what, ok, extra=""):
    print(f"{'ok  ' if ok else 'BAD '} {what} {extra}", flush=True)
    if not ok:
        bad.append(what)
        print(f"::error::{what} {extra}")


def status():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8765/status", timeout=4) as r:
            return json.loads(r.read())
    except Exception:
        return {}


def command(kind, payload=None):
    req = urllib.request.Request("http://127.0.0.1:8765/command", data=json.dumps({"commandType": kind, "payload": payload or {}}).encode(), headers={"Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=30).read())


def until(test, seconds):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if test():
                return True
        except Exception:
            pass
        time.sleep(1)
    return False


def build():
    return int(status().get("hubBuild") or 0)


def serve(folder, number, cut=False):
    served.clear()
    for n in ("SolaceHub.exe", "SolaceSleep.exe"):
        served[n] = (ROOT / folder / n).read_bytes()
    served["hub.json"] = json.dumps({"build": number, "files": {n: {"sha256": hashlib.sha256(served[n]).hexdigest(), "size": len(served[n])} for n in ("SolaceHub.exe", "SolaceSleep.exe")}}).encode()
    served["cut"] = cut


def last():
    try:
        return json.loads((DATA / "update.json").read_text("utf-8"))
    except Exception:
        return {}


def install(exe):
    """The way the version of today does it when he presses Update."""
    subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", f"Start-Process -FilePath '{exe}' -ArgumentList '{SILENT}'"], creationflags=0x08000000)


def main():
    threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 8766), Releases).serve_forever, daemon=True).start()
    today = ROOT / "try" / "today.exe"
    urllib.request.urlretrieve(OUT_TODAY, today)
    kept = lambda: json.loads((DATA / "hub_config.json").read_text("utf-8")).get("note") == "keep me" and "tv_power" in (DATA / "ir_codes_local.json").read_text("utf-8")
    for name, exe in (("the version on the bedroom PC", ROOT / "try" / "his" / "out" / "SolaceSleepSetup.exe"), ("the version that is out today", today)):
        subprocess.run(f'"{exe}" {SILENT}', check=True, timeout=300)
        if not until(lambda: build() and build() != BUILD, 40):
            subprocess.Popen([str(APP / "SolaceHub.exe")], cwd=APP)
        say(f"{name} runs", until(lambda: build() and build() != BUILD, 90), str(build()))
        before = build()
        marks = {"hub_config.json": {"port": 8765, "cloud_url": "", "hub_token": "", "note": "keep me"}, "ir_codes_local.json": {"tv_power": {"slotKey": "tv_power", "label": "TV", "deviceGroup": "tv", "codeB64": "JgAA"}}}
        for file, data in marks.items():
            (DATA / file).write_text(json.dumps(data), "utf-8")
        # Exactly what happens when Update is pressed. The oldest program fetches the installer and starts it, newer ones fetch the programs.
        serve("release", BUILD)
        said = command("self_update", {"url": os.environ["TRY_URL"]})
        say("it takes the update", said.get("updating") is True, json.dumps(said))
        say(f"from {before} to this one", until(lambda: build() == BUILD, 400), str(build()))
        say("settings and learned buttons are still there", kept())
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run") as k:
        value = winreg.QueryValueEx(k, "SolaceSleepHub")[0]
    say("starts with Windows", "--hub-only" in value, value)

    serve("try/next", BUILD + 1, cut=True)
    said = command("self_update")
    say("a download that breaks off changes nothing", said.get("ok") and until(lambda: status()["update"]["note"], 200) and build() == BUILD, status().get("update", {}).get("note", ""))

    serve("try/next", BUILD + 1)
    night = {"id": "night_test", "startedAt": int(time.time() * 1000), "plan": {"finishAt": int((time.time() + 3600) * 1000)}}
    command("night_state", night)
    said = command("self_update")
    say("not during a night", said.get("ok") is False and build() == BUILD, said.get("message", ""))
    command("night_state", {"id": "night_test", "ended": True})
    said = command("self_update")
    say("to the next version by itself", said.get("ok") and until(lambda: build() == BUILD + 1, 300), f"{build()} {said.get('message', '')} {status().get('update')}")
    say("and it says so", until(lambda: last().get("ok") is True, 60), json.dumps(last()))
    say("settings and learned buttons are still there", kept())

    serve("try/broken", BUILD + 2)
    command("self_update")
    say("a version that never answers goes back by itself", until(lambda: last().get("ok") is False and build() == BUILD + 1, 420), f"{build()} {json.dumps(last())}")
    until(lambda: not status()["update"]["state"], 60)
    command("self_update")
    say("and is not tried again", until(lambda: "skipped" in status()["update"]["note"], 60) and build() == BUILD + 1, status().get("update", {}).get("note", ""))

    def power_off():
        subprocess.run(["taskkill", "/F", "/IM", "SolaceHub.exe"], capture_output=True)
        subprocess.run(["taskkill", "/F", "/IM", "SolaceSleep.exe"], capture_output=True)
        time.sleep(3)

    hub, before = APP / "SolaceHub.exe", APP / "SolaceHub.before.exe"
    windows_starts = lambda: subprocess.Popen([str(APP / "SolaceSleep.exe"), "--hub-only"], cwd=APP)
    power_off()
    hub.unlink()
    windows_starts()
    say("program gone: the spare one starts with Windows", until(lambda: build() == BUILD + 1, 120), str(build()))
    power_off()
    os.replace(hub, before)
    (DATA / "update" / "swapping.json").write_text(json.dumps({"build": BUILD + 3, "from": BUILD + 1}), "utf-8")
    windows_starts()
    say("power cut in the middle of the swap: the old one starts with Windows", until(lambda: build() == BUILD + 1, 120), str(build()))
    until(lambda: not (DATA / "update" / "swapping.json").exists(), 60)
    power_off()
    os.replace(hub, before)
    hub.write_bytes((ROOT / "try" / "broken" / "SolaceHub.exe").read_bytes())
    (DATA / "update" / "swapping.json").write_text(json.dumps({"build": BUILD + 2, "from": BUILD + 1}), "utf-8")
    windows_starts()
    say("power cut right after the swap, and the new one is broken: the old one comes back", until(lambda: build() == BUILD + 1, 300), str(build()))

    install(ROOT / "release" / "SolaceSleepSetup.exe")
    say("installing over it works", until(lambda: build() == BUILD, 240), str(build()))
    install(ROOT / "try" / "broken" / "SolaceSleepSetup.exe")
    time.sleep(20)
    say("an installer with a broken program goes back too", until(lambda: build() == BUILD, 300), str(build()))
    say("settings and learned buttons are still there", kept())

    log = DATA / "hub.log"
    if bad and log.exists():
        print(log.read_text("utf-8", "replace")[-6000:])
    print(f"{len(bad)} bad" if bad else "all good")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
