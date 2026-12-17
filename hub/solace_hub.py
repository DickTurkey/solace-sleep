#!/usr/bin/env python3
"""
Solace Bedroom Hub — Zero-App Local Hardware Bridge for Windows PC (Surface Pro) & Mac.

Directly controls all bedroom gear over local Wi-Fi & Bluetooth with ZERO third-party phone apps:
  1. LIFX Color Bulbs (Native LAN UDP 56700 — Zero-Blue Sunset & Exponential Real-Dawn Sunrise)
  2. BestCon RM4C Mini Wireless IR Puck (python-broadlink — 15-sec Wi-Fi setup, 1-tap button learning,
     controls Wall Mini-Split AC, Fireplace Heat-Only button, and future Water-Cooled Bed Pad)
  3. Coospo HW807 Soft Armband (bleak — automatic Bluetooth Heart Rate, RMSSD calmness & RSA breathing)
  4. Cloud Sync Bridge to your personal Solace Cloudflare Web App (lets iPhone, Android, Mac & PC
     control your bedroom from anywhere!)
"""

import asyncio
import base64
import json
import math
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import webbrowser
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from aiohttp import web, ClientSession, ClientTimeout

try:
    import broadlink
except ImportError:
    broadlink = None

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    BleakClient = None
    BleakScanner = None

try:
    from kasa import Discover as KasaDiscover, SmartPlug as KasaSmartPlug
except ImportError:
    KasaDiscover = None
    KasaSmartPlug = None

if getattr(sys, "frozen", False):
    _app_data = os.environ.get("LOCALAPPDATA") or str(Path.home())
    BASE_DIR = Path(_app_data) / "SolaceSleep"
    BASE_DIR.mkdir(parents=True, exist_ok=True)
    if sys.stdout is None or sys.stderr is None:
        _log_fh = open(BASE_DIR / "hub.log", "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = _log_fh
        if sys.stderr is None:
            sys.stderr = _log_fh
else:
    BASE_DIR = Path(__file__).resolve().parent

CONFIG_FILE = BASE_DIR / "hub_config.json"
IR_STORE_FILE = BASE_DIR / "ir_codes_local.json"
PUCK_IPS_FILE = BASE_DIR / "puck_ips_local.json"
LIFX_CACHE_FILE = BASE_DIR / "lifx_bulbs_local.json"
CORNER_LAMP_CACHE_FILE = BASE_DIR / "corner_lamp_ble_local.json"
ROKU_CACHE_FILE = BASE_DIR / "roku_ip_cache.json"
SETTINGS_CACHE_FILE = BASE_DIR / "hub_settings_cache.json"
RUNTIME_STATE_FILE = BASE_DIR / "hub_runtime_state.json"

VERIFIED_ROKU_NIGHT_MACRO = "Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Down,Select,Wait1,Down,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Select,Wait1,Down,Select,Wait1,Info"
VERIFIED_ROKU_NORMAL_MACRO = "Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Down,Down,Down,Select,Wait1,Info"

HR_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb"
HR_CHAR_UUID = "00002a37-0000-1000-8000-00805f9b34fb"
LIFX_PORT = 56700
HUB_BUILD = 2026121601
_BLE_SCAN_LOCK: Optional[asyncio.Lock] = None


def _get_ble_scan_lock() -> asyncio.Lock:
    global _BLE_SCAN_LOCK
    if _BLE_SCAN_LOCK is None:
        _BLE_SCAN_LOCK = asyncio.Lock()
    return _BLE_SCAN_LOCK


def _hold_windows_background_awake_allow_screen_off():
    """Keeps CPU, Wi-Fi, Bluetooth Bose speaker, and Armband awake during screen-off Modern Standby while NEVER keeping the LCD screen lit."""
    if not sys.platform.startswith("win"):
        return
    try:
        import ctypes
        # ES_CONTINUOUS (0x80000000) | ES_SYSTEM_REQUIRED (0x00000001) | ES_AWAYMODE_REQUIRED (0x00000040)
        # Deliberately omits ES_DISPLAY_REQUIRED (0x00000002) so the PC screen turns pitch-black!
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000041)

        class REASON_CONTEXT(ctypes.Structure):
            _fields_ = [
                ("Version", ctypes.c_ulong),
                ("Flags", ctypes.c_ulong),
                ("SimpleReasonString", ctypes.c_wchar_p),
            ]

        ctx = REASON_CONTEXT(0, 1, "Solace Sleep Overnight Bedroom Guardian")
        k32 = ctypes.windll.kernel32
        k32.PowerCreateRequest.argtypes = [ctypes.POINTER(REASON_CONTEXT)]
        k32.PowerCreateRequest.restype = ctypes.c_void_p
        k32.PowerSetRequest.argtypes = [ctypes.c_void_p, ctypes.c_int]
        k32.PowerSetRequest.restype = ctypes.c_int
        handle = k32.PowerCreateRequest(ctypes.byref(ctx))
        if handle and handle != ctypes.c_void_p(-1).value:
            k32.PowerSetRequest(handle, 0)  # PowerRequestSystemRequired
            k32.PowerSetRequest(handle, 3)  # PowerRequestExecutionRequired (Surface Pro Modern Standby S0ix)
    except Exception:
        pass


def _turn_windows_display_off_sync(minimize_solace: bool = False) -> Dict[str, Any]:
    """Safe no-op: keeps the PC & Surface Pro smoothly awake while the browser shows its pure #000000 dark sleep screen (never triggers Modern Standby S0ix)."""
    if sys.platform.startswith("win"):
        try:
            import ctypes
            # ES_CONTINUOUS (0x80000000) | ES_SYSTEM_REQUIRED (0x00000001) | ES_DISPLAY_REQUIRED (0x00000002)
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000003)
        except Exception:
            pass
    return {"ok": True, "screenOff": False, "oledOverlayOnly": True, "minimizedSolace": False}


