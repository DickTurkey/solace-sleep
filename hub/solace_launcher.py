#!/usr/bin/env python3
"""
SolaceSleep.exe - Silent Windowless Windows Launcher for Solace Sleep.
- Ensures SolaceHub.exe is running silently in the background (zero black console window).
- Opens https://solacesleep.us as a clean standalone app window.
- Pass --stop to cleanly shut down SolaceHub.exe.
"""

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
DETACHED_PROCESS = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)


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


def _hub_is_alive() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:8765/status", timeout=0.8) as resp:
            return resp.status == 200
    except Exception:
        return False


def _stop_hub() -> None:
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/IM", "SolaceHub.exe"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        )
        subprocess.run(
            [
                "powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command",
                "Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        )


def _start_hub_silent() -> None:
    if _hub_is_alive():
        return
    hub_exe = _install_dir() / "SolaceHub.exe"
    if hub_exe.exists():
        subprocess.Popen(
            [str(hub_exe)],
            cwd=str(hub_exe.parent),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW | DETACHED_PROCESS,
        )
        for _ in range(25):
            time.sleep(0.2)
            if _hub_is_alive():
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
                    [browser, f"--app={fresh_url}"],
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
        _stop_hub()
        return
    _start_hub_silent()
    if "--hub-only" not in sys.argv:
        _open_app_window(_app_url())


if __name__ == "__main__":
    main()
