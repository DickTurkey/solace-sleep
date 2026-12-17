/**
 * simulator.js — Realistic 8-Hour Overnight Human Sleep-Cycle Simulator.
 *
 * Models authentic ultradian human sleep architecture (~90-min cycles):
 *  - 0–15 min: Awake / Settling (HR ~68 -> 60, breathing slows 15 -> 11.5/min)
 *  - 15–35 min: Light Sleep (N1/N2)
 *  - 35–105 min: Cycle 1 Deep Slow-Wave Sleep (HR nadir ~51, steady 11.2/min, high RMSSD)
 *  - 105–135 min: Light + Cycle 1 REM (faster/irregular HR & breath)
 *  - 135–210 min: Cycle 2 Deep Slow-Wave Sleep (with a realistic brief stir around 170 min)
 *  - 210–440 min: Cycles 3–5 Light + REM dominant (thermoregulation drops, AC Cold Guard window)
 *  - 440–480 min: Pre-Heat window + Morning Light Sleep -> Exponential Sunrise Wake-Up!
 *
 * Supports 1x real-time AND fast-forward (30x / 60x / 120x) so Devin can preview
 * the entire overnight sequence in minutes right now on iPhone, Mac, Android, or PC!
 */

export class OvernightSimulator {
  constructor({ onReading }) {
    this.onReading = onReading;
    this.timer = null;
    this.running = false;
    this.speed = 60; // 60x = 8-hour night in 8 minutes; adjustable 1x..120x
    this.simElapsedSec = 0;
    this.phaseRad = 0;
    this.manualStirUntilSec = 0;
  }

  start(speed = 60) {
    this.stop();
    this.running = true;
    this.speed = speed;
    this.simElapsedSec = 0;
    this.phaseRad = 0;
    this.manualStirUntilSec = 0;

    const tickMs = 200; // 5 Hz smooth UI wave
    this.timer = setInterval(() => this._tick(tickMs / 1000), tickMs);
  }

  setSpeed(speed) {
    this.speed = Math.max(1, Math.min(240, speed));
  }

  triggerStir(durationRealSec = 4) {
    this.manualStirUntilSec = this.simElapsedSec + durationRealSec * this.speed;
  }

  jumpToMinute(targetMin) {
    this.simElapsedSec = Math.max(0, targetMin * 60);
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  _tick(realDtSec) {
    if (!this.running) return;
    const simDtSec = realDtSec * this.speed;
    this.simElapsedSec += simDtSec;
    const m = this.simElapsedSec / 60;

    let hr = 58;
    let br = 12.2;
    let rmssd = 55;
    let movement = 2;
    let irregular = false;

    if (m < 12) {
      // Settling in bed
      const u = m / 12;
      hr = 68 - u * 9 + Math.sin(m * 1.1) * 1.4;
      br = 15.2 - u * 3.4 + Math.sin(m * 0.7) * 0.6;
      rmssd = 34 + u * 22;
      movement = m < 5 ? 12 : 4;
    } else if (m < 28) {
      // Light sleep onset
      hr = 57 + Math.sin(m * 0.4) * 1.2;
      br = 11.8 + Math.sin(m * 0.3) * 0.3;
      rmssd = 60;
      movement = 2;
    } else if (m < 98) {
      // Cycle 1 Deep Slow-Wave Sleep (front-loaded N3)
      hr = 51 + Math.sin(m * 0.15) * 0.7;
      br = 11.0 + Math.sin(m * 0.12) * 0.12;
      rmssd = 78;
      movement = 1;
    } else if (m < 130) {
      // Cycle 1 REM / Light
      hr = 60 + Math.sin(m * 0.9) * 3.8;
      br = 14.4 + Math.sin(m * 1.3) * 1.4;
      rmssd = 44;
      movement = 5;
      irregular = true;
    } else if (m < 205) {
      // Cycle 2 Deep Slow-Wave Sleep (brief natural roll-over at 165-169m)
      if (m >= 165 && m < 169) {
        hr = 64;
        br = 15.8;
        rmssd = 36;
        movement = 34;
        irregular = true;
      } else {
        hr = 52 + Math.sin(m * 0.14) * 0.8;
        br = 11.3 + Math.sin(m * 0.15) * 0.15;
        rmssd = 74;
        movement = 1;
      }
    } else if (m < 440) {
      // Second half of night: Light + REM dominant (cold-sensitive window!)
      const remWave = Math.sin(((m - 205) / 90) * Math.PI * 2);
      const isRem = remWave > 0.25;
      hr = isRem ? 61 + Math.sin(m * 0.8) * 3.0 : 55 + Math.sin(m * 0.25) * 1.2;
      br = isRem ? 14.8 + Math.sin(m * 1.1) * 1.2 : 12.4 + Math.sin(m * 0.3) * 0.35;
      rmssd = isRem ? 42 : 62;
      movement = isRem ? 6 : 2;
      irregular = isRem;
    } else {
      // Morning pre-wake light sleep -> wake window (clamped cleanly so HR never runs away past 72 BPM!)
      hr = Math.min(72, 60 + ((m - 440) / 40) * 6);
      br = 13.6 + Math.sin(m * 0.5) * 0.5;
      rmssd = 48;
      movement = 7;
    }

    // Manual stir button override
    if (this.simElapsedSec < this.manualStirUntilSec) {
      hr += 14;
      br += 4.2;
      movement = 46;
      irregular = true;
    }

    // Smooth visual breathing wave (advances in real time so UI looks tranquil, not frenetic!)
    this.phaseRad = (this.phaseRad + (br / 60) * Math.PI * 2 * realDtSec) % (Math.PI * 2);
    const wave = Math.sin(this.phaseRad);

    if (this.onReading) {
      this.onReading({
        t: Date.now(),
        simDtSec,
        hr: Number(hr.toFixed(1)),
        rmssd: Math.round(rmssd),
        br: Number(br.toFixed(1)),
        movement: Math.round(movement),
        present: true,
        hasWaveform: true,
        phase: this.phaseRad,
        wave,
        irregularFlag: irregular,
        sourceLabel: `Sleep Preview (${this.speed}×)`,
      });
    }
  }
}