def _get_local_lan_ip() -> Optional[str]:
    """Detect active Wi-Fi/LAN IPv4 so Windows Surface Pro broadcasts on real Wi-Fi instead of virtual adapters."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.168.1.1", 80))
        ip = s.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        s.close()
    return None


# =============================================================================
# 1. NATIVE LIFX LAN ENGINE (UDP 56700 — ZERO EXTERNAL LIFX DEPENDENCIES)
# =============================================================================
class LifxLanController:
    """Pure-Python LIFX LAN binary protocol (zero cloud, zero LIFX app needed)."""

    def __init__(self):
        self.lights: Dict[str, Dict[str, Any]] = {}  # mac_hex -> {ip, mac, target, label}
        self._source_id = 0x534F4C43  # 'SOLC'
        self._seq = 1
        self._active_ramp_task: Optional[asyncio.Task] = None
        self._target_mode: Optional[str] = None
        self._target_cfg: Dict[str, Any] = {}
        self._enforce_cycle: bool = False
        self._enforce_until_ts: Optional[float] = None
        self._online_macs: set = set()
        self._last_rediscover_ts: float = 0.0
        self._load_cached_lights()

    def _load_cached_lights(self):
        if LIFX_CACHE_FILE.exists():
            try:
                rows = json.loads(LIFX_CACHE_FILE.read_text("utf-8"))
                for r in rows if isinstance(rows, list) else []:
                    ip = str(r.get("ip", "")).strip()
                    mac = str(r.get("mac", "")).strip()
                    if ip and mac:
                        raw_bytes = bytes(int(x, 16) for x in mac.split(":")[:6]) + b"\x00\x00"
                        self.lights[mac] = {
                            "ip": ip,
                            "mac": mac,
                            "target": raw_bytes,
                            "label": str(r.get("label") or f"LIFX ({ip})"),
                        }
            except Exception:
                pass

    def _save_cached_lights(self):
        try:
            rows = [{"ip": v["ip"], "mac": v["mac"], "label": v["label"]} for v in self.lights.values()]
            LIFX_CACHE_FILE.write_text(json.dumps(rows, indent=2), "utf-8")
        except Exception:
            pass

    def _next_seq(self) -> int:
        self._seq = (self._seq + 1) % 256
        return self._seq

    def _build_packet(
        self,
        msg_type: int,
        payload: bytes = b"",
        target: bytes = b"\x00" * 8,
        tagged: bool = False,
        flags_byte: int = 0x01,
    ) -> bytes:
        size = 36 + len(payload)
        # Frame: size (H), protocol/addressable/tagged/origin (H), source (I)
        flags = 1024 | (1 << 12) | ((1 << 13) if tagged else 0)
        frame = struct.pack("<HHI", size, flags, self._source_id)
        # Frame Address: target (8s), reserved (6s), flags (B), sequence (B)
        addr = struct.pack("<8s6sBB", target[:8].ljust(8, b"\x00"), b"\x00" * 6, flags_byte, self._next_seq())
        # Protocol Header: reserved (Q), type (H), reserved (H)
        proto = struct.pack("<QHH", 0, msg_type, 0)
        return frame + addr + proto + payload

    def discover_sync(self, timeout: float = 2.0) -> List[Dict[str, Any]]:
        found: Dict[str, Dict[str, Any]] = {}
        lan_ip = _get_local_lan_ip() or ""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(0.35)
        try:
            try:
                sock.bind((lan_ip, 0))
            except Exception:
                sock.bind(("", 0))
            pkt = self._build_packet(2, b"", tagged=True)  # GetService (2)
            bcast_targets = ["255.255.255.255"]
            if lan_ip and lan_ip.count(".") == 3:
                sub_bcast = ".".join(lan_ip.split(".")[:3]) + ".255"
                if sub_bcast not in bcast_targets:
                    bcast_targets.insert(0, sub_bcast)
            for bt in bcast_targets:
                try:
                    sock.sendto(pkt, (bt, LIFX_PORT))
                except Exception:
                    pass
            for cached_light in list(self.lights.values()):
                try:
                    sock.sendto(pkt, (cached_light["ip"], LIFX_PORT))
                except Exception:
                    pass
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    data, addr = sock.recvfrom(1024)
                    if len(data) >= 36:
                        msg_type = struct.unpack_from("<H", data, 32)[0]
                        target = data[8:16]
                        mac_hex = target[:6].hex(":")
                        if msg_type == 3 and mac_hex not in found:  # StateService (3)
                            found[mac_hex] = {"ip": addr[0], "mac": mac_hex, "target": target, "label": f"LIFX ({addr[0]})"}
                            # Request friendly bulb label (GetLabel = 23)
                            lbl_pkt = self._build_packet(23, b"", target=target, tagged=False)
                            sock.sendto(lbl_pkt, (addr[0], LIFX_PORT))
                        elif msg_type == 25 and mac_hex in found and len(data) >= 68:  # StateLabel (25)
                            raw_lbl = data[36:68].split(b"\x00", 1)[0].decode("utf-8", errors="ignore").strip()
                            if raw_lbl:
                                found[mac_hex]["label"] = raw_lbl
                except socket.timeout:
                    continue
        finally:
            sock.close()

        if found:
            for mac_hex, entry in found.items():
                prev = self.lights.get(mac_hex)
                if prev and entry["label"].startswith("LIFX (") and not str(prev.get("label", "")).startswith("LIFX ("):
                    entry["label"] = prev["label"]
                self.lights[mac_hex] = entry
            self._save_cached_lights()
        return [{"ip": v["ip"], "mac": v["mac"], "label": v["label"]} for v in self.lights.values()]

    def _send_to_all(self, msg_type: int, payload: bytes, also_broadcast: bool = True):
        if not self.lights:
            self.discover_sync(1.1)
        lan_ip = _get_local_lan_ip() or ""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            if lan_ip:
                try:
                    sock.bind((lan_ip, 0))
                except Exception:
                    pass
            if self.lights:
                for _rep in range(2):
                    for light in list(self.lights.values()):
                        pkt = self._build_packet(msg_type, payload, target=light["target"], tagged=False)
                        sock.sendto(pkt, (light["ip"], LIFX_PORT))
                    if _rep == 0:
                        time.sleep(0.02)
            if also_broadcast or not self.lights:
                pkt = self._build_packet(msg_type, payload, tagged=True)
                if lan_ip and lan_ip.count(".") == 3:
                    sock.sendto(pkt, (".".join(lan_ip.split(".")[:3]) + ".255", LIFX_PORT))
                sock.sendto(pkt, ("255.255.255.255", LIFX_PORT))
        finally:
            sock.close()

    def _send_to_light(self, light: Dict[str, Any], msg_type: int, payload: bytes, also_broadcast: bool = False):
        lan_ip = _get_local_lan_ip() or ""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            if lan_ip:
                try:
                    sock.bind((lan_ip, 0))
                except Exception:
                    pass
            for _rep in range(2):
                pkt = self._build_packet(msg_type, payload, target=light["target"], tagged=False)
                sock.sendto(pkt, (light["ip"], LIFX_PORT))
                if _rep == 0:
                    time.sleep(0.02)
            if also_broadcast:
                bpkt = self._build_packet(msg_type, payload, tagged=True)
                if lan_ip and lan_ip.count(".") == 3:
                    sock.sendto(bpkt, (".".join(lan_ip.split(".")[:3]) + ".255", LIFX_PORT))
                sock.sendto(bpkt, ("255.255.255.255", LIFX_PORT))
        finally:
            sock.close()

    def set_power(self, on: bool, duration_ms: int = 1200, also_broadcast: bool = True):
        level = 65535 if on else 0
        payload = struct.pack("<HI", level, max(0, int(duration_ms)))
        self._send_to_all(117, payload, also_broadcast=also_broadcast)  # SetPower (117)

    def set_hsbk(
        self,
        hue_deg: float,
        sat_pct: float,
        bri_pct: float,
        kelvin: int = 2500,
        duration_ms: int = 1500,
        also_broadcast: bool = True,
    ):
        hue = int((hue_deg % 360.0) / 360.0 * 65535)
        sat = int(max(0.0, min(100.0, sat_pct)) / 100.0 * 65535)
        bri = int(max(0.0, min(100.0, bri_pct)) / 100.0 * 65535)
        kel = max(1500, min(9000, int(kelvin)))
        # SetColor (102): reserved(B), hue(H), sat(H), bri(H), kelvin(H), duration(I)
        payload = struct.pack("<BHHHHI", 0, hue, sat, bri, kel, max(0, int(duration_ms)))
        self._send_to_all(102, payload, also_broadcast=also_broadcast)

    def set_cycle_target(
        self,
        mode: Optional[str],
        cfg: Optional[Dict[str, Any]] = None,
        enforce: bool = True,
        duration_limit_sec: Optional[float] = None,
    ):
        self._target_mode = mode
        self._target_cfg = dict(cfg or {})
        self._enforce_cycle = bool(enforce and mode)
        self._enforce_until_ts = (time.time() + float(duration_limit_sec)) if (enforce and duration_limit_sec) else None

    def clear_cycle_enforcement(self):
        self._enforce_cycle = False
        self._enforce_until_ts = None

    def cancel_ramp(self):
        if self._active_ramp_task and not self._active_ramp_task.done():
            self._active_ramp_task.cancel()
        self._active_ramp_task = None

    def _sunset_hsbk(self, t: float, start_warmth_k: int, end_zero_blue_red: bool, start_bri: float = 45.0):
        t = max(0.0, min(1.0, float(t)))
        if end_zero_blue_red:
            if t < 0.40:
                # 8:00 PM -> 9:00 PM: Mid-dim 45% -> 26% warm natural golden sunset (2600K -> 2000K)
                u = t / 0.40
                hue = 32.0 - 10.0 * u
                sat = 32.0 + 30.0 * u
                bri = start_bri - (start_bri - 26.0) * u
                kel = int(start_warmth_k - (start_warmth_k - 2000) * u)
            elif t < 0.75:
                # 9:00 PM -> 9:52 PM: 26% -> 8% deep candle ember (2000K -> 1500K, blue dropping toward 0)
                u = (t - 0.40) / 0.35
                hue = 22.0 - 14.0 * u
                sat = 62.0 + 34.0 * u
                bri = 26.0 - 18.0 * (u ** 1.2)
                kel = int(2000 - 500 * u)
            else:
                # 9:52 PM -> 10:30 PM: 8% -> lowest barely-visible 1.0% pure ~630nm zero-blue sleep red
                u = (t - 0.75) / 0.25
                hue = max(0.0, 8.0 * (1.0 - u))
                sat = 96.0 + 4.0 * u
                bri = max(1.0, 1.0 + 7.0 * ((1.0 - u) ** 1.8))
                kel = 1500
        else:
            hue = 30.0
            sat = 36.0
            bri = max(1.0, 1.0 + (start_bri - 1.0) * ((1.0 - t) ** 1.6))
            kel = int(start_warmth_k - (start_warmth_k - 1500) * t)
        return hue, sat, bri, kel

    def _sunrise_hsbk(self, t: float, start_pct: float = 1.0, max_pct: float = 85.0, end_warmth_k: int = 5000):
        t = max(0.0, min(1.0, float(t)))
        bri = start_pct + (max_pct - start_pct) * (t ** 2.3)
        if t < 0.22:
            u = t / 0.22
            hue = (335.0 + 28.0 * u) % 360.0
            sat = 92.0 + 6.0 * u
            kel = 1500
        elif t < 0.55:
            u = (t - 0.22) / 0.33
            hue = 4.0 + 24.0 * u
            sat = 96.0 - 34.0 * u
            kel = int(1600 + 1100 * u)
        elif t < 0.82:
            u = (t - 0.55) / 0.27
            hue = 28.0 + 10.0 * u
            sat = 62.0 - 44.0 * u
            kel = int(2700 + 1300 * u)
        else:
            u = (t - 0.82) / 0.18
            hue = 38.0
            sat = max(0.0, 18.0 * (1.0 - u))
            target_k = max(4200, min(6500, int(end_warmth_k or 5000)))
            kel = int(4000 + (target_k - 4000) * u)
        return hue, sat, bri, kel

    def compute_current_target(self) -> Optional[Dict[str, Any]]:
        mode = self._target_mode
        cfg = self._target_cfg
        if not mode:
            return None
        if mode == "off":
            return {"power": False, "hue": 0.0, "sat": 100.0, "bri": 0.0, "kel": 1500}
        if mode == "hold":
            return {
                "power": bool(cfg.get("power", True)),
                "hue": float(cfg.get("hue", 0.0)),
                "sat": float(cfg.get("sat", 100.0)),
                "bri": float(cfg.get("bri", 1.0)),
                "kel": int(cfg.get("kel", 1500)),
            }
        if mode == "sunset":
            p0 = max(0.0, min(0.99, float(cfg.get("p0", 0.0))))
            total_sec = max(1.0, float(cfg.get("total_sec", 9000.0)))
            start_ts = float(cfg.get("start_ts", time.time()))
            frac = min(1.0, max(0.0, (time.time() - start_ts) / total_sec))
            if frac >= 1.0:
                return {"power": True, "hue": 0.0, "sat": 100.0, "bri": 1.0, "kel": 1500}
            t = p0 + (1.0 - p0) * frac
            hue, sat, bri, kel = self._sunset_hsbk(
                t,
                int(cfg.get("start_warmth_k", 2600)),
                bool(cfg.get("end_zero_blue_red", True)),
                float(cfg.get("start_bri", 45.0)),
            )
            return {"power": True, "hue": hue, "sat": sat, "bri": bri, "kel": kel}
        if mode == "sunrise":
            total_sec = max(1.0, float(cfg.get("total_sec", 1200.0)))
            start_ts = float(cfg.get("start_ts", time.time()))
            t = min(1.0, max(0.0, (time.time() - start_ts) / total_sec))
            hue, sat, bri, kel = self._sunrise_hsbk(
                t,
                float(cfg.get("start_pct", 1.0)),
                float(cfg.get("max_pct", 85.0)),
                int(cfg.get("end_warmth_k", 5000)),
            )
            return {"power": True, "hue": hue, "sat": sat, "bri": bri, "kel": kel}
        return None

    def query_light_states_sync(self, timeout: float = 0.55) -> Dict[str, Dict[str, Any]]:
        states: Dict[str, Dict[str, Any]] = {}
        lan_ip = _get_local_lan_ip() or ""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(0.22)
        changed_cache = False
        try:
            if lan_ip:
                try:
                    sock.bind((lan_ip, 0))
                except Exception:
                    sock.bind(("", 0))
            else:
                sock.bind(("", 0))
            bcast_pkt = self._build_packet(101, b"", target=b"\x00" * 8, tagged=True, flags_byte=0x02)
            bcast_targets = ["255.255.255.255"]
            if lan_ip and lan_ip.count(".") == 3:
                sub_bcast = ".".join(lan_ip.split(".")[:3]) + ".255"
                if sub_bcast not in bcast_targets:
                    bcast_targets.insert(0, sub_bcast)
            for bt in bcast_targets:
                try:
                    sock.sendto(bcast_pkt, (bt, LIFX_PORT))
                except Exception:
                    pass
            for light in list(self.lights.values()):
                try:
                    upkt = self._build_packet(101, b"", target=light["target"], tagged=False, flags_byte=0x02)
                    sock.sendto(upkt, (light["ip"], LIFX_PORT))
                except Exception:
                    pass
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    data, addr = sock.recvfrom(1024)
                    if len(data) >= 52:
                        mt = struct.unpack_from("<H", data, 32)[0]
                        if mt == 107:
                            target = data[8:16]
                            mac_hex = target[:6].hex(":")
                            hue_u16, sat_u16, bri_u16, kel_u16, _dim, pwr_u16 = struct.unpack_from("<HHHHHH", data, 36)
                            if mac_hex not in self.lights:
                                self.lights[mac_hex] = {
                                    "ip": addr[0],
                                    "mac": mac_hex,
                                    "target": target,
                                    "label": f"LIFX ({addr[0]})",
                                }
                                changed_cache = True
                            elif self.lights[mac_hex].get("ip") != addr[0]:
                                self.lights[mac_hex]["ip"] = addr[0]
                                changed_cache = True
                            states[mac_hex] = {
                                "ip": addr[0],
                                "mac": mac_hex,
                                "target": target,
                                "hue_deg": (hue_u16 * 360.0) / 65535.0,
                                "sat_pct": (sat_u16 * 100.0) / 65535.0,
                                "bri_pct": (bri_u16 * 100.0) / 65535.0,
                                "kel": int(kel_u16),
                                "power": pwr_u16 > 0,
                            }
                except socket.timeout:
                    continue
        finally:
            sock.close()
        if changed_cache:
            self._save_cached_lights()
        return states

    def enforce_cycle_sync(self) -> bool:
        if not self._enforce_cycle:
            return False
        if self._enforce_until_ts is not None and time.time() > self._enforce_until_ts:
            self._enforce_cycle = False
            self._enforce_until_ts = None
            return False
        target = self.compute_current_target()
        if not target:
            return False
        states = self.query_light_states_sync(timeout=0.55)
        if not states:
            self._online_macs.clear()
            if time.time() - self._last_rediscover_ts >= 9.0:
                self._last_rediscover_ts = time.time()
                self.discover_sync(0.9)
            return False
        fixed_any = False
        ramp_live = bool(
            self._target_mode in ("sunset", "sunrise")
            and self._active_ramp_task is not None
            and not self._active_ramp_task.done()
        )
        for mac, actual in states.items():
            reconnected = mac not in self._online_macs
            if not target["power"]:
                needs_fix = actual["power"]
            elif ramp_live:
                # During an active smooth sunset/sunrise ramp, only intervene if a bulb lost power or just reconnected
                needs_fix = (not actual["power"]) or reconnected
            else:
                hue_diff = min(
                    abs(actual["hue_deg"] - target["hue"]),
                    360.0 - abs(actual["hue_deg"] - target["hue"]),
                )
                needs_fix = (
                    (not actual["power"])
                    or reconnected
                    or abs(actual["bri_pct"] - target["bri"]) > 5.0
                    or abs(actual["sat_pct"] - target["sat"]) > 16.0
                    or (target["sat"] > 45.0 and hue_diff > 18.0)
                )
            if needs_fix:
                light = self.lights.get(mac)
                if light:
                    if not target["power"]:
                        pwr_pl = struct.pack("<HI", 0, 400)
                        self._send_to_light(light, 117, pwr_pl, also_broadcast=reconnected)
                    else:
                        hue_u16 = int((target["hue"] % 360.0) / 360.0 * 65535)
                        sat_u16 = int(max(0.0, min(100.0, target["sat"])) / 100.0 * 65535)
                        bri_u16 = int(max(0.0, min(100.0, target["bri"])) / 100.0 * 65535)
                        kel_u16 = max(1500, min(9000, int(target["kel"])))
                        col_pl = struct.pack("<BHHHHI", 0, hue_u16, sat_u16, bri_u16, kel_u16, 450)
                        pwr_pl = struct.pack("<HI", 65535, 450)
                        self._send_to_light(light, 102, col_pl, also_broadcast=reconnected)
                        self._send_to_light(light, 117, pwr_pl, also_broadcast=reconnected)
                fixed_any = True
                print(
                    f"[LightWatchdog] Re-synced LIFX {mac} ({actual['ip']}) -> "
                    f"power={target['power']} bri={target['bri']:.1f}% {target['kel']}K"
                )
        self._online_macs = set(states.keys())
        return fixed_any

    def start_sunset(
        self,
        duration_min: float = 150,
        start_warmth_k: int = 2600,
        end_zero_blue_red: bool = True,
        start_bri_pct: float = 45.0,
        initial_progress: float = 0.0,
    ):
        self.cancel_ramp()
        p0 = max(0.0, min(0.99, float(initial_progress)))
        rem_min = max(0.5, float(duration_min) * (1.0 - p0))
        total_sec = max(15.0, rem_min * 60.0)
        self.set_cycle_target(
            "sunset",
            {
                "p0": p0,
                "total_sec": total_sec,
                "start_ts": time.time(),
                "start_warmth_k": int(start_warmth_k),
                "end_zero_blue_red": bool(end_zero_blue_red),
                "start_bri": float(start_bri_pct),
            },
            enforce=True,
        )

        async def _runner():
            try:
                await asyncio.get_running_loop().run_in_executor(None, self.discover_sync, 1.2)
            except Exception:
                pass
            steps = max(12, int(total_sec / 15))
            step_sec = total_sec / steps
            step_ms = int(step_sec * 1000)

            # Start at mid-dim 45% natural sunset (or exact mid-ramp level if joining between 8:00 PM and 10:30 PM)
            h0, s0, b0, k0 = self._sunset_hsbk(p0, start_warmth_k, end_zero_blue_red, start_bri_pct)
            self.set_hsbk(h0, s0, b0, k0, duration_ms=1800, also_broadcast=True)
            self.set_power(True, duration_ms=1800, also_broadcast=True)
            await asyncio.sleep(1.9)

            for i in range(1, steps + 1):
                t = p0 + (1.0 - p0) * (i / steps)
                hue, sat, bri, kel = self._sunset_hsbk(t, start_warmth_k, end_zero_blue_red, start_bri_pct)
                self.set_hsbk(hue, sat, bri, kel, duration_ms=step_ms, also_broadcast=True)
                await asyncio.sleep(step_sec)

            # Hold quietly at lowest barely-visible 1.0% pure ~630nm zero-blue sleep red until asleep -> 0% off
            self.set_hsbk(0, 100, 1.0, 1500, duration_ms=1500, also_broadcast=True)
            self.set_cycle_target("hold", {"power": True, "hue": 0.0, "sat": 100.0, "bri": 1.0, "kel": 1500}, enforce=True)

        self._active_ramp_task = asyncio.create_task(_runner())

    def start_sunrise(self, duration_min: float = 20, start_pct: float = 1, max_pct: float = 85, end_warmth_k: int = 5000):
        self.cancel_ramp()
        total_sec = max(15.0, float(duration_min) * 60.0)
        self.set_cycle_target(
            "sunrise",
            {
                "total_sec": total_sec,
                "start_ts": time.time(),
                "start_pct": float(start_pct),
                "max_pct": float(max_pct),
                "end_warmth_k": int(end_warmth_k or 5000),
            },
            enforce=True,
        )

        async def _runner():
            try:
                await asyncio.get_running_loop().run_in_executor(None, self.discover_sync, 1.2)
            except Exception:
                pass
            steps = max(16, int(total_sec / 10))
            step_sec = total_sec / steps
            step_ms = int(step_sec * 1000)

            # Phase 0: Start at barely-perceptible deep pre-dawn twilight violet-crimson BEFORE turning power on
            self.set_hsbk(335.0, 92.0, max(1.0, start_pct), 1500, duration_ms=400, also_broadcast=True)
            await asyncio.sleep(0.45)
            self.set_power(True, duration_ms=2500, also_broadcast=True)

            hue, sat, bri, kel = 38.0, 0.0, float(max_pct), int(end_warmth_k or 5000)
            for i in range(1, steps + 1):
                t = i / steps
                hue, sat, bri, kel = self._sunrise_hsbk(t, float(start_pct), float(max_pct), int(end_warmth_k or 5000))
                self.set_hsbk(hue, sat, bri, kel, duration_ms=step_ms, also_broadcast=True)
                await asyncio.sleep(step_sec)
            self.set_cycle_target(
                "hold",
                {"power": True, "hue": hue, "sat": sat, "bri": bri, "kel": kel},
                enforce=False,
            )

        self._active_ramp_task = asyncio.create_task(_runner())


# =============================================================================
# 1B. ALFOLIVE BLUETOOTH CORNER FLOOR LAMP CONTROLLER (BLEAK MULTI-PROFILE GATT)
# =============================================================================
class CornerBleLampController:
    """
    Direct local Bluetooth LE controller for Alfolive RGB/RGBIC corner floor lamps.
    Auto-detects and speaks all major BLE corner-lamp GATT protocols:
      - BLEDOM / ELK-BLEDOM / MELK / LotusLamp (0xFFF3)
      - Triones / HappyLighting / Magic Lantern / QHM (0xFFD9 / 0xFFE1)
      - BJ_LED / MohuanLED (0xEE01 / 0xFFE1)
      - Zengge / LEDnet / Magic Home BLE (0xFF01 / 0xFFF3)
      - Ailofy / Govee / Ihoment 20-byte XOR frame (00010203-0405-0607-0809-0a0b0c0d2b11)
    """

    KNOWN_NAME_TOKENS = (
        "alfolive", "ailofy", "bledom", "elk-", "melk", "lotus", "triones",
        "happylighting", "magic", "lednet", "bj_led", "mohuan", "qhm-",
        "ks03", "duoco", "melpo", "ihoment", "govee", "sp611", "sp110",
        "banlan", "ledble", "rgbic", "corner",
    )
    KNOWN_SERVICE_TOKENS = ("fff0", "ffd5", "ffe0", "ee00", "ff00", "00010203-0405")
    EXCLUDED_NAME_TOKENS = ("coros", "coospo", "hw807", "hw706", "hw9", "bose", "roku", "surface", "iphone", "macbook", "airpods")

    def __init__(self):
        self.address: Optional[str] = None
        self.name: Optional[str] = None
        self.profile: Optional[str] = None
        self.write_char_uuid: Optional[str] = None
        self.write_without_response: bool = True
        self.connected: bool = False
        self.sync_with_lifx: bool = True
        self.last_candidates: List[Dict[str, str]] = []
        self._client: Any = None
        self._op_lock = asyncio.Lock()
        self._active_ramp_task: Optional[asyncio.Task] = None
        self._pending_hsbk: Optional[tuple] = None
        self._hsbk_drain_task: Optional[asyncio.Task] = None
        self._last_target: Optional[Dict[str, Any]] = None
        self._load_cache()

    def _load_cache(self):
        if CORNER_LAMP_CACHE_FILE.exists():
            try:
                d = json.loads(CORNER_LAMP_CACHE_FILE.read_text("utf-8"))
                self.address = str(d.get("address") or "").strip() or None
                self.name = str(d.get("name") or "").strip() or None
                self.profile = str(d.get("profile") or "").strip() or None
                self.write_char_uuid = str(d.get("writeCharUuid") or "").strip() or None
                self.write_without_response = bool(d.get("writeWithoutResponse", True))
                self.sync_with_lifx = bool(d.get("syncWithLifx", True))
            except Exception:
                pass

    def _save_cache(self):
        try:
            CORNER_LAMP_CACHE_FILE.write_text(
                json.dumps(
                    {
                        "address": self.address,
                        "name": self.name,
                        "profile": self.profile,
                        "writeCharUuid": self.write_char_uuid,
                        "writeWithoutResponse": self.write_without_response,
                        "syncWithLifx": self.sync_with_lifx,
                    },
                    indent=2,
                ),
                "utf-8",
            )
        except Exception:
            pass

    @staticmethod
    def _kelvin_to_rgb(kelvin: int) -> tuple:
        k = max(1500, min(9000, int(kelvin)))
        if k <= 1750:
            # Zero-blue candle ember below 1750K
            u = (k - 1500) / 250.0
            return (255, int(72 + 44 * u), 0)
        temp = k / 100.0
        if temp <= 66.0:
            r = 255.0
            g = 99.4708025861 * math.log(max(1.0, temp)) - 161.1195681661
            b = 0.0 if temp <= 19.0 else (138.5177312231 * math.log(temp - 10.0) - 305.0447927307)
        else:
            r = 329.698727446 * ((temp - 60.0) ** -0.1332047592)
            g = 288.1221695283 * ((temp - 60.0) ** -0.0755148492)
            b = 255.0
        return (
            max(0, min(255, int(round(r)))),
            max(0, min(255, int(round(g)))),
            max(0, min(255, int(round(b)))),
        )

    @classmethod
    def hsbk_to_rgb(cls, hue_deg: float, sat_pct: float, bri_pct: float, kelvin: int = 3500) -> tuple:
        bri = max(0.0, min(100.0, float(bri_pct)))
        if bri <= 0.2:
            return (0, 0, 0)
        sat = max(0.0, min(100.0, float(sat_pct))) / 100.0
        h = (float(hue_deg) % 360.0) / 60.0
        c = 1.0
        x = 1.0 - abs((h % 2.0) - 1.0)
        if h < 1:
            hr, hg, hb = c, x, 0.0
        elif h < 2:
            hr, hg, hb = x, c, 0.0
        elif h < 3:
            hr, hg, hb = 0.0, c, x
        elif h < 4:
            hr, hg, hb = 0.0, x, c
        elif h < 5:
            hr, hg, hb = x, 0.0, c
        else:
            hr, hg, hb = c, 0.0, x

        wr, wg, wb = cls._kelvin_to_rgb(kelvin)
        mix_r = wr * (1.0 - sat) + (hr * 255.0) * sat
        mix_g = wg * (1.0 - sat) + (hg * 255.0) * sat
        mix_b = wb * (1.0 - sat) + (hb * 255.0) * sat

        # Perceptual low-end floor so 1% dark sleep red outputs [4, 0, 0] instead of rounding to 0
        scale = (bri / 100.0) ** 1.35
        if bri <= 2.5:
            scale = max(0.016, scale)
        r = max(0, min(255, int(round(mix_r * scale))))
        g = max(0, min(255, int(round(mix_g * scale))))
        b = max(0, min(255, int(round(mix_b * scale))))
        if r == 0 and g == 0 and b == 0 and bri > 0.2:
            if mix_r >= mix_g and mix_r >= mix_b:
                r = 3
            elif mix_g >= mix_b:
                g = 3
            else:
                b = 3
        return (r, g, b)

    @staticmethod
    def _xor20(prefix: List[int]) -> bytes:
        arr = (prefix + [0] * 19)[:19]
        chk = 0
        for v in arr:
            chk ^= (v & 0xFF)
        arr.append(chk)
        return bytes(arr)

    async def discover(self, explicit_address: str = "", timeout: float = 4.8) -> Dict[str, Any]:
        if BleakScanner is None or BleakClient is None:
            return {"ok": False, "message": "Bluetooth LE library (bleak) is not available on this computer."}
        exp = str(explicit_address or "").strip().lower()
        candidates: List[Dict[str, Any]] = []
        best = None

        async with _get_ble_scan_lock():
            try:
                adv_map = await BleakScanner.discover(timeout=timeout, return_adv=True)
                items = list(adv_map.values())
            except TypeError:
                devs = await BleakScanner.discover(timeout=timeout)
                items = [(d, None) for d in devs]
            except Exception as exc:
                return {"ok": False, "message": f"Bluetooth scan error: {exc}"}

        for dev, adv in items:
            addr = str(getattr(dev, "address", "") or "").strip()
            if not addr:
                continue
            raw_name = (getattr(dev, "name", None) or getattr(adv, "local_name", None) or "").strip()
            low_name = raw_name.lower()
            if any(ex in low_name for ex in self.EXCLUDED_NAME_TOKENS):
                continue
            uuids = [str(u).lower() for u in (getattr(adv, "service_uuids", None) or [])]
            rssi = int(getattr(adv, "rssi", None) or getattr(dev, "rssi", None) or -95)

            name_hit = any(tok in low_name for tok in self.KNOWN_NAME_TOKENS)
            svc_hit = any(any(st in u for st in self.KNOWN_SERVICE_TOKENS) for u in uuids)
            is_explicit = bool(exp and addr.lower() == exp)
            is_cached = bool(self.address and addr.lower() == self.address.lower())

            if is_explicit or is_cached or name_hit or svc_hit or raw_name:
                score = (
                    (1000 if is_explicit else 0)
                    + (600 if is_cached else 0)
                    + (400 if "alfolive" in low_name or "ailofy" in low_name else 0)
                    + (260 if name_hit else 0)
                    + (200 if svc_hit else 0)
                    + max(0, 100 + rssi)
                )
                entry = {
                    "address": addr,
                    "name": raw_name or f"Bluetooth Device ({addr[-5:]})",
                    "matchedLamp": bool(name_hit or svc_hit or is_explicit or is_cached),
                    "score": score,
                    "rssi": rssi,
                }
                candidates.append(entry)
                if entry["matchedLamp"] and (best is None or score > best["score"]):
                    best = entry

        candidates.sort(key=lambda x: x["score"], reverse=True)
        self.last_candidates = [
            {"address": c["address"], "name": c["name"], "matchedLamp": c["matchedLamp"], "rssi": c["rssi"]}
            for c in candidates[:12]
        ]

        if best:
            self.address = best["address"]
            self.name = best["name"]
            conn = await self.ensure_connected()
            self._save_cache()
            return {
                "ok": bool(conn),
                "connected": bool(conn),
                "address": self.address,
                "name": self.name,
                "profile": self.profile,
                "candidates": self.last_candidates,
                "message": (
                    f"Connected to {self.name} ({self.profile or 'BLE RGB'})!"
                    if conn
                    else f"Found {self.name}, but it refused Bluetooth connection (close the Alfolive phone app once so your PC can connect)."
                ),
            }

        return {
            "ok": False,
            "connected": False,
            "candidates": self.last_candidates,
            "message": "No Alfolive lamp matched automatically yet. Close the Alfolive app on your phone so the lamp advertises on Bluetooth, or pick your lamp from the nearby Bluetooth list.",
        }

    def _detect_profile_from_services(self, client: Any):
        low_name = (self.name or "").lower()
        writable_chars: List[tuple] = []
        for svc in getattr(client, "services", []) or []:
            svc_u = str(svc.uuid).lower()
            for ch in getattr(svc, "characteristics", []) or []:
                props = set(getattr(ch, "properties", []) or [])
                if "write" in props or "write-without-response" in props:
                    ch_u = str(ch.uuid).lower()
                    writable_chars.append((svc_u, ch_u, "write-without-response" in props))

        # Priority 1: Ailofy / Govee / Ihoment 20-byte XOR characteristic
        for _su, cu, wnr in writable_chars:
            if "00010203-0405-0607-0809-0a0b0c0d2b11" in cu:
                self.profile = "ailofy_xor20"
                self.write_char_uuid = cu
                self.write_without_response = bool(wnr)
                return

        # Priority 2: BJ_LED / MohuanLED
        if "bj_led" in low_name or "mohuan" in low_name:
            for _su, cu, wnr in writable_chars:
                if "ee01" in cu or "ffe1" in cu or "fff3" in cu:
                    self.profile = "bj_led"
                    self.write_char_uuid = cu
                    self.write_without_response = bool(wnr)
                    return

        # Priority 3: Zengge / LEDnet
        if "lednet" in low_name or "zengge" in low_name:
            for _su, cu, wnr in writable_chars:
                if "ff01" in cu or "fff3" in cu or "ffe1" in cu:
                    self.profile = "zengge"
                    self.write_char_uuid = cu
                    self.write_without_response = bool(wnr)
                    return

        # Priority 4: BLEDOM / ELK-BLEDOM / LotusLamp (0xFFF3)
        for _su, cu, wnr in writable_chars:
            if "0000fff3-" in cu or cu.endswith("fff3"):
                self.profile = "bledom"
                self.write_char_uuid = cu
                self.write_without_response = bool(wnr)
                return

        # Priority 5: Triones / HappyLighting / Magic Lantern (0xFFD9 or 0xFFE1)
        for _su, cu, wnr in writable_chars:
            if "0000ffd9-" in cu or "0000ffe1-" in cu or "0000fff1-" in cu:
                self.profile = "triones"
                self.write_char_uuid = cu
                self.write_without_response = bool(wnr)
                return

        # Fallback: First non-GAP/GATT writable characteristic using dual BLEDOM+Triones frames
        for su, cu, wnr in writable_chars:
            if not su.startswith("00001800-") and not su.startswith("00001801-"):
                self.profile = "universal_dual"
                self.write_char_uuid = cu
                self.write_without_response = bool(wnr)
                return

    async def disconnect_client(self):
        async with self._op_lock:
            if self._client is not None:
                try:
                    await self._client.disconnect()
                except Exception:
                    pass
                self._client = None
            self.connected = False

    async def _ensure_connected_locked(self) -> bool:
        if BleakClient is None or not self.address:
            return False
        if self._client is not None and getattr(self._client, "is_connected", False):
            self.connected = True
            return True
        async with _get_ble_scan_lock():
            if self._client is not None and getattr(self._client, "is_connected", False):
                self.connected = True
                return True
            try:
                client = BleakClient(self.address, timeout=7.5)
                await client.connect()
                if getattr(client, "is_connected", False):
                    self._client = client
                    self.connected = True
                    self._detect_profile_from_services(client)
                    self._save_cache()
                    return True
            except Exception as exc:
                print(f"[CornerLamp] Connect standby ({self.address}): {exc}")
            self.connected = False
            self._client = None
            return False

    async def ensure_connected(self) -> bool:
        async with self._op_lock:
            return await self._ensure_connected_locked()

    async def _write_packets(self, packets: List[bytes]) -> bool:
        async with self._op_lock:
            for attempt in range(2):
                if not await self._ensure_connected_locked() or not self.write_char_uuid:
                    return False
                try:
                    resp_flag = not self.write_without_response
                    for pkt in packets:
                        await self._client.write_gatt_char(self.write_char_uuid, pkt, response=resp_flag)
                        await asyncio.sleep(0.03)
                    return True
                except Exception:
                    try:
                        alt_flag = self.write_without_response
                        for pkt in packets:
                            await self._client.write_gatt_char(self.write_char_uuid, pkt, response=alt_flag)
                            await asyncio.sleep(0.03)
                        self.write_without_response = not alt_flag
                        return True
                    except Exception as exc:
                        print(f"[CornerLamp] Write retry ({attempt + 1}/2): {exc}")
                        self.connected = False
                        try:
                            if self._client is not None:
                                await self._client.disconnect()
                        except Exception:
                            pass
                        self._client = None
            return False

    async def set_power(self, on: bool) -> bool:
        self._last_target = {"power": bool(on)}
        if not self.address:
            return False
        prof = self.profile or "universal_dual"
        pkts: List[bytes] = []
        if prof == "ailofy_xor20":
            pkts.append(self._xor20([0x33, 0x01, 0x01 if on else 0x00]))
        elif prof == "bj_led":
            pkts.append(bytes([0x69, 0x96, 0x02, 0x01, 0x01 if on else 0x00]))
        elif prof == "zengge":
            pkts.append(bytes([0x71, 0x23, 0x0F, 0xA3]) if on else bytes([0x71, 0x24, 0x0F, 0xA4]))
        elif prof == "bledom":
            pkts.append(
                bytes([0x7E, 0x00, 0x04, 0xF0 if on else 0x00, 0x00, 0x01 if on else 0x00, 0xFF, 0x00, 0xEF])
            )
        elif prof == "triones":
            pkts.append(bytes([0xCC, 0x23 if on else 0x24, 0x33]))
        else:
            pkts.append(bytes([0x7E, 0x00, 0x04, 0xF0 if on else 0x00, 0x00, 0x01 if on else 0x00, 0xFF, 0x00, 0xEF]))
            pkts.append(bytes([0xCC, 0x23 if on else 0x24, 0x33]))
        return await self._write_packets(pkts)

    async def set_hsbk(self, hue_deg: float, sat_pct: float, bri_pct: float, kelvin: int = 3500) -> bool:
        if not self.address:
            return False
        if bri_pct <= 0.3:
            return await self.set_power(False)
        r, g, b = self.hsbk_to_rgb(hue_deg, sat_pct, bri_pct, kelvin)
        prof = self.profile or "universal_dual"
        pkts: List[bytes] = []
        if prof == "ailofy_xor20":
            bri255 = max(2, min(255, int(round(bri_pct * 2.55))))
            # Unscaled RGB when sending separate hardware brightness byte
            ur, ug, ub = self.hsbk_to_rgb(hue_deg, sat_pct, 100.0, kelvin)
            pkts.append(self._xor20([0x33, 0x01, 0x01]))
            pkts.append(self._xor20([0x33, 0x04, bri255]))
            pkts.append(self._xor20([0x33, 0x05, 0x02, ur, ug, ub]))
            pkts.append(self._xor20([0x33, 0x05, 0x15, 0x01, ur, ug, ub, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0x7F]))
        elif prof == "bj_led":
            pkts.append(bytes([0x69, 0x96, 0x02, 0x01, 0x01]))
            pkts.append(bytes([0x69, 0x96, 0x05, 0x02, r, g, b]))
        elif prof == "zengge":
            body = [0x31, r, g, b, 0x00, 0x00, 0x0F]
            body.append(sum(body) & 0xFF)
            pkts.append(bytes([0x71, 0x23, 0x0F, 0xA3]))
            pkts.append(bytes(body))
        elif prof == "bledom":
            bri100 = max(1, min(100, int(round(bri_pct))))
            ur, ug, ub = self.hsbk_to_rgb(hue_deg, sat_pct, 100.0, kelvin)
            pkts.append(bytes([0x7E, 0x00, 0x04, 0xF0, 0x00, 0x01, 0xFF, 0x00, 0xEF]))
            pkts.append(bytes([0x7E, 0x00, 0x01, bri100, 0x00, 0x00, 0x00, 0x00, 0xEF]))
            pkts.append(bytes([0x7E, 0x00, 0x05, 0x03, ur, ug, ub, 0x00, 0xEF]))
        elif prof == "triones":
            pkts.append(bytes([0xCC, 0x23, 0x33]))
            pkts.append(bytes([0x56, r, g, b, 0x00, 0xF0, 0xAA]))
        else:
            bri100 = max(1, min(100, int(round(bri_pct))))
            ur, ug, ub = self.hsbk_to_rgb(hue_deg, sat_pct, 100.0, kelvin)
            pkts.append(bytes([0x7E, 0x00, 0x04, 0xF0, 0x00, 0x01, 0xFF, 0x00, 0xEF]))
            pkts.append(bytes([0x7E, 0x00, 0x01, bri100, 0x00, 0x00, 0x00, 0x00, 0xEF]))
            pkts.append(bytes([0x7E, 0x00, 0x05, 0x03, ur, ug, ub, 0x00, 0xEF]))
            pkts.append(bytes([0xCC, 0x23, 0x33]))
            pkts.append(bytes([0x56, r, g, b, 0x00, 0xF0, 0xAA]))
        self._last_target = {"power": True, "hue": hue_deg, "sat": sat_pct, "bri": bri_pct, "kel": kelvin}
        return await self._write_packets(pkts)

    def schedule_hsbk(self, hue_deg: float, sat_pct: float, bri_pct: float, kelvin: int = 3500):
        self._pending_hsbk = (hue_deg, sat_pct, bri_pct, kelvin)
        if self._hsbk_drain_task and not self._hsbk_drain_task.done():
            return

        async def _drain():
            while self._pending_hsbk is not None:
                args = self._pending_hsbk
                self._pending_hsbk = None
                await self.set_hsbk(*args)

        self._hsbk_drain_task = asyncio.create_task(_drain())

    def cancel_ramp(self):
        if self._active_ramp_task and not self._active_ramp_task.done():
            self._active_ramp_task.cancel()
        self._active_ramp_task = None

    def start_sunset(
        self,
        lifx_ref: LifxLanController,
        duration_min: float = 120,
        start_warmth_k: int = 2600,
        end_zero_blue_red: bool = True,
        start_bri_pct: float = 45.0,
        initial_progress: float = 0.0,
    ):
        self.cancel_ramp()
        if not self.address or not self.sync_with_lifx:
            return

        async def _runner():
            p0 = max(0.0, min(0.99, float(initial_progress)))
            rem_min = max(0.5, float(duration_min) * (1.0 - p0))
            total_sec = max(15.0, rem_min * 60.0)
            steps = max(12, int(total_sec / 20))
            step_sec = total_sec / steps
            h0, s0, b0, k0 = lifx_ref._sunset_hsbk(p0, start_warmth_k, end_zero_blue_red, start_bri_pct)
            await self.set_hsbk(h0, s0, b0, k0)
            for i in range(1, steps + 1):
                await asyncio.sleep(step_sec)
                t = p0 + (1.0 - p0) * (i / steps)
                hue, sat, bri, kel = lifx_ref._sunset_hsbk(t, start_warmth_k, end_zero_blue_red, start_bri_pct)
                await self.set_hsbk(hue, sat, bri, kel)
            await self.set_hsbk(0.0, 100.0, 1.0, 1500)

        self._active_ramp_task = asyncio.create_task(_runner())

    def start_sunrise(self, duration_min: float = 20, start_pct: float = 1, max_pct: float = 85, end_warmth_k: int = 5000):
        self.cancel_ramp()
        if not self.address or not self.sync_with_lifx:
            return

        async def _runner():
            total_sec = max(15.0, float(duration_min) * 60.0)
            steps = max(16, int(total_sec / 12))
            step_sec = total_sec / steps
            await self.set_hsbk(335.0, 92.0, max(1.0, start_pct), 1500)
            for i in range(1, steps + 1):
                await asyncio.sleep(step_sec)
                t = i / steps
                bri = start_pct + (max_pct - start_pct) * (t ** 2.3)
                if t < 0.22:
                    u = t / 0.22
                    hue, sat, kel = (335.0 + 28.0 * u) % 360.0, 92.0 + 6.0 * u, 1500
                elif t < 0.55:
                    u = (t - 0.22) / 0.33
                    hue, sat, kel = 4.0 + 24.0 * u, 96.0 - 34.0 * u, int(1600 + 1100 * u)
                elif t < 0.82:
                    u = (t - 0.55) / 0.27
                    hue, sat, kel = 28.0 + 10.0 * u, 62.0 - 44.0 * u, int(2700 + 1300 * u)
                else:
                    u = (t - 0.82) / 0.18
                    target_k = max(4200, min(6500, int(end_warmth_k or 5000)))
                    hue, sat, kel = 38.0, max(0.0, 18.0 * (1.0 - u)), int(4000 + (target_k - 4000) * u)
                await self.set_hsbk(hue, sat, bri, kel)

        self._active_ramp_task = asyncio.create_task(_runner())


# =============================================================================
# 2. BESTCON RM4C MINI WIRELESS IR PUCK (ZERO BROADLINK PHONE APP)
# =============================================================================
class BestConPuckController:
    """Supports 1 or 2 BestCon RM4C Mini pucks on home Wi-Fi (Bedroom + optional Downstairs Puck)."""

    def __init__(self):
        self.device = None
        self.ip: Optional[str] = None
        self.pucks: Dict[str, Any] = {}  # ip -> broadlink device
        self.downstairs_ip: Optional[str] = None
        self.cat_puck_ip: Optional[str] = None
        self.codes: Dict[str, Dict[str, Any]] = {}
        self._load_local_codes()

    def _load_local_codes(self):
        if IR_STORE_FILE.exists():
            try:
                self.codes = json.loads(IR_STORE_FILE.read_text("utf-8"))
            except Exception:
                self.codes = {}

    def _save_local_codes(self):
        try:
            IR_STORE_FILE.write_text(json.dumps(self.codes, indent=2), "utf-8")
        except Exception:
            pass

    def discover_sync(self, timeout: int = 4) -> Optional[Dict[str, Any]]:
        if broadlink is None:
            return None
        try:
            lan_ip = _get_local_lan_ip()
            try:
                devices = (
                    broadlink.discover(timeout=timeout, local_ip_address=lan_ip)
                    if lan_ip
                    else broadlink.discover(timeout=timeout)
                )
            except TypeError:
                devices = broadlink.discover(timeout=timeout)

            found_ips: List[str] = []
            fresh_pucks: Dict[str, Any] = {}
            for d in devices or []:
                if hasattr(d, "enter_learning") and hasattr(d, "send_data"):
                    try:
                        d.auth()
                    except Exception:
                        continue
                    ip = d.host[0]
                    fresh_pucks[ip] = d
                    if ip not in found_ips:
                        found_ips.append(ip)

            # Fallback: try fast direct unicast hello() on previously cached puck IPs
            if not found_ips and PUCK_IPS_FILE.exists() and hasattr(broadlink, "hello"):
                try:
                    cached = json.loads(PUCK_IPS_FILE.read_text("utf-8"))
                    for cip in cached if isinstance(cached, list) else []:
                        try:
                            d = broadlink.hello(cip, timeout=2)
                            if d and hasattr(d, "send_data"):
                                d.auth()
                                fresh_pucks[cip] = d
                                found_ips.append(cip)
                        except Exception:
                            continue
                except Exception:
                    pass

            if found_ips:
                self.pucks = fresh_pucks
                try:
                    PUCK_IPS_FILE.write_text(json.dumps(found_ips), "utf-8")
                except Exception:
                    pass
                if not self.ip or self.ip not in self.pucks:
                    self.ip = found_ips[0]
                self.device = self.pucks[self.ip]
                # Automatically assign 2nd / 3rd detected pucks (Downstairs + Cat Room Puck!)
                other_ips = [x for x in found_ips if x != self.ip]
                if other_ips and (not self.downstairs_ip or self.downstairs_ip not in self.pucks):
                    self.downstairs_ip = other_ips[0]
                rem_ips = [x for x in other_ips if x != self.downstairs_ip]
                if rem_ips and (not self.cat_puck_ip or self.cat_puck_ip not in self.pucks):
                    self.cat_puck_ip = rem_ips[0]
                elif other_ips and not self.cat_puck_ip:
                    self.cat_puck_ip = other_ips[-1]
                return {
                    "ip": self.ip,
                    "downstairsIp": self.downstairs_ip,
                    "catPuckIp": self.cat_puck_ip,
                    "allPucks": found_ips,
                    "model": str(getattr(self.device, "model", "BestCon RM4C Mini")),
                }
        except Exception as exc:
            print(f"[Puck] Discovery note: {exc}")
        return None

    def _pick_device_for_slot(self, slot_key: str, device_group: str = "", explicit_ip: str = ""):
        exp = str(explicit_ip or "").strip()
        if exp and exp in self.pucks:
            return self.pucks[exp]
        is_cat = slot_key.startswith("cat_") or device_group == "cat"
        if is_cat:
            if self.cat_puck_ip and self.cat_puck_ip in self.pucks:
                return self.pucks[self.cat_puck_ip]
            return None
        is_downstairs = slot_key.startswith("downstairs_") or device_group == "downstairs"
        if is_downstairs:
            if self.downstairs_ip and self.downstairs_ip in self.pucks:
                return self.pucks[self.downstairs_ip]
            return None
        return self.device

    def setup_wifi_sync(self, ssid: str, password: str, security_mode: int = 3) -> Dict[str, Any]:
        if broadlink is None:
            return {"ok": False, "message": "Install python-broadlink first (run Install_Windows.bat)."}
        try:
            broadlink.setup(ssid, password, security_mode)
            return {"ok": True, "message": "Wi-Fi credentials sent to your BestCon puck!"}
        except Exception as exc:
            return {"ok": False, "message": f"Wi-Fi setup failed: {exc}"}

    def learn_button_sync(self, slot_key: str, label: str, device_group: str, timeout_sec: int = 15) -> Dict[str, Any]:
        if not self.device:
            self.discover_sync(3)
        target_dev = self._pick_device_for_slot(slot_key, device_group)
        if not target_dev:
            return {"ok": False, "message": "BestCon puck not found on Wi-Fi yet. Run Find Puck first."}

        try:
            target_dev.enter_learning()
            deadline = time.time() + timeout_sec
            while time.time() < deadline:
                time.sleep(0.35)
                try:
                    packet = target_dev.check_data()
                    if packet:
                        b64 = base64.b64encode(packet).decode("ascii")
                        self.codes[slot_key] = {
                            "slotKey": slot_key,
                            "label": label,
                            "deviceGroup": device_group,
                            "codeB64": b64,
                        }
                        self._save_local_codes()
                        return {"ok": True, "slotKey": slot_key, "codeB64": b64}
                except Exception:
                    continue
            return {"ok": False, "message": "Timed out waiting for remote button press — try again closer to the puck."}
        except Exception as exc:
            return {"ok": False, "message": f"Learning error: {exc}"}

    def send_slot_sync(self, slot_key: str) -> Dict[str, Any]:
        entry = self.codes.get(slot_key)
        if (not entry or not entry.get("codeB64")) and slot_key in ("fireplace_heat_on", "fireplace_heat_off"):
            mirror_key = "fireplace_heat_off" if slot_key == "fireplace_heat_on" else "fireplace_heat_on"
            entry = self.codes.get(mirror_key)
        if not entry or not entry.get("codeB64"):
            return {"ok": False, "message": f"Button '{slot_key}' has not been learned yet."}
        if not self.device:
            self.discover_sync(3)
        target_dev = self._pick_device_for_slot(slot_key, entry.get("deviceGroup", ""))
        if not target_dev:
            return {"ok": False, "message": "BestCon puck not found on Wi-Fi."}
        try:
            raw = base64.b64decode(entry["codeB64"])
            target_dev.send_data(raw)
            return {"ok": True, "slotKey": slot_key}
        except Exception as exc:
            # Router DHCP IP swap recovery: clear stale puck handles, rediscover once, and retry cleanly
            try:
                self.device = None
                self.ip = None
                self.pucks = {}
                self.discover_sync(3)
                retry_dev = self._pick_device_for_slot(slot_key, entry.get("deviceGroup", ""))
                if retry_dev:
                    retry_dev.send_data(base64.b64decode(entry["codeB64"]))
                    return {"ok": True, "slotKey": slot_key, "recoveredIp": self.ip}
            except Exception as retry_exc:
                return {"ok": False, "message": f"Send error after puck rediscovery: {retry_exc}"}
            return {"ok": False, "message": f"Send error: {exc}"}


# =============================================================================
# 2B. TP-LINK KASA WI-FI SMART PLUG CONTROLLER (CAT HEATED BED IN ANY ROOM!)
# =============================================================================
class KasaSmartPlugController:
    """Local Wi-Fi control for TP-Link Kasa EP10 / HS103 smart plugs (zero cloud fees)."""

    def __init__(self):
        self.plugs: Dict[str, Dict[str, Any]] = {}  # ip -> {ip, alias, is_on}
        self.cat_plug_ip: Optional[str] = None

    async def discover(self) -> List[Dict[str, Any]]:
        if KasaDiscover is None:
            return []
        try:
            found = await KasaDiscover.discover(timeout=3)
            out = []
            for ip, dev in found.items():
                try:
                    await dev.update()
                    alias = getattr(dev, "alias", f"Kasa Plug ({ip})")
                    is_on = bool(getattr(dev, "is_on", False))
                    self.plugs[ip] = {"ip": ip, "alias": alias, "isOn": is_on}
                    out.append(self.plugs[ip])
                    if not self.cat_plug_ip or "cat" in alias.lower() or "kitty" in alias.lower() or "pet" in alias.lower():
                        self.cat_plug_ip = ip
                except Exception:
                    continue
            return out
        except Exception as exc:
            print(f"[Kasa] Discovery note: {exc}")
            return []

    async def set_cat_pad(self, turn_on: bool, explicit_ip: str = "") -> Dict[str, Any]:
        if KasaSmartPlug is None:
            return {"ok": False, "message": "Install python-kasa (re-run Install_Windows.bat) to control Kasa plugs."}
        target_ip = explicit_ip.strip() or self.cat_plug_ip
        if not target_ip:
            await self.discover()
            target_ip = self.cat_plug_ip
        if not target_ip:
            return {"ok": False, "message": "No Kasa smart plug found on home Wi-Fi yet. Plug it in and tap Find Smart Plugs."}
        try:
            plug = KasaSmartPlug(target_ip)
            await plug.update()
            if turn_on:
                await plug.turn_on()
            else:
                await plug.turn_off()
            await plug.update()
            self.cat_plug_ip = target_ip
            self.plugs[target_ip] = {"ip": target_ip, "alias": getattr(plug, "alias", "Cat Bed Plug"), "isOn": bool(plug.is_on)}
            return {"ok": True, "ip": target_ip, "isOn": bool(plug.is_on)}
        except Exception as exc:
            return {"ok": False, "message": f"Kasa plug error: {exc}"}


# =============================================================================
# 2C. ROKU TV LOCAL WI-FI CONTROL (ECP PORT 8060 + BESTCON IR BACKUP)
# =============================================================================
class RokuTvController:
    """Controls a Roku TV over home Wi-Fi (no cloud) with BestCon IR backup."""

    ALLOWED_ECP_KEYS = {
        "Info", "Up", "Down", "Left", "Right", "Select", "Back", "Home",
        "PowerOn", "PowerOff", "Power", "VolumeUp", "VolumeDown", "VolumeMute",
    }
    IR_KEY_MAP = {
        "Info": "tv_options_star",
        "Up": "tv_up",
        "Down": "tv_down",
        "Left": "tv_left",
        "Right": "tv_right",
        "Select": "tv_ok",
        "Back": "tv_back",
        "Power": "tv_power",
        "PowerOn": "tv_power",
        "PowerOff": "tv_power",
    }

    def __init__(self):
        self.ip: Optional[str] = None
        self.name: Optional[str] = None
        self.last_power_mode: Optional[str] = None
        self._load_cache()

    def _load_cache(self):
        if ROKU_CACHE_FILE.exists():
            try:
                d = json.loads(ROKU_CACHE_FILE.read_text("utf-8"))
                self.ip = str(d.get("ip") or "").strip() or None
                self.name = str(d.get("name") or "").strip() or None
            except Exception:
                pass

    def _save_cache(self):
        try:
            ROKU_CACHE_FILE.write_text(json.dumps({"ip": self.ip, "name": self.name}, indent=2), "utf-8")
        except Exception:
            pass

    def discover_sync(self, timeout: float = 2.5) -> List[str]:
        """Auto-find Roku TVs on home Wi-Fi via standard SSDP discovery."""
        msg = (
            "M-SEARCH * HTTP/1.1\r\n"
            "Host: 239.255.255.250:1900\r\n"
            'Man: "ssdp:discover"\r\n'
            "ST: roku:ecp\r\n"
            "MX: 2\r\n\r\n"
        ).encode("utf-8")
        found: List[str] = []
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(0.4)
        try:
            lan = _get_local_lan_ip()
            if lan:
                try:
                    sock.bind((lan, 0))
                except Exception:
                    pass
            sock.sendto(msg, ("239.255.255.250", 1900))
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    data, addr = sock.recvfrom(2048)
                    text = data.decode("utf-8", errors="ignore")
                    m = re.search(r"LOCATION:\s*http://([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):8060", text, re.I)
                    ip = m.group(1) if m else addr[0]
                    if ip and ip not in found:
                        found.append(ip)
                except socket.timeout:
                    continue
        except Exception as exc:
            print(f"[Roku] Discovery note: {exc}")
        finally:
            sock.close()

        if found and (not self.ip or self.ip not in found):
            self.ip = found[0]
            self._save_cache()
        return found

    async def get_device_info(self, explicit_ip: str = "") -> Dict[str, Any]:
        ip = explicit_ip.strip() or self.ip
        if not ip:
            return {"ok": False, "message": "No Roku TV IP found yet."}
        try:
            timeout = ClientTimeout(total=4)
            async with ClientSession(timeout=timeout) as sess:
                async with sess.get(f"http://{ip}:8060/query/device-info") as r:
                    if r.status != 200:
                        return {"ok": False, "ip": ip, "message": f"Roku TV replied HTTP {r.status}"}
                    xml_text = await r.text()
            root = ET.fromstring(xml_text)
            name = (
                root.findtext("user-device-name")
                or root.findtext("friendly-device-name")
                or root.findtext("model-name")
                or f"Roku TV ({ip})"
            )
            power_mode = (root.findtext("power-mode") or "").strip()
            self.ip = ip
            self.name = name
            self.last_power_mode = power_mode or "Unknown"
            self._save_cache()
            is_on = power_mode.lower() == "poweron"
            return {"ok": True, "ip": ip, "name": name, "powerMode": self.last_power_mode, "isOn": is_on}
        except Exception as exc:
            return {"ok": False, "ip": ip, "message": f"Could not reach Roku TV at {ip}: {exc}"}

    async def _send_ecp_key(self, ip: str, key: str) -> bool:
        if key not in self.ALLOWED_ECP_KEYS:
            return False
        try:
            timeout = ClientTimeout(total=3)
            async with ClientSession(timeout=timeout) as sess:
                async with sess.post(f"http://{ip}:8060/keypress/{key}") as r:
                    return r.status in (200, 204)
        except Exception:
            return False

    async def _run_macro(
        self,
        ip: Optional[str],
        macro_str: str,
        delay_ms: int = 600,
        ir_puck: Optional[BestConPuckController] = None,
        loop=None,
    ) -> Dict[str, Any]:
        steps = [s.strip() for s in str(macro_str or "").split(",") if s.strip()]
        if not steps:
            return {"ok": False, "message": "No Roku picture menu steps configured."}
        delay_sec = max(0.2, min(2.5, delay_ms / 1000.0))
        sent = 0
        for step in steps:
            low = step.lower()
            if low.startswith("wait"):
                sec = float(re.sub(r"[^0-9.]", "", low) or "1")
                await asyncio.sleep(max(0.3, min(10.0, sec)))
                continue
            # Match allowed Roku key case-insensitively
            canonical = next((k for k in self.ALLOWED_ECP_KEYS if k.lower() == low), None)
            if not canonical:
                continue
            ok = False
            if ip:
                ok = await self._send_ecp_key(ip, canonical)
            elif ir_puck and loop:
                slot = self.IR_KEY_MAP.get(canonical)
                if slot and slot in ir_puck.codes:
                    res = await loop.run_in_executor(None, ir_puck.send_slot_sync, slot)
                    ok = bool(res.get("ok"))
            if ok:
                sent += 1
            await asyncio.sleep(delay_sec)
        return {"ok": sent > 0, "stepsSent": sent, "mode": "wifi" if ip else "ir"}

    async def _resolve_ip(self, explicit_ip: str, loop) -> Optional[str]:
        ip = explicit_ip.strip() or self.ip
        if not ip and loop:
            found = await loop.run_in_executor(None, self.discover_sync, 2.0)
            if found:
                ip = found[0]
        return ip

    async def _is_on_home_screen(self, ip: str) -> bool:
        try:
            timeout = ClientTimeout(total=3)
            async with ClientSession(timeout=timeout) as sess:
                async with sess.get(f"http://{ip}:8060/query/active-app") as r:
                    if r.status != 200:
                        return False
                    xml_text = await r.text()
            root = ET.fromstring(xml_text)
            app_el = root.find("app")
            if app_el is None:
                return False
            app_id = (app_el.attrib.get("id") or "").strip().lower()
            app_name = (app_el.text or "").strip().lower()
            return app_id == "roku" or app_name in ("roku", "home", "roku home")
        except Exception:
            return False

    async def set_night_mode(
        self,
        explicit_ip: str = "",
        macro_str: str = VERIFIED_ROKU_NIGHT_MACRO,
        delay_ms: int = 650,
        ir_puck: Optional[BestConPuckController] = None,
        loop=None,
        force: bool = False,
    ) -> Dict[str, Any]:
        ip = await self._resolve_ip(explicit_ip, loop)
        if ip:
            info = await self.get_device_info(ip)
            if info.get("ok") and not force and info.get("powerMode") and not info.get("isOn"):
                return {"ok": True, "skipped": True, "message": f"{info.get('name', 'Roku TV')} is currently off - skipped night picture mode."}
            if await self._is_on_home_screen(ip):
                return {"ok": True, "skipped": True, "message": "Roku TV is on Home Screen (no video playing) - skipped * picture menu."}
            res = await self._run_macro(ip, macro_str, delay_ms, ir_puck, loop)
            return {**res, "ip": ip, "name": self.name}
        if ir_puck and "tv_options_star" in ir_puck.codes:
            return await self._run_macro(None, macro_str, delay_ms, ir_puck, loop)
        return {"ok": False, "message": "Roku TV not found on home Wi-Fi yet. Enable 'Control by mobile apps' on your Roku TV and tap Find Roku TV."}

    async def power_off(
        self,
        explicit_ip: str = "",
        ir_puck: Optional[BestConPuckController] = None,
        loop=None,
        used_night_mode: bool = False,
        allow_ir_toggle: bool = False,
    ) -> Dict[str, Any]:
        ip = await self._resolve_ip(explicit_ip, loop)
        if ip:
            info = await self.get_device_info(ip)
            if info.get("ok") and info.get("powerMode") and not info.get("isOn"):
                return {"ok": True, "alreadyOff": True, "message": f"{info.get('name', 'Roku TV')} is already off."}
            ok = await self._send_ecp_key(ip, "PowerOff")
            self.last_power_mode = "DisplayOff" if ok else self.last_power_mode
            return {"ok": ok, "ip": ip, "mode": "wifi"}
        if allow_ir_toggle and ir_puck and loop and used_night_mode and "tv_power" in ir_puck.codes:
            return await loop.run_in_executor(None, ir_puck.send_slot_sync, "tv_power")
        return {"ok": False, "message": "Roku TV not connected over Wi-Fi right now."}

    async def morning_restore_normal(
        self,
        explicit_ip: str = "",
        macro_str: str = VERIFIED_ROKU_NORMAL_MACRO,
        delay_ms: int = 650,
        wake_wait_sec: float = 6.0,
        ir_puck: Optional[BestConPuckController] = None,
        loop=None,
    ) -> Dict[str, Any]:
        ip = await self._resolve_ip(explicit_ip, loop)
        if ip:
            info = await self.get_device_info(ip)
            if not info.get("ok"):
                return info
            was_on = bool(info.get("isOn"))
            if not was_on:
                await self._send_ecp_key(ip, "PowerOn")
                await asyncio.sleep(max(3.0, min(12.0, wake_wait_sec)))
            if await self._is_on_home_screen(ip):
                if not was_on:
                    await self._send_ecp_key(ip, "PowerOff")
                    self.last_power_mode = "DisplayOff"
                return {"ok": True, "ip": ip, "mode": "wifi", "skippedHomeScreen": True, "restoredAndTurnedOff": not was_on}
            macro_res = await self._run_macro(ip, macro_str, delay_ms, ir_puck, loop)
            await asyncio.sleep(1.5)
            if not was_on:
                await self._send_ecp_key(ip, "PowerOff")
                self.last_power_mode = "DisplayOff"
            return {"ok": macro_res.get("ok", True), "ip": ip, "mode": "wifi", "restoredAndTurnedOff": not was_on}
        if ir_puck and loop and "tv_power" in ir_puck.codes and "tv_options_star" in ir_puck.codes:
            await loop.run_in_executor(None, ir_puck.send_slot_sync, "tv_power")
            await asyncio.sleep(max(3.0, min(12.0, wake_wait_sec)))
            macro_res = await self._run_macro(None, macro_str, delay_ms, ir_puck, loop)
            await asyncio.sleep(1.5)
            await loop.run_in_executor(None, ir_puck.send_slot_sync, "tv_power")
            return {"ok": macro_res.get("ok", True), "mode": "ir", "restoredAndTurnedOff": True}
        return {"ok": False, "message": "Roku TV not found on Wi-Fi yet. Tap Find Roku TV in Bedroom Hub."}


# =============================================================================
# 2D. MORNING PANDORA AUTO-PLAY ON BLUETOOTH BOSE SPEAKER
# =============================================================================
class PandoraMorningLauncher:
    """Opens your saved Pandora station in your logged-in browser so it plays straight to your Bose speaker."""

    def __init__(self):
        self.last_url: Optional[str] = None
        self.last_launched_at: Optional[float] = None
        self.active: bool = False

    def normalize_url(self, raw_url: str) -> Optional[str]:
        url = str(raw_url or "").strip()
        if not url:
            return "https://www.pandora.com"
        if not url.startswith(("http://", "https://")):
            url = "https://" + url
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme in ("http", "https") and (host == "pandora.com" or host.endswith(".pandora.com")):
            return url.replace("http://", "https://", 1)
        return None

    def play_station(self, raw_url: str = "") -> Dict[str, Any]:
        safe_url = self.normalize_url(raw_url)
        if not safe_url:
            return {"ok": False, "message": "Please paste a valid pandora.com station link (e.g. https://www.pandora.com/station/play/...)."}
        try:
            opened = webbrowser.open(safe_url, new=2)
            self.last_url = safe_url
            self.last_launched_at = time.time()
            self.active = True
            return {"ok": bool(opened), "url": safe_url}
        except Exception as exc:
            return {"ok": False, "message": f"Could not open Pandora in your browser: {exc}"}


# =============================================================================
# 2E. PC SPEAKER VOLUME & MEDIA PLAYBACK REMOTE (CONTROLLABLE FROM MOBILE!)
# =============================================================================
class PcAudioMediaController:
    """Controls the bedside Windows PC (Surface Pro) or Mac master speaker volume and media keys."""

    WIN_VK = {
        "mute": 0xAD,
        "vol_down": 0xAE,
        "vol_up": 0xAF,
        "next": 0xB0,
        "prev": 0xB1,
        "stop": 0xB2,
        "play_pause": 0xB3,
    }

    def __init__(self):
        self.volume_pct: int = 55
        self.muted: bool = False
        self._lock = threading.Lock()

    def _win_press_vk(self, vk_code: int, times: int = 1):
        import ctypes
        user32 = ctypes.windll.user32
        for _ in range(max(1, times)):
            user32.keybd_event(vk_code, 0, 0, 0)
            user32.keybd_event(vk_code, 0, 2, 0)
            time.sleep(0.025)

    def _win_ps_volume(self, set_pct: Optional[int] = None, set_mute: Optional[bool] = None) -> Optional[Dict[str, Any]]:
        """Exact Windows Core Audio IAudioEndpointVolume via built-in PowerShell (zero extra installs, zero OSD dings)."""
        action_lines = []
        if set_pct is not None:
            scalar = max(0.0, min(1.0, float(set_pct) / 100.0))
            action_lines.append(f"[AudioCtrl]::SetVol([float]{scalar:.4f})")
            action_lines.append("[AudioCtrl]::SetMute($false)")
        if set_mute is not None:
            action_lines.append(f"[AudioCtrl]::SetMute(${'true' if set_mute else 'false'})")
        ps_script = r"""
