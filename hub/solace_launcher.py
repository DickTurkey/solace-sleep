#!/usr/bin/env python3
"""
SolaceSleep.exe - Silent Windowless Windows Launcher for Solace Sleep.
- Ensures SolaceHub.exe is running silently in the background (zero black console window).
- Opens https://solacesleep.us as a clean standalone app window.
- --hub-only: only the background program, no window. Used when Windows starts.
- --stop: stops the background program.
- --start-checked: after the installer. Puts the version before back when the new one does not start.
- --swap <folder>: the helper of an update, see solace_update.py.
"""

import json
import os
import shutil
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

import solace_update as update

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)


def _install_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _app_url() -> str:
    app_data = os.environ.get("LOCALAPPDATA") or str(Path.home())
    cfg_path = Path(app_data) / "SolaceSleep" / "hub_config.json"
    try:
        if cfg_path.exists():
            data = json.loads(cfg_path.read_text("utf-8"))
            url = str(data.get("cloud_url") or "").strip().rstrip("/")
            if url.startswith("http"):
                return url
    except Exception:
        pass
    return "https://solacesleep.us"


def _start_hub_silent() -> None:
    if update.alive():
        return
    update.mend(_install_dir())
    update.start_hub(_install_dir())
    for _ in range(60):
        time.sleep(0.25)
        if update.alive():
            break


def _open_app_window(url: str) -> None:
    fresh_url = f"{url}/?t={int(time.time())}"
    candidates = [
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("chrome"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for browser in candidates:
        if browser and os.path.exists(browser):
            try:
                subprocess.Popen(
                    [
                        browser, f"--app={fresh_url}", "--autoplay-policy=no-user-gesture-required",
                        "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows",
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=CREATE_NO_WINDOW,
                )
                return
            except Exception:
                pass
    webbrowser.open(url)


def main() -> None:
    if "--stop" in sys.argv:
        update.stop_hub()
        return
    if "--swap" in sys.argv:
        update.swap(Path(sys.argv[sys.argv.index("--swap") + 1]))
        return
    if "--start-checked" in sys.argv:
        update.start_checked(_install_dir())
        return
    _start_hub_silent()
    if "--hub-only" not in sys.argv:
        _open_app_window(_app_url())


if __name__ == "__main__":
    main()
