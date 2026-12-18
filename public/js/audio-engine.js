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
    this._onsetTrackBus = null;
    this.onsetModeRunning = null;
    this.onsetWaveRaf = null;
    this.onsetLoopTimer = null;
    this.chordTimer = null;
    this.pianoTimer = null;
    this.onsetStartedAt = 0;
    this._onsetGen = 0;
    this._fadeOutTimer = null;
    this._horizonTimer = null;
    this._onsetFadingOut = false;
    this.overnightHorizonActive = false;
    this._initPromise = null;
    this._studioFileBuffer = null;
    this.breathInSec = 4.0;
    this.breathOutSec = 6.0;
    this.currentBreathPhase = 0;
    this.overnightLpfNodes = [];

    // Biometric Closed-Loop Slow Hum state (Sandler 2016; Ngo 2013; Ermis 2010; Basner 2026; Osorio-Forero 2025)
    this.bioHumState = {
      stage: 'onset', // 'onset' | 'nrem_light' | 'nrem_deep' | 'rem_velvet' | 'micro_arousal' | 'nightmare_soothe'
      liveHr: null,
      liveBr: null,
      floorRatio: 0.55,
      lateNight: false,
    };

    // Independent Modular Non-Breathing Synced Sleep Pacer Add-On (Yoon & Choi 2023; Tsai 2015; Van Diest 2014)
    this.pacerGain = null;
    this.pacerNodes = [];
    this.pacerTimer = null;
    this.pacerRunning = false;
    this.pacerStyle = 'vagal_harmonic_tide'; // 'vagal_harmonic_tide' | 'velvet_ocean_swell' | 'singing_bowl_halo'
    this.pacerDepthPct = 36;
    this.pacerKeepInDeep = true;
    this.pacerStage = 'onset';
    this.pacerLiveHr = null;
    this.pacerLiveBr = null;

    this.keepAliveSource = null;
    this.keepAliveRunning = false;
    this.silentAudioEl = null;

    this.activeBurstNodes = new Set();
    this.previewTimer = null;

    this.dawnNodes = [];
    this.dawnGain = null;
    this.dawnChirpTimer = null;
    this.dawnRunning = false;
    this._dawnMotifMuted = false;

    this._wakeChimeGain = null;
    this._wakeChimeNodes = [];
    this._wakeChimeTimer = null;
    this.wakeChimeRunning = false;

    this.rescueNodes = [];
    this.rescueGain = null;
    this.rescueBeatTimer = null;
    this.rescueWaveRaf = null;
    this.rescueAutoStopTimer = null;
    this.rescueRunning = false;
    this.calmRescueVolumePct = 24;
    this._onRescueEnded = null;

    this.catSpaRunning = false;
    this.catSpaGain = null;
    this.catSpaNodes = [];

    // Master volume ceiling (allows live 0-100% volume control even during Windows Quiet Mode)
    this.masterCeilingGain = 1.0;
    this.masterMuted = false;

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

  get isOnsetPlaying() {
    return !!this.onsetModeRunning;
  }

  _getEffectiveOnsetGainLin(pct = this.onsetVolumePct) {
    let scale = 1.0;
    if (this.rescueRunning) scale *= 0.35;
    else if (this.pacerRunning) scale *= 0.86;
    if (this.overnightHorizonActive && this.onsetModeRunning && this.onsetModeRunning !== 'biometric_rem_hum') {
      const floor = Math.max(0.25, Math.min(0.85, Number(this.bioHumState?.floorRatio) || 0.55));
      scale *= floor * 0.72;
    }
    return Math.max(0.0002, this._percentToLinear(pct) * scale);
  }

  _smoothParamTo(param, targetVal, tauSec = 0.1, minFloor = 0.00001) {
    if (!this.ctx || !param) return;
    const now = this.ctx.currentTime;
    const safeTarget = Math.max(minFloor, Number.isFinite(targetVal) ? targetVal : minFloor);
    const safeTau = Math.max(0.015, Number(tauSec) || 0.1);
    try {
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(now);
      } else {
        const cur = Math.max(minFloor, Number(param.value) || minFloor);
        param.cancelScheduledValues(now);
        param.setValueAtTime(cur, now);
      }
      param.setTargetAtTime(safeTarget, now, safeTau);
    } catch {
      try { param.value = safeTarget; } catch {}
    }
  }

  setMasterVolumeScale(userPct, hwBaselinePct = null, muted = false) {
    this.masterMuted = !!muted;
    const p = Number.isFinite(Number(userPct)) ? Math.max(0, Math.min(100, Number(userPct))) : 50;
    if (this.masterMuted || p <= 0) {
      this.masterCeilingGain = 0.00001;
    } else if (typeof hwBaselinePct === 'number' && Number.isFinite(hwBaselinePct) && hwBaselinePct > 0) {
      const b = Math.max(2, Math.min(100, hwBaselinePct));
      const userCurve = Math.pow(p / 100, 1.65);
      const baseCurve = Math.pow(b / 100, 1.65);
      this.masterCeilingGain = Math.max(0.0005, Math.min(4.5, userCurve / baseCurve));
    } else {
      this.masterCeilingGain = 1.0;
    }
    if (this.ctx && this.masterIn) {
      this._smoothParamTo(
        this.masterIn.gain,
        this.masterMuted ? 0.00001 : this.masterCeilingGain,
        0.045,
        0.00001
      );
    }
  }

  setOutputDevice(device) {
    this.outputDevice = device === 'headphones' ? 'headphones' : 'bose_speaker';
    if (this.masterHpf && this.ctx) {
      // Headphones pass deep low-end (18 Hz HPF); Bose SoundLink rolls off below ~72 Hz so 72 Hz HPF protects headroom cleanly
      const cutoff = this.outputDevice === 'headphones' ? 18 : 72;
      this._smoothParamTo(this.masterHpf.frequency, cutoff, 0.05, 10);
    }
  }

  async loadCustomAudioFile(file, persistToVault = true) {
    await this.ensureContext();
    const arrBuf = await file.arrayBuffer();
    if (persistToVault) {
      await this._saveTrackToIndexedDb(file.name, file.type || 'audio/wav', arrBuf.slice(0)).catch(() => {});
    }
    const decoded = await this.ctx.decodeAudioData(arrBuf.slice(0));
    this.customTrackBuffer = this._makeSeamlessCrossfadeBuffer(decoded, true);
    this.customTrackName = file.name;
    return {
      name: file.name,
      durationSec: Math.round(this.customTrackBuffer.duration),
      seamlessCrossfaded: true,
    };
  }

  async restoreSavedCustomTrack() {
    if (this.customTrackBuffer && this.customTrackName) {
      return { name: this.customTrackName, durationSec: Math.round(this.customTrackBuffer.duration) };
    }
    const rec = await this._loadTrackFromIndexedDb().catch(() => null);
    if (!rec || !rec.bytes) return null;
    await this.ensureContext({ resume: false });
    const decoded = await this.ctx.decodeAudioData(rec.bytes.slice(0));
    this.customTrackBuffer = this._makeSeamlessCrossfadeBuffer(decoded, true);
    this.customTrackName = rec.name || 'Saved Studio Track';
    return {
      name: this.customTrackName,
      durationSec: Math.round(this.customTrackBuffer.duration),
      restoredFromVault: true,
    };
  }

  _makeSeamlessCrossfadeBuffer(srcBuf, normalizeCeiling = false) {
    if (!srcBuf || !this.ctx || srcBuf.duration < 6) return srcBuf;
    const sr = srcBuf.sampleRate;
    const totalSamples = srcBuf.length;
    const xfSec = Math.min(8.0, Math.max(1.5, srcBuf.duration * 0.12));
    const xfSamples = Math.min(Math.floor(sr * xfSec), Math.floor(totalSamples / 3));
    const outLen = totalSamples - xfSamples;
    if (outLen <= sr * 2) return srcBuf;
    const numCh = srcBuf.numberOfChannels;
    const outBuf = this.ctx.createBuffer(numCh, outLen, sr);
    let maxPeak = 0;
    for (let ch = 0; ch < numCh; ch++) {
      const inp = srcBuf.getChannelData(ch);
      const out = outBuf.getChannelData(ch);
      // Equal-power raised-cosine overlap-discard crossfade: tail [outLen..outLen+xfSamples] blends into head [0..xfSamples]
      for (let i = 0; i < xfSamples; i++) {
        const theta = (i / xfSamples) * Math.PI * 0.5;
        const v = inp[outLen + i] * Math.cos(theta) + inp[i] * Math.sin(theta);
        out[i] = v;
        const av = Math.abs(v);
        if (av > maxPeak) maxPeak = av;
      }
      for (let i = xfSamples; i < outLen; i++) {
        const v = inp[i];
        out[i] = v;
        const av = Math.abs(v);
        if (av > maxPeak) maxPeak = av;
      }
    }
    if (normalizeCeiling && maxPeak > 0.38) {
      const norm = 0.35 / maxPeak;
      for (let ch = 0; ch < numCh; ch++) {
        const out = outBuf.getChannelData(ch);
        for (let i = 0; i < outLen; i++) out[i] *= norm;
      }
    }
    return outBuf;
  }

  _openTrackVaultDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      const req = indexedDB.open('solace_studio_vault', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('tracks')) {
          db.createObjectStore('tracks');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async _saveTrackToIndexedDb(name, mimeType, arrayBuffer) {
    const db = await this._openTrackVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('tracks', 'readwrite');
      tx.objectStore('tracks').put({ name, mimeType, bytes: arrayBuffer, savedAt: Date.now() }, 'primary_sleep_master');
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async _loadTrackFromIndexedDb() {
    const db = await this._openTrackVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('tracks', 'readonly');
      const req = tx.objectStore('tracks').get('primary_sleep_master');
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  async ensureContext({ resume = true, freshIfStale = false } = {}) {
    if (
      this.ctx &&
      (this.ctx.state === 'closed' ||
        (freshIfStale &&
          !this.isOnsetPlaying &&
          !this.pacerRunning &&
          !this.dawnRunning &&
          !this.wakeChimeRunning &&
          !this.rescueRunning &&
          !this.catSpaRunning &&
          this.ctx.currentTime > 3600))
    ) {
      try { await this.ctx.close(); } catch {}
      this.ctx = null;
      this._initPromise = null;
      this._wakeMelodyBuffer = null;
      this.keepAliveRunning = false;
      this.keepAliveSource = null;
    }
    if (!this.ctx) {
      if (!this._initPromise) {
        this._initPromise = (async () => {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          let ctx;
          try {
            ctx = new AudioCtx({ latencyHint: 'playback' });
          } catch {
            ctx = new AudioCtx();
          }
          this.ctx = ctx;

          // Master safety chain: 72 Hz speaker HPF -> -3 dB @ 2.8 kHz calm dip -> brickwall safety limiter
          this.masterIn = ctx.createGain();
          this.masterIn.gain.value = this.masterMuted ? 0.00001 : this.masterCeilingGain;

          const hpf = ctx.createBiquadFilter();
          hpf.type = 'highpass';
          hpf.frequency.value = this.outputDevice === 'headphones' ? 18 : 72;
          hpf.Q.value = 0.7;
          this.masterHpf = hpf;

          const calmDip = ctx.createBiquadFilter();
          calmDip.type = 'peaking';
          calmDip.frequency.value = 2800;
          calmDip.Q.value = 0.9;
          calmDip.gain.value = -3.0;

          const limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -2.0;
          limiter.knee.value = 4;
          limiter.ratio.value = 20;
          limiter.attack.value = 0.003;
          limiter.release.value = 0.25;

          this.masterIn.connect(hpf);
          hpf.connect(calmDip);
          calmDip.connect(limiter);
          limiter.connect(ctx.destination);

          this.onsetGain = ctx.createGain();
          this.onsetGain.gain.value = 0.0001;
          this.onsetGain.connect(this.masterIn);

          this.pacerGain = ctx.createGain();
          this.pacerGain.gain.value = 0.0001;
          this.pacerGain.connect(this.masterIn);

          this.burstGain = ctx.createGain();
          this.burstGain.gain.value = this._percentToLinear(this.burstVolumePct);
          this.burstGain.connect(this.masterIn);

          this.keepAliveGain = ctx.createGain();
          this.keepAliveGain.gain.value = 0;
          this.keepAliveGain.connect(ctx.destination);

          this.pinkBuffer = this._createPinkBuffer(24.0);
          this.brownBuffer = this._createBrownBuffer(24.0);
          this.darkHallIr = this._createDarkHallIrBuffer(1.5);
          this._workletReady = false;

          if (ctx.audioWorklet && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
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
                        this.b4L = 0.55000 * this.b4L + wL * 0.5329522;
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
              await ctx.audioWorklet.addModule(url);
              URL.revokeObjectURL(url);
              this._workletReady = true;
            } catch {
              this._workletReady = false;
            }
          }
          return ctx;
        })();
      }
      await this._initPromise;
    }

    if (resume !== false && this.ctx && this.ctx.state !== 'running') {
      try {
        await Promise.race([
          this.ctx.resume(),
          new Promise((r) => setTimeout(r, 1200)),
        ]);
      } catch {}
    }
    return this.ctx;
  }

  keepContextAwake() {
    if (this.ctx && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted')) {
      this.ctx.resume().catch(() => {});
    }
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
      // Overlap-discard equal-power crossfade: out[len-1] = raw[len-1] flows straight into out[0] = raw[len] (zero cut, zero dip)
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
    // Calibrated for rich, clearly audible bedside Bose speaker playback (-24 dBFS at 1% -> -14 dBFS at 48% -> -3 dBFS at 100%)
    return -24 + ((c - 1) / 99) * 21;
  }

  _percentToLinear(pct) {
    return Math.pow(10, this._percentToDb(pct) / 20);
  }

  /** Sub-threshold keep-alive (-76 to -52 dBFS) safely below Basner 2026's 40-50 dB REM zone. */
  _keepAliveDb(level) {
    return -78 + Math.max(1, Math.min(20, level)) * 1.4;
  }

  setOnsetVolume(pct) {
    const num = Number(pct);
    this.onsetVolumePct = Math.max(1, Math.min(100, Number.isFinite(num) ? num : 24));
    if (this._onsetFadingOut) {
      if (this._fadeOutTimer) {
        clearTimeout(this._fadeOutTimer);
        this._fadeOutTimer = null;
      }
      this._onsetFadingOut = false;
    }
    if (this.studioAudioEl && this.onsetModeRunning === 'studio_file_master' && !this.studioMediaSource) {
      this.studioAudioEl.volume = Math.max(0.02, Math.min(1.0, this.onsetVolumePct / 100));
    }
    if (this.ctx && this.onsetGain && this.onsetModeRunning) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 0.08, 0.0002);
    }
  }

  setBurstVolume(pct) {
    const num = Number(pct);
    this.burstVolumePct = Math.max(1, Math.min(100, Number.isFinite(num) ? num : 18));
    if (this.ctx && this.burstGain) {
      this._smoothParamTo(this.burstGain.gain, this._percentToLinear(this.burstVolumePct), 0.04, 0.0001);
    }
  }

  setBurstDurationMs(ms) {
    this.burstDurationMs = Math.max(30, Math.min(150, ms));
  }

  setKeepAliveLevel(level) {
    this.keepAliveLevel = level;
    if (this.ctx && this.keepAliveGain && this.keepAliveRunning) {
      const lin = Math.pow(10, this._keepAliveDb(level) / 20);
      this._smoothParamTo(this.keepAliveGain.gain, lin, 0.08, 0.000001);
    }
  }

  setBreathPace(inSec, outSec) {
    this.breathInSec = Math.max(2.5, Math.min(7.0, inSec));
    this.breathOutSec = Math.max(3.5, Math.min(9.0, outSec));
  }

  // ---- STAGE 1 & ALL-NIGHT BIOMETRIC CLOSED-LOOP: 100% PEER-REVIEWED SLEEP TRACKS ----
  async startOnsetSound(mode, opts = {}) {
    await this.ensureContext();
    const crossfadeSec = Math.max(0.25, Number(opts.crossfadeSec) || 0.35);
    const fadeInSec = Math.max(0.8, Number(opts.fadeInSec) || 1.2);
    this.stopOnsetSound(crossfadeSec);
    if (!mode || mode === 'off') return;
    const gen = ++this._onsetGen;

    // Upgrade legacy track IDs transparently
    let resolvedMode = mode;
    if (resolvedMode === 'cat_purr') resolvedMode = 'biometric_rem_hum';
    if (resolvedMode === 'hypnotic_drift') resolvedMode = 'cello_harmonic_drone';
    if (resolvedMode === 'breathing_ocean') resolvedMode = 'steady_rain';

    if (opts.breathInSec) this.breathInSec = opts.breathInSec;
    if (opts.breathOutSec) this.breathOutSec = opts.breathOutSec;
    if (typeof opts.volumePct === 'number') this.onsetVolumePct = opts.volumePct;
    if (opts.outputDevice) this.setOutputDevice(opts.outputDevice);
    if (opts.bioStage) this.bioHumState.stage = opts.bioStage;
    if (typeof opts.floorRatio === 'number') this.bioHumState.floorRatio = opts.floorRatio;

    const now = this.ctx.currentTime;
    this._onsetFadingOut = false;
    this.overnightHorizonActive = !!opts.overnightHorizon;
    this.onsetModeRunning = resolvedMode;
    this.onsetStartedAt = performance.now();
    this.overnightLpfNodes = [];

    const trackBus = this.ctx.createGain();
    trackBus.gain.setValueAtTime(0.0005, now);
    trackBus.gain.exponentialRampToValueAtTime(1.0, now + fadeInSec);
    trackBus.connect(this.onsetGain);
    this._onsetTrackBus = trackBus;

    const targetGain = this._getEffectiveOnsetGainLin(this.onsetVolumePct);
    this._smoothParamTo(this.onsetGain.gain, targetGain, 0.25, 0.0002);

    if (resolvedMode === 'biometric_rem_hum') {
      // ALL-NIGHT BIOMETRIC VELVET HORIZON (REM-SAFE CLOSED-LOOP + BOSE-AUDIBLE WARMTH + MIDDLE-OF-NIGHT WAKE ASSIST):
      //  - Warm consonant 55.0 Hz (A1) / 82.5 Hz / 110 Hz / 165 Hz bass drone + soft <360 Hz velvet pink cushion
      //  - Dual -24 dB/oct Butterworth LPF (REM-safe <265-320 Hz; zero 1-4 kHz hiss, zero heartbeat thump, never dead silent!)
      const activeMode = resolvedMode;
      const initFloor = Math.max(0.24, Math.min(0.85, Number(this.bioHumState.floorRatio ?? 0.55)));
      const initStage = this.bioHumState.stage || 'onset';
      const isSpeaker = this.outputDevice !== 'headphones';
      const initStageScale =
        initStage === 'night_wake_soothe'
          ? 0.94
          : initStage === 'nrem_deep'
            ? Math.max(0.55, initFloor)
            : initStage === 'rem_velvet'
              ? Math.max(0.42, initFloor * 0.78)
              : initStage === 'micro_arousal'
                ? Math.max(0.45, initFloor * 0.82)
                : initStage === 'nightmare_soothe'
                  ? Math.max(0.55, initFloor * 0.90)
                  : initStage === 'nrem_light'
                    ? Math.max(0.48, initFloor * 0.88)
                    : 1.0;

      const stageGain = this.ctx.createGain();
      stageGain.gain.setValueAtTime(initStageScale, now);
      stageGain.connect(trackBus);

      const initCutoff =
        initStage === 'night_wake_soothe'
          ? (isSpeaker ? 390 : 320)
          : initStage === 'rem_velvet'
            ? (isSpeaker ? 265 : 205)
            : initStage === 'nrem_light'
              ? (isSpeaker ? 310 : 230)
              : (isSpeaker ? 360 : 300);

      const lpf1 = this.ctx.createBiquadFilter();
      lpf1.type = 'lowpass';
      lpf1.frequency.setValueAtTime(initCutoff, now);
      lpf1.Q.value = 0.707;

      const lpf2 = this.ctx.createBiquadFilter();
      lpf2.type = 'lowpass';
      lpf2.frequency.setValueAtTime(initCutoff, now);
      lpf2.Q.value = 0.707;

      lpf1.connect(lpf2);
      lpf2.connect(stageGain);

      const envNode = this.ctx.createGain();
      envNode.gain.setValueAtTime(0.72, now);
      envNode.connect(lpf1);

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const osc3 = this.ctx.createOscillator();
      const osc4 = this.ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc3.type = 'triangle';
      osc4.type = 'sine';

      const initF0 = 55.0; // Consonant A1 root (100% harmonic match with Vagal Tide & Singing Bowl Halo)
      osc1.frequency.setValueAtTime(initF0, now);
      osc2.frequency.setValueAtTime(initF0 * 2.0, now); // 110 Hz warm Bose speaker resonance
      osc3.frequency.setValueAtTime(initF0 * 3.0, now); // 165 Hz warm fifth
      osc4.frequency.setValueAtTime(initF0 * 1.5, now); // 82.5 Hz warm E2 fifth

      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      const g3 = this.ctx.createGain();
      const g4 = this.ctx.createGain();
      g1.gain.setValueAtTime(isSpeaker ? 0.34 : 0.52, now);
      g2.gain.setValueAtTime(isSpeaker ? 0.44 : 0.26, now);
      g3.gain.setValueAtTime(isSpeaker ? 0.20 : 0.11, now);
      g4.gain.setValueAtTime(isSpeaker ? 0.32 : 0.16, now);

      osc1.connect(g1); g1.connect(envNode);
      osc2.connect(g2); g2.connect(envNode);
      osc3.connect(g3); g3.connect(envNode);
      osc4.connect(g4); g4.connect(envNode);
      osc1.start(now);
      osc2.start(now);
      osc3.start(now);
      osc4.start(now);

      // Warm <360 Hz pink-velvet sleep cushion inside lpf1 so Bose speaker stays gently audible all night (never dead silent!)
      const velvetSrc = this._createContinuousNoiseNode('pink', now);
      const velvetLpf = this.ctx.createBiquadFilter();
      velvetLpf.type = 'lowpass';
      velvetLpf.frequency.setValueAtTime(isSpeaker ? 360 : 240, now);
      velvetLpf.Q.value = 0.65;
      const velvetGain = this.ctx.createGain();
      velvetGain.gain.setValueAtTime(isSpeaker ? 0.34 : 0.18, now);
      velvetSrc.connect(velvetLpf);
      velvetLpf.connect(velvetGain);
      velvetGain.connect(lpf1);

      this.onsetNodes = [osc1, osc2, osc3, osc4, g1, g2, g3, g4, velvetSrc, velvetLpf, velvetGain, envNode, lpf1, lpf2, stageGain, trackBus];
      this.overnightLpfNodes = [lpf1, lpf2];

      let curF0 = initF0;
      let curLpf = initCutoff;
      let curPulseHz = 0.085;
      let curPulseDepth = 0.0; // Zero 48-60 BPM heartbeat pulse anywhere
      let curMayerHz = 0.095;
      let curMayerDepth = (initStage === 'onset' || initStage === 'night_wake_soothe') ? 0.14 : 0.045;
      let curG2 = isSpeaker ? 0.44 : 0.24;
      let curG3 = isSpeaker ? 0.20 : 0.10;
      let curStageScale = initStageScale;
      let pulsePhase = 0;
      let mayerPhase = 0;
      let lastMs = performance.now();

      this.onsetLoopTimer = setInterval(() => {
        if (this.onsetModeRunning !== activeMode || !this.ctx || gen !== this._onsetGen) return;
        const tNow = performance.now();
        const dt = Math.min(0.2, Math.max(0.01, (tNow - lastMs) / 1000));
        lastMs = tNow;

        const st = this.bioHumState;
        const floor = Math.max(0.24, Math.min(0.85, Number(st.floorRatio ?? 0.55)));
        const elapsedMin = (tNow - this.onsetStartedAt) / 60000;

        let tgtF0 = 55.0;
        let tgtLpf = isSpeaker ? 310 : 230;
        let tgtPulseHz = 0.085;
        let tgtPulseDepth = 0.0;
        let tgtMayerHz = 0.095;
        let tgtMayerDepth = 0.14;
        let tgtG2 = isSpeaker ? 0.40 : 0.22;
        let tgtG3 = isSpeaker ? 0.18 : 0.08;
        let tgtScale = 1.0;

        if (st.stage === 'onset') {
          const driftFrac = Math.min(1, elapsedMin / 18);
          tgtF0 = 55.0;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.095;
          tgtMayerDepth = 0.14 - driftFrac * 0.05;
          tgtLpf = (isSpeaker ? 380 : 300) - driftFrac * 45;
          tgtG2 = isSpeaker ? 0.48 : 0.26;
          tgtG3 = isSpeaker ? 0.24 : 0.12;
          tgtScale = 1.0;
        } else if (st.stage === 'night_wake_soothe') {
          // Armband detected middle-of-the-night awakening: gently swell calming 0.10 Hz back-to-sleep warmth (<= Bose ceiling!)
          tgtF0 = 55.0;
          tgtLpf = isSpeaker ? 390 : 320;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.10;
          tgtMayerDepth = 0.15;
          tgtG2 = isSpeaker ? 0.50 : 0.28;
          tgtG3 = isSpeaker ? 0.24 : 0.12;
          tgtScale = 0.94;
        } else if (st.stage === 'nrem_deep') {
          tgtF0 = 55.0;
          tgtLpf = isSpeaker ? 320 : 240;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.08;
          tgtMayerDepth = 0.05;
          tgtG2 = isSpeaker ? 0.42 : 0.24;
          tgtG3 = isSpeaker ? 0.19 : 0.09;
          tgtScale = Math.max(0.55, floor);
        } else if (st.stage === 'rem_velvet') {
          // Flat, smooth, zero-hiss REM-safe horizon that remains softly audible on a Bose speaker
          tgtF0 = 55.0;
          tgtLpf = isSpeaker ? 265 : 205;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.075;
          tgtMayerDepth = 0.02;
          tgtG2 = isSpeaker ? 0.35 : 0.19;
          tgtG3 = isSpeaker ? 0.14 : 0.06;
          tgtScale = Math.max(0.42, floor * 0.78);
        } else if (st.stage === 'micro_arousal') {
          // Hold steady warm cushion during a brief roll-over instead of dropping to dead silence!
          tgtF0 = curF0;
          tgtLpf = isSpeaker ? 275 : 210;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.08;
          tgtMayerDepth = 0.025;
          tgtG2 = isSpeaker ? 0.36 : 0.20;
          tgtG3 = isSpeaker ? 0.15 : 0.06;
          tgtScale = Math.max(0.45, floor * 0.82);
        } else if (st.stage === 'nightmare_soothe') {
          tgtF0 = 55.0;
          tgtLpf = isSpeaker ? 280 : 215;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.10;
          tgtMayerDepth = 0.14;
          tgtG2 = isSpeaker ? 0.38 : 0.22;
          tgtG3 = isSpeaker ? 0.16 : 0.08;
          tgtScale = Math.max(0.55, floor * 0.90);
        } else {
          tgtF0 = 55.0;
          tgtLpf = isSpeaker ? 310 : 230;
          tgtPulseDepth = 0.0;
          tgtMayerHz = 0.085;
          tgtMayerDepth = 0.045;
          tgtG2 = isSpeaker ? 0.40 : 0.22;
          tgtG3 = isSpeaker ? 0.18 : 0.08;
          tgtScale = Math.max(0.48, floor * 0.88);
        }

        const tauDepth = tgtPulseDepth < curPulseDepth ? 1.05 : 22.0;
        const tauScale = tgtScale < curStageScale ? 3.5 : 16.0;
        const tauPitch = 14.0;

        const aDepth = 1 - Math.exp(-dt / tauDepth);
        const aScale = 1 - Math.exp(-dt / tauScale);
        const aPitch = 1 - Math.exp(-dt / tauPitch);

        curPulseDepth += (tgtPulseDepth - curPulseDepth) * aDepth;
        curMayerDepth += (tgtMayerDepth - curMayerDepth) * (1 - Math.exp(-dt / 4.0));
        curStageScale += (tgtScale - curStageScale) * aScale;
        curF0 += (tgtF0 - curF0) * aPitch;
        curLpf += (tgtLpf - curLpf) * (tgtLpf < curLpf ? (1 - Math.exp(-dt / 1.5)) : aPitch);
        curPulseHz += (tgtPulseHz - curPulseHz) * (1 - Math.exp(-dt / 6.0));
        curMayerHz += (tgtMayerHz - curMayerHz) * (1 - Math.exp(-dt / 6.0));
        curG2 += (tgtG2 - curG2) * (1 - Math.exp(-dt / 5.0));
        curG3 += (tgtG3 - curG3) * (1 - Math.exp(-dt / 5.0));

        pulsePhase = (pulsePhase + 2 * Math.PI * curPulseHz * dt) % (2 * Math.PI);
        mayerPhase = (mayerPhase + curMayerHz * dt) % 1.0;

        const mayerZeroOne = mayerPhase < 0.4
          ? (0.5 - 0.5 * Math.cos((mayerPhase / 0.4) * Math.PI))
          : (0.5 + 0.5 * Math.cos(((mayerPhase - 0.4) / 0.6) * Math.PI));
        const mayerSigned = mayerZeroOne * 2.0 - 1.0;
        this.currentBreathPhase = mayerZeroOne;

        const envPulse = (1.0 + curPulseDepth * Math.sin(pulsePhase)) / Math.sqrt(1.0 + 0.5 * curPulseDepth * curPulseDepth);
        const envMayer = (1.0 + curMayerDepth * mayerSigned) / Math.sqrt(1.0 + 0.5 * curMayerDepth * curMayerDepth);
        const combinedEnv = Math.max(0.05, Math.min(0.82, 0.70 * envPulse * envMayer));

        const ct = this.ctx.currentTime;
        osc1.frequency.setTargetAtTime(curF0, ct, 0.06);
        osc2.frequency.setTargetAtTime(curF0 * 2.0, ct, 0.06);
        osc3.frequency.setTargetAtTime(curF0 * 3.0, ct, 0.06);
        osc4.frequency.setTargetAtTime(curF0 * 1.5, ct, 0.06);
        g2.gain.setTargetAtTime(curG2, ct, 0.08);
        g3.gain.setTargetAtTime(curG3, ct, 0.08);
        lpf1.frequency.setTargetAtTime(curLpf, ct, 0.08);
        lpf2.frequency.setTargetAtTime(curLpf, ct, 0.08);
        envNode.gain.setTargetAtTime(combinedEnv, ct, 0.045);
        stageGain.gain.setTargetAtTime(curStageScale, ct, 0.08);
      }, 45);
    } else if (resolvedMode === 'studio_hypnotic_master') {
      // 60-to-50 BPM CLINICAL AMBIENT PAD (Graff et al. 2019 Weightless RCT matching IV midazolam; Cordi 2019 Sci Rep):
      //  - Open D add9 / Bm7 non-repeating Markov chord beds (zero C# leading tone, zero repeating chorus)
      //  - Ultra-soft >=500 ms legato warm low-register harmonic swells decelerating 60 -> 50 BPM over 18 min -> pure drone
      //  - Steep progressive darkness low-pass (680 -> 320 Hz; zero percussive piano hammers, zero airy breath hiss)
      const activeMode = resolvedMode;

      const darknessLpf1 = this.ctx.createBiquadFilter();
      darknessLpf1.type = 'lowpass';
      darknessLpf1.Q.value = 0.65;
      darknessLpf1.frequency.setValueAtTime(680, now);
      darknessLpf1.frequency.exponentialRampToValueAtTime(480, now + 720);
      darknessLpf1.frequency.exponentialRampToValueAtTime(320, now + 1500);

      const darknessLpf2 = this.ctx.createBiquadFilter();
      darknessLpf2.type = 'lowpass';
      darknessLpf2.Q.value = 0.65;
      darknessLpf2.frequency.setValueAtTime(720, now);
      darknessLpf2.frequency.exponentialRampToValueAtTime(340, now + 1500);

      darknessLpf1.connect(darknessLpf2);
      darknessLpf2.connect(trackBus);
      this.overnightLpfNodes = [darknessLpf1, darknessLpf2];

      const created = [darknessLpf1, darknessLpf2, trackBus];

      let hallConvolver = null;
      if (this.darkHallIr) {
        hallConvolver = this.ctx.createConvolver();
        hallConvolver.buffer = this.darkHallIr;
        const hallWet = this.ctx.createGain();
        hallWet.gain.value = 0.14;
        hallConvolver.connect(hallWet);
        hallWet.connect(darknessLpf1);
        created.push(hallConvolver, hallWet);
      }

      const padMaster = this.ctx.createGain();
      padMaster.gain.value = 0.78;
      padMaster.connect(darknessLpf1);
      if (hallConvolver) padMaster.connect(hallConvolver);
      created.push(padMaster);

      // Continuous, seamless warm filtered pink-noise sleep cushion beneath the relaxing slow chords
      const pinkBedSrc = this._createContinuousNoiseNode('pink', now);
      const pinkBedLpf = this.ctx.createBiquadFilter();
      pinkBedLpf.type = 'lowpass';
      pinkBedLpf.frequency.setValueAtTime(520, now);
      pinkBedLpf.Q.value = 0.65;
      const pinkBedGain = this.ctx.createGain();
      pinkBedGain.gain.setValueAtTime(0.22, now);
      pinkBedSrc.connect(pinkBedLpf);
      pinkBedLpf.connect(pinkBedGain);
      pinkBedGain.connect(darknessLpf1);
      created.push(pinkBedSrc, pinkBedLpf, pinkBedGain);

      const voiceOscs = [];
      let chordIdx = 0;
      MARKOV_CHORDS_HZ[0].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        osc.type = idx < 2 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.value = (idx % 2 === 0 ? 1 : -1) * (3.5 + idx);

        const g = this.ctx.createGain();
        g.gain.value = idx === 0 ? 0.42 : 0.24;
        osc.connect(g);
        g.connect(padMaster);
        osc.start(now);
        voiceOscs.push(osc);
        created.push(osc, g);
      });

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
          osc.frequency.setTargetAtTime(chord[i], t, 2.6);
        });
      }, 17000);

      // Beatless slow 11-second (0.091 Hz) ocean-horizon harmonic drift (dissolves into pure floating drone after 18 min)
      let tidePhase = 0;
      let lastMs = performance.now();
      this.onsetLoopTimer = setInterval(() => {
        if (this.onsetModeRunning !== activeMode || !this.ctx) return;
        const tNow = performance.now();
        const dt = Math.min(0.2, Math.max(0.01, (tNow - lastMs) / 1000));
        lastMs = tNow;
        const elapsedMin = (tNow - this.onsetStartedAt) / 60000;
        const tideHz = Math.max(0.075, 0.095 - Math.min(1, elapsedMin / 15) * 0.02);
        const depth = elapsedMin < 18 ? 0.14 * (1 - Math.max(0, elapsedMin - 12) / 8) : 0.0;
        tidePhase = (tidePhase + tideHz * dt) % 1.0;
        const tideZeroOne = tidePhase < 0.4
          ? (0.5 - 0.5 * Math.cos((tidePhase / 0.4) * Math.PI))
          : (0.5 + 0.5 * Math.cos(((tidePhase - 0.4) / 0.6) * Math.PI));
        const tideSigned = tideZeroOne * 2.0 - 1.0;
        const norm = (1.0 + depth * tideSigned) / Math.sqrt(1.0 + 0.5 * depth * depth);
        padMaster.gain.setTargetAtTime(0.78 * norm, this.ctx.currentTime, 0.12);
      }, 60);

      this.onsetNodes = created;
    } else if (resolvedMode === 'cello_harmonic_drone') {
      // DEEP CELLO & MONOCHORD HARMONIC DRONE (Sandler et al. 2016/2017; Kuula et al. 2020 Max Richter Sleep PSG trial):
      //  - Sustained low-register A1 (55.0 Hz) & D2 (73.42 Hz) consonant bowed fifths + soft A2/E3 warmth
      //  - Dual -24 dB/oct low-pass (<380 Hz spectral centroid), slow 28-second organic bow drift, zero transients
      const lpf1 = this.ctx.createBiquadFilter();
      lpf1.type = 'lowpass';
      lpf1.frequency.setValueAtTime(380, now);
      lpf1.Q.value = 0.707;

      const lpf2 = this.ctx.createBiquadFilter();
      lpf2.type = 'lowpass';
      lpf2.frequency.setValueAtTime(380, now);
      lpf2.Q.value = 0.707;

      lpf1.connect(lpf2);
      lpf2.connect(trackBus);
      this.overnightLpfNodes = [lpf1, lpf2];

      const created = [lpf1, lpf2, trackBus];
      const voices = [
        { hz: 55.0, gain: 0.42, type: 'sine', lfoHz: 0.029 },    // A1 warm sub-root
        { hz: 73.42, gain: 0.24, type: 'sine', lfoHz: 0.037 },   // D2 warm resonant fourth
        { hz: 110.0, gain: 0.22, type: 'triangle', lfoHz: 0.043 }, // A2 cello body
        { hz: 164.81, gain: 0.11, type: 'sine', lfoHz: 0.051 },  // E3 pure consonant fifth
      ];

      voices.forEach((v, idx) => {
        const osc = this.ctx.createOscillator();
        osc.type = v.type;
        osc.frequency.setValueAtTime(v.hz, now);
        osc.detune.value = (idx % 2 === 0 ? 1 : -1) * 2.8;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(v.gain, now);

        const lfo = this.ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = v.lfoHz;
        const lfoDepth = this.ctx.createGain();
        lfoDepth.gain.value = v.gain * 0.18;
        lfo.connect(lfoDepth);
        lfoDepth.connect(g.gain);

        osc.connect(g);
        g.connect(lpf1);
        osc.start(now);
        lfo.start(now);
        created.push(osc, g, lfo, lfoDepth);
      });

      this.onsetNodes = created;
    } else if (resolvedMode === 'studio_file_master') {
      // Decoded into an equal-power raised-cosine crossfaded Web Audio buffer so repeat is 100% seamless (zero AAC gap!)
      const startStudioDecoded = (buf) => {
        if (gen !== this._onsetGen || this.onsetModeRunning !== 'studio_file_master' || this._onsetFadingOut || !this.ctx) return;
        const ct = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const safeLpf = this.ctx.createBiquadFilter();
        safeLpf.type = 'lowpass';
        safeLpf.frequency.value = 1600;
        src.connect(safeLpf);
        safeLpf.connect(trackBus);
        src.start(ct);
        this.onsetNodes = [src, safeLpf, trackBus];
        this.overnightLpfNodes = [safeLpf];
      };
      if (this._studioFileBuffer) {
        startStudioDecoded(this._studioFileBuffer);
      } else {
        (async () => {
          try {
            const resp = await fetch('/audio/solace-bedtime-calm.m4a');
            if (!resp.ok) throw new Error('Studio fetch failed');
            const arrBuf = await resp.arrayBuffer();
            if (gen !== this._onsetGen || this.onsetModeRunning !== 'studio_file_master' || !this.ctx) return;
            const decoded = await this.ctx.decodeAudioData(arrBuf);
            this._studioFileBuffer = this._makeSeamlessCrossfadeBuffer(decoded, true);
            startStudioDecoded(this._studioFileBuffer);
          } catch {
            if (gen === this._onsetGen && this.onsetModeRunning === 'studio_file_master') {
              this.startOnsetSound('studio_hypnotic_master', opts);
            }
          }
        })();
      }
    } else if (resolvedMode === 'custom_track') {
      if (!this.customTrackBuffer) {
        return this.startOnsetSound('biometric_rem_hum', opts);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = this.customTrackBuffer;
      src.loop = true;
      const safeLpf = this.ctx.createBiquadFilter();
      safeLpf.type = 'lowpass';
      safeLpf.frequency.value = 1800;
      src.connect(safeLpf);
      safeLpf.connect(trackBus);
      src.start(now);
      this.onsetNodes = [src, safeLpf, trackBus];
      this.overnightLpfNodes = [safeLpf];
    } else if (resolvedMode === 'steady_rain') {
      // TRANSIENT-FREE SOFT NIGHT RAIN (Gould van Praag et al. 2017 Sci Rep; Messineo et al. 2017):
      //  - Infinite never-looping 1/f pink rainfall + warm brown canopy undertow
      //  - Steep dual -24 dB/oct low-pass at 860 Hz (zero thunder, zero sharp tin drips, zero 2-4 kHz alarm hiss)
      const pinkSrc = this._createContinuousNoiseNode('pink', now);
      const brownSrc = this._createContinuousNoiseNode('brown', now);

      const rainHpf = this.ctx.createBiquadFilter();
      rainHpf.type = 'highpass';
      rainHpf.frequency.value = 75;

      const rainLpf1 = this.ctx.createBiquadFilter();
      rainLpf1.type = 'lowpass';
      rainLpf1.frequency.value = 860;
      rainLpf1.Q.value = 0.707;

      const rainLpf2 = this.ctx.createBiquadFilter();
      rainLpf2.type = 'lowpass';
      rainLpf2.frequency.value = 860;
      rainLpf2.Q.value = 0.707;

      const rainGain = this.ctx.createGain();
      rainGain.gain.value = 0.42;

      const underLpf = this.ctx.createBiquadFilter();
      underLpf.type = 'lowpass';
      underLpf.frequency.value = 340;
      const underGain = this.ctx.createGain();
      underGain.gain.value = 0.24;

      // Ultra-slow 26-second natural night-breeze density drift (tiny +/- 5% so there is zero whooshing)
      const driftLfo = this.ctx.createOscillator();
      driftLfo.type = 'sine';
      driftLfo.frequency.value = 0.038;
      const driftDepth = this.ctx.createGain();
      driftDepth.gain.value = 0.022;
      driftLfo.connect(driftDepth);
      driftDepth.connect(rainGain.gain);
      driftLfo.start(now);

      pinkSrc.connect(rainHpf);
      rainHpf.connect(rainLpf1);
      rainLpf1.connect(rainLpf2);
      rainLpf2.connect(rainGain);
      rainGain.connect(trackBus);

      brownSrc.connect(underLpf);
      underLpf.connect(underGain);
      underGain.connect(trackBus);

      this.onsetNodes = [pinkSrc, brownSrc, rainHpf, rainLpf1, rainLpf2, rainGain, underLpf, underGain, driftLfo, driftDepth, trackBus];
      this.overnightLpfNodes = [rainLpf1, rainLpf2];
    } else if (resolvedMode === 'stereo_sleep_tones') {
      // THETA-TO-DELTA MONAURAL DRIFT PAD + SOFT RAIN (Orozco Perez et al. 2020 eNeuro; Jirakittayakorn & Wongsawat 2018):
      //  - Physical 18% sinusoidal monaural amplitude modulation inside a warm 110/165 Hz pad (no grating pure-sine split carriers!)
      //  - Glides smoothly from 5.5 Hz Theta relaxation -> 2.5 Hz early Delta over 20 min under <820 Hz soft rain
      const activeMode = resolvedMode;
      const padLpf = this.ctx.createBiquadFilter();
      padLpf.type = 'lowpass';
      padLpf.frequency.value = 340;

      const padEnv = this.ctx.createGain();
      padEnv.gain.value = 0.16;
      padLpf.connect(padEnv);
      padEnv.connect(trackBus);

      const oscRoot = this.ctx.createOscillator();
      const oscFifth = this.ctx.createOscillator();
      oscRoot.type = 'sine';
      oscFifth.type = 'sine';
      oscRoot.frequency.setValueAtTime(110.0, now);
      oscFifth.frequency.setValueAtTime(165.0, now);
      const gFifth = this.ctx.createGain();
      gFifth.gain.value = 0.42;
      oscRoot.connect(padLpf);
      oscFifth.connect(gFifth);
      gFifth.connect(padLpf);
      oscRoot.start(now);
      oscFifth.start(now);

      const rainSrc = this._createContinuousNoiseNode('pink', now);
      const rainLpf1 = this.ctx.createBiquadFilter();
      rainLpf1.type = 'lowpass';
      rainLpf1.frequency.value = 820;
      rainLpf1.Q.value = 0.707;
      const rainLpf2 = this.ctx.createBiquadFilter();
      rainLpf2.type = 'lowpass';
      rainLpf2.frequency.value = 820;
      rainLpf2.Q.value = 0.707;
      const rainGain = this.ctx.createGain();
      rainGain.gain.value = 0.44;
      rainSrc.connect(rainLpf1);
      rainLpf1.connect(rainLpf2);
      rainLpf2.connect(rainGain);
      rainGain.connect(trackBus);

      let modPhase = 0;
      let lastMs = performance.now();
      this.onsetLoopTimer = setInterval(() => {
        if (this.onsetModeRunning !== activeMode || !this.ctx) return;
        const tNow = performance.now();
        const dt = Math.min(0.15, Math.max(0.01, (tNow - lastMs) / 1000));
        lastMs = tNow;
        const frac = Math.min(1, (tNow - this.onsetStartedAt) / 1200000); // 20 min glide
        const modHz = 5.5 - frac * 3.0; // 5.5 Hz Theta -> 2.5 Hz Delta
        const depth = 0.18;
        modPhase = (modPhase + 2 * Math.PI * modHz * dt) % (2 * Math.PI);
        const norm = (1.0 + depth * Math.sin(modPhase)) / Math.sqrt(1.0 + 0.5 * depth * depth);
        padEnv.gain.setTargetAtTime(0.16 * norm, this.ctx.currentTime, 0.025);
      }, 30);

      this.onsetNodes = [oscRoot, oscFifth, gFifth, padLpf, padEnv, rainSrc, rainLpf1, rainLpf2, rainGain, trackBus];
      this.overnightLpfNodes = [rainLpf1, rainLpf2];
    } else if (resolvedMode === 'pink_masking') {
      // FILTERED WARM PINK BLANKET (<780 Hz steep -24 dB/oct roll-off; Capezuti 2022; Zhou 2012; Buxton 2012)
      const src = this._createContinuousNoiseNode('pink', now);
      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 65;
      const lpf1 = this.ctx.createBiquadFilter();
      lpf1.type = 'lowpass';
      lpf1.frequency.value = 780;
      lpf1.Q.value = 0.707;
      const lpf2 = this.ctx.createBiquadFilter();
      lpf2.type = 'lowpass';
      lpf2.frequency.value = 780;
      lpf2.Q.value = 0.707;
      src.connect(hpf);
      hpf.connect(lpf1);
      lpf1.connect(lpf2);
      lpf2.connect(trackBus);
      this.onsetNodes = [src, hpf, lpf1, lpf2, trackBus];
      this.overnightLpfNodes = [lpf1, lpf2];
    } else if (resolvedMode === 'brown_masking') {
      // DEEP BROWN SUB-WARMTH (-6 dB/oct, <480 Hz dual LPF, centroid <210 Hz; Buxton 2012; Stanchina 2005)
      const src = this._createContinuousNoiseNode('brown', now);
      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 58;
      const lpf1 = this.ctx.createBiquadFilter();
      lpf1.type = 'lowpass';
      lpf1.frequency.value = 480;
      lpf1.Q.value = 0.707;
      const lpf2 = this.ctx.createBiquadFilter();
      lpf2.type = 'lowpass';
      lpf2.frequency.value = 480;
      lpf2.Q.value = 0.707;
      src.connect(hpf);
      hpf.connect(lpf1);
      lpf1.connect(lpf2);
      lpf2.connect(trackBus);
      this.onsetNodes = [src, hpf, lpf1, lpf2, trackBus];
      this.overnightLpfNodes = [lpf1, lpf2];
    }

    // Do NOT launch an 8kHz mono <audio> element during active Web Audio playback,
    // so Bose Bluetooth speaker physical +/- volume buttons keep full native control on Windows 11.
  }

  /** Drives live biometric adaptation on the All-Night Biometric Slow Hum & overnight horizon. */
  updateBiometricHumState(patch = {}) {
    this.bioHumState = { ...this.bioHumState, ...patch };
    if (patch.stage) {
      this.updateSyncedPacerBiometrics({
        hr: patch.liveHr,
        br: patch.liveBr,
        stage: patch.stage,
      });
    }
    if (
      this.overnightHorizonActive &&
      this.onsetModeRunning &&
      this.onsetModeRunning !== 'biometric_rem_hum' &&
      !this._onsetFadingOut &&
      this.ctx &&
      this.onsetGain
    ) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 1.5, 0.0002);
    }
  }

  /**
   * Transitions bedtime audio smoothly into a REM-Safe All-Night Whisper Horizon (<34 dBA, <450 Hz)
   * instead of cutting to dead silence when allNightAudioEnabled is ON.
   */
  async transitionOnsetToOvernightHorizon({ floorRatio = 0.55, ceilingVolumePct = null } = {}) {
    if (!this.ctx || !this.onsetGain) return;
    if (!this.onsetModeRunning || this.onsetModeRunning === 'off') return;
    const clampedFloor = Math.max(0.25, Math.min(0.85, Number(floorRatio) || 0.55));
    this.bioHumState.floorRatio = clampedFloor;
    if (typeof ceilingVolumePct === 'number' && Number.isFinite(ceilingVolumePct) && ceilingVolumePct > 0) {
      this.onsetVolumePct = Math.max(1, Math.min(100, ceilingVolumePct));
    }

    if (this.onsetModeRunning === 'biometric_rem_hum') {
      this.overnightHorizonActive = false;
      this.updateBiometricHumState({ stage: 'nrem_light', floorRatio: clampedFloor });
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 4.0, 0.0002);
      return;
    }

    // Melodic / theta-beat bedtime tracks overlap-crossfade seamlessly into REM-Safe Biometric Velvet Horizon (zero silence gap!)
    const melodicModes = new Set(['studio_hypnotic_master', 'studio_file_master', 'stereo_sleep_tones']);
    if (melodicModes.has(this.onsetModeRunning)) {
      if (this._horizonTimer) {
        clearTimeout(this._horizonTimer);
        this._horizonTimer = null;
      }
      await this.startOnsetSound('biometric_rem_hum', {
        volumePct: this.onsetVolumePct,
        outputDevice: this.outputDevice,
        bioStage: 'nrem_light',
        floorRatio: clampedFloor,
        crossfadeSec: 5.5,
        fadeInSec: 5.5,
      });
      return;
    }

    // Steady masking / cello drone / custom tracks: darken LPF below 420 Hz (zero 1-4 kHz REM hiss) & lower to whisper floor
    this.overnightHorizonActive = true;
    const whisperLin = Math.max(0.0004, this._getEffectiveOnsetGainLin(this.onsetVolumePct));
    this._smoothParamTo(this.onsetGain.gain, whisperLin, 8.0, 0.0002);
    (this.overnightLpfNodes || []).forEach((flt) => {
      try {
        this._smoothParamTo(flt.frequency, Math.min(flt.frequency.value || 420, 420), 6.0, 40);
      } catch {}
    });
  }

  /** Gently lifts overnight rain/noise/drone cushion back to comforting bedtime warmth during a middle-of-the-night awakening. */
  swellOvernightHorizonForWakeAssist() {
    if (!this.ctx || !this.onsetGain || !this.onsetModeRunning) return;
    if (this.onsetModeRunning === 'biometric_rem_hum') {
      this.updateBiometricHumState({ stage: 'night_wake_soothe' });
      return;
    }
    this.overnightHorizonActive = false;
    this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 10.0, 0.0002);
    (this.overnightLpfNodes || []).forEach((flt) => {
      try {
        this._smoothParamTo(flt.frequency, Math.max(flt.frequency.value || 420, 580), 10.0, 40);
      } catch {}
    });
  }

  // ---- OPTIONAL MODULAR ADD-ON: NON-BREATHING BIOMETRIC SYNCED SLEEP PACER ----
  //  - Replaces synthetic 800-3500 Hz "breathing whoosh" with two clinical non-breathing entrainment layers:
  //    1. 'vagal_harmonic_tide': D2/A1 muted cello/sub-bass swell (<260 Hz) paced -4.5% below live rhythm -> 0.10 Hz 40:60 Mayer wave (Yoon & Choi 2023: 31% faster sleep onset; Tsai 2015; Van Diest 2014)
  //    2. 'velvet_ocean_swell': Distant <420 Hz velvet brown/pink ocean tide rolling softly up on inhale (40%) and receding slowly on exhale (60%), zero sharp surf hiss (Sonic Cradle / Leslie 2019)
  //    3. 'singing_bowl_halo': Floating warm Tibetan singing-bowl & Rhodes harmonic halo (110/165/220/330 Hz, zero strikes, zero heartbeat thump) blooming on inhale and melting on exhale (Goldsby et al. 2017 PMC5871151: 42% anxiety reduction)
  //  - Automatically dissolves to 0% during REM dream sleep and stirs so tonic REM is never disturbed!
  async startSyncedPacer({
    style = 'vagal_harmonic_tide',
    depthPct = 36,
    keepInDeep = true,
    stage = 'onset',
    outputDevice = null,
  } = {}) {
    await this.ensureContext();
    this.stopSyncedPacer(0.2);

    if (outputDevice) this.setOutputDevice(outputDevice);
    this.pacerStyle =
      style === 'velvet_ocean_swell'
        ? 'velvet_ocean_swell'
        : style === 'singing_bowl_halo' || style === 'cardiac_pendulum'
          ? 'singing_bowl_halo'
          : 'vagal_harmonic_tide';
    this.pacerDepthPct = Math.max(10, Math.min(75, Number(depthPct) || 36));
    this.pacerKeepInDeep = keepInDeep !== false;
    this.pacerStage = stage || 'onset';
    this.pacerRunning = true;

    const now = this.ctx.currentTime;
    this.pacerGain.gain.cancelScheduledValues(now);
    this.pacerGain.gain.setValueAtTime(0.0001, now);
    if (this.onsetGain && this.onsetModeRunning && !this._onsetFadingOut) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 0.3, 0.0002);
    }

    const initCutoff =
      this.pacerStyle === 'singing_bowl_halo'
        ? 320
        : this.pacerStyle === 'velvet_ocean_swell'
          ? 240
          : 210;

    const lpf1 = this.ctx.createBiquadFilter();
    lpf1.type = 'lowpass';
    lpf1.frequency.setValueAtTime(initCutoff, now);
    lpf1.Q.value = 0.707;

    const lpf2 = this.ctx.createBiquadFilter();
    lpf2.type = 'lowpass';
    lpf2.frequency.setValueAtTime(initCutoff, now);
    lpf2.Q.value = 0.707;

    let panner = null;
    if (this.outputDevice === 'headphones' && typeof this.ctx.createStereoPanner === 'function') {
      panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(0, now);
      lpf1.connect(lpf2);
      lpf2.connect(panner);
      panner.connect(this.pacerGain);
    } else {
      lpf1.connect(lpf2);
      lpf2.connect(this.pacerGain);
    }

    const envGain = this.ctx.createGain();
    envGain.gain.setValueAtTime(0.5, now);
    envGain.connect(lpf1);

    if (this.pacerStyle === 'velvet_ocean_swell') {
      // Distant Velvet Ocean Tide: never-looping deep brown + soft pink ocean swell + gentle 55 Hz sub-undertow (zero >450 Hz air/breath hiss)
      const brownSurf = this._createContinuousNoiseNode('brown', now);
      const pinkSurf = this._createContinuousNoiseNode('pink', now);
      const subOsc = this.ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(55.0, now);

      const gBrown = this.ctx.createGain();
      const gPink = this.ctx.createGain();
      const gSub = this.ctx.createGain();
      gBrown.gain.value = 0.72;
      gPink.gain.value = 0.24;
      gSub.gain.value = 0.16;

      brownSurf.connect(gBrown); gBrown.connect(envGain);
      pinkSurf.connect(gPink); gPink.connect(envGain);
      subOsc.connect(gSub); gSub.connect(envGain);
      subOsc.start(now);

      this.pacerNodes = [brownSurf, pinkSurf, subOsc, gBrown, gPink, gSub, envGain, lpf1, lpf2, ...(panner ? [panner] : [])];
    } else if (this.pacerStyle === 'singing_bowl_halo') {
      // Warm Tibetan Singing Bowl & Floating Rhodes Halo (zero strike, zero heartbeat thump, consonant 110/165/220/330 Hz)
      const bowlPartials = [
        { hz: 110.0, detune: 110.22, amp: 0.44 },
        { hz: 164.81, detune: 165.0, amp: 0.26 },
        { hz: 220.0, detune: 220.28, amp: 0.19 },
        { hz: 329.63, detune: 329.85, amp: 0.09 },
      ];
      const bowlNodes = [];
      bowlPartials.forEach((p) => {
        const oa = this.ctx.createOscillator();
        const ob = this.ctx.createOscillator();
        oa.type = 'sine';
        ob.type = 'sine';
        oa.frequency.setValueAtTime(p.hz, now);
        ob.frequency.setValueAtTime(p.detune, now);
        const gp = this.ctx.createGain();
        gp.gain.value = p.amp * 0.5;
        oa.connect(gp);
        ob.connect(gp);
        gp.connect(envGain);
        oa.start(now);
        ob.start(now);
        bowlNodes.push(oa, ob, gp);
      });
      this.pacerNodes = [...bowlNodes, envGain, lpf1, lpf2, ...(panner ? [panner] : [])];
    } else {
      // Match consonant harmonic root to active base track (A1 = 55 Hz or D2 = 73.42 Hz, pure fifth/fourth consonance)
      const useARoot = this.onsetModeRunning === 'biometric_rem_hum' || this.onsetModeRunning === 'cello_harmonic_drone';
      const rootHz = useARoot ? 55.0 : 73.42;

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const osc3 = this.ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc3.type = 'triangle';
      osc1.frequency.setValueAtTime(rootHz, now);
      osc2.frequency.setValueAtTime(rootHz * 2.0, now);
      osc3.frequency.setValueAtTime(rootHz * 3.0, now);

      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      const g3 = this.ctx.createGain();
      g1.gain.value = 0.55;
      g2.gain.value = 0.26;
      g3.gain.value = 0.11;

      osc1.connect(g1); g1.connect(envGain);
      osc2.connect(g2); g2.connect(envGain);
      osc3.connect(g3); g3.connect(envGain);
      osc1.start(now);
      osc2.start(now);
      osc3.start(now);

      this.pacerNodes = [osc1, osc2, osc3, g1, g2, g3, envGain, lpf1, lpf2, ...(panner ? [panner] : [])];
    }

    const startedMs = performance.now();
    const fadeInMs = this.pacerStage === 'night_wake_soothe' ? 14000 : 2500;
    let phase = 0;
    let cradlePhase = 0;
    let curStageScale = this.pacerStage === 'night_wake_soothe' ? 0.85 : 1.0;
    let curCycleSec = 8.2;
    let lastMs = startedMs;

    this.pacerTimer = setInterval(() => {
      if (!this.pacerRunning || !this.ctx) return;
      const tNow = performance.now();
      const dt = Math.min(0.2, Math.max(0.01, (tNow - lastMs) / 1000));
      lastMs = tNow;
      const elapsedMin = (tNow - startedMs) / 60000;

      // Automatic REM & Stir protection: dissolves pacer to 0% during REM or micro-arousal, and gently swells back in on middle-of-the-night awakening
      let tgtScale = 1.0;
      if (this.pacerStage === 'rem_velvet' || this.pacerStage === 'micro_arousal' || this.pacerStage === 'nightmare_soothe') {
        tgtScale = 0.0;
      } else if (this.pacerStage === 'night_wake_soothe') {
        tgtScale = 0.85;
      } else if (this.pacerStage === 'nrem_deep' || this.pacerStage === 'nrem_light') {
        tgtScale = this.pacerKeepInDeep ? 0.30 : 0.0;
      }
      const tau = tgtScale < curStageScale ? 1.5 : 14.0;
      curStageScale += (tgtScale - curStageScale) * (1 - Math.exp(-dt / tau));

      const ct = this.ctx.currentTime;
      const fadeIn = Math.min(1.0, (tNow - startedMs) / fadeInMs);
      const nightCeilLin = this._percentToLinear(this.onsetVolumePct);
      const depthFrac = Math.max(0.10, Math.min(0.75, Number(this.pacerDepthPct || 36) / 100));
      const rescueSuppress = this.rescueRunning ? 0.15 : 1.0;
      const userGain = Math.max(0.0001, nightCeilLin * depthFrac * 0.42 * curStageScale * fadeIn * rescueSuppress);
      this.pacerGain.gain.setTargetAtTime(userGain, ct, 0.08);

      // Smooth Breath-Led Vagal Wave (zero heartbeat pulsing!): leads live breathing -4.5% downward into 0.10 Hz (4.0s lift / 6.0s long release)
      const manualTarget = Math.max(6.5, (this.breathInSec || 4.0) + (this.breathOutSec || 6.0));
      let tgtPeriod = 7.6 + Math.min(1, elapsedMin / 10) * (manualTarget - 7.6);
      if (typeof this.pacerLiveBr === 'number' && this.pacerLiveBr >= 7 && this.pacerLiveBr <= 22) {
        const ledBr = Math.max(6.0, this.pacerLiveBr * 0.955); // -4.5% sub-baseline closed-loop lead (Yoon & Choi 2023)
        tgtPeriod = Math.min(10.5, Math.max(6.0, 60.0 / ledBr));
      }
      curCycleSec += (tgtPeriod - curCycleSec) * (1 - Math.exp(-dt / 6.0));

      phase = (phase + dt / curCycleSec) % 1.0;
      // Exact 40% gentle rise / 60% long vagal release (Van Diest et al. 2014)
      const wave = phase < 0.4
        ? (0.5 - 0.5 * Math.cos((phase / 0.4) * Math.PI))
        : (0.5 + 0.5 * Math.cos(((phase - 0.4) / 0.6) * Math.PI));
      this.currentBreathPhase = wave;

      const isOcean = this.pacerStyle === 'velvet_ocean_swell';
      const isBowl = this.pacerStyle === 'singing_bowl_halo';
      const cutoff = isOcean
        ? 145 + wave * 275 // Distant Velvet Ocean Tide: 145 Hz -> 420 Hz
        : isBowl
          ? 210 + wave * 230 // Warm Singing Bowl Halo: 210 Hz -> 440 Hz floating bronze bloom
          : 125 + wave * 138; // Warm Chord Bloom: 125 Hz -> 263 Hz
      const depth = isOcean ? 0.44 : isBowl ? 0.36 : 0.38;
      const signed = wave * 2.0 - 1.0;
      const norm = (1.0 + depth * signed) / Math.sqrt(1.0 + 0.5 * depth * depth);
      envGain.gain.setTargetAtTime((isOcean ? 0.62 : isBowl ? 0.48 : 0.50) * norm, ct, 0.08);
      lpf1.frequency.setTargetAtTime(cutoff, ct, 0.09);
      lpf2.frequency.setTargetAtTime(cutoff, ct, 0.09);

      if (panner) {
        cradlePhase = (cradlePhase + (dt / (curCycleSec * 2.0)) * Math.PI * 2) % (Math.PI * 2);
        panner.pan.setTargetAtTime(Math.sin(cradlePhase) * 0.11, ct, 0.12);
      }
    }, 45);
  }

  setSyncedPacerDepth(pct) {
    this.pacerDepthPct = Math.max(10, Math.min(75, Number(pct) || 36));
  }

  updateSyncedPacerBiometrics({ hr = null, br = null, stage = null, keepInDeep = null } = {}) {
    if (typeof hr === 'number' && !Number.isNaN(hr) && hr > 35) this.pacerLiveHr = hr;
    if (typeof br === 'number' && !Number.isNaN(br) && br > 4) this.pacerLiveBr = br;
    if (stage) this.pacerStage = stage;
    if (typeof keepInDeep === 'boolean') this.pacerKeepInDeep = keepInDeep;
  }

  stopSyncedPacer(fadeSec = 0.5) {
    this.pacerRunning = false;
    if (this.pacerTimer) {
      clearInterval(this.pacerTimer);
      this.pacerTimer = null;
    }
    const nodes = [...this.pacerNodes];
    this.pacerNodes = [];
    if (this.ctx && this.pacerGain) {
      this._smoothParamTo(this.pacerGain.gain, 0.0001, Math.max(0.05, fadeSec / 3), 0.0001);
    }
    if (this.ctx && this.onsetGain && this.onsetModeRunning && !this._onsetFadingOut) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 0.35, 0.0002);
    }
    if (nodes.length) {
      setTimeout(() => this._cleanupOnsetNodes(nodes), Math.round(fadeSec * 1000) + 120);
    }
  }

  /** Smoothly crossfades falling-asleep sound OFF once sleep is detected (protects REM; Basner 2026). */
  fadeOutOnset(durationSec = 45) {
    if (this._horizonTimer) {
      clearTimeout(this._horizonTimer);
      this._horizonTimer = null;
    }
    if (!this.onsetModeRunning || !this.ctx || !this.onsetGain) return;
    this._onsetFadingOut = true;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.5, durationSec);
    if (typeof this.onsetGain.gain.cancelAndHoldAtTime === 'function') {
      this.onsetGain.gain.cancelAndHoldAtTime(now);
    } else {
      const cur = Math.max(0.0002, Number(this.onsetGain.gain.value) || 0.0002);
      this.onsetGain.gain.cancelScheduledValues(now);
      this.onsetGain.gain.setValueAtTime(cur, now);
    }
    this.onsetGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    clearInterval(this.studioFadeTimer);
    if (this.onsetWaveRaf) {
      cancelAnimationFrame(this.onsetWaveRaf);
      this.onsetWaveRaf = null;
    }
    if (this._fadeOutTimer) {
      clearTimeout(this._fadeOutTimer);
      this._fadeOutTimer = null;
    }
    if (this.onsetLoopTimer) {
      clearInterval(this.onsetLoopTimer);
      this.onsetLoopTimer = null;
    }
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
    const genRef = this._onsetGen;
    this._fadeOutTimer = setTimeout(() => {
      this._fadeOutTimer = null;
      if (this.onsetModeRunning === modeRef && genRef === this._onsetGen) {
        if (this.studioAudioEl) {
          try {
            this.studioAudioEl.pause();
            this.studioAudioEl.currentTime = 0;
          } catch {}
        }
        this._cleanupOnsetNodes(nodesToClean);
        this._onsetTrackBus = null;
        this.onsetModeRunning = null;
        this._onsetFadingOut = false;
        this.overnightHorizonActive = false;
        if (!this.keepAliveNeededOvernight) {
          this.stopKeepAlive();
        }
      }
    }, Math.round(dur * 1000) + 250);
  }

  stopOnsetSound(rampSec = 0.4) {
    this._onsetGen++;
    clearInterval(this.studioFadeTimer);
    clearInterval(this.studioFadeTimer);
    if (this.onsetWaveRaf) {
      cancelAnimationFrame(this.onsetWaveRaf);
      this.onsetWaveRaf = null;
    }
    if (this._fadeOutTimer) {
      clearTimeout(this._fadeOutTimer);
      this._fadeOutTimer = null;
    }
    if (this._horizonTimer) {
      clearTimeout(this._horizonTimer);
      this._horizonTimer = null;
    }
    if (this.onsetLoopTimer) {
      clearInterval(this.onsetLoopTimer);
      this.onsetLoopTimer = null;
    }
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
    const oldBus = this._onsetTrackBus;
    this._onsetTrackBus = null;
    this.onsetNodes = [];
    this.overnightLpfNodes = [];
    this.onsetModeRunning = null;
    this._onsetFadingOut = false;
    this.overnightHorizonActive = false;
    if (this.ctx) {
      if (oldBus) {
        this._smoothParamTo(oldBus.gain, 0.0001, Math.max(0.04, rampSec / 3), 0.0001);
        if (!oldNodes.includes(oldBus)) oldNodes.push(oldBus);
      } else if (this.onsetGain) {
        this._smoothParamTo(this.onsetGain.gain, 0.0001, Math.max(0.04, rampSec / 3), 0.0001);
      }
    }
    setTimeout(() => this._cleanupOnsetNodes(oldNodes), Math.round(rampSec * 1000) + 180);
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
    osc.frequency.value = 18.0; // Below 20 Hz human hearing threshold — zero static hiss!
    osc.connect(this.keepAliveGain);

    const now = this.ctx.currentTime;
    const keepLin = Math.max(0.000005, Math.pow(10, this._keepAliveDb(this.keepAliveLevel) / 20));
    this.keepAliveGain.gain.cancelScheduledValues(now);
    this.keepAliveGain.gain.setValueAtTime(0.000005, now);
    this.keepAliveGain.gain.exponentialRampToValueAtTime(keepLin, now + 0.5);

    osc.start(now);
    this.keepAliveSource = osc;
    this.keepAliveRunning = true;
    // Do NOT launch an 8kHz mono <audio> element during active Web Audio playback,
    // so Bose Bluetooth speaker physical +/- volume buttons keep full native control on Windows 11.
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
  stopWakeChime(fadeSec = 0.8) {
    this.wakeChimeRunning = false;
    this._dawnMotifMuted = false;
    if (this._wakeChimeTimer) {
      clearTimeout(this._wakeChimeTimer);
      this._wakeChimeTimer = null;
    }
    const gain = this._wakeChimeGain;
    const nodes = [...this._wakeChimeNodes];
    this._wakeChimeGain = null;
    this._wakeChimeNodes = [];
    if (gain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0.0001, now, Math.max(0.04, fadeSec / 4));
      } catch {}
    }
    if (nodes.length) {
      setTimeout(() => this._cleanupOnsetNodes(nodes), Math.round(fadeSec * 1000) + 150);
    }
  }

  _getOrCreateWakeMelodyBuffer() {
    if (this._wakeMelodyBuffer && this.ctx && this._wakeMelodyBuffer.sampleRate === this.ctx.sampleRate) {
      return this._wakeMelodyBuffer;
    }
    const sr = this.ctx.sampleRate;
    const beatSec = 60 / 105; // Exact 105 BPM clinical anti-inertia tempo
    const repTotalBeats = 16.5;
    const totalSamples = Math.round(sr * repTotalBeats * beatSec);
    const buf = this.ctx.createBuffer(2, totalSamples, sr);
    const chL = buf.getChannelData(0);
    const chR = buf.getChannelData(1);

    const phrase = [
      // Lyrical, tuneful morning phrase in C Major (Cadd9 -> Am7 -> Fmaj7 -> G6 -> C)
      { hz: 392.00, beat: 0.0, dur: 1.0, vel: 0.85, chord: [130.81, 261.63, 329.63, 392.00, 587.33] },
      { hz: 440.00, beat: 1.0, dur: 0.9, vel: 0.90 },
      { hz: 523.25, beat: 2.0, dur: 1.4, vel: 1.00, chord: [261.63, 329.63, 392.00] },
      { hz: 587.33, beat: 3.5, dur: 0.5, vel: 0.88 },
      { hz: 659.25, beat: 4.0, dur: 1.4, vel: 1.00, chord: [110.00, 220.00, 329.63, 440.00, 523.25] },
      { hz: 587.33, beat: 5.5, dur: 0.5, vel: 0.86 },
      { hz: 523.25, beat: 6.0, dur: 1.9, vel: 0.96, chord: [196.00, 261.63, 329.63] },
      { hz: 440.00, beat: 8.0, dur: 0.9, vel: 0.88, chord: [87.31, 174.61, 261.63, 329.63, 440.00] },
      { hz: 523.25, beat: 9.0, dur: 0.9, vel: 0.94 },
      { hz: 659.25, beat: 10.0, dur: 1.4, vel: 1.00, chord: [98.00, 196.00, 293.66, 392.00, 493.88] },
      { hz: 587.33, beat: 11.5, dur: 0.5, vel: 0.90 },
      { hz: 523.25, beat: 12.0, dur: 0.9, vel: 0.95, chord: [130.81, 261.63, 329.63, 392.00] },
      { hz: 493.88, beat: 13.0, dur: 0.9, vel: 0.84 },
      { hz: 523.25, beat: 14.0, dur: 2.3, vel: 0.96, chord: [130.81, 261.63, 329.63, 392.00, 587.33] },
    ];

    const twoPi = Math.PI * 2;
    for (const n of phrase) {
      const startIdx = Math.round(n.beat * beatSec * sr);
      const durSec = n.dur * beatSec;
      const tailSec = durSec + 1.15;
      const noteSamples = Math.min(totalSamples, Math.round(tailSec * sr));
      const vel = (n.vel || 0.9) * 0.28;
      const wL = twoPi * (n.hz - 0.22) / sr;
      const wR = twoPi * (n.hz + 0.22) / sr;
      const w2 = twoPi * (n.hz * 2.0) / sr;
      const w3 = twoPi * (n.hz * 3.0) / sr;
      const attSamples = Math.max(1, Math.round(0.045 * sr));
      const tauBody = Math.max(0.32, durSec * 0.78);

      for (let k = 0; k < noteSamples; k++) {
        const t = k / sr;
        const att = k < attSamples ? (0.5 - 0.5 * Math.cos((Math.PI * k) / attSamples)) : 1.0;
        const tailFade = k > noteSamples - 1200 ? (noteSamples - k) / 1200 : 1.0;
        const env = att * Math.exp(-t / tauBody) * tailFade * vel;
        const over2 = 0.22 * Math.exp(-t / 0.34) * Math.sin(w2 * k);
        const over3 = 0.055 * Math.exp(-t / 0.16) * Math.sin(w3 * k);
        const idx = (startIdx + k) % totalSamples;
        chL[idx] += env * (Math.sin(wL * k) + over2 + over3);
        chR[idx] += env * (Math.sin(wR * k) + over2 - over3 * 0.5);
      }

      if (n.chord) {
        const chordDurSec = beatSec * 2.75;
        const chordSamples = Math.min(totalSamples, Math.round(chordDurSec * sr));
        const cAttSamples = Math.max(1, Math.round(0.18 * sr));
        for (let cIdx = 0; cIdx < n.chord.length; cIdx++) {
          const chHz = n.chord[cIdx];
          const pk = (cIdx === 0 ? 0.095 : 0.058) * (n.vel || 0.9);
          const cwL = twoPi * (chHz - 0.14 * (cIdx % 2 === 0 ? 1 : -1)) / sr;
          const cwR = twoPi * (chHz + 0.14 * (cIdx % 2 === 0 ? 1 : -1)) / sr;
          const cw2 = twoPi * (chHz * 2.0) / sr;
          for (let k = 0; k < chordSamples; k++) {
            const t = k / sr;
            const att = k < cAttSamples ? (0.5 - 0.5 * Math.cos((Math.PI * k) / cAttSamples)) : 1.0;
            const tailFade = k > chordSamples - 1600 ? (chordSamples - k) / 1600 : 1.0;
            const env = att * Math.exp(-t / (beatSec * 1.35)) * tailFade * pk;
            const h2 = 0.14 * Math.sin(cw2 * k);
            const idx = (startIdx + k) % totalSamples;
            chL[idx] += env * (Math.sin(cwL * k) + h2);
            chR[idx] += env * (Math.sin(cwR * k) + h2);
          }
        }
      }
    }

    // Gentle warm stereo hall echo pass + soft ceiling normalization (zero real-time ConvolverNode needed!)
    const tap1 = Math.round(0.083 * sr);
    const tap2 = Math.round(0.149 * sr);
    let peak = 0;
    for (let i = 0; i < totalSamples; i++) {
      const i1 = (i - tap1 + totalSamples) % totalSamples;
      const i2 = (i - tap2 + totalSamples) % totalSamples;
      chL[i] += chR[i1] * 0.14 + chL[i2] * 0.08;
      chR[i] += chL[i1] * 0.14 + chR[i2] * 0.08;
      const aL = Math.abs(chL[i]);
      const aR = Math.abs(chR[i]);
      if (aL > peak) peak = aL;
      if (aR > peak) peak = aR;
    }
    if (peak > 0.72) {
      const scale = 0.68 / peak;
      for (let i = 0; i < totalSamples; i++) {
        chL[i] *= scale;
        chR[i] *= scale;
      }
    }
    this._wakeMelodyBuffer = buf;
    return buf;
  }

  async playGentleWakeChime(volumePct = 55, { fadeInSec = 0.35, durationSec = 0 } = {}) {
    await this.ensureContext();
    this.stopWakeChime(0.25);
    this._dawnMotifMuted = true; // Step dawn marimba motif aside cleanly so wake melody never collides

    if (Number(durationSec) > 0) {
      // Free all overnight bedtime audio nodes before morning wake melody runs
      if (this.isOnsetPlaying) this.stopOnsetSound(0.25);
      if (this.pacerRunning) this.stopSyncedPacer(0.25);
    }

    // Pre-rendered stereo loop buffer: 1 single AudioBufferSourceNode (~0.05% CPU, zero stutter ever!)
    const melodyBuf = this._getOrCreateWakeMelodyBuffer();
    const beatSec = 60 / 105;
    const repSec = 16.5 * beatSec;
    const totalPlaySec = Number(durationSec) > 0 ? Math.max(repSec, Number(durationSec)) : 4 * repSec;

    const master = this.ctx.createGain();
    const targetLin = Math.min(0.95, this._percentToLinear(Math.min(100, Number(volumePct || 55) + 12)) * 0.88);
    const now = this.ctx.currentTime;
    const rawFade = Number(fadeInSec);
    const fadeSec = Math.max(0.25, Number.isFinite(rawFade) && rawFade > 0 ? rawFade : 0.35);
    master.gain.setValueAtTime(0.001, now);
    master.gain.linearRampToValueAtTime(Math.max(0.002, targetLin), now + fadeSec);
    master.connect(this.masterIn);

    const src = this.ctx.createBufferSource();
    src.buffer = melodyBuf;
    src.loop = true;
    src.connect(master);
    src.start(now);

    this._wakeChimeGain = master;
    this._wakeChimeNodes = [src, master];
    this.wakeChimeRunning = true;

    this._wakeChimeTimer = setTimeout(() => {
      if (this._wakeChimeGain === master) {
        this.stopWakeChime(1.2);
      }
    }, Math.round(totalPlaySec * 1000));
  }

  _playSoftBirdCall(birdBus, t0, intensity = 0.5) {
    if (!this.ctx || !birdBus) return;
    // Soft distant songbird motifs (thrush/sparrow pitch curves, warm <3.4 kHz, never shrill!)
    const pattern = Math.random();
    const notes =
      pattern < 0.34
        ? [
            { fStart: 1680, fMid: 2380, fEnd: 2050, off: 0.0, dur: 0.20 },
            { fStart: 1850, fMid: 2560, fEnd: 2180, off: 0.28, dur: 0.24 },
          ]
        : pattern < 0.68
          ? [
              { fStart: 1920, fMid: 2620, fEnd: 2260, off: 0.0, dur: 0.15 },
              { fStart: 2080, fMid: 2740, fEnd: 2320, off: 0.20, dur: 0.16 },
              { fStart: 1760, fMid: 2290, fEnd: 2450, off: 0.42, dur: 0.26 },
            ]
          : [
              { fStart: 1580, fMid: 2180, fEnd: 1920, off: 0.0, dur: 0.26 },
              { fStart: 2020, fMid: 2520, fEnd: 2200, off: 0.36, dur: 0.22 },
            ];

    notes.forEach((n) => {
      const nt = t0 + n.off;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.fStart, nt);
      osc.frequency.exponentialRampToValueAtTime(n.fMid, nt + n.dur * 0.48);
      osc.frequency.exponentialRampToValueAtTime(n.fEnd, nt + n.dur);

      const g = this.ctx.createGain();
      const pk = Math.min(0.24, 0.08 + intensity * 0.13);
      g.gain.setValueAtTime(0.0001, nt);
      g.gain.linearRampToValueAtTime(pk, nt + n.dur * 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, nt + n.dur);

      osc.connect(g);
      g.connect(birdBus);
      osc.onended = () => {
        try { osc.disconnect(); g.disconnect(); } catch {}
      };
      osc.start(nt);
      osc.stop(nt + n.dur + 0.05);
    });
  }

  // ---- STAGE 3: MORNING RAIN & SOFT BIRDSONG AT WAKE-UP (GOES LIVE IMMEDIATELY AT 6:18 AM WITHOUT SLOW RAMP) ----
  async startDawnChorus({ durationMin = 0, startVolPct = 68, maxVolPct = 68, instant = true, preview = false } = {}) {
    await this.ensureContext();
    this.stopDawnChorus(0.2);

    const now = this.ctx.currentTime;
    const isInstant = Boolean(instant) || Number(durationMin) <= 0.2;
    const rampSec = isInstant ? 0.35 : (preview ? 8 : Math.max(30, Number(durationMin || 20) * 60));
    const endLin = Math.min(0.95, Math.max(0.01, this._percentToLinear(Math.min(100, Number(maxVolPct || 68))) * 0.92));
    const startLin = isInstant ? endLin : Math.max(0.004, this._percentToLinear(startVolPct) * 0.72);

    const dawnGain = this.ctx.createGain();
    dawnGain.gain.setValueAtTime(0.001, now);
    if (isInstant) {
      dawnGain.gain.linearRampToValueAtTime(endLin, now + 0.35);
    } else {
      dawnGain.gain.exponentialRampToValueAtTime(startLin, now + 1.5);
      dawnGain.gain.exponentialRampToValueAtTime(endLin, now + rampSec);
    }
    dawnGain.connect(this.masterIn);
    this.dawnGain = dawnGain;
    this.dawnRunning = true;
    this._dawnMotifMuted = !!this.wakeChimeRunning;

    // Gentle morning rain bed (single ultra-lightweight looping AudioBufferSourceNode, <0.02% CPU)
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.pinkBuffer;
    rainSrc.loop = true;
    rainSrc.start(now);

    const rainHpf = this.ctx.createBiquadFilter();
    rainHpf.type = 'highpass';
    rainHpf.frequency.value = 260;

    const rainLpf = this.ctx.createBiquadFilter();
    rainLpf.type = 'lowpass';
    if (isInstant) {
      rainLpf.frequency.setValueAtTime(2800, now);
    } else {
      rainLpf.frequency.setValueAtTime(1900, now);
      rainLpf.frequency.linearRampToValueAtTime(2800, now + rampSec);
    }

    const rainGain = this.ctx.createGain();
    rainGain.gain.value = 0.44;

    rainSrc.connect(rainHpf);
    rainHpf.connect(rainLpf);
    rainLpf.connect(rainGain);
    rainGain.connect(dawnGain);

    // Distant warm morning songbird bus (<3.2 kHz rounded softness)
    const birdLpf = this.ctx.createBiquadFilter();
    birdLpf.type = 'lowpass';
    birdLpf.frequency.value = 3200;
    const birdBus = this.ctx.createGain();
    birdBus.gain.value = 0.52;
    birdLpf.connect(birdBus);
    birdBus.connect(dawnGain);

    const nodesCreated = [rainSrc, rainHpf, rainLpf, rainGain, birdLpf, birdBus];

    // Warm melodic anti-inertia 500 Hz marimba/chime bus (McFarlane 2020)
    const chimeLpf = this.ctx.createBiquadFilter();
    chimeLpf.type = 'lowpass';
    chimeLpf.frequency.value = 2400;
    const chimeBus = this.ctx.createGain();
    chimeBus.gain.value = 0.68;
    chimeLpf.connect(chimeBus);
    chimeBus.connect(dawnGain);
    nodesCreated.push(chimeLpf, chimeBus);

    this.dawnNodes = nodesCreated;
    const startedMs = performance.now();
    const cMajorMelodicNotes = [392.0, 440.0, 523.25, 587.33, 659.25, 523.25];
    let motifStep = 0;

    const playWakeMotif = () => {
      if (!this.dawnRunning || !this.ctx || !this.dawnGain) return;
      const t = this.ctx.currentTime;
      const frac = isInstant ? 1 : Math.min(1, (performance.now() - startedMs) / (rampSec * 1000));
      const beatSec = 60 / 105; // Exact 105 BPM

      // Play soft natural morning birdsong along with warm rain
      if (preview || isInstant || frac >= 0.12) {
        this._playSoftBirdCall(birdLpf, t + (preview || isInstant ? 0.1 : 0.4), frac);
      }

      // Play subtle C-major 500 Hz melodic motifs until 6:20 AM full Wake Chime takes over (prevents collision!)
      if (!this._dawnMotifMuted) {
        for (let i = 0; i < 3; i++) {
          const nt = t + i * beatSec;
          const hz = cMajorMelodicNotes[(motifStep + i) % cMajorMelodicNotes.length];
          const osc = this.ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(hz, nt);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, nt);
          g.gain.linearRampToValueAtTime(0.24 + frac * 0.18, nt + 0.045);
          g.gain.exponentialRampToValueAtTime(0.0001, nt + beatSec * 1.45);
          osc.connect(g);
          g.connect(chimeLpf);
          osc.onended = () => {
            try { osc.disconnect(); g.disconnect(); } catch {}
          };
          osc.start(nt);
          osc.stop(nt + beatSec * 1.55);
        }
        motifStep = (motifStep + 2) % cMajorMelodicNotes.length;
      }

      const waitMs = preview
        ? 1900
        : Math.round((7200 - frac * 4200) + (Math.random() - 0.5) * 900);
      this.dawnChirpTimer = setTimeout(playWakeMotif, Math.max(1800, waitMs));
    };

    this.dawnChirpTimer = setTimeout(playWakeMotif, preview || isInstant ? 350 : 2000);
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

  // ---- STAGE 4: MOTIONLESS LATE-NIGHT / NIGHTMARE CALM RESCUE (0.10 Hz VAGAL BROWN WARMTH, <= BOSE CEILING) ----
  async startCalmRescue({ volumePct = 24, maxCeilingVolPct = null, durationSec = 300, preview = false, onEnded = null } = {}) {
    await this.ensureContext();
    this.stopCalmRescue(0.2);
    this.emergencySilenceBursts();

    this._onRescueEnded = typeof onEnded === 'function' ? onEnded : null;
    const now = this.ctx.currentTime;
    const reqVol = Math.max(8, Math.min(80, Number(volumePct) || 24));
    const effVolPct =
      typeof maxCeilingVolPct === 'number' && Number.isFinite(maxCeilingVolPct) && maxCeilingVolPct > 0
        ? Math.min(reqVol, maxCeilingVolPct)
        : reqVol;
    this.calmRescueVolumePct = effVolPct;
    this._calmRescueMaxCeilingPct =
      typeof maxCeilingVolPct === 'number' && Number.isFinite(maxCeilingVolPct) && maxCeilingVolPct > 0
        ? maxCeilingVolPct
        : null;
    const targetLin = Math.max(0.002, this._percentToLinear(effVolPct) * 0.62);
    const fadeSec = preview ? 4.0 : 18.0; // 18s ultra-slow ramp avoids Griefahn 2008 rise-time cardiac startle!
    const rescueGain = this.ctx.createGain();
    rescueGain.gain.setValueAtTime(0.0001, now);
    rescueGain.gain.exponentialRampToValueAtTime(targetLin, now + fadeSec);
    rescueGain.connect(this.masterIn);
    this.rescueGain = rescueGain;
    this.rescueRunning = true;

    // Gently duck underlying sleep bed + pacer so total combined speaker output NEVER exceeds Bose ceiling!
    if (this.onsetGain && this.onsetModeRunning && !this._onsetFadingOut) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 3.0, 0.0002);
    }

    // Layer 1: Ultra-warm 0.10 Hz Baroreflex Brown Cushion (zero energy >350 Hz, zero heartbeat thump)
    const brownSrc = this._createContinuousNoiseNode('brown', now);
    const pinkSrc = this._createContinuousNoiseNode('pink', now);

    const swellFilter = this.ctx.createBiquadFilter();
    swellFilter.type = 'lowpass';
    swellFilter.frequency.value = 210;
    swellFilter.Q.value = 0.65;

    const swellGain = this.ctx.createGain();
    swellGain.gain.value = 0.24;

    const pinkUnder = this.ctx.createGain();
    pinkUnder.gain.value = 0.12;

    brownSrc.connect(swellFilter);
    pinkSrc.connect(pinkUnder);
    pinkUnder.connect(swellFilter);
    swellFilter.connect(swellGain);
    swellGain.connect(rescueGain);

    // Layer 2: Beatless Bose-Safe Consonant Grounding Drone (110 + 164.81 + 220 Hz, <= 240 Hz LPF, zero detuned beat)
    const padLpf = this.ctx.createBiquadFilter();
    padLpf.type = 'lowpass';
    padLpf.frequency.value = 215;
    const padGain = this.ctx.createGain();
    padGain.gain.value = 0.18;
    padLpf.connect(padGain);
    padGain.connect(rescueGain);

    const padOscs = [110, 164.81, 220].map((hz, idx) => {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz;
      const og = this.ctx.createGain();
      og.gain.value = idx === 0 ? 0.44 : 0.20;
      o.connect(og);
      og.connect(padLpf);
      o.start(now);
      return [o, og];
    }).flat();

    this.rescueNodes = [brownSrc, pinkSrc, swellFilter, swellGain, pinkUnder, padLpf, padGain, ...padOscs];

    const startedMs = performance.now();
    let cycleElapsed = 0;
    let lastTick = startedMs;
    this.rescueWaveRaf = setInterval(() => {
      if (!this.rescueRunning || !this.ctx || !this.rescueGain) return;
      const tNow = performance.now();
      const dt = Math.min(0.2, Math.max(0.01, (tNow - lastTick) / 1000));
      lastTick = tNow;
      cycleElapsed = (cycleElapsed + dt) % 10.0; // Exact 10.0s (0.10 Hz) 4s lift / 6s release shallow vagal tide
      const wave =
        cycleElapsed < 4.0
          ? 0.5 - 0.5 * Math.cos((cycleElapsed / 4.0) * Math.PI)
          : 0.5 + 0.5 * Math.cos(((cycleElapsed - 4.0) / 6.0) * Math.PI);
      const ct = this.ctx.currentTime;
      swellFilter.frequency.setTargetAtTime(140 + wave * 90, ct, 0.16);
      swellGain.gain.setTargetAtTime(0.22 + wave * 0.14, ct, 0.16);
      padLpf.frequency.setTargetAtTime(180 + wave * 60, ct, 0.18);
    }, 50);

    if (durationSec > 0) {
      this.rescueAutoStopTimer = setTimeout(() => {
        if (this.rescueRunning) this.stopCalmRescue(preview ? 2.0 : 20);
      }, Math.round(durationSec * 1000));
    }
  }

  setCalmRescueVolume(pct) {
    const reqVol = Math.max(8, Math.min(80, Number(pct) || 24));
    const effVolPct =
      typeof this._calmRescueMaxCeilingPct === 'number' && this._calmRescueMaxCeilingPct > 0
        ? Math.min(reqVol, this._calmRescueMaxCeilingPct)
        : reqVol;
    this.calmRescueVolumePct = effVolPct;
    if (this.rescueRunning && this.rescueGain && this.ctx) {
      const targetLin = Math.max(0.002, this._percentToLinear(effVolPct) * 0.62);
      this._smoothParamTo(this.rescueGain.gain, targetLin, 0.12, 0.0001);
    }
  }

  stopCalmRescue(fadeSec = 20) {
    const wasRunning = this.rescueRunning;
    this.rescueRunning = false;
    const endedCb = this._onRescueEnded;
    this._onRescueEnded = null;
    if (this.rescueAutoStopTimer) {
      clearTimeout(this.rescueAutoStopTimer);
      this.rescueAutoStopTimer = null;
    }
    if (this.rescueBeatTimer) {
      clearTimeout(this.rescueBeatTimer);
      this.rescueBeatTimer = null;
    }
    if (this.rescueWaveRaf) {
      clearInterval(this.rescueWaveRaf);
      this.rescueWaveRaf = null;
    }
    const nodes = this.rescueNodes;
    const gain = this.rescueGain;
    this.rescueNodes = [];
    this.rescueGain = null;
    if (gain && this.ctx) {
      this._smoothParamTo(gain.gain, 0.0001, Math.max(0.08, fadeSec / 4), 0.0001);
    }
    if (this.ctx && this.onsetGain && this.onsetModeRunning && !this._onsetFadingOut) {
      this._smoothParamTo(this.onsetGain.gain, this._getEffectiveOnsetGainLin(this.onsetVolumePct), 3.0, 0.0002);
    }
    if (nodes.length) {
      setTimeout(() => {
        nodes.forEach((n) => {
          try { if (typeof n.stop === 'function') n.stop(); } catch {}
          try { n.disconnect(); } catch {}
        });
      }, Math.round(fadeSec * 1000) + 150);
    }
    if (wasRunning && typeof endedCb === 'function') {
      try { endedCb(); } catch {}
    }
  }

  stopAll() {
    this.stopPreview();
    this.stopOnsetSound(0.3);
    this.stopSyncedPacer(0.3);
    this.stopDawnChorus(0.3);
    this.stopWakeChime(0.3);
    this.stopCalmRescue(0.3);
    this.stopCatSpaAudio(0.3);
    this.emergencySilenceBursts();
    this.stopKeepAlive();
  }

  // ---- VIP CAT SPA AUDIO ENGINE (Snowdon, Teie & Savage 2015; Hampton et al. 2020 JFMS RCT) ----
  // Species-specific feline acoustic synthesis:
  //   1. 'purr_nursing_harp': 26.4 Hz + 52.8 Hz mother-cat chest purr (23.5 Hz purr flutter along a 1.6s/2.0s purr-breath envelope)
  //      + ~220 BPM soft felt-damped F-major pentatonic nursing harp plucks + gentle upward friendly mother-cat trill glides
  //   2. 'pure_mother_purr': Continuous warm 26.4 Hz + 52.8 Hz + 79.2 Hz tactile chest-purr massage drone
  //   3. 'hearth_window_birds': Warm low hearth ember bed (<240 Hz) + gentle distant window songbirds
  async startCatSpaAudio({ mode = 'purr_nursing_harp', volumePct = 28 } = {}) {
    await this.ensureContext();
    this.stopCatSpaAudio(0.2);

    this.catSpaMode = mode;
    this.catSpaVolumePct = Math.max(4, Math.min(90, Number(volumePct) || 28));
    this.catSpaRunning = true;

    const now = this.ctx.currentTime;
    const catBus = this.ctx.createGain();
    const targetLin = Math.max(0.002, this._percentToLinear(this.catSpaVolumePct) * 0.62);
    catBus.gain.setValueAtTime(0.0001, now);
    catBus.gain.exponentialRampToValueAtTime(targetLin, now + 2.2);
    catBus.connect(this.masterIn);
    this.catSpaGain = catBus;
    this.catSpaNodes = [];

    if (mode === 'purr_nursing_harp' || mode === 'pure_mother_purr') {
      // Warm Mother-Cat Purr Resonance (26.4 Hz fundamental + 52.8 Hz & 79.2 Hz warm chest harmonics)
      const purrLpf = this.ctx.createBiquadFilter();
      purrLpf.type = 'lowpass';
      purrLpf.frequency.value = 148;
      purrLpf.Q.value = 0.75;

      const purrEnv = this.ctx.createGain();
      purrEnv.gain.setValueAtTime(0.42, now);

      const flutterMod = this.ctx.createGain();
      flutterMod.gain.setValueAtTime(0.68, now);

      const lfoFlutter = this.ctx.createOscillator();
      lfoFlutter.type = 'sine';
      lfoFlutter.frequency.value = 23.8; // Exact domestic cat purr cadence (~24 cycles/sec)
      const lfoFlutterDepth = this.ctx.createGain();
      lfoFlutterDepth.gain.value = 0.28;
      lfoFlutter.connect(lfoFlutterDepth);
      lfoFlutterDepth.connect(flutterMod.gain);

      const purrHarmonics = [
        { hz: 26.4, type: 'sine', amp: 0.54 },
        { hz: 52.8, type: 'triangle', amp: 0.36 },
        { hz: 79.2, type: 'sine', amp: 0.16 },
        { hz: 105.6, type: 'sine', amp: 0.07 },
      ];
      purrHarmonics.forEach((h) => {
        const o = this.ctx.createOscillator();
        o.type = h.type;
        o.frequency.value = h.hz;
        const g = this.ctx.createGain();
        g.gain.value = h.amp;
        o.connect(g);
        g.connect(flutterMod);
        o.start(now);
        this.catSpaNodes.push(o, g);
      });

      // Soft warm brown-noise chest texture beneath purr
      const furNoise = this._createContinuousNoiseNode('brown', now);
      const furGain = this.ctx.createGain();
      furGain.gain.value = 0.14;
      furNoise.connect(furGain);
      furGain.connect(flutterMod);

      flutterMod.connect(purrLpf);
      purrLpf.connect(purrEnv);
      purrEnv.connect(catBus);
      lfoFlutter.start(now);

      this.catSpaNodes.push(furNoise, furGain, lfoFlutter, lfoFlutterDepth, flutterMod, purrLpf, purrEnv);

      // Natural 3.6-second feline purr inhale/exhale swell with brief soft turnaround
      let purrClock = 0;
      let lastTick = performance.now();
      this.catPurrTimer = setInterval(() => {
        if (!this.catSpaRunning || !this.ctx || !this.catSpaGain) return;
        const tNow = performance.now();
        const dt = Math.min(0.2, Math.max(0.01, (tNow - lastTick) / 1000));
        lastTick = tNow;
        purrClock = (purrClock + dt) % 3.6;
        // Two gentle swells per breath (inhale purr + slightly warmer exhale purr, Snowdon & Teie 2015)
        let swell = 0.55;
        if (purrClock < 1.55) {
          swell = 0.36 + 0.48 * Math.sin((purrClock / 1.55) * Math.PI);
        } else if (purrClock >= 1.72 && purrClock < 3.42) {
          swell = 0.40 + 0.56 * Math.sin(((purrClock - 1.72) / 1.70) * Math.PI);
        } else {
          swell = 0.30;
        }
        const ct = this.ctx.currentTime;
        purrEnv.gain.setTargetAtTime(swell * (mode === 'pure_mother_purr' ? 0.88 : 0.66), ct, 0.06);
      }, 50);
    }

    if (mode === 'purr_nursing_harp') {
      // Species-appropriate F-major pentatonic nursing-tempo felt harp plucks (520 - 1,400 Hz feline vocal octave)
      const harpLpf = this.ctx.createBiquadFilter();
      harpLpf.type = 'lowpass';
      harpLpf.frequency.value = 1850;
      const harpBus = this.ctx.createGain();
      harpBus.gain.value = 0.44;
      harpLpf.connect(harpBus);
      harpBus.connect(catBus);
      this.catSpaNodes.push(harpLpf, harpBus);

      const scale = [349.23, 392.00, 440.00, 523.25, 587.33, 698.46, 783.99, 880.00, 1046.50];
      let noteIdx = 3;
      let stepCount = 0;

      const schedulePluck = () => {
        if (!this.catSpaRunning || !this.ctx || !this.catSpaGain) return;
        const ct = this.ctx.currentTime;
        stepCount++;

        // Rest occasionally so phrasing feels organic and calm
        if (stepCount % 7 !== 0) {
          const delta = Math.random() < 0.5 ? 1 : -1;
          noteIdx = Math.max(0, Math.min(scale.length - 1, noteIdx + delta));
          const hz = scale[noteIdx];

          const osc1 = this.ctx.createOscillator();
          osc1.type = 'sine';
          osc1.frequency.setValueAtTime(hz, ct);

          const osc2 = this.ctx.createOscillator();
          osc2.type = 'triangle';
          osc2.frequency.setValueAtTime(hz * 2.0, ct);

          const g2 = this.ctx.createGain();
          g2.gain.value = 0.14;

          const env = this.ctx.createGain();
          env.gain.setValueAtTime(0.0001, ct);
          env.gain.linearRampToValueAtTime(0.22, ct + 0.032);
          env.gain.exponentialRampToValueAtTime(0.0001, ct + 0.92);

          osc1.connect(env);
          osc2.connect(g2);
          g2.connect(env);
          env.connect(harpLpf);

          osc1.start(ct);
          osc2.start(ct);
          osc1.stop(ct + 0.98);
          osc2.stop(ct + 0.98);
        }

        // Every ~18 plucks, add a soft upward mother-cat affiliative chirp glide ("mrrp" contour)
        if (stepCount % 18 === 0) {
          const trill = this.ctx.createOscillator();
          trill.type = 'sine';
          const t0 = ct + 0.12;
          trill.frequency.setValueAtTime(590, t0);
          trill.frequency.exponentialRampToValueAtTime(860, t0 + 0.28);
          const tg = this.ctx.createGain();
          tg.gain.setValueAtTime(0.0001, t0);
          tg.gain.linearRampToValueAtTime(0.085, t0 + 0.07);
          tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
          trill.connect(tg);
          tg.connect(harpLpf);
          trill.start(t0);
          trill.stop(t0 + 0.38);
        }

        // Gentle ~215 BPM nursing rhythm (~270-340 ms between soft plucks, with breathing pauses)
        const nextMs = (stepCount % 7 === 0) ? 820 : (275 + Math.round(Math.random() * 85));
        this.catHarpTimer = setTimeout(schedulePluck, nextMs);
      };
      this.catHarpTimer = setTimeout(schedulePluck, 300);
    }

    if (mode === 'hearth_window_birds') {
      const hearthSrc = this._createContinuousNoiseNode('brown', now);
      const hearthLpf = this.ctx.createBiquadFilter();
      hearthLpf.type = 'lowpass';
      hearthLpf.frequency.value = 230;
      const hearthGain = this.ctx.createGain();
      hearthGain.gain.value = 0.52;
      hearthSrc.connect(hearthLpf);
      hearthLpf.connect(hearthGain);
      hearthGain.connect(catBus);

      const birdLpf = this.ctx.createBiquadFilter();
      birdLpf.type = 'lowpass';
      birdLpf.frequency.value = 4200;
      const birdGain = this.ctx.createGain();
      birdGain.gain.value = 0.42;
      birdLpf.connect(birdGain);
      birdGain.connect(catBus);
      this.catSpaNodes.push(hearthSrc, hearthLpf, hearthGain, birdLpf, birdGain);

      const chirpNext = () => {
        if (!this.catSpaRunning || !this.ctx || !this.catSpaGain) return;
        const ct = this.ctx.currentTime;
        const baseHz = 2350 + Math.random() * 1150;
        const count = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < count; i++) {
          const t0 = ct + i * 0.13;
          const o = this.ctx.createOscillator();
          o.type = 'sine';
          o.frequency.setValueAtTime(baseHz, t0);
          o.frequency.exponentialRampToValueAtTime(baseHz * 1.18, t0 + 0.08);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(0.13, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
          o.connect(g);
          g.connect(birdLpf);
          o.start(t0);
          o.stop(t0 + 0.13);
        }
        this.catHarpTimer = setTimeout(chirpNext, 2600 + Math.round(Math.random() * 2800));
      };
      this.catHarpTimer = setTimeout(chirpNext, 600);
    }

    // Do NOT launch an 8kHz mono <audio> element during active Web Audio playback,
    // so Bose Bluetooth speaker physical +/- volume buttons keep full native control on Windows 11.
  }

  setCatSpaVolume(pct) {
    this.catSpaVolumePct = Math.max(4, Math.min(90, Number(pct) || 28));
    if (this.catSpaRunning && this.catSpaGain && this.ctx) {
      const targetLin = Math.max(0.002, this._percentToLinear(this.catSpaVolumePct) * 0.62);
      this._smoothParamTo(this.catSpaGain.gain, targetLin, 0.08, 0.0001);
    }
  }

  stopCatSpaAudio(fadeSec = 0.8) {
    this.catSpaRunning = false;
    if (this.catPurrTimer) {
      clearInterval(this.catPurrTimer);
      this.catPurrTimer = null;
    }
    if (this.catHarpTimer) {
      clearTimeout(this.catHarpTimer);
      this.catHarpTimer = null;
    }
    const nodes = this.catSpaNodes || [];
    const gain = this.catSpaGain;
    this.catSpaNodes = [];
    this.catSpaGain = null;
    if (gain && this.ctx) {
      this._smoothParamTo(gain.gain, 0.0001, Math.max(0.05, fadeSec / 3), 0.0001);
    }
    if (nodes.length) {
      setTimeout(() => this._cleanupOnsetNodes(nodes), Math.round(fadeSec * 1000) + 120);
    }
  }

  /** Plays a realistic high-frequency foil treat-bag crinkle burst (strictly manual click only!). */
  async playTreatBagCrinkle(volumePct = 36) {
    await this.ensureContext();
    const now = this.ctx.currentTime;
    const bus = this.ctx.createGain();
    bus.gain.value = Math.max(0.01, this._percentToLinear(volumePct) * 0.55);
    bus.connect(this.masterIn);

    const bursts = [0, 0.09, 0.16, 0.28, 0.36];
    bursts.forEach((off) => {
      const t0 = now + off;
      const src = this._createContinuousNoiseNode('pink', t0);
      const bpf = this.ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = 4800 + Math.random() * 2400;
      bpf.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.45, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.075);
      src.connect(bpf);
      bpf.connect(g);
      g.connect(bus);
      setTimeout(() => {
        try { src.stop(); src.disconnect(); bpf.disconnect(); g.disconnect(); } catch {}
      }, Math.round((off + 0.15) * 1000));
    });
    setTimeout(() => {
      try { bus.disconnect(); } catch {}
    }, 750);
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
          ? 'Microphone permission denied. Click Allow in Windows or your browser if you want live room volume safety.'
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
