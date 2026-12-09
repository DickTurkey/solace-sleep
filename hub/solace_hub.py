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
import socket
import struct
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from aiohttp import web, ClientSession

try:
    import broadlink
except ImportError:
    broadlink = None

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    BleakClient = None
    BleakScanner = None

BASE_DIR = Path(__file__).resolve().parent
CONFIG_FILE = BASE_DIR / "hub_config.json"
IR_STORE_FILE = BASE_DIR / "ir_codes_local.json"

HR_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb"
HR_CHAR_UUID = "00002a37-0000-1000-8000-00805f9b34fb"
LIFX_PORT = 56700


# =============================================================================
# 1. NATIVE LIFX LAN ENGINE (UDP 56700 — ZERO EXTERNAL LIFX DEPENDENCIES)
# =============================================================================
class LifxLanController:
    """Pure-Python LIFX LAN binary protocol (zero cloud, zero LIFX app needed)."""

    def __init__(self):
        self.lights: Dict[str, Dict[str, Any]] = {}  # mac_hex -> {ip, mac_bytes, label}
        self._source_id = 0x534F4C43  # 'SOLC'
        self._seq = 1
        self._active_ramp_task: Optional[asyncio.Task] = None

    def _next_seq(self) -> int:
        self._seq = (self._seq + 1) % 256
        return self._seq

    def _build_packet(self, msg_type: int, payload: bytes = b"", target: bytes = b"\x00" * 8, tagged: bool = False) -> bytes:
        size = 36 + len(payload)
        # Frame: size (H), protocol/addressable/tagged/origin (H), source (I)
        flags = 1024 | (1 << 12) | ((1 << 13) if tagged else 0)
        frame = struct.pack("<HHI", size, flags, self._source_id)
        # Frame Address: target (8s), reserved (6s), flags (B), sequence (B)
        addr = struct.pack("<8s6sBB", target[:8].ljust(8, b"\x00"), b"\x00" * 6, 0x01, self._next_seq())
        # Protocol Header: reserved (Q), type (H), reserved (H)
        proto = struct.pack("<QHH", 0, msg_type, 0)
        return frame + addr + proto + payload

    def discover_sync(self, timeout: float = 2.0) -> List[Dict[str, Any]]:
        found: Dict[str, Dict[str, Any]] = {}
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(0.35)
        try:
            sock.bind(("", 0))
            pkt = self._build_packet(2, b"", tagged=True)  # GetService (2)
            sock.sendto(pkt, ("255.255.255.255", LIFX_PORT))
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
            self.lights = found
        return [{"ip": v["ip"], "mac": v["mac"], "label": v["label"]} for v in self.lights.values()]

    def _send_to_all(self, msg_type: int, payload: bytes):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            if self.lights:
                for light in self.lights.values():
                    pkt = self._build_packet(msg_type, payload, target=light["target"], tagged=False)
                    sock.sendto(pkt, (light["ip"], LIFX_PORT))
            else:
                # Broadcast fallback so bulbs respond even before manual scan
                pkt = self._build_packet(msg_type, payload, tagged=True)
                sock.sendto(pkt, ("255.255.255.255", LIFX_PORT))
        finally:
            sock.close()

    def set_power(self, on: bool, duration_ms: int = 1200):
        level = 65535 if on else 0
        payload = struct.pack("<HI", level, max(0, int(duration_ms)))
        self._send_to_all(117, payload)  # SetPower (117)

    def set_hsbk(self, hue_deg: float, sat_pct: float, bri_pct: float, kelvin: int = 2500, duration_ms: int = 1500):
        hue = int((hue_deg % 360.0) / 360.0 * 65535)
        sat = int(max(0.0, min(100.0, sat_pct)) / 100.0 * 65535)
        bri = int(max(0.0, min(100.0, bri_pct)) / 100.0 * 65535)
        kel = max(1500, min(9000, int(kelvin)))
        # SetColor (102): reserved(B), hue(H), sat(H), bri(H), kelvin(H), duration(I)
        payload = struct.pack("<BHHHHI", 0, hue, sat, bri, kel, max(0, int(duration_ms)))
        self._send_to_all(102, payload)

    def cancel_ramp(self):
        if self._active_ramp_task and not self._active_ramp_task.done():
            self._active_ramp_task.cancel()
        self._active_ramp_task = None

    def start_sunset(self, duration_min: float = 25, start_warmth_k: int = 2600, end_zero_blue_red: bool = True):
        self.cancel_ramp()

        async def _runner():
            total_sec = max(15.0, float(duration_min) * 60.0)
            steps = max(8, int(total_sec / 10))
            step_sec = total_sec / steps
            step_ms = int(step_sec * 1000)

            # Turn on gently at soft warm candle amber (28% max -> keeps melanopic lux low per Brown 2022 / Pan 2023)
            self.set_hsbk(28, 38, 28, start_warmth_k, duration_ms=1500)
            self.set_power(True, duration_ms=1500)
            await asyncio.sleep(1.6)

            for i in range(1, steps + 1):
                t = i / steps
                # Smooth glide: 2600K warm candle -> 1500K ember -> ultra-dim 1% pure zero-blue crimson -> off on sleep
                if end_zero_blue_red:
                    if t < 0.5:
                        u = t / 0.5
                        hue = 28 - 18 * u
                        sat = 38 + 62 * u
                        bri = 28 - 16 * u
                        kel = int(start_warmth_k - (start_warmth_k - 1500) * u)
                    else:
                        u = (t - 0.5) / 0.5
                        hue = max(0, 10 * (1 - u))
                        sat = 100
                        bri = max(1.0, 12 * ((1 - u) ** 1.5))
                        kel = 1500
                else:
                    hue = 28
                    sat = 38
                    bri = max(1.0, 28 * ((1 - t) ** 1.5))
                    kel = int(start_warmth_k - (start_warmth_k - 1500) * t)

                self.set_hsbk(hue, sat, bri, kel, duration_ms=step_ms)
                await asyncio.sleep(step_sec)

        self._active_ramp_task = asyncio.create_task(_runner())

    def start_sunrise(self, duration_min: float = 30, start_pct: float = 1, max_pct: float = 85, end_warmth_k: int = 6000):
        self.cancel_ramp()

        async def _runner():
            total_sec = max(15.0, float(duration_min) * 60.0)
            steps = max(12, int(total_sec / 10))
            step_sec = total_sec / steps
            step_ms = int(step_sec * 1000)

            # Start at barely-visible 1% zero-blue deep crimson ember BEFORE turning power on
            self.set_hsbk(0, 100, max(1.0, start_pct), 1500, duration_ms=400)
            await asyncio.sleep(0.45)
            self.set_power(True, duration_ms=2500)

            for i in range(1, steps + 1):
                t = i / steps
                # Human eye perceives brightness logarithmically -> exponential t^2.2 feels like a real sunrise!
                bri = start_pct + (max_pct - start_pct) * (t ** 2.2)

                if t < 0.25:
                    # Deep dawn ember red -> fiery orange
                    u = t / 0.25
                    hue = 0 + 18 * u
                    sat = 100
                    kel = 1500
                elif t < 0.60:
                    # Fiery orange -> warm golden sunlight
                    u = (t - 0.25) / 0.35
                    hue = 18 + 20 * u
                    sat = 100 - 65 * u
                    kel = int(1500 + 1500 * u)
                else:
                    # Golden sunlight -> crisp circadian morning daylight
                    u = (t - 0.60) / 0.40
                    hue = 38
                    sat = max(0, 35 * (1 - u))
                    kel = int(3000 + (end_warmth_k - 3000) * u)

                self.set_hsbk(hue, sat, bri, kel, duration_ms=step_ms)
                await asyncio.sleep(step_sec)

        self._active_ramp_task = asyncio.create_task(_runner())