$code = @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int GetChannelCount(out int pnChannelCount);
    [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
    [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
    [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
    [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, IntPtr pguidEventContext);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, IntPtr pguidEventContext);
    [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr pguidEventContext);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { [PreserveSig] int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev); }
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { [PreserveSig] int NotImpl1(); [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject {}
public class AudioCtrl {
    static IAudioEndpointVolume GetAev(int role) {
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
        IMMDevice dev;
        if (enumerator.GetDefaultAudioEndpoint(0, role, out dev) != 0 || dev == null) return null;
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        IAudioEndpointVolume aev;
        if (dev.Activate(ref iid, 23, IntPtr.Zero, out aev) != 0 || aev == null) return null;
        return aev;
    }
    public static float GetVol() {
        var aev = GetAev(1) ?? GetAev(0);
        if (aev == null) return -1.0f;
        float v = 0.0f;
        aev.GetMasterVolumeLevelScalar(out v);
        return v;
    }
    public static void SetVol(float v) {
        for (int role = 0; role <= 2; role++) {
            var aev = GetAev(role);
            if (aev != null) aev.SetMasterVolumeLevelScalar(v, IntPtr.Zero);
        }
    }
    public static bool GetMute() {
        var aev = GetAev(1) ?? GetAev(0);
        if (aev == null) return false;
        bool m = false;
        aev.GetMute(out m);
        return m;
    }
    public static void SetMute(bool m) {
        for (int role = 0; role <= 2; role++) {
            var aev = GetAev(role);
            if (aev != null) aev.SetMute(m, IntPtr.Zero);
        }
    }
}
"@
Add-Type -TypeDefinition $code -Language CSharp -ErrorAction Stop
""" + "\n".join(action_lines) + "\n" + r'$v = [AudioCtrl]::GetVol(); if ($v -ge 0) { Write-Output ("VOL=" + [math]::Round($v * 100) + ";MUTE=" + [AudioCtrl]::GetMute()) }'
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True, text=True, timeout=6,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0:
                print(f"[AudioCtrl] PowerShell exit {proc.returncode}: {(proc.stderr or '').strip()}")
            out = (proc.stdout or "").strip()
            m_v = re.search(r"VOL=(\d+)", out)
            m_m = re.search(r"MUTE=(True|False)", out, re.I)
            if m_v:
                self.volume_pct = max(0, min(100, int(m_v.group(1))))
            if m_m:
                self.muted = m_m.group(1).lower() == "true"
            if m_v:
                return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}
        except Exception:
            pass
        return None

    def get_volume_sync(self) -> Dict[str, Any]:
        if sys.platform == "darwin":
            try:
                out = subprocess.check_output(
                    ["osascript", "-e", "output volume of (get volume settings) & \",\" & output muted of (get volume settings)"],
                    text=True, timeout=3,
                ).strip()
                parts = [p.strip() for p in out.split(",")]
                if parts and parts[0].isdigit():
                    self.volume_pct = int(parts[0])
                if len(parts) > 1:
                    self.muted = parts[1].lower() == "true"
                return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}
            except Exception:
                pass
        elif sys.platform.startswith("win"):
            res = self._win_ps_volume()
            if res:
                return res
        return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}

    def set_volume_sync(self, pct: int, allow_vk_fallback: bool = True) -> Dict[str, Any]:
        with self._lock:
            target = max(0, min(100, int(pct)))
            if sys.platform == "darwin":
                try:
                    subprocess.run(["osascript", "-e", f"set volume output volume {target}"], check=False, timeout=3)
                    subprocess.run(["osascript", "-e", "set volume output muted false"], check=False, timeout=3)
                    self.volume_pct = target
                    self.muted = False
                    return {"ok": True, "volumePct": self.volume_pct, "muted": False}
                except Exception as exc:
                    return {"ok": False, "message": str(exc)}
            if sys.platform.startswith("win"):
                res = self._win_ps_volume(set_pct=target)
                if res:
                    return res
                if not allow_vk_fallback:
                    return {"ok": False, "message": "Skipped keyboard volume fallback while Windows Quiet Mode is active."}
                # Clean fallback via Windows system volume keys (each tap = 2%)
                try:
                    self._win_press_vk(self.WIN_VK["vol_down"], 50)
                    steps = int(round(target / 2.0))
                    if steps > 0:
                        self._win_press_vk(self.WIN_VK["vol_up"], steps)
                    self.volume_pct = target
                    self.muted = False
                    return {"ok": True, "volumePct": self.volume_pct, "muted": False}
                except Exception as exc:
                    return {"ok": False, "message": str(exc)}
            self.volume_pct = target
            return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}

    def step_volume_sync(self, delta: int, allow_vk_fallback: bool = True) -> Dict[str, Any]:
        self.get_volume_sync()
        return self.set_volume_sync(self.volume_pct + int(delta), allow_vk_fallback=allow_vk_fallback)

    def toggle_mute_sync(self, allow_vk_fallback: bool = True) -> Dict[str, Any]:
        self.get_volume_sync()
        with self._lock:
            next_mute = not self.muted
            if sys.platform == "darwin":
                try:
                    subprocess.run(["osascript", "-e", f"set volume output muted {'true' if next_mute else 'false'}"], check=False, timeout=3)
                    self.muted = next_mute
                    return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}
                except Exception as exc:
                    return {"ok": False, "message": str(exc)}
            if sys.platform.startswith("win"):
                res = self._win_ps_volume(set_mute=next_mute)
                if res:
                    return res
                if not allow_vk_fallback:
                    return {"ok": False, "message": "Skipped keyboard mute fallback while Windows Quiet Mode is active."}
                try:
                    self._win_press_vk(self.WIN_VK["mute"], 1)
                    self.muted = next_mute
                    return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}
                except Exception as exc:
                    return {"ok": False, "message": str(exc)}
            self.muted = next_mute
            return {"ok": True, "volumePct": self.volume_pct, "muted": self.muted}

    def media_command_sync(self, action: str) -> Dict[str, Any]:
        if sys.platform.startswith("win"):
            vk = self.WIN_VK.get(action)
            if not vk:
                return {"ok": False, "message": f"Unsupported media action: {action}"}
            try:
                self._win_press_vk(vk, 1)
                return {"ok": True, "action": action}
            except Exception as exc:
                return {"ok": False, "message": str(exc)}
        if sys.platform == "darwin":
            # Best-effort Chrome/Safari Pandora tab spacebar/next or Apple Music control
            try:
                if action == "stop":
                    subprocess.run(["osascript", "-e", "set volume output muted true"], check=False, timeout=3)
                    self.muted = True
                elif action in ("play_pause", "next"):
                    js_cmd = (
                        "document.querySelector('[data-qa=\"play_button\"],[data-qa=\"pause_button\"],.PlayButton')?.click()"
                        if action == "play_pause"
                        else "document.querySelector('[data-qa=\"skip_button\"],.SkipButton')?.click()"
                    )
                    apple = (
                        'tell application "Google Chrome"\n'
                        '  repeat with w in windows\n'
                        '    repeat with t in tabs of w\n'
                        '      if URL of t contains "pandora.com" then\n'
                        f'        execute t javascript "{js_cmd}"\n'
                        '      end if\n'
                        '    end repeat\n'
                        '  end repeat\n'
                        'end tell'
                    )
                    subprocess.run(["osascript", "-e", apple], check=False, timeout=4)
                return {"ok": True, "action": action}
            except Exception as exc:
                return {"ok": False, "message": str(exc)}
        return {"ok": True, "action": action}

    def set_windows_quiet_mode_sync(self, quiet: bool) -> Dict[str, Any]:
        """Blocks ALL Windows notification sounds & System Sounds dings in Windows Volume Mixer while leaving Edge/Solace sleep audio untouched."""
        if not sys.platform.startswith("win"):
            return {"ok": True, "quiet": quiet, "platform": sys.platform}
        flag = "$true" if quiet else "$false"
        reg_val = "0" if quiet else "1"
        ps_script = rf"""
try {{
    $regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings"
    if (-not (Test-Path $regPath)) {{ New-Item -Path $regPath -Force | Out-Null }}
    Set-ItemProperty -Path $regPath -Name "NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND" -Type DWord -Value {reg_val} -Force -ErrorAction SilentlyContinue
    Set-ItemProperty -Path $regPath -Name "NOC_GLOBAL_SETTING_TOASTS_ENABLED" -Type DWord -Value {reg_val} -Force -ErrorAction SilentlyContinue
    $duckPath = "HKCU:\Software\Microsoft\Multimedia\Audio"
    if (-not (Test-Path $duckPath)) {{ New-Item -Path $duckPath -Force | Out-Null }}
    Set-ItemProperty -Path $duckPath -Name "UserDuckingPreference" -Type DWord -Value 3 -Force -ErrorAction SilentlyContinue

    # Kill the Windows volume-slider DING & system beep wav events at the Windows Sound Scheme level (and restore cleanly on wake!)
    $appsBase = "HKCU:\AppEvents\Schemes\Apps\.Default"
    $soundEvents = @(".Default", "SystemAsterisk", "SystemExclamation", "SystemHand", "SystemNotification", "Notification.Default", "Notification.IM", "Notification.Mail", "Notification.Reminder", "WindowsUAC")
    foreach ($ev in $soundEvents) {{
        $curKey = Join-Path $appsBase "$ev\.Current"
        $bakKey = Join-Path $appsBase "$ev\.SolaceSaved"
        if (Test-Path $curKey) {{
            if ({flag}) {{
                $curVal = (Get-ItemProperty -Path $curKey -Name "(default)" -ErrorAction SilentlyContinue)."(default)"
                if ($curVal -and $curVal.Length -gt 0) {{
                    if (-not (Test-Path $bakKey)) {{ New-Item -Path $bakKey -Force | Out-Null }}
                    Set-ItemProperty -Path $bakKey -Name "(default)" -Value $curVal -Force -ErrorAction SilentlyContinue
                }}
                Set-ItemProperty -Path $curKey -Name "(default)" -Value "" -Force -ErrorAction SilentlyContinue
            }} else {{
                if (Test-Path $bakKey) {{
                    $savedVal = (Get-ItemProperty -Path $bakKey -Name "(default)" -ErrorAction SilentlyContinue)."(default)"
                    if ($savedVal) {{
                        Set-ItemProperty -Path $curKey -Name "(default)" -Value $savedVal -Force -ErrorAction SilentlyContinue
                    }}
                }}
            }}
        }}
    }}
}} catch {{}}

$cs = @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {{
    [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
    [PreserveSig] int GetMasterVolume(out float pfLevel);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}}
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {{
    [PreserveSig] int NotImpl0(); [PreserveSig] int NotImpl1(); [PreserveSig] int NotImpl2(); [PreserveSig] int NotImpl3(); [PreserveSig] int NotImpl4();
    [PreserveSig] int NotImpl5(); [PreserveSig] int NotImpl6(); [PreserveSig] int NotImpl7(); [PreserveSig] int NotImpl8();
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    [PreserveSig] int GetProcessId(out uint pRetVal);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
}}
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {{
    [PreserveSig] int GetCount(out int SessionCount);
    [PreserveSig] int GetSession(int SessionCount, [MarshalAs(UnmanagedType.IUnknown)] out object Session);
}}
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {{
    [PreserveSig] int NotImpl1(); [PreserveSig] int NotImpl2();
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
}}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceS {{ [PreserveSig] int Activate(ref Guid id, int clsCtx, IntPtr p, out IAudioSessionManager2 mgr); }}
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollectionS {{
    [PreserveSig] int GetCount(out int pcDevices);
    [PreserveSig] int Item(int nDevice, out IMMDeviceS ppDevice);
}}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumeratorS {{
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollectionS ppDevices);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDeviceS dev);
}}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDevEnumS {{}}

public class WinQuietCtrl {{
    static int ApplyToDevice(IMMDeviceS dev, bool muteOthers) {{
        if (dev == null) return 0;
        int changed = 0;
        Guid iid = typeof(IAudioSessionManager2).GUID;
        IAudioSessionManager2 mgr;
        if (dev.Activate(ref iid, 23, IntPtr.Zero, out mgr) != 0 || mgr == null) return 0;
        IAudioSessionEnumerator se;
        if (mgr.GetSessionEnumerator(out se) != 0 || se == null) return 0;
        int count = 0;
        if (se.GetCount(out count) != 0) return 0;
        Guid empty = Guid.Empty;
        for (int i = 0; i < count; i++) {{
            object obj;
            if (se.GetSession(i, out obj) != 0 || obj == null) continue;
            var ctl2 = obj as IAudioSessionControl2;
            var vol = obj as ISimpleAudioVolume;
            if (ctl2 == null || vol == null) continue;
            bool isSys = (ctl2.IsSystemSoundsSession() == 0);
            if (isSys) {{
                vol.SetMasterVolume(muteOthers ? 0.0f : 0.25f, ref empty);
                vol.SetMute(muteOthers, ref empty);
                changed++;
            }}
        }}
        return changed;
    }}

    public static int Apply(bool muteOthers) {{
        int changed = 0;
        var en = (IMMDeviceEnumeratorS)(new MMDevEnumS());
        IMMDeviceCollectionS col;
        if (en.EnumAudioEndpoints(0, 1, out col) == 0 && col != null) {{
            int dCount = 0;
            col.GetCount(out dCount);
            for (int d = 0; d < dCount; d++) {{
                IMMDeviceS dev;
                if (col.Item(d, out dev) == 0 && dev != null) {{
                    changed += ApplyToDevice(dev, muteOthers);
                }}
            }}
        }} else {{
            for (int role = 0; role <= 2; role++) {{
                IMMDeviceS dev;
                if (en.GetDefaultAudioEndpoint(0, role, out dev) == 0 && dev != null) {{
                    changed += ApplyToDevice(dev, muteOthers);
                }}
            }}
        }}
        return changed;
    }}
}}
"@
Add-Type -TypeDefinition $cs -Language CSharp -ErrorAction Stop
$n = [WinQuietCtrl]::Apply({flag})
Write-Output ("QUIET_SESSIONS=" + $n)
"""
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True, text=True, timeout=8,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0:
                print(f"[WinQuietCtrl] PowerShell exit {proc.returncode}: {(proc.stderr or '').strip()}")
            return {"ok": proc.returncode == 0, "quiet": quiet, "output": (proc.stdout or "").strip()}
        except Exception as exc:
            return {"ok": False, "quiet": quiet, "message": str(exc)}


# =============================================================================
# 2F. 24/7 PC CENTRAL HUB CLOCK SCHEDULER (INCLUDING 7:20 AM MASTER ALL-OFF!)
# =============================================================================
class HubClockScheduler:
    """Runs daily ON/OFF schedules and Master All-Off right on the always-on bedside PC."""

    def __init__(self, hub: "SolaceBedroomHub"):
        self.hub = hub
        self._fired_keys: set = set()
        self.last_action: Optional[str] = None

    @staticmethod
    def _day_matches(days_mode: str, weekday_idx: int) -> bool:
        # Python weekday(): 0=Mon .. 4=Fri, 5=Sat, 6=Sun
        if days_mode == "weekdays":
            return weekday_idx < 5
        if days_mode == "weekends":
            return weekday_idx >= 5
        return True

    @staticmethod
    def _fmt_12h(hhmm: str) -> str:
        m = re.match(r"^(\d{1,2}):(\d{2})$", str(hhmm or "").strip())
        if not m:
            return hhmm
        h, mi = int(m.group(1)), int(m.group(2))
        ampm = "PM" if h >= 12 else "AM"
        h12 = 12 if h % 12 == 0 else h % 12
        return f"{h12}:{mi:02d} {ampm}"

    @staticmethod
    def _is_morning_hhmm(hhmm: str) -> bool:
        m = re.match(r"^(\d{1,2}):(\d{2})$", str(hhmm or "").strip())
        if not m:
            return False
        h = int(m.group(1))
        return 3 <= h < 12

    def _weekend_shift_minutes(self, settings: Dict[str, Any], weekday_idx: int) -> int:
        # Python weekday(): 0=Mon .. 4=Fri, 5=Sat, 6=Sun -> weeklySchedule key order
        key_order = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
        s = settings or {}
        base_str = str(s.get("wakeWindowStart", "06:20") or "06:20").strip()
        mb = re.match(r"^(\d{1,2}):(\d{2})$", base_str)
        bs_min = (int(mb.group(1)) * 60 + int(mb.group(2))) if mb else 380

        ws = s.get("weeklySchedule")
        day_key = key_order[weekday_idx % 7]
        if isinstance(ws, dict) and isinstance(ws.get(day_key), dict) and ws[day_key].get("wakeTime"):
            w_str = str(ws[day_key]["wakeTime"]).strip()
            mw = re.match(r"^(\d{1,2}):(\d{2})$", w_str)
            if mw:
                wk_min = int(mw.group(1)) * 60 + int(mw.group(2))
                diff = wk_min - bs_min
                if diff > 720:
                    diff -= 1440
                elif diff < -720:
                    diff += 1440
                return diff

        if not s.get("weekendSleepInEnabled", True):
            return 0
        if weekday_idx in (5, 6):
            wknd_str = str(s.get("weekendWakeStart", "") or "").strip()
            mw = re.match(r"^(\d{1,2}):(\d{2})$", wknd_str)
            if mw and mb:
                wk_min = int(mw.group(1)) * 60 + int(mw.group(2))
                diff = wk_min - bs_min
                if diff > 720:
                    diff -= 1440
                elif diff < -720:
                    diff += 1440
                return diff
            try:
                hrs = float(s.get("weekendExtraHours", 4.1667))
            except Exception:
                hrs = 4.1667
            return max(0, min(480, int(round(hrs * 60))))
        return 0

    def get_next_summary(self, settings: Dict[str, Any]) -> str:
        s = settings or {}
        if s.get("masterAllOffEnabled", False):
            now = datetime.now()
            upcoming_wday = (now.weekday() + 1) % 7 if now.hour >= 12 else now.weekday()
            shift = self._weekend_shift_minutes(s, upcoming_wday)
            base_t = str(s.get("masterAllOffTime", "07:20")).strip()
            eff_t = self._shift_hhmm(base_t, shift) or base_t
            base_wake = str(s.get("wakeWindowStart", "06:20")).strip()
            eff_wake = self._shift_hhmm(base_wake, shift) or base_wake
            tag = f" ({self._fmt_12h(eff_wake)} wake)" if shift != 0 else ""
            return f"Master All-Off armed for {self._fmt_12h(eff_t)}{tag}"
        return "Manual Start Only (starts when you click Begin Tonight's Sleep)"

    @staticmethod
    def _shift_hhmm(hhmm: str, delta_min: int) -> Optional[str]:
        m = re.match(r"^(\d{1,2}):(\d{2})$", str(hhmm or "").strip())
        if not m:
            return None
        total = (int(m.group(1)) * 60 + int(m.group(2)) + int(delta_min)) % 1440
        return f"{total // 60:02d}:{total % 60:02d}"

    async def tick_once(self):
        s = self.hub.settings or {}
        now = datetime.now()
        today = now.strftime("%Y-%m-%d")
        hhmm = now.strftime("%H:%M")
        wday = now.weekday()

        # Trim old dates so set stays tiny forever
        if len(self._fired_keys) > 200:
            self._fired_keys = {k for k in self._fired_keys if k.startswith(today)}

        # 0. Automatic Daily Circadian Timeline (DISABLED by default: nothing runs unless explicitly clicked!)
        if s.get("autoDailySunAndHeat", False) and self.hub.sleep_session_active:
            bedtime = str(s.get("bedtime", "22:30")).strip()
            sunset_dur = int(s.get("sunsetDurationMin", 150))
            winddown_start = (
                self._shift_hhmm(bedtime, -sunset_dur)
                if s.get("sunsetFinishByBedtime", True)
                else bedtime
            )
            now_min = now.hour * 60 + now.minute
            try:
                bh, bm = [int(x) for x in bedtime.split(":")]
                bed_min = bh * 60 + bm
            except Exception:
                bed_min = 22 * 60 + 30
            start_min = (bed_min - sunset_dur) % 1440 if s.get("sunsetFinishByBedtime", True) else bed_min
            in_evening_window = (
                (start_min <= now_min < bed_min)
                if start_min < bed_min
                else (now_min >= start_min or now_min < bed_min)
            )
            if s.get("lightEnabled", True) and (winddown_start == hhmm or in_evening_window):
                fk = f"{today}:auto_winddown:{winddown_start}"
                if fk not in self._fired_keys:
                    self._fired_keys.add(fk)
                    elapsed_sunset = (now_min - start_min) % 1440
                    init_prog = min(0.96, max(0.0, elapsed_sunset / max(1, sunset_dur))) if in_evening_window else 0.0
                    self.last_action = f"Evening natural sunset started at {self._fmt_12h(hhmm)} (mid-dim -> lowest 1% sleep red by {self._fmt_12h(bedtime)})"
                    print(f"[Scheduler] {self.last_action}")
                    await self.hub.execute_command("sunset_start", {
                        "durationMin": sunset_dur,
                        "startWarmthK": s.get("sunsetStartWarmthK", 2600),
                        "endZeroBlueRed": s.get("sunsetEndZeroBlueRed", True),
                        "startBriPct": 45.0,
                        "initialProgress": init_prog,
                    })
                    if s.get("rokuTvEnabled", True) and s.get("rokuTvNightModeAtBedtime", False):
                        await self.hub.execute_command("tv_night_mode_on", {
                            "ip": s.get("rokuTvIp", ""),
                            "macro": s.get("rokuTvNightMacro", VERIFIED_ROKU_NIGHT_MACRO),
                            "delayMs": s.get("rokuTvStepDelayMs", 650),
                        })

            weekend_shift = self._weekend_shift_minutes(s, wday)
            base_wake_time = str(s.get("wakeWindowStart", "06:20")).strip()
            wake_time = self._shift_hhmm(base_wake_time, weekend_shift) or base_wake_time
            sunrise_dur = int(s.get("sunriseDurationMin", 20))
            sunrise_start = self._shift_hhmm(wake_time, -sunrise_dur)
            if s.get("lightEnabled", True) and s.get("sunriseEnabled", True) and sunrise_start == hhmm:
                fk = f"{today}:auto_sunrise:{sunrise_start}"
                if fk not in self._fired_keys:
                    self._fired_keys.add(fk)
                    max_pct = min(100, max(10, int(s.get("sunriseMaxPct", 70))))
                    self.last_action = f"Slow {sunrise_dur}-min dawn sunrise started at {self._fmt_12h(hhmm)} ({max_pct}% max daylight by {self._fmt_12h(wake_time)})"
                    print(f"[Scheduler] {self.last_action}")
                    await self.hub.execute_command("sunrise_start", {
                        "durationMin": sunrise_dur,
                        "startPct": s.get("sunriseStartPct", 1),
                        "maxPct": max_pct,
                        "endWarmthK": s.get("sunriseEndWarmthK", 6500),
                    })

            heat_lead = int(s.get("heatLeadTimeMin", 10))
            heat_start = self._shift_hhmm(wake_time, -heat_lead)
            if s.get("heatEnabled", True) and heat_start == hhmm:
                fk = f"{today}:auto_preheat:{heat_start}"
                if fk not in self._fired_keys:
                    self._fired_keys.add(fk)
                    self.last_action = f"Pre-wake room heat started at {self._fmt_12h(hhmm)} (warm by {self._fmt_12h(wake_time)})"
                    print(f"[Scheduler] {self.last_action}")
                    await self.hub.execute_command("preheat_start", {"source": s.get("heatSource", "fireplace_only")})

            heat_off_after = max(5, int(s.get("heatAutoOffAfterWakeMin", 60)))
            heat_end = self._shift_hhmm(wake_time, heat_off_after)
            if s.get("heatEnabled", True) and heat_end == hhmm:
                fk_off = f"{today}:auto_preheat_off:{heat_end}"
                if fk_off not in self._fired_keys:
                    self._fired_keys.add(fk_off)
                    self.last_action = f"Post-wake room heat auto-off at {self._fmt_12h(hhmm)}"
                    print(f"[Scheduler] {self.last_action}")
                    await self.hub.execute_command("preheat_off", {"source": s.get("heatSource", "fireplace_only")})

        # 1. Master Daily All-Off Shutoff (DISABLED by default unless explicitly armed)
        weekend_shift = self._weekend_shift_minutes(s, wday)
        if s.get("masterAllOffEnabled", False):
            base_master_time = str(s.get("masterAllOffTime", "07:20")).strip()
            master_time = (
                (self._shift_hhmm(base_master_time, weekend_shift) or base_master_time)
                if self._is_morning_hhmm(base_master_time)
                else base_master_time
            )
            master_days = str(s.get("masterAllOffDays", "all"))
            fire_key = f"{today}:master_all_off:{master_time}"
            if master_time == hhmm and self._day_matches(master_days, wday) and fire_key not in self._fired_keys:
                self._fired_keys.add(fire_key)
                self.last_action = f"Master All-Off fired at {self._fmt_12h(hhmm)}"
                print(f"[Scheduler] {self.last_action}")
                await self.hub.execute_command("master_all_off", {"targets": s.get("masterAllOffTargets") or {}})

        # 2. Individual Device Schedules (evening times stay same; morning 03:00-11:59 times shift +3h on Sat/Sun!)
        schedules = s.get("deviceSchedules") or {}
        for dev_key, cfg in schedules.items():
            if not isinstance(cfg, dict) or not cfg.get("enabled"):
                continue
            if not self._day_matches(str(cfg.get("days", "all")), wday):
                continue

            raw_on = str(cfg.get("onTime", "")).strip()
            raw_off = str(cfg.get("offTime", "")).strip()
            on_time = (self._shift_hhmm(raw_on, weekend_shift) or raw_on) if (raw_on and self._is_morning_hhmm(raw_on)) else raw_on
            off_time = (self._shift_hhmm(raw_off, weekend_shift) or raw_off) if (raw_off and self._is_morning_hhmm(raw_off)) else raw_off

            if on_time and on_time == hhmm:
                fk = f"{today}:{dev_key}:on:{on_time}"
                if fk not in self._fired_keys:
                    self._fired_keys.add(fk)
                    await self._run_device_event(dev_key, True, s)

            if off_time and off_time == hhmm:
                fk = f"{today}:{dev_key}:off:{off_time}"
                if fk not in self._fired_keys:
                    self._fired_keys.add(fk)
                    await self._run_device_event(dev_key, False, s)

    async def _run_device_event(self, dev_key: str, turn_on: bool, s: Dict[str, Any]):
        label = f"{dev_key} {'ON' if turn_on else 'OFF'} @ {datetime.now().strftime('%H:%M')}"
        self.last_action = f"Scheduled {label}"
        print(f"[Scheduler] {self.last_action}")

        if dev_key == "light":
            if turn_on:
                await self.hub.execute_command("sunset_start", {
                    "durationMin": s.get("sunsetDurationMin", 25),
                    "startWarmthK": s.get("sunsetStartWarmthK", 2600),
                    "endZeroBlueRed": s.get("sunsetEndZeroBlueRed", True),
                })
            else:
                await self.hub.execute_command("light_off", {})
        elif dev_key == "heat":
            if turn_on:
                await self.hub.execute_command("preheat_start", {"source": s.get("heatSource", "fireplace_only")})
            else:
                await self.hub.execute_command("preheat_off", {"source": s.get("heatSource", "fireplace_only")})
        elif dev_key == "ac":
            if turn_on:
                cmd = "ac_winter_hold" if s.get("acSeasonMode", "winter_heat_hold") == "winter_heat_hold" else "ac_sleep_cool"
                await self.hub.execute_command(cmd, {"displayOff": s.get("acDisplayLightOff", True)})
            else:
                await self.hub.execute_command("ac_off", {})
        elif dev_key == "downstairs":
            await self.hub.execute_command("downstairs_heat_on" if turn_on else "downstairs_heat_off", {})
        elif dev_key == "catPad":
            await self.hub.execute_command("cat_pad_on" if turn_on else "cat_pad_off", {"plugIp": s.get("catPadPlugIp", "")})
        elif dev_key == "bedPad":
            if turn_on:
                await self.hub.execute_command("bed_pad_precool", {})
            else:
                await self.hub.execute_command("bed_pad_off", {})
        elif dev_key == "tv":
            if turn_on:
                await self.hub.execute_command("tv_night_mode_on", {
                    "ip": s.get("rokuTvIp", ""),
                    "macro": s.get("rokuTvNightMacro", VERIFIED_ROKU_NIGHT_MACRO),
                    "delayMs": s.get("rokuTvStepDelayMs", 650),
                })
            else:
                await self.hub.execute_command("tv_power_off", {"ip": s.get("rokuTvIp", "")})
        elif dev_key == "pandora":
            if turn_on:
                await self.hub.execute_command("pandora_play", {"stationUrl": s.get("pandoraStationUrl", "")})
            else:
                await self.hub.execute_command("pandora_stop", {})

    async def run_forever(self):
        while True:
            try:
                await self.tick_once()
            except Exception as exc:
                print(f"[Scheduler] Tick note: {exc}")
            await asyncio.sleep(10.0)


# =============================================================================
# 3. COOSPO HW807 ARMBAND AUTO-MONITOR (BLEAK)
# =============================================================================
class CoospoArmbandMonitor:
    def __init__(self):
        self.connected = False
        self.present = False
        self.device_name: Optional[str] = None
        self.hr: Optional[int] = None
        self.rmssd: Optional[int] = None
        self.br: Optional[float] = None
        self.movement: float = 0.0
        self.last_packet_ts: float = 0.0
        self.packet_seq: int = 0
        self._smooth_move: float = 2.0
        self._last_hr: Optional[int] = None
        self._rr_buf: List[tuple] = []
        self._hr_buf: List[tuple] = []

    def _parse_hr(self, _sender: int, data: bytearray):
        if len(data) < 2:
            return
        flags = data[0]
        is_16 = (flags & 0x01) != 0
        contact_detected = (flags & 0x02) != 0
        contact_supported = (flags & 0x04) != 0
        has_energy = (flags & 0x08) != 0
        has_rr = (flags & 0x10) != 0
        min_len = (3 if is_16 else 2) + (2 if has_energy else 0)
        if len(data) < min_len:
            return
        idx = 1
        hr = struct.unpack_from("<H", data, idx)[0] if is_16 else data[idx]
        idx += 2 if is_16 else 1
        if has_energy:
            idx += 2
        now = time.time()
        self.last_packet_ts = now
        self.packet_seq += 1
        present = (hr > 30) and (contact_detected if contact_supported else True)
        self.present = present
        if not present:
            self.hr = None
            self._last_hr = None
            self.rmssd = None
            self.br = None
            self.movement = 0.0
            self._smooth_move = 0.0
            self._rr_buf.clear()
            self._hr_buf.clear()
            return

        if has_rr:
            packet_rrs: List[float] = []
            while idx + 1 < len(data):
                rr_raw = struct.unpack_from("<H", data, idx)[0]
                idx += 2
                rr_ms = (rr_raw / 1024.0) * 1000.0
                if 320 <= rr_ms <= 1900:
                    packet_rrs.append(rr_ms)
            # Space multi-RR intervals backward sequentially so peak timing isn't collapsed onto one instant
            t_beat = now
            pts_rev = []
            for rr_ms in reversed(packet_rrs):
                pts_rev.append((t_beat, rr_ms))
                t_beat -= rr_ms / 1000.0
            for pt in reversed(pts_rev):
                self._rr_buf.append(pt)
            cutoff = now - 60.0
            self._rr_buf = [x for x in self._rr_buf if x[0] >= cutoff]

        self._hr_buf.append((now, int(hr)))
        self._hr_buf = [x for x in self._hr_buf if x[0] >= now - 60.0]

        if self._last_hr is not None:
            raw_step = max(0.0, abs(hr - self._last_hr) - 2.4) * 3.8
            self._smooth_move = self._smooth_move * 0.65 + raw_step * 0.35
            self.movement = min(100.0, round(self._smooth_move, 1))
        self._last_hr = hr
        self.hr = int(hr)
        self.rmssd = self._calc_rmssd()
        self.br = self._calc_rsa_br()

    def _calc_rmssd(self) -> Optional[int]:
        if len(self._rr_buf) < 8:
            return None
        vals = [x[1] for x in self._rr_buf[-30:]]
        diffs = [vals[i] - vals[i - 1] for i in range(1, len(vals)) if abs(vals[i] - vals[i - 1]) < 280]
        if len(diffs) < 4:
            return None
        return int(round(math.sqrt(sum(d * d for d in diffs) / len(diffs))))

    def _calc_rsa_br(self) -> Optional[float]:
        if len(self._rr_buf) >= 18:
            smooth = []
            for i in range(1, len(self._rr_buf) - 1):
                t = self._rr_buf[i][0]
                v = (self._rr_buf[i - 1][1] + self._rr_buf[i][1] + self._rr_buf[i + 1][1]) / 3.0
                smooth.append((t, v))
            mean = sum(x[1] for x in smooth) / len(smooth)
            peaks = []
            for i in range(1, len(smooth) - 1):
                if smooth[i][1] < smooth[i - 1][1] and smooth[i][1] <= smooth[i + 1][1] and smooth[i][1] < mean - 6:
                    if not peaks or smooth[i][0] - peaks[-1] >= 2.2:
                        peaks.append(smooth[i][0])
            if len(peaks) >= 3:
                span_min = (peaks[-1] - peaks[0]) / 60.0
                if span_min > 0.18:
                    est = (len(peaks) - 1) / span_min
                    if 6.0 <= est <= 24.0:
                        return round(est, 1)
        if len(self._hr_buf) >= 12:
            mean_hr = sum(x[1] for x in self._hr_buf) / len(self._hr_buf)
            peaks_hr = []
            for i in range(1, len(self._hr_buf) - 1):
                cur_v = self._hr_buf[i][1]
                if cur_v > self._hr_buf[i - 1][1] and cur_v >= self._hr_buf[i + 1][1] and cur_v > mean_hr + 0.35:
                    if not peaks_hr or self._hr_buf[i][0] - peaks_hr[-1] >= 3.1:
                        peaks_hr.append(self._hr_buf[i][0])
            if len(peaks_hr) >= 3:
                span_min = (peaks_hr[-1] - peaks_hr[0]) / 60.0
                if span_min > 0.20:
                    est = (len(peaks_hr) - 1) / span_min
                    if 9.5 <= est <= 20.0:
                        return round(est, 1)
        return None

    async def run_forever(self):
        if BleakScanner is None or BleakClient is None:
            print("[Armband] bleak not installed — direct browser Bluetooth still available.")
            return
        while True:
            try:
                target = None
                async with _get_ble_scan_lock():
                    try:
                        adv_map = await BleakScanner.discover(timeout=5.0, return_adv=True)
                        for dev, adv in adv_map.values():
                            uuids = [str(u).lower() for u in (getattr(adv, "service_uuids", None) or [])]
                            nm = ((dev.name or "") + " " + (getattr(adv, "local_name", None) or "")).lower()
                            if HR_SERVICE_UUID in uuids or any(k in nm for k in ("coospo", "coros", "hw807", "hw706", "hw9")):
                                target = dev
                                break
                    except TypeError:
                        devices = await BleakScanner.discover(timeout=5.0, service_uuids=[HR_SERVICE_UUID])
                        target = devices[0] if devices else None

                if not target:
                    await asyncio.sleep(6.0)
                    continue

                self.device_name = target.name or "Coospo Armband"
                print(f"[Armband] Connecting to {self.device_name}...")
                async with BleakClient(target) as client:
                    self.connected = True
                    await client.start_notify(HR_CHAR_UUID, self._parse_hr)
                    print(f"[Armband] Live stream active from {self.device_name}!")
                    while client.is_connected:
                        await asyncio.sleep(2.0)
            except Exception as exc:
                print(f"[Armband] Standby ({exc})")
            finally:
                self.connected = False
                self.present = False
                self.hr = None
                self._last_hr = None
                self.rmssd = None
                self.br = None
                self.movement = 0.0
                self._rr_buf.clear()
                self._hr_buf.clear()
                await asyncio.sleep(5.0)


# =============================================================================
# 4. SOLACE HUB SERVER + CLOUDFLARE CLOUD SYNC BRIDGE
# =============================================================================
class SolaceBedroomHub:
    def __init__(self):
        self.config = self._load_config()
        self.lifx = LifxLanController()
        self.corner_lamp = CornerBleLampController()
        self.puck = BestConPuckController()
        self.kasa = KasaSmartPlugController()
        self.roku = RokuTvController()
        self.pandora = PandoraMorningLauncher()
        self.audio_ctrl = PcAudioMediaController()
        self.armband = CoospoArmbandMonitor()
        self.settings: Dict[str, Any] = self._load_cached_settings()
        self.settings_updated_at: Optional[str] = None
        self.scheduler = HubClockScheduler(self)
        self._ui_event_seq: int = 0
        self.last_ui_event: Optional[Dict[str, Any]] = None
        self._cloud_sync_task: Optional[asyncio.Task] = None
        rt = self._load_runtime_state()
        rt_updated = float(rt.get("updated_at", 0) or 0)
        rt_fresh = (time.time() - rt_updated) < (14 * 3600) if rt_updated > 0 else False
        self.ac_led_silenced: bool = bool(rt.get("ac_led_silenced", False)) and rt_fresh
        self.windows_quiet_active: bool = bool(rt.get("windows_quiet_active", False)) and rt_fresh
        self.sleep_session_active: bool = bool(rt.get("sleep_session_active", False)) and rt_fresh
        self.fireplace_heat_active: bool = bool(rt.get("fireplace_heat_active", False)) and rt_fresh
        self._night_auto_dark_date: str = str(rt.get("night_auto_dark_date", ""))
        self._preheat_auto_off_task: Optional[asyncio.Task] = None
        self._cold_rescue_task: Optional[asyncio.Task] = None

    def _load_runtime_state(self) -> Dict[str, Any]:
        if RUNTIME_STATE_FILE.exists():
            try:
                return json.loads(RUNTIME_STATE_FILE.read_text("utf-8"))
            except Exception:
                pass
        return {}

    def _save_runtime_state(self):
        try:
            RUNTIME_STATE_FILE.write_text(
                json.dumps(
                    {
                        "ac_led_silenced": self.ac_led_silenced,
                        "windows_quiet_active": self.windows_quiet_active,
                        "sleep_session_active": self.sleep_session_active,
                        "fireplace_heat_active": self.fireplace_heat_active,
                        "night_auto_dark_date": self._night_auto_dark_date,
                        "updated_at": time.time(),
                    },
                    indent=2,
                ),
                "utf-8",
            )
        except Exception:
            pass

    def _load_cached_settings(self) -> Dict[str, Any]:
        if SETTINGS_CACHE_FILE.exists():
            try:
                return json.loads(SETTINGS_CACHE_FILE.read_text("utf-8"))
            except Exception:
                pass
        return {
            "autoDailySunAndHeat": False,
            "masterAllOffEnabled": False,
            "masterAllOffTime": "07:20",
            "masterAllOffDays": "all",
            "masterAllOffTargets": {
                "heat": False, "ac": True, "downstairs": True, "bedPad": True,
                "catPad": True, "light": True, "tv": True, "music": True,
            },
        }

    def _save_cached_settings(self, settings: Dict[str, Any]):
        self.settings = settings
        try:
            SETTINGS_CACHE_FILE.write_text(json.dumps(settings, indent=2), "utf-8")
        except Exception:
            pass

    def _emit_pc_ui_event(self, action: str, payload: Dict[str, Any]):
        self._ui_event_seq += 1
        self.last_ui_event = {
            "seq": self._ui_event_seq,
            "action": action,
            "payload": payload,
            "ts": time.time(),
        }

    def _load_config(self) -> Dict[str, Any]:
        cfg = {
            "port": int(os.environ.get("SOLACE_HUB_PORT", "8765")),
            "cloud_url": os.environ.get("SOLACE_CLOUD_URL", "https://solacesleep.us").rstrip("/"),
            "hub_token": os.environ.get("SOLACE_HUB_TOKEN", ""),
        }
        if CONFIG_FILE.exists():
            try:
                file_cfg = json.loads(CONFIG_FILE.read_text("utf-8"))
                cfg.update({k: v for k, v in file_cfg.items() if v})
                cfg["cloud_url"] = str(cfg.get("cloud_url", "")).rstrip("/")
            except Exception:
                pass
        return cfg

    def get_status_dict(self, include_live_hr: bool = True) -> Dict[str, Any]:
        # Strictly ZERO heart-rate recording: cloud heartbeats strip hr & rmssd completely!
        hr_age_sec = round(max(0.0, time.time() - self.armband.last_packet_ts), 1) if self.armband.last_packet_ts > 0 else None
        armband_present = bool(self.armband.present and (hr_age_sec is None or hr_age_sec <= 8.0))
        st: Dict[str, Any] = {
            "ok": True,
            "zeroHrStored": True,
            "cloudPaired": bool(self.config.get("cloud_url") and self.config.get("hub_token")),
            "lifxCount": len(self.lifx.lights),
            "lifxLabels": [v["label"] for v in self.lifx.lights.values()],
            "cornerLampPaired": bool(self.corner_lamp.address),
            "cornerLampConnected": bool(self.corner_lamp.connected),
            "cornerLampName": self.corner_lamp.name,
            "cornerLampAddress": self.corner_lamp.address,
            "cornerLampProfile": self.corner_lamp.profile,
            "cornerLampSync": bool(self.corner_lamp.sync_with_lifx),
            "cornerLampCandidates": self.corner_lamp.last_candidates,
            "puckConnected": self.puck.device is not None,
            "puckIp": self.puck.ip,
            "downstairsPuckIp": self.puck.downstairs_ip,
            "catPuckIp": self.puck.cat_puck_ip,
            "allPuckIps": list(self.puck.pucks.keys()),
            "puckCount": len(self.puck.pucks),
            "kasaPlugs": list(self.kasa.plugs.values()),
            "catPlugIp": self.kasa.cat_plug_ip,
            "rokuTvIp": self.roku.ip,
            "rokuTvName": self.roku.name,
            "rokuTvPowerMode": self.roku.last_power_mode,
            "learnedSlots": list(self.puck.codes.keys()),
            "armbandConnected": self.armband.connected,
            "armbandPresent": armband_present,
            "armbandName": self.armband.device_name,
            "packetSeq": self.armband.packet_seq,
            "hrAgeSec": hr_age_sec,
            "br": self.armband.br if armband_present else None,
            "movement": self.armband.movement if armband_present else 0.0,
            "pcVolumePct": self.audio_ctrl.volume_pct,
            "pcMuted": self.audio_ctrl.muted,
            "pandoraActive": self.pandora.active,
            "pandoraUrl": self.pandora.last_url,
            "schedulerLocalTime": datetime.now().strftime("%H:%M"),
            "lastScheduledAction": self.scheduler.last_action,
            "nextScheduledSummary": self.scheduler.get_next_summary(self.settings),
            "settingsUpdatedAt": self.settings_updated_at,
            "lastUiEvent": self.last_ui_event,
            "acLedSilenced": self.ac_led_silenced,
            "fireplaceHeatActive": self.fireplace_heat_active,
            "windowsQuietActive": self.windows_quiet_active,
            "hubBuild": HUB_BUILD,
        }
        if include_live_hr:
            st["hr"] = self.armband.hr if armband_present else None
            st["rmssd"] = self.armband.rmssd if armband_present else None
        return st

    async def execute_command(self, command_type: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        loop = asyncio.get_running_loop()
        print(f"[Hub] Executing: {command_type} {payload}")

        # --- LIFX & Alfolive Bluetooth Corner Lamp Lighting ---
        if command_type == "discover_lights":
            lights = await loop.run_in_executor(None, self.lifx.discover_sync, 2.2)
            return {"ok": True, "lights": lights}

        if command_type == "discover_corner_lamp":
            explicit_addr = str(payload.get("address", "") or "").strip()
            return await self.corner_lamp.discover(explicit_address=explicit_addr, timeout=4.8)

        if command_type == "pair_corner_lamp":
            addr = str(payload.get("address", "") or "").strip()
            name = str(payload.get("name", "") or "").strip()
            if not addr:
                return {"ok": False, "message": "Missing Bluetooth lamp address."}
            await self.corner_lamp.disconnect_client()
            self.corner_lamp.address = addr
            if name:
                self.corner_lamp.name = name
            self.corner_lamp.profile = None
            self.corner_lamp.write_char_uuid = None
            ok = await self.corner_lamp.ensure_connected()
            self.corner_lamp._save_cache()
            return {
                "ok": ok,
                "connected": ok,
                "address": self.corner_lamp.address,
                "name": self.corner_lamp.name,
                "profile": self.corner_lamp.profile,
                "message": (
                    f"Connected to {self.corner_lamp.name or addr} ({self.corner_lamp.profile or 'BLE'})!"
                    if ok
                    else "Could not connect over Bluetooth. Make sure the Alfolive phone app is closed so the lamp accepts your PC."
                ),
            }

        if command_type == "corner_lamp_sync_set":
            self.corner_lamp.sync_with_lifx = bool(payload.get("sync", True))
            self.corner_lamp._save_cache()
            return {"ok": True, "cornerLampSync": self.corner_lamp.sync_with_lifx}

        if command_type == "sunset_start":
            self.lifx.start_sunset(
                duration_min=payload.get("durationMin", 150),
                start_warmth_k=payload.get("startWarmthK", 2600),
                end_zero_blue_red=payload.get("endZeroBlueRed", True),
                start_bri_pct=payload.get("startBriPct", 45.0),
                initial_progress=payload.get("initialProgress", 0.0),
            )
            if self.corner_lamp.address and self.corner_lamp.sync_with_lifx:
                self.corner_lamp.start_sunset(
                    lifx_ref=self.lifx,
                    duration_min=payload.get("durationMin", 150),
                    start_warmth_k=payload.get("startWarmthK", 2600),
                    end_zero_blue_red=payload.get("endZeroBlueRed", True),
                    start_bri_pct=payload.get("startBriPct", 45.0),
                    initial_progress=payload.get("initialProgress", 0.0),
                )
            return {"ok": True}

        if command_type == "sunrise_start":
            self.lifx.start_sunrise(
                duration_min=payload.get("durationMin", 30),
                start_pct=payload.get("startPct", 1),
                max_pct=payload.get("maxPct", 85),
                end_warmth_k=payload.get("endWarmthK", 6000),
            )
            if self.corner_lamp.address and self.corner_lamp.sync_with_lifx:
                self.corner_lamp.start_sunrise(
                    duration_min=payload.get("durationMin", 30),
                    start_pct=payload.get("startPct", 1),
                    max_pct=payload.get("maxPct", 85),
                    end_warmth_k=payload.get("endWarmthK", 6000),
                )
            return {"ok": True}

        if command_type == "light_zero_blue":
            # Ultra-dim 4% pure ~630nm zero-blue deep red (Pan 2023 PMC10484593: dim red spares melatonin & avoids alertness)
            self.lifx.cancel_ramp()
            self.lifx.set_cycle_target("hold", {"power": True, "hue": 0.0, "sat": 100.0, "bri": 4.0, "kel": 1500}, enforce=True)
            self.lifx.set_hsbk(0, 100, 4, 1500, duration_ms=900, also_broadcast=True)
            self.lifx.set_power(True, duration_ms=900, also_broadcast=True)
            if self.corner_lamp.address and self.corner_lamp.sync_with_lifx:
                self.corner_lamp.cancel_ramp()
                asyncio.create_task(self.corner_lamp.set_hsbk(0, 100, 4, 1500))
            return {"ok": True}

        if command_type == "light_barely_visible_red":
            # Barely-visible 1% pure ~630nm zero-blue red (exact 10:30 PM pre-sleep hold until armband detects sleep -> 0% off!)
            self.lifx.cancel_ramp()
            self.lifx.set_cycle_target("hold", {"power": True, "hue": 0.0, "sat": 100.0, "bri": 1.0, "kel": 1500}, enforce=True)
            self.lifx.set_hsbk(0, 100, 1, 1500, duration_ms=900, also_broadcast=True)
            self.lifx.set_power(True, duration_ms=900, also_broadcast=True)
            if self.corner_lamp.address and self.corner_lamp.sync_with_lifx:
                self.corner_lamp.cancel_ramp()
                asyncio.create_task(self.corner_lamp.set_hsbk(0, 100, 1, 1500))
            elif "corner_lamp_red" in self.puck.codes and self.corner_lamp.sync_with_lifx:
                await loop.run_in_executor(None, self.puck.send_slot_sync, "corner_lamp_red")
            return {"ok": True}

        if command_type == "light_off":
            target = str(payload.get("target", "both") or "both").lower()
            corner_ok = True
            if target in ("both", "lifx"):
                self.lifx.cancel_ramp()
                self.lifx.set_cycle_target("off", {"power": False}, enforce=bool(self.sleep_session_active))
                self.lifx.set_power(False, duration_ms=900, also_broadcast=True)
            if target == "corner" or (target == "both" and self.corner_lamp.sync_with_lifx):
                self.corner_lamp.cancel_ramp()
                if self.corner_lamp.address:
                    if target == "corner":
                        corner_ok = await self.corner_lamp.set_power(False)
                    else:
                        asyncio.create_task(self.corner_lamp.set_power(False))
                elif "corner_lamp_off" in self.puck.codes:
                    await loop.run_in_executor(None, self.puck.send_slot_sync, "corner_lamp_off")
                elif target == "corner":
                    corner_ok = False
            return {"ok": corner_ok if target == "corner" else True}

        if command_type == "light_set":
            bri = max(0.0, min(100.0, float(payload.get("brightnessPct", 70))))
            warmth = max(0.0, min(100.0, float(payload.get("warmthPct", 85))))
            dur_ms = max(150, min(5000, int(payload.get("durationMs", 450))))
            target = str(payload.get("target", "both") or "both").lower()
            use_lifx = target in ("both", "lifx")
            use_corner = target == "corner" or (target == "both" and self.corner_lamp.sync_with_lifx)
            if use_lifx:
                self.lifx.cancel_ramp()
            if use_corner:
                self.corner_lamp.cancel_ramp()
            if bri <= 0.5 or payload.get("power") is False:
                if use_lifx:
                    self.lifx.set_cycle_target(
                        "off",
                        {"power": False},
                        enforce=bool(self.sleep_session_active),
                    )
                    self.lifx.set_power(False, duration_ms=dur_ms)
                corner_ok = True
                if use_corner and self.corner_lamp.address:
                    if target == "corner":
                        corner_ok = await self.corner_lamp.set_power(False)
                    else:
                        asyncio.create_task(self.corner_lamp.set_power(False))
                elif target == "corner":
                    corner_ok = False
                return {"ok": corner_ok if target == "corner" else True, "brightnessPct": 0, "power": False}
            if warmth <= 25.0:
                u = warmth / 25.0
                hue = 12.0 * u
                sat = 100.0 - 15.0 * u
                kel = int(1500 + 300 * u)
            elif warmth <= 60.0:
                u = (warmth - 25.0) / 35.0
                hue = 12.0 + 24.0 * u
                sat = 85.0 - 70.0 * u
                kel = int(1800 + 1400 * u)
            else:
                u = (warmth - 60.0) / 40.0
                hue = 38.0
                sat = max(0.0, 15.0 * (1.0 - u))
                kel = int(3200 + 3300 * u)
            if use_lifx:
                self.lifx.set_cycle_target(
                    "hold",
                    {"power": True, "hue": hue, "sat": sat, "bri": bri, "kel": kel},
                    enforce=bool(self.sleep_session_active),
                )
                self.lifx.set_hsbk(hue, sat, bri, kel, duration_ms=dur_ms)
                self.lifx.set_power(True, duration_ms=dur_ms)
            corner_ok = True
            if use_corner and self.corner_lamp.address:
                if target == "corner":
                    corner_ok = await self.corner_lamp.set_hsbk(hue, sat, bri, kel)
                else:
                    self.corner_lamp.schedule_hsbk(hue, sat, bri, kel)
            elif target == "corner":
                corner_ok = False
            return {"ok": corner_ok if target == "corner" else True, "brightnessPct": round(bri), "warmthPct": round(warmth), "kelvin": kel}

        if command_type == "light_hsbk":
            dur_ms = max(120, min(5000, int(payload.get("durationMs", 350))))
            bri = max(0.0, min(100.0, float(payload.get("brightnessPct", 70))))
            target = str(payload.get("target", "both") or "both").lower()
            use_lifx = target in ("both", "lifx")
            use_corner = target == "corner" or (target == "both" and self.corner_lamp.sync_with_lifx)
            if use_lifx:
                self.lifx.cancel_ramp()
            if use_corner:
                self.corner_lamp.cancel_ramp()
            if payload.get("power") is False or bri <= 0.4:
                if use_lifx:
                    self.lifx.set_cycle_target(
                        "off",
                        {"power": False},
                        enforce=bool(self.sleep_session_active),
                    )
                    self.lifx.set_power(False, duration_ms=dur_ms)
                corner_ok = True
                if use_corner and self.corner_lamp.address:
                    if target == "corner":
                        corner_ok = await self.corner_lamp.set_power(False)
                    else:
                        asyncio.create_task(self.corner_lamp.set_power(False))
                elif target == "corner":
                    corner_ok = False
                return {"ok": corner_ok if target == "corner" else True, "power": False, "brightnessPct": 0, "target": target}
            hue = float(payload.get("hue", 30.0)) % 360.0
            sat = max(0.0, min(100.0, float(payload.get("saturation", 0.0))))
            kel = max(1500, min(9000, int(payload.get("kelvin", 3500))))
            if use_lifx:
                self.lifx.set_cycle_target(
                    "hold",
                    {"power": True, "hue": hue, "sat": sat, "bri": bri, "kel": kel},
                    enforce=bool(self.sleep_session_active),
                )
                self.lifx.set_hsbk(hue, sat, bri, kel, duration_ms=dur_ms)
                self.lifx.set_power(True, duration_ms=dur_ms)
            corner_ok = True
            if use_corner and self.corner_lamp.address:
                if target == "corner":
                    corner_ok = await self.corner_lamp.set_hsbk(hue, sat, bri, kel)
                else:
                    self.corner_lamp.schedule_hsbk(hue, sat, bri, kel)
            elif target == "corner":
                corner_ok = False
            return {
                "ok": corner_ok if target == "corner" else True,
                "power": True,
                "hue": round(hue, 1),
                "saturation": round(sat, 1),
                "brightnessPct": round(bri, 1),
                "kelvin": kel,
                "target": target,
            }

        # --- BestCon IR Puck Setup & Learning ---
        if command_type == "discover_puck":
            puck = await loop.run_in_executor(None, self.puck.discover_sync, 4)
            return {"ok": puck is not None, "puck": puck}

        if command_type == "setup_puck_wifi":
            return await loop.run_in_executor(
                None,
                self.puck.setup_wifi_sync,
                payload.get("ssid", ""),
                payload.get("password", ""),
            )

        if command_type == "learn_ir":
            res = await loop.run_in_executor(
                None,
                self.puck.learn_button_sync,
                payload.get("slotKey", ""),
                payload.get("label", ""),
                payload.get("deviceGroup", "other"),
            )
            if res.get("ok"):
                asyncio.create_task(self._upload_ir_code_to_cloud(payload, res["codeB64"]))
            return res

        if command_type == "send_ir":
            slot_key = payload.get("slotKey", "")
            res = await loop.run_in_executor(None, self.puck.send_slot_sync, slot_key)
            if res.get("ok") and slot_key == "ac_display_off":
                self.ac_led_silenced = not self.ac_led_silenced
                self._save_runtime_state()
            elif res.get("ok") and slot_key == "ac_off":
                self.ac_led_silenced = False
                self._save_runtime_state()
            elif res.get("ok") and slot_key in ("fireplace_heat_on", "fireplace_heat_off"):
                self.fireplace_heat_active = not self.fireplace_heat_active
                self._save_runtime_state()
            return res

        if command_type == "set_ac_led_state":
            self.ac_led_silenced = bool(payload.get("silenced", True))
            self._save_runtime_state()
            return {"ok": True, "acLedSilenced": self.ac_led_silenced}

        if command_type == "ac_toggle_led":
            if "ac_display_off" not in self.puck.codes:
                return {"ok": False, "message": "Carrier AC LED button has not been paired yet."}
            res = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_display_off")
            if res.get("ok"):
                self.ac_led_silenced = not self.ac_led_silenced
                self._save_runtime_state()
            return {**res, "acLedSilenced": self.ac_led_silenced}

        # --- Compound Overnight Room Actions (Wall AC with LED Silent-First Guard, Fireplace Heat, Water Bed Pad) ---
        if command_type == "ac_quiet_arm":
            if (payload.get("force") or not self.ac_led_silenced) and "ac_display_off" in self.puck.codes:
                res = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_display_off")
                if res.get("ok"):
                    self.ac_led_silenced = True
                    self._save_runtime_state()
                return res
            return {"ok": True, "alreadySilenced": True}

        if command_type in ("ac_sleep_cool", "ac_winter_hold", "ac_heat_on"):
            if payload.get("displayOff", True) and not self.ac_led_silenced and "ac_display_off" in self.puck.codes:
                r_led = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_display_off")
                if r_led.get("ok"):
                    self.ac_led_silenced = True
                    self._save_runtime_state()
                await asyncio.sleep(0.85)
            return await loop.run_in_executor(None, self.puck.send_slot_sync, command_type)

        if command_type == "ac_step_up":
            if payload.get("displayOff", True) and not self.ac_led_silenced and "ac_display_off" in self.puck.codes:
                r_led = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_display_off")
                if r_led.get("ok"):
                    self.ac_led_silenced = True
                    self._save_runtime_state()
                await asyncio.sleep(0.85)
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_step_up")

        if command_type == "ac_off":
            res = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")
            if res.get("ok"):
                self.ac_led_silenced = False
                self._save_runtime_state()
            return res

        if command_type == "preheat_start":
            if self._cold_rescue_task and not self._cold_rescue_task.done():
                self._cold_rescue_task.cancel()
            source = payload.get("source", "fireplace_only")
            auto_off_min = max(5, min(180, int(payload.get("autoOffMin", 85))))
            results = []
            if source in ("fireplace_only", "both_boost"):
                if not self.fireplace_heat_active or payload.get("force"):
                    r_fp = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_on")
                    if r_fp.get("ok"):
                        self.fireplace_heat_active = True
                        self._save_runtime_state()
                    results.append(r_fp)
                    await asyncio.sleep(0.8)
                else:
                    results.append({"ok": True, "alreadyActive": True})
            if source in ("ac_heat_only", "both_boost"):
                results.append(
                    await self.execute_command(
                        "ac_heat_on",
                        {"displayOff": bool(self.settings.get("acDisplayLightOff", True))},
                    )
                )

            prev_task = getattr(self, "_preheat_auto_off_task", None)
            if prev_task and not prev_task.done():
                prev_task.cancel()

            async def _hardware_safety_preheat_off():
                try:
                    await asyncio.sleep(auto_off_min * 60)
                    if self.fireplace_heat_active or source in ("ac_heat_only", "both_boost"):
                        print(f"[SafetyShutoff] Auto-shutting off morning pre-heat after {auto_off_min} min.")
                        await self.execute_command("preheat_off", {"source": source})
                except asyncio.CancelledError:
                    pass

            self._preheat_auto_off_task = asyncio.create_task(_hardware_safety_preheat_off())
            return {"ok": any(r.get("ok") for r in results), "results": results, "autoOffMin": auto_off_min}

        if command_type == "ac_heat_boost_off":
            res = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")
            if res.get("ok"):
                self.ac_led_silenced = False
                self._save_runtime_state()
            return res

        if command_type == "preheat_off":
            prev_task = getattr(self, "_preheat_auto_off_task", None)
            if prev_task and not prev_task.done():
                prev_task.cancel()
            if self._cold_rescue_task and not self._cold_rescue_task.done():
                self._cold_rescue_task.cancel()
            source = payload.get("source", "fireplace_only")
            results = []
            if source in ("fireplace_only", "both_boost"):
                if self.fireplace_heat_active or payload.get("force"):
                    r_fp = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")
                    if r_fp.get("ok"):
                        self.fireplace_heat_active = False
                        self._save_runtime_state()
                    results.append(r_fp)
                    await asyncio.sleep(0.8)
                else:
                    results.append({"ok": True, "alreadyOff": True})
            if source in ("ac_heat_only", "both_boost"):
                r_ac = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")
                if r_ac.get("ok"):
                    self.ac_led_silenced = False
                    self._save_runtime_state()
                results.append(r_ac)
            return {"ok": any(r.get("ok") for r in results), "results": results}

        if command_type == "cold_rescue_heat":
            # Automatic armband-triggered micro-pulse capped strictly below max sleep temp (NEVER blasts 68°F morning AC heat!)
            pulse_min = max(2, min(10, int(payload.get("pulseMin", 4))))
            if self._cold_rescue_task and not self._cold_rescue_task.done():
                self._cold_rescue_task.cancel()
            if not self.fireplace_heat_active:
                res = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_on")
                if res.get("ok"):
                    self.fireplace_heat_active = True
                    self._save_runtime_state()
            else:
                res = {"ok": True, "alreadyActive": True}

            async def _auto_off_rescue():
                try:
                    await asyncio.sleep(pulse_min * 60)
                    if self.fireplace_heat_active:
                        r_off = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")
                        if r_off.get("ok"):
                            self.fireplace_heat_active = False
                            self._save_runtime_state()
                except asyncio.CancelledError:
                    pass

            if res.get("ok"):
                self._cold_rescue_task = asyncio.create_task(_auto_off_rescue())
            return {"ok": res.get("ok", False), "pulseMin": pulse_min}

        if command_type == "cold_rescue_heat_off":
            if self._cold_rescue_task and not self._cold_rescue_task.done():
                self._cold_rescue_task.cancel()
            if self.fireplace_heat_active:
                r_off = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")
                if r_off.get("ok"):
                    self.fireplace_heat_active = False
                    self._save_runtime_state()
                return r_off
            return {"ok": True, "alreadyOff": True}

        if command_type == "bed_pad_precool":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "bed_pad_high")

        if command_type == "bed_pad_night_level":
            lvl = payload.get("level", "medium")
            slot = f"bed_pad_{lvl}" if lvl in ("low", "medium", "high") else "bed_pad_medium"
            return await loop.run_in_executor(None, self.puck.send_slot_sync, slot)

        if command_type == "bed_pad_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "bed_pad_off")

        # --- Downstairs Morning Coffee Pre-Heat (2nd BestCon Puck!) ---
        if command_type == "downstairs_heat_on":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "downstairs_heat_on")

        if command_type == "downstairs_heat_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "downstairs_heat_off")

        # --- Cat Heated Bed & VIP Cat Spa Room Climate (Cat Room BestCon Puck + Kasa Smart Plug!) ---
        if command_type in ("cat_ac_warm", "cat_ac_cool", "cat_ac_off", "cat_ac_display_off"):
            explicit_cat_puck = str(payload.get("puckIp", "") or self.settings.get("catPuckIp", "")).strip()
            if explicit_cat_puck:
                self.puck.cat_puck_ip = explicit_cat_puck
            if command_type in ("cat_ac_warm", "cat_ac_cool") and "cat_ac_display_off" in self.puck.codes:
                await loop.run_in_executor(None, self.puck.send_slot_sync, "cat_ac_display_off")
                await asyncio.sleep(0.75)
            return await loop.run_in_executor(None, self.puck.send_slot_sync, command_type)

        if command_type == "discover_plugs":
            plugs = await self.kasa.discover()
            return {"ok": True, "plugs": plugs, "catPlugIp": self.kasa.cat_plug_ip}

        if command_type == "cat_pad_on":
            return await self.kasa.set_cat_pad(True, str(payload.get("plugIp", "")))

        if command_type == "cat_pad_off":
            return await self.kasa.set_cat_pad(False, str(payload.get("plugIp", "")))

        # --- Roku TV Bedtime Warm / No-Blue Mode + Sleep Auto-Off + Morning Restore ---
        if command_type == "discover_roku":
            explicit = str(payload.get("ip", "")).strip()
            if explicit:
                info = await self.roku.get_device_info(explicit)
                return {"ok": bool(info.get("ok")), "roku": info}
            ips = await loop.run_in_executor(None, self.roku.discover_sync, 2.5)
            if ips:
                info = await self.roku.get_device_info(ips[0])
                return {"ok": True, "roku": info, "ips": ips}
            return {"ok": False, "ips": [], "message": "No Roku TV answered on home Wi-Fi yet. Check Settings -> System -> Advanced -> Control by mobile apps -> Enabled."}

        if command_type == "tv_night_mode_on":
            return await self.roku.set_night_mode(
                explicit_ip=str(payload.get("ip", "")),
                macro_str=str(payload.get("macro", VERIFIED_ROKU_NIGHT_MACRO)),
                delay_ms=int(payload.get("delayMs", 650)),
                ir_puck=self.puck,
                loop=loop,
                force=bool(payload.get("force", False)),
            )

        if command_type == "tv_power_off":
            return await self.roku.power_off(
                explicit_ip=str(payload.get("ip", "")),
                ir_puck=self.puck,
                loop=loop,
                used_night_mode=bool(payload.get("usedNightMode", False)),
            )

        if command_type == "roku_key":
            raw_key = str(payload.get("key", "")).strip()
            canonical = next((k for k in RokuTvController.ALLOWED_ECP_KEYS if k.lower() == raw_key.lower()), None)
            if not canonical:
                return {"ok": False, "message": f"Unsupported Roku key: {raw_key}"}
            explicit_ip = str(payload.get("ip", "")).strip()
            if canonical == "PowerOff":
                return await self.roku.power_off(explicit_ip=explicit_ip, ir_puck=self.puck, loop=loop, used_night_mode=False)
            ip = await self.roku._resolve_ip(explicit_ip, loop)
            if not ip:
                return {"ok": False, "message": "Roku TV not found on home Wi-Fi."}
            ok = await self.roku._send_ecp_key(ip, canonical)
            if ok and canonical == "PowerOn":
                self.roku.last_power_mode = "PowerOn"
            return {"ok": ok, "ip": ip, "key": canonical, "mode": "wifi"}

        if command_type == "tv_morning_restore":
            return await self.roku.morning_restore_normal(
                explicit_ip=str(payload.get("ip", "")),
                macro_str=str(payload.get("macro", VERIFIED_ROKU_NORMAL_MACRO)),
                delay_ms=int(payload.get("delayMs", 650)),
                wake_wait_sec=float(payload.get("wakeWaitSec", 6.0)),
                ir_puck=self.puck,
                loop=loop,
            )

        # --- Morning Up-and-Moving Pandora Auto-Play & Mobile Music Remote ---
        if command_type == "pandora_play":
            url = str(payload.get("stationUrl", "") or self.settings.get("pandoraStationUrl", ""))
            if payload.get("volumePct") is not None:
                await loop.run_in_executor(None, self.audio_ctrl.set_volume_sync, int(payload["volumePct"]))
            self._emit_pc_ui_event("stop_sleep_audio", {"reason": "Starting Pandora"})
            res = self.pandora.play_station(url)
            if res.get("ok") and sys.platform.startswith("win"):
                async def _auto_press_play():
                    await asyncio.sleep(5.0)
                    await loop.run_in_executor(None, self.audio_ctrl.media_command_sync, "play_pause")
                asyncio.create_task(_auto_press_play())
            return res

        if command_type == "pandora_stop":
            self.pandora.active = False
            self._emit_pc_ui_event("stop_sleep_audio", {"reason": "Stopped from mobile / schedule"})
            return await loop.run_in_executor(None, self.audio_ctrl.media_command_sync, "stop")

        if command_type == "volume_set":
            pct = int(payload.get("volumePct", 55))
            return await loop.run_in_executor(None, self.audio_ctrl.set_volume_sync, pct, not self.windows_quiet_active)

        if command_type == "volume_step":
            delta = int(payload.get("delta", 5))
            return await loop.run_in_executor(None, self.audio_ctrl.step_volume_sync, delta, not self.windows_quiet_active)

        if command_type == "volume_mute_toggle":
            return await loop.run_in_executor(None, self.audio_ctrl.toggle_mute_sync, not self.windows_quiet_active)

        if command_type in ("media_play_pause", "media_next", "media_prev", "media_stop"):
            act = command_type.replace("media_", "")
            if act == "stop":
                self.pandora.active = False
            return await loop.run_in_executor(None, self.audio_ctrl.media_command_sync, act)

        if command_type == "windows_quiet_on":
            self.windows_quiet_active = True
            self.sleep_session_active = True
            self._save_runtime_state()
            return await loop.run_in_executor(None, self.audio_ctrl.set_windows_quiet_mode_sync, True)

        if command_type == "windows_quiet_off":
            self.windows_quiet_active = False
            self.sleep_session_active = False
            self.lifx.clear_cycle_enforcement()
            self._save_runtime_state()
            return await loop.run_in_executor(None, self.audio_ctrl.set_windows_quiet_mode_sync, False)

        if command_type == "turn_screen_off":
            delay_sec = max(0.4, min(60.0, float(payload.get("delaySec", 1.0))))
            minimize_solace = bool(payload.get("minimizeSolace", False))

            async def _delayed_off():
                await asyncio.sleep(delay_sec)
                await loop.run_in_executor(None, _turn_windows_display_off_sync, minimize_solace)

            if delay_sec <= 1.5:
                await asyncio.sleep(delay_sec)
                return await loop.run_in_executor(None, _turn_windows_display_off_sync, minimize_solace)
            asyncio.create_task(_delayed_off())
            return {"ok": True, "scheduledScreenOffSec": delay_sec}

        if command_type == "self_update":
            if not sys.platform.startswith("win"):
                return {"ok": False, "message": "Automatic Windows background update only runs on Windows PC."}
            default_upd_url = "https://github.com/DickTurkey/solace-sleep/releases/latest/download/SolaceSleepSetup.exe"
            upd_url = str(payload.get("url") or default_upd_url).strip()
            allowed_prefixes = ("https://github.com/DickTurkey/solace-sleep/", "https://solacesleep.us/")
            if any(ch in upd_url for ch in ("'", '"', " ", "\t", "\n", "\r", ";", "`")) or not upd_url.startswith(allowed_prefixes):
                return {"ok": False, "message": "Invalid update download URL."}
            ps_upd = (
                "$ProgressPreference = 'SilentlyContinue'; "
                "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; "
                "$tmp = Join-Path $env:TEMP 'SolaceSleepSetup_AutoUpdate.exe'; "
                f"Invoke-WebRequest -Uri '{upd_url}' -OutFile $tmp -UseBasicParsing; "
                "if ((Test-Path $tmp) -and ((Get-Item $tmp).Length -gt 1000000)) { "
                "Unblock-File -Path $tmp -ErrorAction SilentlyContinue; "
                "Start-Sleep -Milliseconds 600; "
                "Start-Process -FilePath $tmp -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' "
                "}"
            )
            try:
                subprocess.Popen(
                    ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_upd],
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    close_fds=True,
                )
                return {"ok": True, "updating": True, "hubBuild": HUB_BUILD}
            except Exception as exc:
                return {"ok": False, "message": str(exc)}

        # --- Remote PC Sleep Session & Sleep Audio Forwarding (Mobile -> Bedside PC Browser!) ---
        if command_type in ("pc_start_sleep", "pc_stop_sleep", "pc_stop_audio", "pc_preview_audio"):
            self._emit_pc_ui_event(command_type, payload)
            return {"ok": True, "forwarded": command_type}

        # --- Master Daily All-Off Shutoff (7:20 AM or Manual 1-Tap Turn Everything Off!) ---
        if command_type == "master_all_off":
            if self._cold_rescue_task and not self._cold_rescue_task.done():
                self._cold_rescue_task.cancel()
            prev_preheat = getattr(self, "_preheat_auto_off_task", None)
            if prev_preheat and not prev_preheat.done():
                prev_preheat.cancel()
            raw_targets = payload.get("targets") or self.settings.get("masterAllOffTargets") or {}
            t = {
                "heat": raw_targets.get("heat", True),
                "ac": raw_targets.get("ac", True),
                "downstairs": raw_targets.get("downstairs", True),
                "bedPad": raw_targets.get("bedPad", True),
                "catPad": raw_targets.get("catPad", True),
                "light": raw_targets.get("light", True),
                "tv": raw_targets.get("tv", True),
                "music": raw_targets.get("music", True),
            }
            done = []
            if t["heat"] and self.fireplace_heat_active:
                r_fp = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")
                if r_fp.get("ok"):
                    self.fireplace_heat_active = False
                    self._save_runtime_state()
                await asyncio.sleep(0.4)
                done.append("heat")
            if t["ac"]:
                r_ac = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")
                if r_ac.get("ok"):
                    self.ac_led_silenced = False
                    self._save_runtime_state()
                await asyncio.sleep(0.4)
                done.append("ac")
            if t["downstairs"]:
                await loop.run_in_executor(None, self.puck.send_slot_sync, "downstairs_heat_off")
                await asyncio.sleep(0.4)
                done.append("downstairs")
            if t["bedPad"]:
                await loop.run_in_executor(None, self.puck.send_slot_sync, "bed_pad_off")
                done.append("bedPad")
            if t["catPad"]:
                await self.kasa.set_cat_pad(False, str(self.settings.get("catPadPlugIp", "")))
                done.append("catPad")
            if t["light"]:
                self.lifx.cancel_ramp()
                self.lifx.clear_cycle_enforcement()
                self.lifx.set_power(False, duration_ms=1200)
                self.corner_lamp.cancel_ramp()
                if self.corner_lamp.address:
                    await self.corner_lamp.set_power(False)
                done.append("light")
            if t["tv"]:
                await self.roku.power_off(
                    explicit_ip=str(self.settings.get("rokuTvIp", "")),
                    ir_puck=self.puck,
                    loop=loop,
                    used_night_mode=False,
                )
                done.append("tv")
            self.sleep_session_active = False
            self.windows_quiet_active = False
            self._emit_pc_ui_event("pc_stop_sleep", {"reason": "Master All-Off"})
            self._save_runtime_state()
            await loop.run_in_executor(None, self.audio_ctrl.set_windows_quiet_mode_sync, False)
            if t["music"]:
                self.pandora.active = False
                await loop.run_in_executor(None, self.audio_ctrl.media_command_sync, "stop")
                done.append("music")
            return {"ok": True, "turnedOff": done, "message": f"Master All-Off completed ({len(done)} systems shut off)."}

        return {"ok": False, "message": f"Unknown command: {command_type}"}

    async def _upload_ir_code_to_cloud(self, payload: Dict[str, Any], code_b64: str):
        cloud_url = self.config.get("cloud_url")
        token = self.config.get("hub_token")
        if not cloud_url or not token:
            return
        try:
            async with ClientSession() as sess:
                await sess.post(
                    f"{cloud_url}/api/ir-codes",
                    headers={"Authorization": f"Bearer {token}"},
                    json={
                        "slotKey": payload.get("slotKey"),
                        "label": payload.get("label"),
                        "deviceGroup": payload.get("deviceGroup", "other"),
                        "codeB64": code_b64,
                    },
                    timeout=10,
                )
        except Exception as exc:
            print(f"[Cloud] IR sync skipped: {exc}")

    def pair_cloud(self, cloud_url: str, hub_token: str) -> Dict[str, Any]:
        clean_url = str(cloud_url or "").strip().rstrip("/")
        clean_tok = str(hub_token or "").strip()
        if not clean_url.startswith(("http://", "https://")) or not clean_tok.startswith("solace_hub_"):
            return {"ok": False, "message": "Invalid Cloud URL or Pairing Key."}
        self.config["cloud_url"] = clean_url
        self.config["hub_token"] = clean_tok
        try:
            CONFIG_FILE.write_text(
                json.dumps({"port": int(self.config.get("port", 8765)), "cloud_url": clean_url, "hub_token": clean_tok}, indent=2),
                "utf-8",
            )
        except Exception as exc:
            print(f"[Cloud] Could not write hub_config.json: {exc}")
        if self._cloud_sync_task is None or self._cloud_sync_task.done():
            self._cloud_sync_task = asyncio.create_task(self.cloud_sync_loop())
        print(f"[Cloud] Auto-paired to {clean_url}!")
        return {"ok": True, "cloudPaired": True, "cloudUrl": clean_url}

    async def cloud_sync_loop(self):
        cloud_url = self.config.get("cloud_url")
        token = self.config.get("hub_token")
        if not cloud_url or not token:
            print("[Cloud] Standing by in Local Mode — sign into Solace in your browser to auto-pair Cloud Sync!")
            return

        print(f"[Cloud] Syncing with {cloud_url} every 2 seconds for instant mobile remote control...")

        # Initial pull of any IR codes already saved in Cloudflare D1
        try:
            headers = {"Authorization": f"Bearer {token}"}
            async with ClientSession() as sess:
                async with sess.get(f"{cloud_url}/api/ir-codes", headers=headers, timeout=10) as r:
                    if r.status == 200:
                        data = await r.json()
                        for c in data.get("codes", []):
                            self.puck.codes[c["slot_key"]] = {
                                "slotKey": c["slot_key"],
                                "label": c["label"],
                                "deviceGroup": c["device_group"],
                                "codeB64": c["code_b64"],
                            }
                        self.puck._save_local_codes()
        except Exception:
            pass

        while True:
            cloud_url = self.config.get("cloud_url")
            token = self.config.get("hub_token")
            if not cloud_url or not token:
                await asyncio.sleep(3.0)
                continue
            headers = {"Authorization": f"Bearer {token}"}
            try:
                async with ClientSession() as sess:
                    async with sess.post(
                        f"{cloud_url}/api/hub/heartbeat",
                        headers=headers,
                        json={"status": self.get_status_dict(include_live_hr=False)},
                        timeout=12,
                    ) as resp:
                        if resp.status == 200:
                            data = await resp.json()
                            if data.get("settings"):
                                self._save_cached_settings(data["settings"])
                            if data.get("settingsUpdatedAt"):
                                self.settings_updated_at = data["settingsUpdatedAt"]
                            pending_cmds = data.get("commands", [])
                            for cmd in pending_cmds:
                                try:
                                    result = await self.execute_command(cmd["commandType"], cmd.get("payload") or {})
                                except Exception as cmd_exc:
                                    print(f"[Cloud] Command error ({cmd.get('commandType')}): {cmd_exc}")
                                    result = {"ok": False, "message": str(cmd_exc)}
                                await sess.post(
                                    f"{cloud_url}/api/hub/command/{cmd['id']}/complete",
                                    headers=headers,
                                    json={"ok": bool(result.get("ok", True)), "result": result},
                                    timeout=10,
                                )
                            if pending_cmds:
                                await sess.post(
                                    f"{cloud_url}/api/hub/heartbeat",
                                    headers=headers,
                                    json={"status": self.get_status_dict(include_live_hr=False)},
                                    timeout=10,
                                )
            except Exception as exc:
                print(f"[Cloud] Heartbeat retry ({exc})")
            await asyncio.sleep(2.0)

    def build_http_app(self) -> web.Application:
        @web.middleware
        async def cors_middleware(request: web.Request, handler):
            if request.method == "OPTIONS":
                resp = web.Response(status=204)
            else:
                resp = await handler(request)
            resp.headers["Access-Control-Allow-Origin"] = "*"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, Access-Control-Request-Private-Network"
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
            return resp

        app = web.Application(middlewares=[cors_middleware])

        async def handle_status(_req):
            return web.json_response(self.get_status_dict())

        async def handle_pair(req):
            body = await req.json()
            res = self.pair_cloud(body.get("cloudUrl", ""), body.get("hubToken", ""))
            return web.json_response(res)

        async def handle_settings(req):
            body = await req.json()
            self._save_cached_settings(body.get("settings", body))
            return web.json_response({"ok": True})

        async def handle_command(req):
            body = await req.json()
            res = await self.execute_command(body.get("commandType", ""), body.get("payload") or {})
            return web.json_response(res)

        async def handle_ir_codes(_req):
            return web.json_response({"codes": list(self.puck.codes.values())})

        app.router.add_get("/status", handle_status)
        app.router.add_post("/pair", handle_pair)
        app.router.add_post("/settings", handle_settings)
        app.router.add_post("/command", handle_command)
        app.router.add_get("/ir-codes", handle_ir_codes)
        return app

    async def windows_quiet_watchdog_loop(self):
        """Continuously keeps newly-spawned Windows background apps & System Sounds muted at 0 dB overnight."""
        loop = asyncio.get_running_loop()
        while True:
            await asyncio.sleep(120.0)
            if self.windows_quiet_active and sys.platform.startswith("win"):
                try:
                    await loop.run_in_executor(None, self.audio_ctrl.set_windows_quiet_mode_sync, True)
                except Exception:
                    pass

    async def hardware_watchdog_loop(self):
        """Automatically re-discovers LIFX bulbs, BestCon pucks, or Roku TV if switched on after PC boot."""
        loop = asyncio.get_running_loop()
        while True:
            await asyncio.sleep(45.0)
            try:
                if not self.lifx.lights:
                    await loop.run_in_executor(None, self.lifx.discover_sync, 1.5)
                if self.corner_lamp.address and not self.corner_lamp.connected:
                    await self.corner_lamp.ensure_connected()
                if self.puck.device is None:
                    await loop.run_in_executor(None, self.puck.discover_sync, 2)
                if not self.roku.ip:
                    ips = await loop.run_in_executor(None, self.roku.discover_sync, 1.5)
                    if ips:
                        await self.roku.get_device_info(ips[0])
                await loop.run_in_executor(None, self.audio_ctrl.get_volume_sync)
            except Exception:
                pass

    async def light_cycle_watchdog_loop(self):
        """Continuously verifies bedroom lights every 3s and snaps reconnected/wall-switched bulbs back to their exact sleep cycle."""
        loop = asyncio.get_running_loop()
        tick = 0
        while True:
            await asyncio.sleep(3.0)
            tick += 1
            try:
                if self.lifx._enforce_cycle:
                    await loop.run_in_executor(None, self.lifx.enforce_cycle_sync)
                if tick % 2 == 0 and self.corner_lamp.address and self.lifx._enforce_cycle and self.corner_lamp.sync_with_lifx:
                    if not self.corner_lamp.connected:
                        reconnected = await self.corner_lamp.ensure_connected()
                        if reconnected:
                            target = self.lifx.compute_current_target()
                            if target:
                                if not target["power"]:
                                    await self.corner_lamp.set_power(False)
                                else:
                                    await self.corner_lamp.set_hsbk(
                                        target["hue"],
                                        target["sat"],
                                        target["bri"],
                                        target["kel"],
                                    )
            except Exception as exc:
                print(f"[LightWatchdog] Note: {exc}")

    async def overnight_sleep_guardian_loop(self):
        """Hardware-level Consolidated Stage N2 sleep detector via Coospo armband: turns LIFX 0% off & Roku TV off ONLY once genuinely asleep."""
        baseline_samples: List[int] = []
        baseline_rmssd_samples: List[int] = []
        baseline_hr: Optional[float] = None
        baseline_rmssd: Optional[float] = None
        calm_drop_sec: float = 0.0
        calm_floor_sec: float = 0.0
        unbroken_quiet_sec: float = 0.0
        epoch_samples: List[int] = []
        epoch_means: List[float] = []
        last_epoch_ts: float = 0.0
        recent_hrs: List[int] = []
        while True:
            await asyncio.sleep(5.0)
            try:
                now = datetime.now()
                in_sleep_hours = now.hour >= 20 or now.hour < 11
                if not in_sleep_hours or not self.sleep_session_active:
                    baseline_samples.clear()
                    baseline_rmssd_samples.clear()
                    baseline_hr = None
                    baseline_rmssd = None
                    calm_drop_sec = 0.0
                    calm_floor_sec = 0.0
                    unbroken_quiet_sec = 0.0
                    epoch_samples.clear()
                    epoch_means.clear()
                    last_epoch_ts = 0.0
                    recent_hrs.clear()
                    continue
                night_key = (now - timedelta(hours=12)).strftime("%Y-%m-%d")
                if self._night_auto_dark_date == night_key:
                    continue
                hr_age = (time.time() - self.armband.last_packet_ts) if self.armband.last_packet_ts > 0 else 999.0
                if hr_age > 8.0 or not (self.armband.connected and self.armband.present and self.armband.hr and self.armband.hr > 35):
                    continue
                hr = int(self.armband.hr)
                now_ts = time.time()
                recent_hrs.append(hr)
                if len(recent_hrs) > 12:
                    recent_hrs.pop(0)
                slope_15s = (hr - recent_hrs[-4]) if len(recent_hrs) >= 4 else 0
                mean_60s = sum(recent_hrs) / len(recent_hrs)

                epoch_samples.append(hr)
                if last_epoch_ts == 0.0:
                    last_epoch_ts = now_ts
                epoch_jump = 0.0
                if now_ts - last_epoch_ts >= 30.0 and len(epoch_samples) >= 4:
                    e_mean = sum(epoch_samples) / len(epoch_samples)
                    if epoch_means:
                        epoch_jump = e_mean - epoch_means[-1]
                    epoch_means.append(e_mean)
                    if len(epoch_means) > 14:
                        epoch_means.pop(0)
                    epoch_samples.clear()
                    last_epoch_ts = now_ts

                if baseline_hr is None:
                    baseline_samples.append(hr)
                    if self.armband.rmssd is not None:
                        baseline_rmssd_samples.append(int(self.armband.rmssd))
                    if len(baseline_samples) >= 42:
                        s_base = sorted(baseline_samples)
                        baseline_hr = float(s_base[len(s_base) // 2])
                        if baseline_rmssd_samples:
                            baseline_rmssd = float(sum(baseline_rmssd_samples) / len(baseline_rmssd_samples))
                    continue

                body_shift = self.armband.movement >= 13.5
                orienting_spike = slope_15s >= 5 or epoch_jump >= 3.2
                if (body_shift or orienting_spike or unbroken_quiet_sec < 75.0) and hr > baseline_hr and hr < 122:
                    baseline_hr = baseline_hr * 0.90 + hr * 0.10

                if body_shift or slope_15s >= 7:
                    unbroken_quiet_sec = 0.0
                    calm_drop_sec = max(0.0, calm_drop_sec - 90.0)
                    calm_floor_sec = max(0.0, calm_floor_sec - 120.0)
                elif orienting_spike:
                    unbroken_quiet_sec = max(0.0, unbroken_quiet_sec - 25.0)
                    calm_drop_sec = max(0.0, calm_drop_sec - 10.0)
                    calm_floor_sec = max(0.0, calm_floor_sec - 10.0)
                else:
                    unbroken_quiet_sec += 5.0

                req_drop = max(5.5, baseline_hr * 0.085)
                vagal_rise = (
                    self.armband.rmssd is not None
                    and baseline_rmssd is not None
                    and self.armband.rmssd >= baseline_rmssd * 1.28
                )
                has_drop = (mean_60s <= baseline_hr - req_drop) or (vagal_rise and mean_60s <= baseline_hr - 3.5)
                near_floor = mean_60s <= 64.0 and (
                    mean_60s <= baseline_hr - 3.5 or (vagal_rise and mean_60s <= baseline_hr - 2.5)
                )

                if not body_shift and not orienting_spike and has_drop:
                    calm_drop_sec += 5.0
                else:
                    calm_drop_sec = max(0.0, calm_drop_sec - 2.5)

                if not body_shift and not orienting_spike and near_floor:
                    calm_floor_sec += 5.0
                else:
                    calm_floor_sec = max(0.0, calm_floor_sec - 2.5)

                def _epoch_bounce_ok(cnt: int, limit: float) -> bool:
                    if len(epoch_means) < cnt:
                        return False
                    sl = epoch_means[-cnt:]
                    mn = sl[0]
                    mb = 0.0
                    for val in sl[1:]:
                        if val < mn:
                            mn = val
                        elif val - mn > mb:
                            mb = val - mn
                    return mb <= limit and (sl[-1] - sl[0]) <= 1.0

                path1_ok = calm_drop_sec >= 840.0 and unbroken_quiet_sec >= 600.0 and _epoch_bounce_ok(9, 2.0)
                path2_ok = calm_floor_sec >= 1080.0 and unbroken_quiet_sec >= 780.0 and _epoch_bounce_ok(11, 1.8)

                if path1_ok or path2_ok:
                    self._night_auto_dark_date = night_key
                    self._save_runtime_state()
                    s = self.settings or {}
                    print("[SleepGuardian] Consolidated Stage N2 sleep verified by armband - turning off bedside light & Roku TV.")
                    if s.get("lightEnabled", True) and s.get("sunsetAutoOffOnSleep", True) and self.lifx._target_mode != "sunrise":
                        await self.execute_command("light_off", {})
                    if s.get("rokuTvEnabled", True) and s.get("rokuTvAutoOffOnSleep", True):
                        await self.execute_command("tv_power_off", {"ip": s.get("rokuTvIp", "")})
            except Exception as exc:
                print(f"[SleepGuardian] Note: {exc}")

    async def start(self):
        _hold_windows_background_awake_allow_screen_off()
        loop = asyncio.get_running_loop()
        print("==================================================")
        print("  SOLACE BEDROOM HUB — Running Locally on Port", self.config["port"])
        print("==================================================")
        # Initial quick LAN discovery
        lights = await loop.run_in_executor(None, self.lifx.discover_sync, 1.8)
        puck = await loop.run_in_executor(None, self.puck.discover_sync, 2)
        plugs = await self.kasa.discover()
        roku_ips = await loop.run_in_executor(None, self.roku.discover_sync, 1.8)
        if roku_ips:
            await self.roku.get_device_info(roku_ips[0])
        elif self.roku.ip:
            await self.roku.get_device_info(self.roku.ip)
        if self.corner_lamp.address:
            asyncio.create_task(self.corner_lamp.ensure_connected())
        puck_str = f"Ready ({len(self.puck.pucks)} found: {puck['ip']}{', downstairs ' + puck['downstairsIp'] if puck.get('downstairsIp') else ''})" if puck else "Standby"
        roku_str = f"{self.roku.name} ({self.roku.ip})" if self.roku.ip else "Standby"
        await loop.run_in_executor(None, self.audio_ctrl.get_volume_sync)
        print(f"[Startup] LIFX bulbs: {len(lights)} | BestCon Pucks: {puck_str} | Kasa Plugs: {len(plugs)} | Roku TV: {roku_str} | PC Vol: {self.audio_ctrl.volume_pct}% | {self.scheduler.get_next_summary(self.settings)}")

        asyncio.create_task(self.armband.run_forever())
        self._cloud_sync_task = asyncio.create_task(self.cloud_sync_loop())
        asyncio.create_task(self.scheduler.run_forever())
        asyncio.create_task(self.windows_quiet_watchdog_loop())
        asyncio.create_task(self.hardware_watchdog_loop())
        asyncio.create_task(self.light_cycle_watchdog_loop())
        asyncio.create_task(self.overnight_sleep_guardian_loop())

        runner = web.AppRunner(self.build_http_app())
        await runner.setup()
        port = int(self.config["port"])
        site_v4 = web.TCPSite(runner, "127.0.0.1", port)
        await site_v4.start()
        try:
            site_v6 = web.TCPSite(runner, "::1", port)
            await site_v6.start()
        except Exception:
            pass
        print(f"[Ready] Open Solace in your browser — Local Hub active at http://localhost:{port}")
        while True:
            await asyncio.sleep(3600)


if __name__ == "__main__":
    try:
        asyncio.run(SolaceBedroomHub().start())
    except KeyboardInterrupt:
        print("\nSolace Bedroom Hub stopped cleanly.")
