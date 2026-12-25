#!/usr/bin/env python3
"""
solace_update.py - New versions of the bedroom program, without ever leaving the bedroom without one.

1. The running program fetches the new files next to itself and checks each against its fingerprint.
2. The new program tests itself while the old one is still running.
3. A small helper swaps them, starts the new one and waits until it answers.
4. If it does not answer, the old one is put back and started, and that version is not tried again.

Only Python's own library is used here, because the helper has to stay small.
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, Optional

RELEASES = "https://github.com/DickTurkey/solace-sleep/releases"
STATUS = "http://127.0.0.1:8765/status"
COMMAND = "http://127.0.0.1:8765/command"
FILES = ("SolaceHub.exe", "SolaceSleep.exe")
QUIET = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)


def _env() -> Dict[str, str]:
    # A packed program must not pass its own unpacked parts on to the next one.
    return {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}


def data_dir() -> Path:
    return Path(os.environ.get("LOCALAPPDATA") or str(Path.home())) / "SolaceSleep"


def _base() -> str:
    # The tests serve their own releases from this same computer. Any other address is ignored.
    test = os.environ.get("SOLACE_TEST_RELEASES", "")
    return test if test.startswith("http://127.0.0.1:") else RELEASES


def _get(url: str, timeout: float = 30.0):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "solace-hub"}), timeout=timeout)


def read_json(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), "utf-8")
    os.replace(tmp, path)


def result() -> Dict[str, Any]:
    """How the last update went: {from, to, ok, why, at}, and the versions that did not work."""
    return read_json(data_dir() / "update.json")


# ---------- 1. fetch and check ----------


def newest() -> Dict[str, Any]:
    with _get(f"{_base()}/latest/download/hub.json", 20) as r:
        data = json.loads(r.read(100_000))
    build = int(data["build"])
    files = {}
    for name in FILES:
        f = data["files"][name]
        if len(str(f["sha256"])) != 64 or not 100_000 < int(f["size"]) < 400_000_000:
            raise ValueError("The list of the new version is damaged.")
        files[name] = {"sha256": str(f["sha256"]).lower(), "size": int(f["size"])}
    return {"build": build, "files": files}


def fetch(build: int, name: str, want: Dict[str, Any], folder: Path) -> Path:
    """The whole file, exactly as released, or an error. A half file never keeps its name."""
    path = folder / name
    part = folder / f"{name}.part"
    for attempt in range(3):
        try:
            seen, size = hashlib.sha256(), 0
            with _get(f"{_base()}/download/hub-{int(build)}/{name}", 60) as r, open(part, "wb") as out:
                while True:
                    block = r.read(1 << 18)
                    if not block:
                        break
                    size += len(block)
                    if size > want["size"]:
                        break
                    seen.update(block)
                    out.write(block)
            if size == want["size"] and seen.hexdigest() == want["sha256"]:
                os.replace(part, path)
                return path
            why = f"{name} did not arrive whole."
        except OSError as exc:
            why = f"{name} could not be fetched ({exc})."
        time.sleep(2 * (attempt + 1))
    try:
        part.unlink()
    except OSError:
        pass
    raise RuntimeError(why)


def self_test(exe: Path, build: int, folder: Path, timeout: float = 120) -> None:
    """The new program starts beside the old one, checks its own parts and leaves again."""
    out = folder / "selftest.json"
    try:
        out.unlink()
    except OSError:
        pass
    try:
        subprocess.run([str(exe), "--selftest", str(out)], timeout=timeout, env=_env(), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"The new version did not start ({type(exc).__name__}).")
    got = read_json(out)
    if not got.get("ok") or int(got.get("build") or 0) != build:
        raise RuntimeError(f"The new version did not pass its own test. {got.get('why', '')}".strip())


def prepare(have: int, install_dir: Path, say: Callable[[str], None] = print) -> Optional[int]:
    """Fetch, check and test a newer version, then start the helper. Returns its number, or None when there is none."""
    new = newest()
    build = new["build"]
    if build <= have:
        return None
    if build in (result().get("bad") or []):
        raise RuntimeError(f"Version {build} did not work on this PC before, so it is skipped.")
    folder = data_dir() / "update"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder).free < 4 * sum(f["size"] for f in new["files"].values()) + 200_000_000:
        raise RuntimeError("There is not enough free space on this PC.")
    say(f"[Update] Fetching {build}")
    for name in FILES:
        fetch(build, name, new["files"][name], folder)
    try:
        self_test(folder / "SolaceHub.exe", build, folder)
    except RuntimeError as exc:
        remember(have, build, False, str(exc))
        raise
    helper = folder / "SolaceSleepHelper.exe"
    shutil.copy2(folder / "SolaceSleep.exe", helper)
    write_json(folder / "plan.json", {"build": build, "from": have, "dir": str(install_dir)})
    subprocess.Popen([str(helper), "--swap", str(folder)], cwd=str(folder), env=_env(), creationflags=QUIET, close_fds=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(120):
        if (folder / "helper-ready").exists():
            return build
        time.sleep(0.5)
    raise RuntimeError("The helper for the update did not start.")


def remember(was: int, build: int, ok: bool, why: str = "") -> None:
    bad = [b for b in (result().get("bad") or []) if b != build][-10:]
    write_json(data_dir() / "update.json", {"from": was, "to": build, "ok": ok, "why": why[:300], "at": int(time.time() * 1000), "bad": bad if ok else bad + [build]})


# ---------- 3. and 4. swap, start, and back again when it does not answer ----------


def status(timeout: float = 2.0) -> Optional[Dict[str, Any]]:
    try:
        with _get(STATUS, timeout) as r:
            return json.loads(r.read(4_000_000))
    except Exception:
        return None


def alive() -> bool:
    return status(1.0) is not None


def stop_hub(patience: float = 20.0, polite: bool = False) -> bool:
    """Ask first, so it can put everything away. Only then push. polite: when it says no (a night is running), leave it alone."""
    try:
        req = urllib.request.Request(COMMAND, data=json.dumps({"commandType": "leave", "payload": {}}).encode(), headers={"Content-Type": "application/json"})
        said = json.loads(urllib.request.urlopen(req, timeout=8).read() or b"{}")
        if polite and said.get("ok") is False and "night" in str(said.get("message", "")).lower():
            return False
    except Exception:
        patience = min(patience, 2.0)
    end = time.time() + patience
    while time.time() < end and alive():
        time.sleep(0.4)
    if sys.platform.startswith("win"):
        subprocess.run(["taskkill", "/F", "/IM", "SolaceHub.exe"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    time.sleep(1.0)
    return True


def start_hub(install_dir: Path) -> None:
    exe = install_dir / "SolaceHub.exe"
    if exe.exists():
        subprocess.Popen([str(exe)], cwd=str(install_dir), env=_env(), creationflags=QUIET, close_fds=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def answers(build: int, within: float = 90.0) -> bool:
    """True when that version answers, and still does five seconds later. build 0: any version."""
    end = time.time() + within
    while time.time() < end:
        st = status()
        if st and (not build or int(st.get("hubBuild") or 0) == build):
            time.sleep(5.0)
            again = status(4.0)
            if again and (not build or int(again.get("hubBuild") or 0) == build):
                return True
        time.sleep(0.7)
    return False


def _replace(src: Path, dst: Path) -> None:
    for i in range(40):  # Windows lets go of a file a moment after the program has ended
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if i == 39:
                raise
            time.sleep(0.5)


def mend(install_dir: Path) -> bool:
    """A power cut in the middle of a swap: put a program back where one is missing."""
    exe = install_dir / "SolaceHub.exe"
    if exe.exists():
        return False
    for name in ("SolaceHub.before.exe", "SolaceHub.next.exe"):
        if (install_dir / name).exists():
            shutil.copy2(install_dir / name, exe)
            return True
    return False


def swap(folder: Path) -> bool:
    """Runs in the helper, from outside the folder it changes."""
    plan = read_json(folder / "plan.json")
    build, was, target = int(plan["build"]), int(plan["from"]), Path(plan["dir"])
    exe, before, coming = target / "SolaceHub.exe", target / "SolaceHub.before.exe", target / "SolaceHub.next.exe"
    shutil.copy2(folder / "SolaceHub.exe", coming)
    (folder / "helper-ready").write_text("1", "utf-8")
    time.sleep(1.0)
    why = ""
    try:
        if not stop_hub(polite=True):
            coming.unlink()
            return False  # a night has begun in the meantime. Nothing was touched, tomorrow is another day.
        if exe.exists():
            _replace(exe, before)
        _replace(coming, exe)
        start_hub(target)
        if answers(build):
            try:
                shutil.copy2(folder / "SolaceSleep.exe", target / "SolaceSleep.exe")
            except OSError:
                pass  # its window starter is open right now, the old one works just as well
            remember(was, build, True)
            return True
        why = "The new version did not answer, so the one before is back."
    except Exception as exc:
        why = f"The swap failed ({exc}), so the one before is back."
    stop_hub(4.0)
    try:
        if before.exists():
            _replace(before, exe)
    except OSError as exc:
        why += f" Putting it back was hard: {exc}"
    mend(target)
    remember(was, build, False, why)
    start_hub(target)
    answers(0, 60)
    return False


def start_checked(install_dir: Path) -> bool:
    """After the installer: start what it brought. If that does not answer, the program from before comes back."""
    mend(install_dir)
    start_hub(install_dir)
    if answers(0):
        return True
    before = install_dir / "SolaceHub.before.exe"
    if not before.exists():
        return False
    stop_hub(3.0)
    _replace(before, install_dir / "SolaceHub.exe")
    write_json(data_dir() / "update.json", {**result(), "ok": False, "why": "The installed version did not start, so the one before is back.", "at": int(time.time() * 1000)})
    start_hub(install_dir)
    return answers(0, 60)