# =============================================================================
# 2. BESTCON RM4C MINI WIRELESS IR PUCK (ZERO BROADLINK PHONE APP)
# =============================================================================
class BestConPuckController:
    def __init__(self):
        self.device = None
        self.ip: Optional[str] = None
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

    def discover_sync(self, timeout: int = 4) -> Optional[Dict[str, str]]:
        if broadlink is None:
            return None
        try:
            devices = broadlink.discover(timeout=timeout)
            for d in devices:
                if hasattr(d, "enter_learning") and hasattr(d, "send_data"):
                    d.auth()
                    self.device = d
                    self.ip = d.host[0]
                    return {"ip": self.ip, "model": str(getattr(d, "model", "BestCon RM4C Mini"))}
        except Exception as exc:
            print(f"[Puck] Discovery note: {exc}")
        return None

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
        if not self.device:
            return {"ok": False, "message": "BestCon puck not found on Wi-Fi yet. Run Find Puck first."}

        try:
            self.device.enter_learning()
            deadline = time.time() + timeout_sec
            while time.time() < deadline:
                time.sleep(0.35)
                try:
                    packet = self.device.check_data()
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
        if not entry or not entry.get("codeB64"):
            return {"ok": False, "message": f"Button '{slot_key}' has not been learned yet."}
        if not self.device:
            self.discover_sync(3)
        if not self.device:
            return {"ok": False, "message": "BestCon puck not found on Wi-Fi."}
        try:
            raw = base64.b64decode(entry["codeB64"])
            self.device.send_data(raw)
            return {"ok": True, "slotKey": slot_key}
        except Exception as exc:
            return {"ok": False, "message": f"Send error: {exc}"}


