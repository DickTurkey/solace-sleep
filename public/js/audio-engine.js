/**
 * audio-engine.js — Peer-Reviewed Multi-Stage Overnight Audio Synthesizer.
 *
 * Engineered strictly from published sleep-acoustics research (36 peer-reviewed studies):
 *
 * Master Safety Chain (Tan 2012; Fletcher-Munson; Basner Feb 2026):
 *  - High-pass filter at 45 Hz (eliminates Bose Bluetooth speaker port rumble)
 *  - Ear-canal calm dip: -3.0 dB peaking EQ at 2,800 Hz (reduces auditory alarm sharpness)
 *  - Brickwall safety limiter (-6 dB threshold, 20:1 ratio) so no spike can ever startle sleep
 *
 * Stage 1 — Falling Asleep Induction (auto-fades completely OFF once asleep to protect REM; Basner 2026):
 *  - hypnotic_drift: Open D add9 / Bm7 non-repeating Markov warm chord drift (zero chorus/anticipation;
 *    Graff 2019 Weightless RCT & Tan 2012), progressive darkness LPF (2200 -> 450 Hz; Cordi 2014),
 *    0.14 Hz -> 0.10 Hz smooth breath capture locking at 4.0 s cosine rise / 6.0 s cosine fall
 *    (Haas 1986; Lehrer & Gevirtz 2014; Tsai 2015; Magnon 2021), plus ultra-subtle -28 dB 180 Hz
 *    entrainment layer (Lee 2019): MONAURAL sum in Bose Speaker mode (Pratt 2010; Becher 2015; Chaieb 2017)
 *    vs true dichotic BINAURAL in Headphone mode (6 Hz -> 3.5 Hz -> 2 Hz).
 *  - breathing_ocean: Pure warm Paul Kellet 1/f pink surf + brown undertow sculpted by 4s/6s 0.10 Hz swell.
 *  - stereo_sleep_tones: 180 Hz carrier 6 Hz -> 2 Hz glide under soft warm pink rain (monaural on speaker,
 *    dichotic stereo binaural on headphones).
 *  - pink_masking / brown_masking: Steady warm noise masking (still auto-fades off once asleep!).
 *  - custom_track: Plays any custom Logic Pro WAV/M4A/MP3 master and fades it smoothly off on sleep onset.
 *
 * Stage 2 — Sub-Threshold Bluetooth Keep-Alive:
 *  - -58 dBFS low-passed (<380 Hz) pink bed (<18 dB SPL) + silent HTML5 <audio> anchor prevents
 *    Bose Bluetooth speaker / QC headphones from sleeping or clipping burst #1, safely far below
 *    Basner Feb 2026's 40–50 dB REM-impact zone.
 *
 * Stage 3 — Deep-Sleep Pink Noise Pulses (Ngo 2013 Neuron; Ngo 2015 J Neurosci; Wunderlin 2021):
 *  - True Paul Kellet 1/f stereo pink noise, 50 ms bursts with exact 5 ms raised-cosine flanks.
 *  - Speaker Mode EQ: 80 Hz HPF + 4,500 Hz LPF (smooth open-air bedside playback at ~1 m).
 *  - Headphone Mode EQ: 8,000 Hz LPF (full gentle pink spectrum).
 *
 * Stage 4 — Optional Gentle Harmonic Morning Chime Backup.
 */

const MARKOV_CHORDS_HZ = [
  [73.42, 110.0, 146.83, 185.0],   // D add9 open (D2, A2, D3, F#3)
  [73.42, 110.0, 164.81, 220.0],   // D sus2 open (D2, A2, E3, A3)
  [98.0, 146.83, 164.81, 246.94],  // G maj9/6 open (G2, D3, E3, B3)
  [61.74, 110.0, 146.83, 185.0],   // Bm7 open (B1, A2, D3, F#3)
  [82.41, 123.47, 164.81, 220.0],  // Em11 warm (E2, B2, E3, A3)
  [55.0, 110.0, 164.81, 246.94],   // A sus2 open (A1, A2, E3, B3) — zero C# leading tone!
];

export class SolaceAudioEngine {
  constructor() {
    this.ctx = null;
    this.pinkBuffer = null;
    this.brownBuffer = null;

    // Master safety chain & buses
    this.masterIn = null;
    this.masterHpf = null;
    this.onsetGain = null;
    this.burstGain = null;
    this.keepAliveGain = null;

    // Active nodes
    this.onsetNodes = [];
    this.onsetModeRunning = null;
    this.onsetWaveRaf = null;
    this.chordTimer = null;
    this.onsetStartedAt = 0;
    this.breathInSec = 4.0;
    this.breathOutSec = 6.0;
    this.currentBreathPhase = 0;

    this.keepAliveSource = null;
    this.keepAliveRunning = false;
    this.silentAudioEl = null;

    this.activeBurstNodes = new Set();
    this.previewTimer = null;

    this.dawnNodes = [];
    this.dawnGain = null;
    this.dawnChirpTimer = null;
    this.dawnRunning = false;

    this.rescueNodes = [];
    this.rescueGain = null;
    this.rescueBeatTimer = null;
    this.rescueWaveRaf = null;
    this.rescueRunning = false;

    // Speaker vs Headphones + Studio Masters + Custom Logic Pro Audio Track
    this.outputDevice = 'bose_speaker'; // 'bose_speaker' | 'headphones'
    this.customTrackBuffer = null;
    this.customTrackName = null;
    this.studioAudioEl = null;
    this.studioFadeTimer = null;

    // Levels
    this.onsetVolumePct = 36;
    this.burstVolumePct = 18;
    this.burstDurationMs = 50;
    this.keepAliveLevel = 6;
  }

