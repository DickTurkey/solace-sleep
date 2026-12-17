/**
 * ble-armband.js — Direct Web Bluetooth Manager for Coospo HW807 Armband.
 *
 * Works natively in Chrome/Edge on Windows PC (Surface Pro), Mac, Android,
 * and Bluefy browser on iOS. Extracts:
 * - Live Heart Rate (bpm)
 * - Exact Beat-to-Beat Intervals (RR ms)
 * - Calmness / Recovery Score (RMSSD ms)
 * - Natural Breathing Rate & Smooth Breathing Wave (via Respiratory Sinus Arrhythmia)
 * - Restlessness / Arousal Proxy (for instant burst shutoff & AC Cold Guard)
 */

const HR_SERVICE_UUID = 0x180d;
const HR_MEASUREMENT_CHAR_UUID = 0x2a37;

export class BleArmbandManager {
  constructor({ onReading, onStatusChange }) {
    this.onReading = onReading;
    this.onStatusChange = onStatusChange;
    this.device = null;
    this.server = null;
    this.characteristic = null;
    this.connected = false;
    this.manualDisconnect = false;

    this.rrBuffer = [];
    this.hrBuffer = [];
    this.lastHr = null;
    this._smoothMove = 2;
    this._lastEstimatedBr = null;
    this._lastEstimatedBrTs = 0;
    this._pulsePhase = 0;
    this._lastPacketTs = 0;
    this._onCharChanged = (e) => this._parsePacket(e);
    this._onGattDisconnected = () => this._handleDisconnect();
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect() {
    if (!BleArmbandManager.isSupported()) {
      throw new Error(
        'Direct Bluetooth is not built into Safari on iPhone. Either run your Bedroom Hub on your Surface Pro/Mac (it streams live to your iPhone automatically), or open this page in Chrome/Edge on PC, Mac, or Android.'
      );
    }

    this.disconnect();
    this.manualDisconnect = false;
    this._emit('connecting', 'Searching for your Coospo armband...');

    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [HR_SERVICE_UUID] }],
    });
    this.device.removeEventListener('gattserverdisconnected', this._onGattDisconnected);
    this.device.addEventListener('gattserverdisconnected', this._onGattDisconnected);
    await this._connectGatt();
  }

  async _connectGatt() {
    if (!this.device) return;
    this._emit('connecting', `Connecting to ${this.device.name || 'Armband'}...`);
    if (this.characteristic) {
      try { this.characteristic.removeEventListener('characteristicvaluechanged', this._onCharChanged); } catch {}
    }
    this.server = await this.device.gatt.connect();
    const svc = await this.server.getPrimaryService(HR_SERVICE_UUID);
    this.characteristic = await svc.getCharacteristic(HR_MEASUREMENT_CHAR_UUID);
    this.characteristic.removeEventListener('characteristicvaluechanged', this._onCharChanged);
    this.characteristic.addEventListener('characteristicvaluechanged', this._onCharChanged);
    await this.characteristic.startNotifications();
    this.connected = true;
    this._reconnecting = false;
    this._emit('connected', `Connected to ${this.device.name || 'Coospo Armband'}`);
  }

  disconnect() {
    this.manualDisconnect = true;
    this._reconnecting = false;
    this.connected = false;
    if (this.characteristic) {
      try { this.characteristic.removeEventListener('characteristicvaluechanged', this._onCharChanged); } catch {}
    }
    if (this.device) {
      try { this.device.removeEventListener('gattserverdisconnected', this._onGattDisconnected); } catch {}
      if (this.device.gatt?.connected) {
        try { this.device.gatt.disconnect(); } catch {}
      }
    }
    this.device = null;
    this.server = null;
    this.characteristic = null;
    this.rrBuffer = [];
    this.hrBuffer = [];
    this.lastHr = null;
    this._lastEstimatedBr = null;
    this._lastEstimatedBrTs = 0;
    this._emit('disconnected', 'Armband not connected');
  }

  async _handleDisconnect() {
    this.connected = false;
    if (this.manualDisconnect || this._reconnecting) return;
    this._reconnecting = true;
    this._emit('reconnecting', 'Armband signal paused: holding your sleep spot and reconnecting automatically...');
    let attempt = 0;
    while (!this.manualDisconnect && this.device) {
      attempt++;
      const waitMs = attempt <= 10 ? 3000 : 8000;
      await new Promise((r) => setTimeout(r, waitMs));
      if (this.manualDisconnect || !this.device) break;
      try {
        await this._connectGatt();
        return;
      } catch {}
    }
    this._reconnecting = false;
    this._emit('disconnected', 'Armband disconnected. Tap Connect Armband to resume.');
  }

  _parsePacket(event) {
    const dv = event.target.value;
    if (!dv || dv.byteLength < 2) return;

    const flags = dv.getUint8(0);
    const is16Bit = (flags & 0x01) !== 0;
    const contactSupported = (flags & 0x04) !== 0;
    const contactDetected = (flags & 0x02) !== 0;
    const hasEnergy = (flags & 0x08) !== 0;
    const hasRR = (flags & 0x10) !== 0;
    const minBytes = 1 + (is16Bit ? 2 : 1) + (hasEnergy ? 2 : 0);
    if (dv.byteLength < minBytes) return;

    let offset = 1;
    const hr = is16Bit ? dv.getUint16(offset, true) : dv.getUint8(offset);
    offset += is16Bit ? 2 : 1;
    if (hasEnergy) offset += 2;

    const now = Date.now();
    const present = hr > 30 && (!contactSupported || contactDetected);

    if (!present) {
      this.rrBuffer = [];
      this.hrBuffer = [];
      this.lastHr = null;
      this._smoothMove = 0;
      this._lastEstimatedBr = null;
      this._lastEstimatedBrTs = 0;
      this._lastPacketTs = 0;
      this.onReading({
        t: now,
        hr: null,
        rmssd: null,
        br: null,
        brMeasured: false,
        phase: null,
        hasWaveform: false,
        wave: 0,
        movement: 0,
        present: false,
        sourceLabel: this.device?.name || 'Coospo Armband',
      });
      return;
    }

    if (hasRR) {
      const validRrs = [];
      while (offset + 1 < dv.byteLength) {
        const rrRaw = dv.getUint16(offset, true);
        offset += 2;
        const rrMs = (rrRaw / 1024) * 1000;
        if (rrMs >= 320 && rrMs <= 1900) {
          validRrs.push(rrMs);
        }
      }
      // Space multiple beats in one packet backward by their beat duration so peak intervals stay accurate
      let cursor = now;
      const stamped = [];
      for (let i = validRrs.length - 1; i >= 0; i--) {
        stamped.unshift({ t: cursor, rr: validRrs[i] });
        cursor -= validRrs[i];
      }
      for (const item of stamped) {
        this.rrBuffer.push(item);
      }
      const cutoff = now - 60000;
      while (this.rrBuffer.length && this.rrBuffer[0].t < cutoff) this.rrBuffer.shift();
    }

    this.hrBuffer.push({ t: now, hr });
    while (this.hrBuffer.length && this.hrBuffer[0].t < now - 60000) this.hrBuffer.shift();

    let movement = 2;
    if (this.lastHr !== null) {
      // Deadband 2.4 BPM so normal Respiratory Sinus Arrhythmia (inhale/exhale HR swing) never looks like body movement
      const rawStep = Math.max(0, Math.abs(hr - this.lastHr) - 2.4) * 3.8;
      this._smoothMove = (this._smoothMove ?? 2) * 0.65 + rawStep * 0.35;
      movement = Math.min(100, Math.max(1, Math.round(this._smoothMove)));
    }
    this.lastHr = hr;

    const rmssd = this._computeRmssd();
    const rsa = this._estimateBreathingFromRR(hr, present, now);

    this.onReading({
      t: now,
      hr,
      rmssd,
      br: rsa.br,
      brMeasured: !!rsa.measured,
      phase: rsa.phase,
      hasWaveform: rsa.hasWave,
      wave: rsa.wave,
      movement,
      present: true,
      sourceLabel: this.device?.name || 'Coospo Armband',
    });
  }

  _computeRmssd() {
    if (this.rrBuffer.length < 8) return null;
    const slice = this.rrBuffer.slice(-30);
    let sumSq = 0;
    let count = 0;
    for (let i = 1; i < slice.length; i++) {
      const diff = slice[i].rr - slice[i - 1].rr;
      if (Math.abs(diff) < 280) {
        sumSq += diff * diff;
        count++;
      }
    }
    if (count < 4) return null;
    return Math.round(Math.sqrt(sumSq / count));
  }

  /** Band-smoothed RSA respiratory estimator from beat-to-beat RR intervals or 1-Hz HR packets (e.g. HW706). */
  _estimateBreathingFromRR(hr = null, present = true, now = Date.now()) {
    if (!present || !hr || hr <= 30) {
      return { br: null, measured: false, phase: null, hasWave: false, wave: 0 };
    }
    if (this._lastEstimatedBrTs && now - this._lastEstimatedBrTs > 45000) {
      this._lastEstimatedBr = null;
      this._lastEstimatedBrTs = 0;
    }

    if (this.rrBuffer.length >= 18) {
      // 3-point moving average to remove single-beat noise
      const smooth = [];
      for (let i = 1; i < this.rrBuffer.length - 1; i++) {
        smooth.push({
          t: this.rrBuffer[i].t,
          v: (this.rrBuffer[i - 1].rr + this.rrBuffer[i].rr + this.rrBuffer[i + 1].rr) / 3,
        });
      }
      const mean = smooth.reduce((a, b) => a + b.v, 0) / smooth.length;

      // Count clean local peaks (exhale troughs / inhale peaks) separated by >= 2.2s
      const peaks = [];
      for (let i = 1; i < smooth.length - 1; i++) {
        if (smooth[i].v < smooth[i - 1].v && smooth[i].v <= smooth[i + 1].v && smooth[i].v < mean - 6) {
          if (!peaks.length || smooth[i].t - peaks[peaks.length - 1] >= 2200) {
            peaks.push(smooth[i].t);
          }
        }
      }
      let br = null;
      if (peaks.length >= 3) {
        const spanMin = (peaks[peaks.length - 1] - peaks[0]) / 60000;
        if (spanMin > 0.18) {
          const est = (peaks.length - 1) / spanMin;
          if (est >= 6 && est <= 24) {
            br = Number(est.toFixed(1));
            this._lastEstimatedBr = br;
            this._lastEstimatedBrTs = now;
          }
        }
      }
      if (br !== null) {
        const last = smooth[smooth.length - 1];
        const rms = Math.max(18, Math.sqrt(smooth.reduce((s, p) => s + (p.v - mean) ** 2, 0) / smooth.length) * 1.45);
        const normWave = Math.max(-1, Math.min(1, (mean - last.v) / rms));
        const lastPeakT = peaks[peaks.length - 1];
        const periodMs = 60000 / br;
        const phase = ((Math.PI / 2) + (((now - lastPeakT) / periodMs) * Math.PI * 2)) % (Math.PI * 2);
        this._lastPacketTs = now;
        return { br, measured: true, phase: (phase + Math.PI * 2) % (Math.PI * 2), hasWave: true, wave: normWave };
      }
    }

    const meanHr = this.hrBuffer.length
      ? this.hrBuffer.reduce((a, b) => a + b.hr, 0) / this.hrBuffer.length
      : hr;

    let br = null;
    if (this.hrBuffer.length >= 12) {
      const peaks = [];
      for (let i = 1; i < this.hrBuffer.length - 1; i++) {
        const v = this.hrBuffer[i].hr;
        if (v > this.hrBuffer[i - 1].hr && v >= this.hrBuffer[i + 1].hr && v > meanHr + 0.35) {
          if (!peaks.length || this.hrBuffer[i].t - peaks[peaks.length - 1] >= 3100) {
            peaks.push(this.hrBuffer[i].t);
          }
        }
      }
      if (peaks.length >= 3) {
        const spanMin = (peaks[peaks.length - 1] - peaks[0]) / 60000;
        if (spanMin > 0.20) {
          const est = (peaks.length - 1) / spanMin;
          if (est >= 9.5 && est <= 20.0) {
            br = Number(est.toFixed(1));
            this._lastEstimatedBr = br;
            this._lastEstimatedBrTs = now;
          }
        }
      }
    }
    let measured = br !== null;
    if (br === null) {
      if (this._lastEstimatedBr !== null && now - (this._lastEstimatedBrTs || 0) <= 45000) {
        br = this._lastEstimatedBr;
        measured = true;
      } else if (this.hrBuffer.length >= 2) {
        br = Number(Math.max(8.5, Math.min(20.0, hr / 4.8)).toFixed(1));
      }
    }

    const cycleSec = Math.max(3.2, 60 / (br || 13));
    const dtSec = this._lastPacketTs > 0 ? Math.max(0.2, Math.min(3.0, (now - this._lastPacketTs) / 1000)) : 1.0;
    this._lastPacketTs = now;
    this._pulsePhase = (this._pulsePhase + ((Math.PI * 2) * dtSec) / cycleSec) % (Math.PI * 2);
    const lastSmoothHr = this.hrBuffer.length >= 2
      ? (this.hrBuffer[this.hrBuffer.length - 2].hr + hr) / 2
      : hr;
    const dev = Math.max(-0.55, Math.min(0.55, (lastSmoothHr - meanHr) / 3.0));
    const wave = Math.max(-0.92, Math.min(0.92, Math.sin(this._pulsePhase) * 0.55 + dev));
    return { br, measured, phase: this._pulsePhase, hasWave: false, wave };
  }

  _emit(status, message) {
    if (this.onStatusChange) {
      this.onStatusChange({ status, message, connected: this.connected, deviceName: this.device?.name || null });
    }
  }
}