# =============================================================================
# 3. COOSPO HW807 ARMBAND AUTO-MONITOR (BLEAK)
# =============================================================================
class CoospoArmbandMonitor:
    def __init__(self):
        self.connected = False
        self.device_name: Optional[str] = None
        self.hr: Optional[int] = None
        self.rmssd: Optional[int] = None
        self.br: Optional[float] = None
        self.movement: float = 0.0
        self._last_hr: Optional[int] = None
        self._rr_buf: List[tuple] = []

    def _parse_hr(self, _sender: int, data: bytearray):
        if len(data) < 2:
            return
        flags = data[0]
        is_16 = (flags & 0x01) != 0
        has_energy = (flags & 0x08) != 0
        has_rr = (flags & 0x10) != 0
        idx = 1
        hr = struct.unpack_from("<H", data, idx)[0] if is_16 else data[idx]
        idx += 2 if is_16 else 1
        if has_energy:
            idx += 2
        now = time.time()
        if has_rr:
            while idx + 1 < len(data):
                rr_raw = struct.unpack_from("<H", data, idx)[0]
                idx += 2
                rr_ms = (rr_raw / 1024.0) * 1000.0
                if 320 <= rr_ms <= 1900:
                    self._rr_buf.append((now, rr_ms))
            cutoff = now - 60.0
            self._rr_buf = [x for x in self._rr_buf if x[0] >= cutoff]

        if self._last_hr is not None:
            self.movement = min(100.0, abs(hr - self._last_hr) * 5.0)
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
        if len(self._rr_buf) < 18:
            return None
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
        return None

    async def run_forever(self):
        if BleakScanner is None or BleakClient is None:
            print("[Armband] bleak not installed — direct browser Bluetooth still available.")
            return
        while True:
            try:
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
                await asyncio.sleep(5.0)