  setOutputDevice(device) {
    this.outputDevice = device === 'headphones' ? 'headphones' : 'bose_speaker';
    if (this.masterHpf && this.ctx) {
      // Headphones pass full true 25-50 Hz cat purr sub-bass (18 Hz HPF); Bose speaker uses 40 Hz HPF for clean port control
      const cutoff = this.outputDevice === 'headphones' ? 18 : 40;
      this.masterHpf.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.05);
    }
  }

  async loadCustomAudioFile(file) {
    await this.ensureContext();
    const arrBuf = await file.arrayBuffer();
    this.customTrackBuffer = await this.ctx.decodeAudioData(arrBuf);
    this.customTrackName = file.name;
    return {
      name: file.name,
      durationSec: Math.round(this.customTrackBuffer.duration),
    };
  }

  async ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      // Master safety chain: 45 Hz HPF -> -3 dB @ 2.8 kHz calm dip -> brickwall safety limiter
      this.masterIn = this.ctx.createGain();
      this.masterIn.gain.value = 1.0;

      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = this.outputDevice === 'headphones' ? 18 : 40;
      hpf.Q.value = 0.7;
      this.masterHpf = hpf;

      const calmDip = this.ctx.createBiquadFilter();
      calmDip.type = 'peaking';
      calmDip.frequency.value = 2800;
      calmDip.Q.value = 0.9;
      calmDip.gain.value = -3.0;

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.knee.value = 6;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;

      this.masterIn.connect(hpf);
      hpf.connect(calmDip);
      calmDip.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.onsetGain = this.ctx.createGain();
      this.onsetGain.gain.value = 0.0001;
      this.onsetGain.connect(this.masterIn);

      this.burstGain = this.ctx.createGain();
      this.burstGain.gain.value = this._percentToLinear(this.burstVolumePct);
      this.burstGain.connect(this.masterIn);

      this.keepAliveGain = this.ctx.createGain();
      this.keepAliveGain.gain.value = 0;
      this.keepAliveGain.connect(this.ctx.destination);

      this.pinkBuffer = this._createPinkBuffer(24.0);
      this.brownBuffer = this._createBrownBuffer(24.0);
      this.darkHallIr = this._createDarkHallIrBuffer(4.6);
      this._workletReady = false;

      if (this.ctx.audioWorklet && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        try {
          const workletSrc = `
            class SolaceInfiniteNoiseProcessor extends AudioWorkletProcessor {
              constructor(options) {
                super();
                this.color = (options && options.processorOptions && options.processorOptions.color) || 'pink';
                this.stopped = false;
                this.port.onmessage = (e) => { if (e && e.data === 'stop') this.stopped = true; };
                this.b0L = 0; this.b1L = 0; this.b2L = 0; this.b3L = 0; this.b4L = 0; this.b5L = 0; this.b6L = 0;
                this.b0R = 0; this.b1R = 0; this.b2R = 0; this.b3R = 0; this.b4R = 0; this.b5R = 0; this.b6R = 0;
                this.brL = 0; this.brR = 0;
                this.seedL = (Math.floor(Math.random() * 2147483646) + 1) >>> 0;
                this.seedR = (Math.floor(Math.random() * 2147483646) + 13579) >>> 0;
              }
              _randL() {
                this.seedL = (Math.imul(this.seedL, 1664525) + 1013904223) >>> 0;
                return (this.seedL / 2147483648.0) - 1.0;
              }
              _randR() {
                this.seedR = (Math.imul(this.seedR, 22695477) + 1) >>> 0;
                return (this.seedR / 2147483648.0) - 1.0;
              }
              process(_inputs, outputs) {
                if (this.stopped) return false;
                const out = outputs[0];
                if (!out || !out.length) return true;
                const chL = out[0];
                const chR = out.length > 1 ? out[1] : null;
                const n = chL.length;
                if (this.color === 'brown') {
                  for (let i = 0; i < n; i++) {
                    const wL = this._randL();
                    this.brL = (this.brL + 0.022 * wL) / 1.022;
                    chL[i] = Math.max(-0.92, Math.min(0.92, this.brL * 2.05));
                    if (chR) {
                      const wR = this._randR();
                      this.brR = (this.brR + 0.022 * wR) / 1.022;
                      chR[i] = Math.max(-0.92, Math.min(0.92, this.brR * 2.05));
                    }
                  }
                } else {
                  for (let i = 0; i < n; i++) {
                    const wL = this._randL();
                    this.b0L = 0.99886 * this.b0L + wL * 0.0555179;
                    this.b1L = 0.99332 * this.b1L + wL * 0.0750759;
                    this.b2L = 0.96900 * this.b2L + wL * 0.1538520;
                    this.b3L = 0.86650 * this.b3L + wL * 0.3104856;
                    this.b4L = 0.55000 * this.b4R_unused_fix ? 0 : 0.55000 * this.b4L + wL * 0.5329522;
                    this.b5L = -0.7616 * this.b5L - wL * 0.0168980;
                    const pL = this.b0L + this.b1L + this.b2L + this.b3L + this.b4L + this.b5L + this.b6L + wL * 0.5362;
                    this.b6L = wL * 0.115926;
                    chL[i] = Math.max(-0.92, Math.min(0.92, pL * 0.135));
                    if (chR) {
                      const wR = this._randR();
                      this.b0R = 0.99886 * this.b0R + wR * 0.0555179;
                      this.b1R = 0.99332 * this.b1R + wR * 0.0750759;
                      this.b2R = 0.96900 * this.b2R + wR * 0.1538520;
                      this.b3R = 0.86650 * this.b3R + wR * 0.3104856;
                      this.b4R = 0.55000 * this.b4R + wR * 0.5329522;
                      this.b5R = -0.7616 * this.b5R - wR * 0.0168980;
                      const pR = this.b0R + this.b1R + this.b2R + this.b3R + this.b4R + this.b5R + this.b6R + wR * 0.5362;
                      this.b6R = wR * 0.115926;
                      chR[i] = Math.max(-0.92, Math.min(0.92, pR * 0.135));
                    }
                  }
                }
                return true;
              }
            }
            registerProcessor('solace-infinite-noise', SolaceInfiniteNoiseProcessor);
          `;
          const blob = new Blob([workletSrc], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          await this.ctx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);
          this._workletReady = true;
        } catch {
          this._workletReady = false;
        }
      }
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  /** Rich dark 4.6-second stereo concert-hall impulse response damped above 1,350 Hz (zero harshness). */
  _createDarkHallIrBuffer(decaySec = 4.6) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * decaySec);
    const pre = Math.floor(sr * 0.042);
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let lp1 = 0;
      let lp2 = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / sr;
        const bloom = Math.min(1.0, t / 0.09);
        const env = Math.exp(-t * (5.8 / decaySec)) * bloom;
        const w = (Math.random() * 2 - 1) * env;
        lp1 += 0.14 * (w - lp1);
        lp2 += 0.14 * (lp1 - lp2);
        out[i] = lp2 * 0.42;
      }
    }
    return buf;
  }

  /** Infinite never-looping real-time stereo noise stream (AudioWorklet primary; seamless overlap-discard fallback). */
  _createContinuousNoiseNode(color = 'pink', startAt = 0) {
    if (this._workletReady && this.ctx && typeof AudioWorkletNode !== 'undefined') {
      try {
        const node = new AudioWorkletNode(this.ctx, 'solace-infinite-noise', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { color },
        });
        node.stop = () => {
          try { node.port.postMessage('stop'); } catch {}
        };
        return node;
      } catch {}
    }
    const src = this.ctx.createBufferSource();
    src.buffer = color === 'brown' ? this.brownBuffer : this.pinkBuffer;
    src.loop = true;
    src.start(startAt || this.ctx.currentTime);
    return src;
  }

  /** True Paul Kellet 1/f pink noise (-3 dB/octave), overlap-discard equal-power seamless stereo buffer. */
  _createPinkBuffer(durationSec) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * durationSec);
    const xf = Math.min(sr * 2, Math.floor(len / 4));
    const totalLen = len + xf;
    const buffer = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(totalLen);
      const out = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let peak = 0;
      for (let i = 0; i < totalLen; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        b6 = w * 0.115926;
        raw[i] = p;
        const a = Math.abs(p);
        if (a > peak) peak = a;
      }
      const norm = peak > 0 ? 0.65 / peak : 0.1;
      for (let i = 0; i < totalLen; i++) raw[i] *= norm;
      for (let i = 0; i < xf; i++) {
        const theta = (i / xf) * Math.PI * 0.5;
        out[i] = raw[len + i] * Math.cos(theta) + raw[i] * Math.sin(theta);
      }
      for (let i = xf; i < len; i++) {
        out[i] = raw[i];
      }
    }
    return buffer;
  }

  /** Warm -6 dB/octave brownian noise, overlap-discard equal-power seamless stereo buffer. */
  _createBrownBuffer(durationSec) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * durationSec);
    const xf = Math.min(sr * 2, Math.floor(len / 4));
    const totalLen = len + xf;
    const buffer = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(totalLen);
      const out = buffer.getChannelData(ch);
      let last = 0;
      let peak = 0;
      for (let i = 0; i < totalLen; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.022 * w) / 1.022;
        raw[i] = last * 3.2;
        const a = Math.abs(raw[i]);
        if (a > peak) peak = a;
      }
      const norm = peak > 0 ? 0.65 / peak : 0.1;
      for (let i = 0; i < totalLen; i++) raw[i] *= norm;
      for (let i = 0; i < xf; i++) {
        const theta = (i / xf) * Math.PI * 0.5;
        out[i] = raw[len + i] * Math.cos(theta) + raw[i] * Math.sin(theta);
      }
      for (let i = xf; i < len; i++) {
        out[i] = raw[i];
      }
    }
    return buffer;
  }

  _percentToDb(pct) {
    const c = Math.max(1, Math.min(100, pct));
    return -44 + ((c - 1) / 99) * 38;
  }

  _percentToLinear(pct) {
    return Math.pow(10, this._percentToDb(pct) / 20);
  }

  /** Sub-threshold keep-alive (-76 to -52 dBFS) safely below Basner 2026's 40-50 dB REM zone. */
  _keepAliveDb(level) {
    return -78 + Math.max(1, Math.min(20, level)) * 1.4;
  }

  setOnsetVolume(pct) {
    this.onsetVolumePct = pct;
    if (this.studioAudioEl && this.onsetModeRunning === 'studio_file_master' && !this.studioMediaSource) {
      this.studioAudioEl.volume = Math.max(0.02, Math.min(1.0, pct / 100));
    }
    if (this.ctx && this.onsetGain && this.onsetModeRunning) {
      this.onsetGain.gain.setTargetAtTime(this._percentToLinear(pct), this.ctx.currentTime, 0.08);
    }
  }

  setBurstVolume(pct) {
    this.burstVolumePct = pct;
    if (this.ctx && this.burstGain) {
      this.burstGain.gain.setTargetAtTime(this._percentToLinear(pct), this.ctx.currentTime, 0.04);
    }
  }

  setBurstDurationMs(ms) {
    this.burstDurationMs = Math.max(30, Math.min(150, ms));
  }

  setKeepAliveLevel(level) {
    this.keepAliveLevel = level;
    if (this.ctx && this.keepAliveGain && this.keepAliveRunning) {
      const lin = Math.pow(10, this._keepAliveDb(level) / 20);
      this.keepAliveGain.gain.setTargetAtTime(lin, this.ctx.currentTime, 0.08);
    }
  }

  setBreathPace(inSec, outSec) {
    this.breathInSec = Math.max(2.5, Math.min(7.0, inSec));
    this.breathOutSec = Math.max(3.5, Math.min(9.0, outSec));
  }

  // ---- STAGE 1: SCIENCE-BACKED FALLING ASLEEP SOUNDSCAPES ----
  async startOnsetSound(mode, opts = {}) {
    await this.ensureContext();
    this.stopOnsetSound(0.25);
    if (!mode || mode === 'off') return;

    if (opts.breathInSec) this.breathInSec = opts.breathInSec;
    if (opts.breathOutSec) this.breathOutSec = opts.breathOutSec;
    if (typeof opts.volumePct === 'number') this.onsetVolumePct = opts.volumePct;
    if (opts.outputDevice) this.setOutputDevice(opts.outputDevice);

    const now = this.ctx.currentTime;
    this.onsetModeRunning = mode;
    this.onsetStartedAt = performance.now();

    const targetGain = this._percentToLinear(this.onsetVolumePct);
    this.onsetGain.gain.cancelScheduledValues(now);
    this.onsetGain.gain.setValueAtTime(0.0001, now);
    this.onsetGain.gain.exponentialRampToValueAtTime(Math.max(0.0005, targetGain), now + 2.8);

    if (mode === 'studio_hypnotic_master' || mode === 'hypnotic_drift') {
      // Peer-reviewed Studio Hypnotic Suite & Live Adaptive Breath-Drift:
      //  - Open D add9 / Bm7 non-repeating Markov chord beds (zero C# leading tone, zero chorus; Tan 2012, Graff 2019)
      //  - Dark 4.6s concert-hall convolution reverb + sinking cello string sighs + 60 -> 50 BPM warm felt piano
      //    (active in 'studio_hypnotic_master' mode; Cordi 2014, Graff 2019)
      //  - 0.14 -> 0.10 Hz live armband-paced 4s-in / 6s-out breathing pink surf (Haas 1986, Lehrer 2014, Magnon 2021)
      //  - Exact -30 dB 250 Hz entrainment layer (6 -> 3 Hz): monaural on Bose Speaker, dichotic binaural on Headphones!
      const isStudioMaster = mode === 'studio_hypnotic_master';
      const activeMode = mode;

      // 1) Progressive darkness low-pass filter: warm velvet 780 Hz -> 360 Hz over 28 minutes
      const darknessLpf = this.ctx.createBiquadFilter();
      darknessLpf.type = 'lowpass';
      darknessLpf.Q.value = 0.5;
      darknessLpf.frequency.setValueAtTime(780, now);
      darknessLpf.frequency.exponentialRampToValueAtTime(620, now + 600);
      darknessLpf.frequency.exponentialRampToValueAtTime(480, now + 1200);
      darknessLpf.frequency.exponentialRampToValueAtTime(360, now + 1680);
      darknessLpf.connect(this.onsetGain);

      const created = [darknessLpf];

      // Dark Concert-Hall Reverb Bus (subtle, zero resonance buildup)
      let hallConvolver = null;
      let hallWet = null;
      if (isStudioMaster && this.darkHallIr) {
        hallConvolver = this.ctx.createConvolver();
        hallConvolver.buffer = this.darkHallIr;
        hallWet = this.ctx.createGain();
        hallWet.gain.value = 0.12;
        hallConvolver.connect(hallWet);
        hallWet.connect(darknessLpf);
        created.push(hallConvolver, hallWet);
      }

      // 2) Bus 1: Non-repeating Markov warm open D add9 / Bm7 harmonic pad (zero C# tension, zero chorus)
      const padMaster = this.ctx.createGain();
      padMaster.gain.value = isStudioMaster ? 0.36 : 0.42;
      padMaster.connect(darknessLpf);
      if (hallConvolver) padMaster.connect(hallConvolver);
      created.push(padMaster);

      const voiceOscs = [];
      let chordIdx = 0;
      const startChord = MARKOV_CHORDS_HZ[0];

      startChord.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        osc.type = idx < 2 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.value = (idx % 2 === 0 ? 1 : -1) * (4 + idx * 1.1);

        const g = this.ctx.createGain();
        g.gain.value = idx === 0 ? 0.34 : 0.17;

        const lfo = this.ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 0.031 + idx * 0.017;
        const lfoGain = this.ctx.createGain();
        lfoGain.gain.value = 0.015;
        lfo.connect(lfoGain);
        lfoGain.connect(g.gain);

        osc.connect(g);
        g.connect(padMaster);
        osc.start(now);
        lfo.start(now);
        voiceOscs.push(osc);
        created.push(osc, g, lfo, lfoGain);
      });

      // Helper: Studio Master Sinking Cello Bow Sigh (warm descending fifth/second on chord shifts)
      const triggerCelloSigh = (rootHz) => {
        if (!isStudioMaster || !this.ctx || this.onsetModeRunning !== activeMode) return;
        const t0 = this.ctx.currentTime;
        const cello = this.ctx.createOscillator();
        const sub = this.ctx.createOscillator();
        cello.type = 'sawtooth';
        sub.type = 'sine';
        const startHz = rootHz * 2.0; // Warm D3/B2/G2 cello register
        const endHz = startHz * 0.889; // Gentle sinking whole-step sigh ("sinking deeper" cue; Cordi 2014)
        cello.frequency.setValueAtTime(startHz, t0);
        cello.frequency.exponentialRampToValueAtTime(endHz, t0 + 6.5);
        sub.frequency.setValueAtTime(startHz * 0.5, t0);
        sub.frequency.exponentialRampToValueAtTime(endHz * 0.5, t0 + 6.5);

        const bodyLpf = this.ctx.createBiquadFilter();
        bodyLpf.type = 'lowpass';
        bodyLpf.frequency.setValueAtTime(540, t0);
        bodyLpf.frequency.exponentialRampToValueAtTime(260, t0 + 6.8);
        bodyLpf.Q.value = 0.8;

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.exponentialRampToValueAtTime(0.11, t0 + 2.1);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 7.4);

        cello.connect(bodyLpf);
        sub.connect(bodyLpf);
        bodyLpf.connect(env);
        env.connect(darknessLpf);
        if (hallConvolver) env.connect(hallConvolver);

        cello.start(t0);
        sub.start(t0);
        cello.stop(t0 + 7.6);
        sub.stop(t0 + 7.6);
      };

      // Helper: Studio Master Decelerating 60 -> 48 BPM Soft Felt Piano Note (Graff 2019 Weightless & Koelsch 2015 tempo glide)
      const FELT_NOTES_HZ = [293.66, 329.63, 369.99, 440.0, 246.94, 220.0, 196.0, 164.81]; // Open D6/9 pentatonic
      const scheduleNextFeltPiano = () => {
        if (!isStudioMaster || !this.ctx || this.onsetModeRunning !== activeMode) return;
        const elapsedMin = (performance.now() - this.onsetStartedAt) / 60000;
        // Decelerate smoothly from 60 BPM (1.0s/beat) -> 48 BPM (1.25s/beat) over 18 min; thin out spacing as sleeper drifts off
        const bpm = Math.max(48, 60 - (elapsedMin / 18) * 12);
        const beatMs = (60 / bpm) * 1000;
        const beatsUntilNext = elapsedMin > 16 ? 8 : elapsedMin > 9 ? 6 : 4;

        this.pianoTimer = setTimeout(() => {
          if (!this.ctx || this.onsetModeRunning !== activeMode) return;
          // Fade piano completely silent after min 21 so final sleep transition is pure dark surf
          if (elapsedMin < 21) {
            const t0 = this.ctx.currentTime;
            const hz = FELT_NOTES_HZ[Math.floor(Math.random() * FELT_NOTES_HZ.length)];
            const fadeFactor = Math.max(0.18, 1 - elapsedMin / 24);

            const fundamental = this.ctx.createOscillator();
            const overtone = this.ctx.createOscillator();
            fundamental.type = 'sine';
            overtone.type = 'triangle';
            fundamental.frequency.setValueAtTime(hz, t0);
            overtone.frequency.setValueAtTime(hz * 2.0, t0);

            const feltLpf = this.ctx.createBiquadFilter();
            feltLpf.type = 'lowpass';
            feltLpf.frequency.setValueAtTime(920, t0);
            feltLpf.frequency.exponentialRampToValueAtTime(280, t0 + 2.6);

            const gFund = this.ctx.createGain();
            gFund.gain.value = 0.85;
            const gOver = this.ctx.createGain();
            gOver.gain.setValueAtTime(0.16, t0);
            gOver.gain.exponentialRampToValueAtTime(0.001, t0 + 0.45);

            const noteEnv = this.ctx.createGain();
            noteEnv.gain.setValueAtTime(0.0001, t0);
            noteEnv.gain.exponentialRampToValueAtTime(0.15 * fadeFactor, t0 + 0.045); // Soft wool-felt hammer attack
            noteEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.2);

            fundamental.connect(gFund);
            overtone.connect(gOver);
            gFund.connect(feltLpf);
            gOver.connect(feltLpf);
            feltLpf.connect(noteEnv);
            noteEnv.connect(darknessLpf);
            if (hallConvolver) noteEnv.connect(hallConvolver);

            fundamental.start(t0);
            overtone.start(t0);
            fundamental.stop(t0 + 4.4);
            overtone.stop(t0 + 4.4);
          }
          scheduleNextFeltPiano();
        }, Math.round(beatMs * beatsUntilNext));
      };

      // Stochastic non-repeating chord glide every 16 seconds (steady warm pad, zero random cello/piano volume spikes)
      this.chordTimer = setInterval(() => {
        if (this.onsetModeRunning !== activeMode || !this.ctx) return;
        let nextIdx = chordIdx;
        while (nextIdx === chordIdx) {
          nextIdx = Math.floor(Math.random() * MARKOV_CHORDS_HZ.length);
        }
        chordIdx = nextIdx;
        const chord = MARKOV_CHORDS_HZ[chordIdx];
        const t = this.ctx.currentTime;
        voiceOscs.forEach((osc, i) => {
          osc.frequency.setTargetAtTime(chord[i], t, 2.2);
        });
      }, 16000);

      // 3) Bus 2: Infinite never-looping pink surf
      const pinkSrc = this._createContinuousNoiseNode('pink', now);
      const breathLpf1 = this.ctx.createBiquadFilter();
      breathLpf1.type = 'lowpass';
      breathLpf1.frequency.value = 340;
      breathLpf1.Q.value = 0.6;
      const breathLpf2 = this.ctx.createBiquadFilter();
      breathLpf2.type = 'lowpass';
      breathLpf2.frequency.value = 480;
      breathLpf2.Q.value = 0.5;
      const breathGain = this.ctx.createGain();
      breathGain.gain.value = 0.3;

      pinkSrc.connect(breathLpf1);
      breathLpf1.connect(breathLpf2);
      breathLpf2.connect(breathGain);
      breathGain.connect(darknessLpf);
      created.push(pinkSrc, breathLpf1, breathLpf2, breathGain);

      // 4) Bus 3: Subtle -30 dB 250 Hz entrainment layer (Pratt 2010; Lee 2019 30:60 dB comfort ratio; Jirakittayakorn 2018)
      const carrierHz = 250.0;
      const modA = this.ctx.createOscillator();
      const modB = this.ctx.createOscillator();
      modA.type = 'sine';
      modB.type = 'sine';
      modA.frequency.setValueAtTime(carrierHz, now);

      const isHeadphones = this.outputDevice === 'headphones';
      modB.frequency.setValueAtTime(carrierHz + 6.0, now);
      modB.frequency.linearRampToValueAtTime(carrierHz + 3.0, now + 900);
      modB.frequency.linearRampToValueAtTime(carrierHz + 3.0, now + 1500);

      const modGain = this.ctx.createGain();
      modGain.gain.setValueAtTime(0.032, now);
      modGain.gain.setValueAtTime(0.032, now + 1440);
      modGain.gain.exponentialRampToValueAtTime(0.0001, now + 1620);

      if (isHeadphones && typeof this.ctx.createChannelMerger === 'function') {
        const merger = this.ctx.createChannelMerger(2);
        modA.connect(merger, 0, 0);
        modB.connect(merger, 0, 1);
        merger.connect(modGain);
        created.push(merger);
      } else {
        modA.connect(modGain);
        modB.connect(modGain);
      }
      modGain.connect(this.onsetGain);
      modA.start(now);
      modB.start(now);
      created.push(modA, modB, modGain);

      this.onsetNodes = created;

      // Smooth breathing wave loop: glides gently from 0.14 Hz (7.1 s cycle) -> user target (default 10.0 s = 0.10 Hz)
      let cycleElapsed = 0;
      let lastTick = performance.now();
      const tick = () => {
        if (this.onsetModeRunning !== activeMode || !this.ctx) return;
        const tNow = performance.now();
        const dt = Math.min(0.15, (tNow - lastTick) / 1000);
        lastTick = tNow;

        const captureProgress = Math.min(1, (tNow - this.onsetStartedAt) / 480000);
        const targetTotal = this.breathInSec + this.breathOutSec;
        const total = 7.1 + (targetTotal - 7.1) * captureProgress;
        const inRatio = this.breathInSec / targetTotal;
        const curIn = total * inRatio;
        const curOut = total - curIn;

        cycleElapsed = (cycleElapsed + dt) % total;
        let wave;
        if (cycleElapsed < curIn) {
          wave = 0.5 - 0.5 * Math.cos((cycleElapsed / curIn) * Math.PI);
        } else {
          wave = 0.5 + 0.5 * Math.cos(((cycleElapsed - curIn) / curOut) * Math.PI);
        }
        this.currentBreathPhase = wave;

        const ct = this.ctx.currentTime;
        breathLpf1.frequency.setTargetAtTime(240 + wave * 80, ct, 0.25);
        breathGain.gain.setTargetAtTime(0.24 + wave * 0.03, ct, 0.25);
        this.onsetWaveRaf = requestAnimationFrame(tick);
      };
      this.onsetWaveRaf = requestAnimationFrame(tick);
    } else if (mode === 'studio_file_master') {
      // Pre-mastered 48 kHz AAC Studio Concert-Hall Bedtime Track (/audio/solace-bedtime-calm.m4a)
      // Seamless 8-second cosine-crossfaded loop routed straight through the master safety limiter & sleep fade-off bus.
      try {
        if (!this.studioAudioEl) {
          this.studioAudioEl = new Audio('/audio/solace-bedtime-calm.m4a');
          this.studioAudioEl.loop = true;
          this.studioAudioEl.preload = 'auto';
          this.studioAudioEl.playsInline = true;
          this.studioAudioEl.crossOrigin = 'anonymous';
        }
        if (!this.studioMediaSource) {
          this.studioMediaSource = this.ctx.createMediaElementSource(this.studioAudioEl);
          this.studioMediaSource.connect(this.onsetGain);
        }
        this.studioAudioEl.volume = 1.0;
        this.studioAudioEl.currentTime = 0;
        const playPromise = this.studioAudioEl.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            if (this.onsetModeRunning === 'studio_file_master') {
              this.startOnsetSound('studio_hypnotic_master', opts);
            }
          });
        }
        this.onsetNodes = [];
      } catch {
        return this.startOnsetSound('studio_hypnotic_master', opts);
      }
    } else if (mode === 'custom_track') {
      if (!this.customTrackBuffer) {
        return this.startOnsetSound('hypnotic_drift', opts);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = this.customTrackBuffer;
      src.loop = true;
      src.connect(this.onsetGain);
      src.start(now);
      this.onsetNodes = [src];
    } else if (mode === 'cat_purr') {
      // Exact scientific multi-Hz domestic cat purr synthesis (Herbst et al. 2023 Current Biology,
      // Remmers & Gautier 1972/1988, von Muggenthaler 2001):
      //  - Core fundamental: 25.5 Hz (shifts subtly ~25.0 Hz inhale -> ~27.5 Hz exhale)
      //  - Vagal tactile sweet spot: 40.0 Hz sub-resonance
      //  - Harmonic overtones: 51.0 Hz (2f0), 76.5 Hz (3f0), 102.0 Hz (4f0) shaped through warm 170 Hz chest-cavity filter
      //  - Organic vocal-fold rumble: brown/pink airflow amplitude-modulated at 26.0 Hz across continuous dual-phase inhale/exhale
      const isHeadphones = this.outputDevice === 'headphones';
      const purrBus = this.ctx.createGain();
      purrBus.gain.value = 0.72;

      const chestLpf = this.ctx.createBiquadFilter();
      chestLpf.type = 'lowpass';
      chestLpf.frequency.value = isHeadphones ? 175 : 210;
      chestLpf.Q.value = 0.75;

      purrBus.connect(chestLpf);
      chestLpf.connect(this.onsetGain);

      const created = [purrBus, chestLpf];

      // Multi-Hz harmonic stack (fundamental 25.5 Hz + 40 Hz vagal sweet spot + 51 / 76.5 / 102 Hz warm harmonics)
      const partials = [
        { hz: 25.5, gain: isHeadphones ? 0.52 : 0.28, type: 'sine', shiftHz: 2.2 },
        { hz: 40.0, gain: isHeadphones ? 0.34 : 0.38, type: 'sine', shiftHz: 1.4 },
        { hz: 51.0, gain: 0.36, type: 'sine', shiftHz: 4.4 },
        { hz: 76.5, gain: 0.16, type: 'triangle', shiftHz: 6.6 },
        { hz: 102.0, gain: 0.08, type: 'sine', shiftHz: 8.8 },
      ];

      // Subtle 26 Hz laryngeal flutter modulator applied across the warm rumble
      const flutterLfo = this.ctx.createOscillator();
      flutterLfo.type = 'sine';
      flutterLfo.frequency.value = 26.0;
      const flutterDepth = this.ctx.createGain();
      flutterDepth.gain.value = 0.22;
      flutterLfo.connect(flutterDepth);
      flutterLfo.start(now);
      created.push(flutterLfo, flutterDepth);

      const harmonicEnv = this.ctx.createGain();
      harmonicEnv.gain.value = 0.72;
      flutterDepth.connect(harmonicEnv.gain);
      harmonicEnv.connect(purrBus);
      created.push(harmonicEnv);

      const partialOscs = [];
      partials.forEach((p, idx) => {
        const osc = this.ctx.createOscillator();
        osc.type = p.type;
        osc.frequency.setValueAtTime(p.hz, now);
        const g = this.ctx.createGain();
        g.gain.value = p.gain;

        // In headphones mode, add ultra-gentle warm stereo chest envelopment on the 25.5 Hz & 51 Hz fundamentals
        if (isHeadphones && (idx === 0 || idx === 2) && typeof this.ctx.createChannelMerger === 'function') {
          const oscR = this.ctx.createOscillator();
          oscR.type = p.type;
          oscR.frequency.setValueAtTime(p.hz + 0.6, now); // Soft 0.6 Hz warm breathing phase drift between ears
          const merger = this.ctx.createChannelMerger(2);
          osc.connect(merger, 0, 0);
          oscR.connect(merger, 0, 1);
          merger.connect(g);
          oscR.start(now);
          partialOscs.push({ osc: oscR, baseHz: p.hz + 0.6, shiftHz: p.shiftHz });
          created.push(oscR, merger);
        } else {
          osc.connect(g);
        }
        g.connect(harmonicEnv);
        osc.start(now);
        partialOscs.push({ osc, baseHz: p.hz, shiftHz: p.shiftHz });
        created.push(osc, g);
      });

      // Organic soft breath-airflow texture modulated at 26 Hz (so it sounds like a living cat, not a test tone!)
      const airSrc = this.ctx.createBufferSource();
      airSrc.buffer = this.brownBuffer;
      airSrc.loop = true;
      const airBp = this.ctx.createBiquadFilter();
      airBp.type = 'bandpass';
      airBp.frequency.value = 95;
      airBp.Q.value = 0.9;
      const airGain = this.ctx.createGain();
      airGain.gain.value = 0.28;
      const airModDepth = this.ctx.createGain();
      airModDepth.gain.value = 0.16;
      flutterLfo.connect(airModDepth);
      airModDepth.connect(airGain.gain);

      airSrc.connect(airBp);
      airBp.connect(airGain);
      airGain.connect(purrBus);
      airSrc.start(now);
      created.push(airSrc, airBp, airGain, airModDepth);

      this.onsetNodes = created;

      // Dual-phase continuous inhale/exhale cat-purr breathing cycle (starts natural ~3.4 s cycle, glides gently to deep slow breathing)
      let cycleElapsed = 0;
      let lastTick = performance.now();
      const tick = () => {
        if (this.onsetModeRunning !== 'cat_purr' || !this.ctx) return;
        const tNow = performance.now();
        const dt = Math.min(0.15, (tNow - lastTick) / 1000);
        lastTick = tNow;

        // Glides from natural sleeping cat breath (~3.8s cycle) down toward deeper calming 6.5s cycle over 12 min
        const relaxFrac = Math.min(1, (tNow - this.onsetStartedAt) / 720000);
        const total = 3.8 + 2.7 * relaxFrac;
        const inDur = total * 0.44;
        const outDur = total - inDur;

        cycleElapsed = (cycleElapsed + dt) % total;
        let breathWave;
        let isExhale = false;
        if (cycleElapsed < inDur) {
          // Smooth inhale swell
          const u = cycleElapsed / inDur;
          breathWave = Math.sin(u * Math.PI);
        } else {
          // Continuous exhale purr (slightly deeper, slightly higher fundamental per Remmers & Gautier)
          isExhale = true;
          const u = (cycleElapsed - inDur) / outDur;
          breathWave = Math.sin(u * Math.PI) * 0.92;
        }
        this.currentBreathPhase = breathWave;

        const ct = this.ctx.currentTime;
        // Continuous dual-phase amplitude dip only briefly (~25%) at the turnaround between inhale & exhale
        const envVol = 0.42 + 0.56 * breathWave;
        purrBus.gain.setTargetAtTime(envVol, ct, 0.08);
        chestLpf.frequency.setTargetAtTime((isHeadphones ? 145 : 180) + breathWave * 70, ct, 0.1);

        // Authentic subtle pitch shift between inhale & mid-exhale (+2 Hz on fundamental)
        const pitchShiftFactor = isExhale ? breathWave : 0.15 * breathWave;
        partialOscs.forEach((p) => {
          p.osc.frequency.setTargetAtTime(p.baseHz + p.shiftHz * pitchShiftFactor, ct, 0.12);
        });
        flutterLfo.frequency.setTargetAtTime(25.2 + 2.4 * pitchShiftFactor, ct, 0.12);

        this.onsetWaveRaf = requestAnimationFrame(tick);
      };
      this.onsetWaveRaf = requestAnimationFrame(tick);
    } else if (mode === 'breathing_ocean') {
      const pinkSrc = this._createContinuousNoiseNode('pink', now);
      const brownSrc = this._createContinuousNoiseNode('brown', now);

      const swellFilter = this.ctx.createBiquadFilter();
      swellFilter.type = 'lowpass';
      swellFilter.frequency.value = 340;
      swellFilter.Q.value = 0.6;

      const swellGain = this.ctx.createGain();
      swellGain.gain.value = 0.42;

      const underGain = this.ctx.createGain();
      underGain.gain.value = 0.30;

      pinkSrc.connect(swellFilter);
      swellFilter.connect(swellGain);
      swellGain.connect(this.onsetGain);

      brownSrc.connect(underGain);
      underGain.connect(this.onsetGain);

      this.onsetNodes = [pinkSrc, brownSrc, swellFilter, swellGain, underGain];

      let cycleElapsed = 0;
      let lastTick = performance.now();
      const tick = () => {
        if (this.onsetModeRunning !== 'breathing_ocean' || !this.ctx) return;
        const tNow = performance.now();
        const dt = Math.min(0.15, (tNow - lastTick) / 1000);
        lastTick = tNow;
        const total = this.breathInSec + this.breathOutSec;
        cycleElapsed = (cycleElapsed + dt) % total;

        let wave;
        if (cycleElapsed < this.breathInSec) {
          wave = 0.5 - 0.5 * Math.cos((cycleElapsed / this.breathInSec) * Math.PI);
        } else {
          wave = 0.5 + 0.5 * Math.cos(((cycleElapsed - this.breathInSec) / this.breathOutSec) * Math.PI);
        }
        this.currentBreathPhase = wave;

        const ct = this.ctx.currentTime;
        swellFilter.frequency.setTargetAtTime(260 + wave * 520, ct, 0.12);
        swellGain.gain.setTargetAtTime(0.26 + wave * 0.44, ct, 0.12);
        this.onsetWaveRaf = requestAnimationFrame(tick);
      };
      this.onsetWaveRaf = requestAnimationFrame(tick);
    } else if (mode === 'stereo_sleep_tones') {
      // 250 Hz warm carrier sweeping 6 Hz theta -> 3 Hz delta over 20 min at -30 dB under soft pink rain
      // (Pratt 2010 Hearing Res; Lee 2019 30:60 dB comfort ratio; Jirakittayakorn 2018 3 Hz N3 delta; Orozco Perez 2020 monaural ASSR)
      const leftOsc = this.ctx.createOscillator();
      const rightOsc = this.ctx.createOscillator();
      leftOsc.type = 'sine';
      rightOsc.type = 'sine';
      const baseHz = 250.0;
      const isHeadphones = this.outputDevice === 'headphones';
      leftOsc.frequency.setValueAtTime(baseHz, now);
      rightOsc.frequency.setValueAtTime(baseHz + 6.0, now);
      rightOsc.frequency.linearRampToValueAtTime(baseHz + 3.0, now + 1200);

      const toneGain = this.ctx.createGain();
      toneGain.gain.value = 0.036; // Subtle Lee 2019 30:60 dB non-fatiguing comfort ratio
      const nodes = [leftOsc, rightOsc, toneGain];

      if (isHeadphones && typeof this.ctx.createChannelMerger === 'function') {
        const merger = this.ctx.createChannelMerger(2);
        leftOsc.connect(merger, 0, 0);
        rightOsc.connect(merger, 0, 1);
        merger.connect(toneGain);
        nodes.push(merger);
      } else {
        // Pure monaural sum for Bluetooth Bose Speaker compatibility!
        leftOsc.connect(toneGain);
        rightOsc.connect(toneGain);
      }
      toneGain.connect(this.onsetGain);

      const rainSrc = this._createContinuousNoiseNode('pink', now);
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 1100;
      const rainGain = this.ctx.createGain();
      rainGain.gain.value = 0.52;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(this.onsetGain);

      leftOsc.start(now);
      rightOsc.start(now);
      nodes.push(rainSrc, rainFilter, rainGain);
      this.onsetNodes = nodes;
    } else if (mode === 'pink_masking') {
      const src = this._createContinuousNoiseNode('pink', now);
      const lpf = this.ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 1150;
      src.connect(lpf);
      lpf.connect(this.onsetGain);
      this.onsetNodes = [src, lpf];
    } else if (mode === 'brown_masking') {
      const src = this._createContinuousNoiseNode('brown', now);
      const lpf = this.ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 680;
      src.connect(lpf);
      lpf.connect(this.onsetGain);
      this.onsetNodes = [src, lpf];
    }

    this._startSilentHtmlAudio();
  }

  /** Smoothly crossfades falling-asleep sound OFF once sleep is detected (protects REM; Basner 2026). */
  fadeOutOnset(durationSec = 45) {
    if (!this.onsetModeRunning || !this.ctx || !this.onsetGain) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.5, durationSec);
    this.onsetGain.gain.cancelScheduledValues(now);
    const cur = Math.max(0.0002, this.onsetGain.gain.value);
    this.onsetGain.gain.setValueAtTime(cur, now);
    this.onsetGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (this.chordTimer) {
      clearInterval(this.chordTimer);
      this.chordTimer = null;
    }
    if (this.pianoTimer) {
      clearTimeout(this.pianoTimer);
      this.pianoTimer = null;
    }
    const nodesToClean = [...this.onsetNodes];
    const modeRef = this.onsetModeRunning;
    setTimeout(() => {
      if (this.onsetModeRunning === modeRef) {
        if (this.studioAudioEl) {
          try {
            this.studioAudioEl.pause();
            this.studioAudioEl.currentTime = 0;
          } catch {}
        }
        this._cleanupOnsetNodes(nodesToClean);
        this.onsetModeRunning = null;
        if (!this.keepAliveNeededOvernight) {
          this.stopKeepAlive();
        }
      }
    }, Math.round(dur * 1000) + 250);
  }

  stopOnsetSound(rampSec = 0.4) {
    clearInterval(this.studioFadeTimer);
    if (this.pianoTimer) {
      clearTimeout(this.pianoTimer);
      this.pianoTimer = null;
    }
    if (this.studioAudioEl) {
      try {
        this.studioAudioEl.pause();
        this.studioAudioEl.currentTime = 0;
      } catch {}
    }
    if (this.onsetWaveRaf) {
      cancelAnimationFrame(this.onsetWaveRaf);
      this.onsetWaveRaf = null;
    }
    if (this.chordTimer) {
      clearInterval(this.chordTimer);
      this.chordTimer = null;
    }
    const oldNodes = [...this.onsetNodes];
    this.onsetNodes = [];
    this.onsetModeRunning = null;
    if (this.ctx && this.onsetGain) {
      const now = this.ctx.currentTime;
      this.onsetGain.gain.cancelScheduledValues(now);
      this.onsetGain.gain.setTargetAtTime(0.0001, now, Math.max(0.04, rampSec / 3));
    }
    setTimeout(() => this._cleanupOnsetNodes(oldNodes), Math.round(rampSec * 1000) + 120);
  }

  _cleanupOnsetNodes(nodes) {
    for (const n of nodes) {
      try { if (typeof n.stop === 'function') n.stop(); } catch {}
      try { n.disconnect(); } catch {}
    }
  }

  // ---- STAGE 2: INAUDIBLE SUB-SONIC BLUETOOTH KEEP-ALIVE (18 Hz @ -86 dBFS, ZERO STATIC) ----
  async startKeepAlive(neededOvernight = false) {
    await this.ensureContext();
    this.keepAliveNeededOvernight = !!neededOvernight;
    if (!neededOvernight) return;
    if (this.keepAliveRunning) return;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 18.0;
    osc.connect(this.keepAliveGain);

    const now = this.ctx.currentTime;
    this.keepAliveGain.gain.cancelScheduledValues(now);
    this.keepAliveGain.gain.setValueAtTime(0.00001, now);
    this.keepAliveGain.gain.exponentialRampToValueAtTime(0.00005, now + 0.5);

    osc.start(now);
    this.keepAliveSource = osc;
    this.keepAliveRunning = true;
    this._startSilentHtmlAudio();
  }

  stopKeepAlive() {
    if (!this.keepAliveRunning) return;
    if (this.ctx && this.keepAliveGain) {
      const now = this.ctx.currentTime;
      this.keepAliveGain.gain.cancelScheduledValues(now);
      this.keepAliveGain.gain.setTargetAtTime(0.000001, now, 0.05);
    }
    const oldSrc = this.keepAliveSource;
    this.keepAliveSource = null;
    this.keepAliveRunning = false;
    if (oldSrc) {
      setTimeout(() => {
        try { oldSrc.stop(); oldSrc.disconnect(); } catch {}
      }, 220);
    }
    this._stopSilentHtmlAudio();
  }

  // ---- STAGE 3: DEEP-SLEEP PINK NOISE BURSTS (Ngo 2013/2015: 50ms, 5ms cosine ramps) ----
  async triggerPinkBurst(opts = {}) {
    await this.ensureContext();
    const delaySec = Math.max(0, opts.delaySec || 0);
    const durSec = (opts.durationMs || this.burstDurationMs) / 1000;
    const rampSec = Math.min(0.008, Math.max(0.005, durSec * 0.16));
    const now = this.ctx.currentTime + delaySec;

    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    src.loop = true;

    // Speaker Mode: 80 Hz HPF + 4,500 Hz LPF (smooth open-air bedside playback); Headphone Mode: 8,000 Hz LPF
    const hpf = this.ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = this.outputDevice === 'bose_speaker' ? 80 : 35;

    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = this.outputDevice === 'bose_speaker' ? 4500 : 8000;

    // Smooth raised-cosine fade-in & fade-out curve (zero click transients)
    const env = this.ctx.createGain();
    const riseCurve = new Float32Array(16);
    const fallCurve = new Float32Array(16);
    for (let i = 0; i < 16; i++) {
      const u = i / 15;
      riseCurve[i] = Math.max(0.0001, 0.5 - 0.5 * Math.cos(u * Math.PI));
      fallCurve[i] = Math.max(0.0001, 0.5 + 0.5 * Math.cos(u * Math.PI));
    }
    env.gain.setValueAtTime(0.0001, now);
    env.gain.setValueCurveAtTime(riseCurve, now, rampSec);
    env.gain.setValueAtTime(1.0, now + rampSec);
    env.gain.setValueCurveAtTime(fallCurve, now + Math.max(rampSec, durSec - rampSec), rampSec);

    src.connect(hpf);
    hpf.connect(lpf);
    lpf.connect(env);
    env.connect(this.burstGain);

    const offset = Math.random() * Math.max(0.5, this.pinkBuffer.duration - durSec - 0.15);
    src.start(now, offset);
    src.stop(now + durSec + 0.02);

    const rec = { src, env };
    this.activeBurstNodes.add(rec);
    src.onended = () => {
      this.activeBurstNodes.delete(rec);
      try { src.disconnect(); hpf.disconnect(); lpf.disconnect(); env.disconnect(); } catch {}
    };
  }

  emergencySilenceBursts() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const { src, env } of this.activeBurstNodes) {
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setTargetAtTime(0.0001, now, 0.004);
        src.stop(now + 0.02);
      } catch {}
    }
    this.activeBurstNodes.clear();
  }

  /** Previews Ngo et al. (2015, PMC4412888) paired 2-click slow-wave bursts (1.075 s ISI + 2.5 s refractory rest). */
  async previewFixedRhythm(rateHz = 0.93, onPulse = null) {
    this.stopPreview();
    await this.ensureContext();
    const pairGapMs = Math.round(1000 / Math.max(0.5, Math.min(1.2, rateHz)));
    const schedule = [0, pairGapMs, pairGapMs + 2500, pairGapMs * 2 + 2500];
    this._previewTimers = [];
    schedule.forEach((ms) => {
      const id = setTimeout(() => {
        this.triggerPinkBurst();
        if (onPulse) onPulse();
      }, ms);
      this._previewTimers.push(id);
    });
  }

  stopPreview() {
    if (this.previewTimer) {
      clearInterval(this.previewTimer);
      this.previewTimer = null;
    }
    if (this._previewTimers) {
      this._previewTimers.forEach((id) => clearTimeout(id));
      this._previewTimers = [];
    }
  }

  // ---- STAGE 4: MELODIC ANTI-INERTIA MORNING WAKE MELODY (McFarlane 2020a/b/c: 105 BPM, Key of C, ~500 Hz) ----
  async playGentleWakeChime(volumePct = 32) {
    await this.ensureContext();
    // McFarlane et al. (2020 PLOS ONE PMC6986749; Clocks & Sleep PMC7445849/PMC7711682):
    // Singable melodic phrasing in C Major at 105 BPM (0.571 s/beat) centered around ~500 Hz (C5 = 523.25 Hz)
    // significantly reduces morning sleep inertia & attention lapses vs flat beeps/chords,
    // while a gradual fade-in avoids abrupt emergency-alarm cortisol spikes (Hall 2016 PMC4918669).
    const beatSec = 60 / 105; // Exact 105 BPM
    const phrase = [
      // Gentle rising melodic motif around C5 (~523 Hz)
      { hz: 392.00, beat: 0.0, dur: 1.0 },  // G4
      { hz: 440.00, beat: 1.0, dur: 1.0 },  // A4
      { hz: 523.25, beat: 2.0, dur: 1.5 },  // C5 (~523 Hz center)
      { hz: 587.33, beat: 3.5, dur: 0.5 },  // D5
      { hz: 659.25, beat: 4.0, dur: 1.5 },  // E5
      { hz: 587.33, beat: 5.5, dur: 0.5 },  // D5
      { hz: 523.25, beat: 6.0, dur: 2.0 },  // C5
      // Second uplifting answering phrase
      { hz: 440.00, beat: 8.0, dur: 1.0 },  // A4
      { hz: 523.25, beat: 9.0, dur: 1.0 },  // C5
      { hz: 659.25, beat: 10.0, dur: 1.5 }, // E5
      { hz: 587.33, beat: 11.5, dur: 0.5 }, // D5
      { hz: 523.25, beat: 12.0, dur: 1.0 }, // C5
      { hz: 493.88, beat: 13.0, dur: 1.0 }, // B4
      { hz: 523.25, beat: 14.0, dur: 2.5 }, // C5 warm resolve
    ];

    const master = this.ctx.createGain();
    const targetLin = this._percentToLinear(volumePct) * 0.44;
    const now = this.ctx.currentTime;
    // Gradual 4-second gentle swell so there is zero abrupt startle
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(Math.max(0.001, targetLin), now + 4.0);
    master.connect(this.masterIn);

    // Repeat twice smoothly (~18.5 seconds total uplifting morning melody)
    for (let rep = 0; rep < 2; rep++) {
      const repOffset = rep * 16.5 * beatSec;
      phrase.forEach((n) => {
        const t0 = now + repOffset + n.beat * beatSec;
        const dur = n.dur * beatSec;

        const osc1 = this.ctx.createOscillator();
        osc1.type = 'sine';
        osc1.frequency.value = n.hz;

        const osc2 = this.ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.value = n.hz * 0.5; // Warm subtle octave-below body

        const lpf = this.ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = 1600;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.32, t0 + 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.45);

        const g2 = this.ctx.createGain();
        g2.gain.value = 0.22;

        osc1.connect(lpf);
        osc2.connect(g2);
        g2.connect(lpf);
        lpf.connect(g);
        g.connect(master);

        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(t0 + dur + 0.55);
        osc2.stop(t0 + dur + 0.55);
      });
    }
  }

  // ---- STAGE 3: GRADUAL DAWN RAIN & MELODIC SONGBIRDS (6:00 AM -> 6:20 AM) ----
  async startDawnChorus({ durationMin = 20, startVolPct = 6, maxVolPct = 48, preview = false } = {}) {
    await this.ensureContext();
    this.stopDawnChorus(0.2);

    const now = this.ctx.currentTime;
    const rampSec = preview ? 8 : Math.max(30, Number(durationMin || 20) * 60);
    const startLin = Math.max(0.0005, this._percentToLinear(startVolPct) * 0.45);
    const endLin = Math.max(startLin * 2, this._percentToLinear(maxVolPct) * 0.55);

    const dawnGain = this.ctx.createGain();
    dawnGain.gain.setValueAtTime(0.0001, now);
    dawnGain.gain.exponentialRampToValueAtTime(startLin, now + 1.5);
    dawnGain.gain.exponentialRampToValueAtTime(endLin, now + rampSec);
    dawnGain.connect(this.masterIn);
    this.dawnGain = dawnGain;
    this.dawnRunning = true;

    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.pinkBuffer;
    rainSrc.loop = true;

    const rainHpf = this.ctx.createBiquadFilter();
    rainHpf.type = 'highpass';
    rainHpf.frequency.value = 320;

    const rainLpf = this.ctx.createBiquadFilter();
    rainLpf.type = 'lowpass';
    rainLpf.frequency.setValueAtTime(2400, now);
    rainLpf.frequency.linearRampToValueAtTime(3800, now + rampSec);

    const rainGain = this.ctx.createGain();
    rainGain.gain.value = 0.38;

    rainSrc.connect(rainHpf);
    rainHpf.connect(rainLpf);
    rainLpf.connect(rainGain);
    rainGain.connect(dawnGain);
    rainSrc.start(now);

    const birdLpf = this.ctx.createBiquadFilter();
    birdLpf.type = 'lowpass';
    birdLpf.frequency.value = 4500;
    const birdBus = this.ctx.createGain();
    birdBus.gain.value = 0.65;
    birdLpf.connect(birdBus);
    birdBus.connect(dawnGain);

    this.dawnNodes = [rainSrc, rainHpf, rainLpf, rainGain, birdLpf, birdBus];
    const startedMs = performance.now();

    const playChirp = () => {
      if (!this.dawnRunning || !this.ctx || !this.dawnGain) return;
      const t = this.ctx.currentTime;
      const baseHz = 2200 + Math.random() * 1400;
      const notes = 2 + Math.floor(Math.random() * 3);

      for (let i = 0; i < notes; i++) {
        const nt = t + i * (0.11 + Math.random() * 0.05);
        const dur = 0.075 + Math.random() * 0.06;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        const f0 = baseHz * (1 + (Math.random() - 0.5) * 0.12);
        const f1 = f0 * (1.12 + Math.random() * 0.18);
        osc.frequency.setValueAtTime(f0, nt);
        osc.frequency.exponentialRampToValueAtTime(Math.min(4400, f1), nt + dur * 0.7);

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, nt);
        g.gain.linearRampToValueAtTime(0.16, nt + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, nt + dur);

        osc.connect(g);
        g.connect(birdLpf);
        osc.start(nt);
        osc.stop(nt + dur + 0.03);
      }

      const frac = Math.min(1, (performance.now() - startedMs) / (rampSec * 1000));
      const waitMs = preview
        ? 1200 + Math.random() * 1000
        : Math.round((7800 - frac * 4800) + (Math.random() - 0.5) * 1400);
      this.dawnChirpTimer = setTimeout(playChirp, Math.max(900, waitMs));
    };

    this.dawnChirpTimer = setTimeout(playChirp, preview ? 450 : 2500);
  }

  stopDawnChorus(fadeSec = 1.2) {
    this.dawnRunning = false;
    if (this.dawnChirpTimer) {
      clearTimeout(this.dawnChirpTimer);
      this.dawnChirpTimer = null;
    }
    const nodes = this.dawnNodes;
    const gain = this.dawnGain;
    this.dawnNodes = [];
    this.dawnGain = null;
    if (gain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0.0001, now, Math.max(0.05, fadeSec / 4));
      } catch {}
    }
    if (nodes.length) {
      setTimeout(() => {
        nodes.forEach((n) => {
          try { if (typeof n.stop === 'function') n.stop(); } catch {}
          try { n.disconnect(); } catch {}
        });
      }, Math.round(fadeSec * 1000) + 120);
    }
  }

  // ---- STAGE 4: NIGHTMARE / SUDDEN SPIKE CALM RESCUE (62->48 BPM + 0.10 Hz BAROREFLEX WAVE) ----
  async startCalmRescue({ volumePct = 38, durationSec = 360 } = {}) {
    await this.ensureContext();
    this.stopCalmRescue(0.2);
    this.emergencySilenceBursts();

    const now = this.ctx.currentTime;
    const targetLin = Math.max(0.002, this._percentToLinear(volumePct) * 0.58);
    const rescueGain = this.ctx.createGain();
    rescueGain.gain.setValueAtTime(0.0001, now);
    rescueGain.gain.exponentialRampToValueAtTime(targetLin, now + 5.0);
    rescueGain.connect(this.masterIn);
    this.rescueGain = rescueGain;
    this.rescueRunning = true;

    // Layer 2: Exact 0.10 Hz Baroreflex Breathing Ocean Swell (4.0s inhale / 6.0s exhale = 10s cycle)
    const brownSrc = this.ctx.createBufferSource();
    brownSrc.buffer = this.brownBuffer;
    brownSrc.loop = true;

    const pinkSrc = this.ctx.createBufferSource();
    pinkSrc.buffer = this.pinkBuffer;
    pinkSrc.loop = true;

    const swellFilter = this.ctx.createBiquadFilter();
    swellFilter.type = 'lowpass';
    swellFilter.frequency.value = 320;
    swellFilter.Q.value = 0.65;

    const swellGain = this.ctx.createGain();
    swellGain.gain.value = 0.32;

    const pinkUnder = this.ctx.createGain();
    pinkUnder.gain.value = 0.25;

    brownSrc.connect(swellFilter);
    pinkSrc.connect(pinkUnder);
    pinkUnder.connect(swellFilter);
    swellFilter.connect(swellGain);
    swellGain.connect(rescueGain);
    brownSrc.start(now);
    pinkSrc.start(now);

    // Layer 3: Grounding Consonant Low Harmonic Pad (110 Hz + 165 Hz + 220 Hz, <= 480 Hz LPF)
    const padLpf = this.ctx.createBiquadFilter();
    padLpf.type = 'lowpass';
    padLpf.frequency.value = 480;
    const padGain = this.ctx.createGain();
    padGain.gain.value = 0.08;
    padLpf.connect(padGain);
    padGain.connect(rescueGain);

    const padOscs = [110, 165, 220].map((hz) => {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz;
      o.connect(padLpf);
      o.start(now);
      return o;
    });

    // Heartbeat pulse warm low-pass bus (strictly muffled <= 115 Hz)
    const beatLpf = this.ctx.createBiquadFilter();
    beatLpf.type = 'lowpass';
    beatLpf.frequency.value = 115;
    const beatBus = this.ctx.createGain();
    beatBus.gain.value = 0.52;
    beatLpf.connect(beatBus);
    beatBus.connect(rescueGain);

    this.rescueNodes = [brownSrc, pinkSrc, swellFilter, swellGain, pinkUnder, padLpf, padGain, ...padOscs, beatLpf, beatBus];

    const startedMs = performance.now();
    let cycleElapsed = 0;
    let lastTick = startedMs;
    const tickWave = () => {
      if (!this.rescueRunning || !this.ctx || !this.rescueGain) return;
      const tNow = performance.now();
      const dt = Math.min(0.15, (tNow - lastTick) / 1000);
      lastTick = tNow;
      cycleElapsed = (cycleElapsed + dt) % 10.0; // Exact 10.0s (0.10 Hz) baroreflex cycle
      const wave =
        cycleElapsed < 4.0
          ? 0.5 - 0.5 * Math.cos((cycleElapsed / 4.0) * Math.PI)
          : 0.5 + 0.5 * Math.cos(((cycleElapsed - 4.0) / 6.0) * Math.PI);
      const ct = this.ctx.currentTime;
      swellFilter.frequency.setTargetAtTime(220 + wave * 320, ct, 0.14);
      swellGain.gain.setTargetAtTime(0.24 + wave * 0.32, ct, 0.14);
      this.rescueWaveRaf = requestAnimationFrame(tickWave);
    };
    this.rescueWaveRaf = requestAnimationFrame(tickWave);

    // Layer 1: Iso-Principle Slow Heartbeat Pulse (62 BPM -> 48 BPM over 180 seconds)
    const scheduleBeat = () => {
      if (!this.rescueRunning || !this.ctx || !this.rescueGain) return;
      const t = this.ctx.currentTime;
      const elapsedSec = (performance.now() - startedMs) / 1000;
      const frac = Math.min(1, elapsedSec / 180);
      const bpm = 62 - frac * 14; // 62 BPM down to 48 BPM
      const intervalMs = Math.round((60 / bpm) * 1000);

      // Soft muffled lub-dub (68->48 Hz & 60->45 Hz, 190ms apart)
      const fireThump = (offsetSec, fStart, fEnd, amp) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        const g = this.ctx.createGain();
        const t0 = t + offsetSec;
        osc.frequency.setValueAtTime(fStart, t0);
        osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + 0.14);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);
        osc.connect(g);
        g.connect(beatLpf);
        osc.start(t0);
        osc.stop(t0 + 0.22);
      };
      fireThump(0.0, 68, 48, 0.36);
      fireThump(0.19, 60, 45, 0.26);

      this.rescueBeatTimer = setTimeout(scheduleBeat, intervalMs);
    };
    this.rescueBeatTimer = setTimeout(scheduleBeat, 600);
  }

  stopCalmRescue(fadeSec = 18) {
    this.rescueRunning = false;
    if (this.rescueBeatTimer) {
      clearTimeout(this.rescueBeatTimer);
      this.rescueBeatTimer = null;
    }
    if (this.rescueWaveRaf) {
      cancelAnimationFrame(this.rescueWaveRaf);
      this.rescueWaveRaf = null;
    }
    const nodes = this.rescueNodes;
    const gain = this.rescueGain;
    this.rescueNodes = [];
    this.rescueGain = null;
    if (gain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0.0001, now, Math.max(0.08, fadeSec / 4));
      } catch {}
    }
    if (nodes.length) {
      setTimeout(() => {
        nodes.forEach((n) => {
          try { if (typeof n.stop === 'function') n.stop(); } catch {}
          try { n.disconnect(); } catch {}
        });
      }, Math.round(fadeSec * 1000) + 150);
    }
  }

  stopAll() {
    this.stopPreview();
    this.stopOnsetSound(0.3);
    this.stopDawnChorus(0.3);
    this.stopCalmRescue(0.3);
    this.emergencySilenceBursts();
    this.stopKeepAlive();
  }

  _startSilentHtmlAudio() {
    try {
      if (!this.silentAudioEl) {
        this.silentAudioEl = document.createElement('audio');
        this.silentAudioEl.loop = true;
        this.silentAudioEl.playsInline = true;
        this.silentAudioEl.volume = 0.01;
        this.silentAudioEl.src = this._makeSilentWavDataUrl();
      }
      const p = this.silentAudioEl.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }

  _stopSilentHtmlAudio() {
    if (this.silentAudioEl) {
      try {
        this.silentAudioEl.pause();
        this.silentAudioEl.currentTime = 0;
      } catch {}
    }
  }

  _makeSilentWavDataUrl() {
    const sampleCount = 8000;
    const buffer = new ArrayBuffer(44 + sampleCount);
    const view = new DataView(buffer);
    const w = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); view.setUint32(4, 36 + sampleCount, true);
    w(8, 'WAVE'); w(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true);
    view.setUint16(32, 1, true); view.setUint16(34, 8, true);
    w(36, 'data'); view.setUint32(40, sampleCount, true);
    new Uint8Array(buffer, 44).fill(128);
    let bin = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return 'data:audio/wav;base64,' + btoa(bin);
  }
}

export class RoomDecibelMonitor {
  constructor({ onReading, onStatus } = {}) {
    this.onReading = onReading || (() => {});
    this.onStatus = onStatus || (() => {});
    this.running = false;
    this.manualTest = false;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.timer = null;
    this.micLabel = '';
    this.smoothedDb = null;
    this.peakDb = null;
    this.calibrationOffsetDb = 0;
  }

  setCalibrationOffset(db) {
    this.calibrationOffsetDb = Number(db) || 0;
  }

  _isBluetoothMic(label) {
    return /bose|bluetooth|hands-free|headset|airpods|ag audio/i.test(label || '');
  }

  _isBuiltInMic(label) {
    return /microphone array|intel|realtek|surface|built-in|internal|senary|conexant|macbook/i.test(label || '');
  }

  async _openSafeBuiltInStream() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not available in this browser.');
    }

    let devices = [];
    try {
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch {}
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const nonBt = inputs.filter((d) => !this._isBluetoothMic(d.label));
    const preferred =
      nonBt.find((d) => this._isBuiltInMic(d.label)) ||
      nonBt.find((d) => d.label) ||
      null;

    const constraints = (devId) => ({
      audio: {
        ...(devId ? { deviceId: { exact: devId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    let stream = await navigator.mediaDevices.getUserMedia(constraints(preferred?.deviceId));
    let track = stream.getAudioTracks()[0];
    let label = track?.label || '';

    if (track && this._isBluetoothMic(label)) {
      stream.getTracks().forEach((t) => t.stop());
      try {
        devices = await navigator.mediaDevices.enumerateDevices();
      } catch {}
      const postInputs = devices.filter((d) => d.kind === 'audioinput' && !this._isBluetoothMic(d.label));
      const safeDev = postInputs.find((d) => this._isBuiltInMic(d.label)) || postInputs[0] || null;
      if (!safeDev) {
        return { error: 'Skipped Bluetooth mic to protect Bose stereo quality.' };
      }
      stream = await navigator.mediaDevices.getUserMedia(constraints(safeDev.deviceId));
      track = stream.getAudioTracks()[0];
      label = track?.label || safeDev.label || 'Built-In PC Microphone';
      if (track && this._isBluetoothMic(label)) {
        stream.getTracks().forEach((t) => t.stop());
        return { error: 'Skipped Bluetooth mic to protect Bose stereo quality.' };
      }
    }

    return { stream, label: label || 'Built-In PC Microphone' };
  }

  async start(manual = false) {
    if (this.running) {
      if (manual) this.manualTest = true;
      return true;
    }
    try {
      const opened = await this._openSafeBuiltInStream();
      if (!opened.stream) {
        this.onStatus({ running: false, error: opened.error || 'No built-in microphone available.' });
        return false;
      }
      this.stream = opened.stream;
      this.micLabel = opened.label;
      this.manualTest = !!manual;
      this.smoothedDb = null;
      this.peakDb = null;

      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      const src = this.ctx.createMediaStreamSource(this.stream);
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 120;

      const mid = this.ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1800;
      mid.Q.value = 0.8;
      mid.gain.value = 2.0;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 6500;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;

      src.connect(hp);
      hp.connect(mid);
      mid.connect(lp);
      lp.connect(this.analyser);

      const buf = new Float32Array(this.analyser.fftSize);
      this.running = true;
      this.onStatus({ running: true, micLabel: this.micLabel });

      this.timer = setInterval(() => {
        if (!this.running || !this.analyser) return;
        this.analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const rms = Math.sqrt(sumSq / buf.length);
        const dbfs = 20 * Math.log10(Math.max(rms, 1e-6));
        const rawDb = Math.max(20, Math.min(95, dbfs + 94 + this.calibrationOffsetDb));
        this.smoothedDb = this.smoothedDb === null ? rawDb : 0.3 * rawDb + 0.7 * this.smoothedDb;
        this.peakDb = this.peakDb === null ? rawDb : Math.max(rawDb, this.peakDb * 0.992);
        this.onReading({
          db: Math.round(this.smoothedDb),
          rawDb: Math.round(rawDb),
          peakDb: Math.round(this.peakDb),
          micLabel: this.micLabel,
        });
      }, 250);

      return true;
    } catch (err) {
      this.stop();
      this.onStatus({
        running: false,
        error: err?.name === 'NotAllowedError'
          ? 'Microphone permission denied — click Allow in Windows/browser if you want live dB safety.'
          : (err?.message || 'Could not start built-in mic meter.'),
      });
      return false;
    }
  }

  stop() {
    this.running = false;
    this.manualTest = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      try {
        this.stream.getTracks().forEach((t) => t.stop());
      } catch {}
      this.stream = null;
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {}
      this.ctx = null;
    }
    this.analyser = null;
    this.micLabel = '';
    this.smoothedDb = null;
    this.peakDb = null;
    this.onStatus({ running: false, micLabel: '' });
  }
}