# =============================================================================
# 4. SOLACE HUB SERVER + CLOUDFLARE CLOUD SYNC BRIDGE
# =============================================================================
class SolaceBedroomHub:
    def __init__(self):
        self.config = self._load_config()
        self.lifx = LifxLanController()
        self.puck = BestConPuckController()
        self.armband = CoospoArmbandMonitor()
        self.settings: Dict[str, Any] = {}

    def _load_config(self) -> Dict[str, Any]:
        cfg = {
            "port": int(os.environ.get("SOLACE_HUB_PORT", "8765")),
            "cloud_url": os.environ.get("SOLACE_CLOUD_URL", "").rstrip("/"),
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

    def get_status_dict(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "lifxCount": len(self.lifx.lights),
            "lifxLabels": [v["label"] for v in self.lifx.lights.values()],
            "puckConnected": self.puck.device is not None,
            "puckIp": self.puck.ip,
            "learnedSlots": list(self.puck.codes.keys()),
            "armbandConnected": self.armband.connected,
            "armbandName": self.armband.device_name,
            "hr": self.armband.hr,
            "rmssd": self.armband.rmssd,
            "br": self.armband.br,
            "movement": self.armband.movement,
        }

    async def execute_command(self, command_type: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        loop = asyncio.get_running_loop()
        print(f"[Hub] Executing: {command_type} {payload}")

        # --- LIFX Lighting ---
        if command_type == "discover_lights":
            lights = await loop.run_in_executor(None, self.lifx.discover_sync, 2.2)
            return {"ok": True, "lights": lights}

        if command_type == "sunset_start":
            self.lifx.start_sunset(
                duration_min=payload.get("durationMin", 25),
                start_warmth_k=payload.get("startWarmthK", 2600),
                end_zero_blue_red=payload.get("endZeroBlueRed", True),
            )
            return {"ok": True}

        if command_type == "sunrise_start":
            self.lifx.start_sunrise(
                duration_min=payload.get("durationMin", 30),
                start_pct=payload.get("startPct", 1),
                max_pct=payload.get("maxPct", 85),
                end_warmth_k=payload.get("endWarmthK", 6000),
            )
            return {"ok": True}

        if command_type == "light_zero_blue":
            # Ultra-dim 8% zero-blue deep red (Pan 2023 PMC10484593: bright red raises alertness; dim red spares melatonin)
            self.lifx.cancel_ramp()
            self.lifx.set_hsbk(0, 100, 8, 1500, duration_ms=1200)
            self.lifx.set_power(True, duration_ms=1200)
            return {"ok": True}

        if command_type == "light_off":
            self.lifx.cancel_ramp()
            self.lifx.set_power(False, duration_ms=2000)
            return {"ok": True}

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
            return await loop.run_in_executor(None, self.puck.send_slot_sync, payload.get("slotKey", ""))

        # --- Compound Overnight Room Actions (Wall AC, Fireplace Heat, Water Bed Pad) ---
        if command_type in ("ac_sleep_cool", "ac_winter_hold"):
            r1 = await loop.run_in_executor(None, self.puck.send_slot_sync, command_type)
            if payload.get("displayOff"):
                await asyncio.sleep(1.2)
                await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_display_off")
            return r1

        if command_type == "ac_step_up":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_step_up")

        if command_type == "ac_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")

        if command_type == "preheat_start":
            source = payload.get("source", "fireplace_only")
            results = []
            if source in ("fireplace_only", "both_boost"):
                results.append(await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_on"))
                await asyncio.sleep(0.8)
            if source in ("ac_heat_only", "both_boost"):
                results.append(await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_heat_on"))
            return {"ok": any(r.get("ok") for r in results), "results": results}

        if command_type == "ac_heat_boost_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off")

        if command_type == "preheat_off":
            source = payload.get("source", "fireplace_only")
            results = []
            if source in ("fireplace_only", "both_boost"):
                results.append(await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off"))
                await asyncio.sleep(0.8)
            if source in ("ac_heat_only", "both_boost"):
                results.append(await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_off"))
            return {"ok": any(r.get("ok") for r in results), "results": results}

        if command_type == "cold_rescue_heat":
            # Automatic armband-triggered heat pulse when sleeper shows cold stress!
            pulse_min = max(3, min(30, int(payload.get("pulseMin", 12))))
            res = await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_on")
            if not res.get("ok"):
                res = await loop.run_in_executor(None, self.puck.send_slot_sync, "ac_heat_on")

            async def _auto_off_rescue():
                await asyncio.sleep(pulse_min * 60)
                await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")

            asyncio.create_task(_auto_off_rescue())
            return {"ok": res.get("ok", False), "pulseMin": pulse_min}

        if command_type == "cold_rescue_heat_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "fireplace_heat_off")

        if command_type == "bed_pad_precool":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "bed_pad_high")

        if command_type == "bed_pad_night_level":
            lvl = payload.get("level", "medium")
            slot = f"bed_pad_{lvl}" if lvl in ("low", "medium", "high") else "bed_pad_medium"
            return await loop.run_in_executor(None, self.puck.send_slot_sync, slot)

        if command_type == "bed_pad_off":
            return await loop.run_in_executor(None, self.puck.send_slot_sync, "bed_pad_off")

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

    async def cloud_sync_loop(self):
        cloud_url = self.config.get("cloud_url")
        token = self.config.get("hub_token")
        if not cloud_url or not token:
            print("[Cloud] Running in Local-Only mode (add cloud_url & hub_token in hub_config.json for remote iPhone/Android sync).")
            return

        print(f"[Cloud] Syncing with {cloud_url} every 5 seconds...")
        headers = {"Authorization": f"Bearer {token}"}

        # Initial pull of any IR codes already saved in Cloudflare D1
        try:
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
            try:
                async with ClientSession() as sess:
                    async with sess.post(
                        f"{cloud_url}/api/hub/heartbeat",
                        headers=headers,
                        json={"status": self.get_status_dict()},
                        timeout=12,
                    ) as resp:
                        if resp.status == 200:
                            data = await resp.json()
                            if data.get("settings"):
                                self.settings = data["settings"]
                            for cmd in data.get("commands", []):
                                result = await self.execute_command(cmd["commandType"], cmd.get("payload") or {})
                                await sess.post(
                                    f"{cloud_url}/api/hub/command/{cmd['id']}/complete",
                                    headers=headers,
                                    json={"ok": result.get("ok", True), "result": result},
                                    timeout=10,
                                )
            except Exception as exc:
                print(f"[Cloud] Heartbeat retry ({exc})")
            await asyncio.sleep(5.0)

    def build_http_app(self) -> web.Application:
        @web.middleware
        async def cors_middleware(request: web.Request, handler):
            if request.method == "OPTIONS":
                resp = web.Response(status=204)
            else:
                resp = await handler(request)
            resp.headers["Access-Control-Allow-Origin"] = "*"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
            return resp

        app = web.Application(middlewares=[cors_middleware])

        async def handle_status(_req):
            return web.json_response(self.get_status_dict())

        async def handle_settings(req):
            body = await req.json()
            self.settings = body.get("settings", body)
            return web.json_response({"ok": True})

        async def handle_command(req):
            body = await req.json()
            res = await self.execute_command(body.get("commandType", ""), body.get("payload") or {})
            return web.json_response(res)

        async def handle_ir_codes(_req):
            return web.json_response({"codes": list(self.puck.codes.values())})

        app.router.add_get("/status", handle_status)
        app.router.add_post("/settings", handle_settings)
        app.router.add_post("/command", handle_command)
        app.router.add_get("/ir-codes", handle_ir_codes)
        return app

    async def start(self):
        loop = asyncio.get_running_loop()
        print("==================================================")
        print("  SOLACE BEDROOM HUB — Running Locally on Port", self.config["port"])
        print("==================================================")
        # Initial quick LAN discovery
        lights = await loop.run_in_executor(None, self.lifx.discover_sync, 1.8)
        puck = await loop.run_in_executor(None, self.puck.discover_sync, 2)
        print(f"[Startup] LIFX bulbs found: {len(lights)} | BestCon Puck: {'Ready (' + puck['ip'] + ')' if puck else 'Standby'}")

        asyncio.create_task(self.armband.run_forever())
        asyncio.create_task(self.cloud_sync_loop())

        runner = web.AppRunner(self.build_http_app())
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", int(self.config["port"]))
        await site.start()
        print(f"[Ready] Open Solace in your browser — Local Hub active at http://localhost:{self.config['port']}")
        while True:
            await asyncio.sleep(3600)


if __name__ == "__main__":
    try:
        asyncio.run(SolaceBedroomHub().start())
    except KeyboardInterrupt:
        print("\nSolace Bedroom Hub stopped cleanly.")
