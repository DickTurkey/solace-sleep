/**
 * sleep-engine.js - Complete Overnight Sleep-Stage & Bedroom Automation Engine.
 *
 * Strictly enforces ZERO heart-rate storage and ZERO abnormal/medical alerts:
 *  - Live armband signals stay ephemeral in temporary RAM solely to drive lights,
 *    audio fade-off, deep-sleep pink noise pulses, cold-sleep comfort, TV, and Pandora.
 *  - Timeline samples, metrics callbacks, and saved summaries never store HR or HRV.
 *
 * Calibrated Overnight Sequence (NCBI Literature Synthesis):
 *  1. FALLING_ASLEEP: Pre-10:30 PM zero-blue wind-down ramping down to barely-visible
 *     1% ~630 nm red BY 10:30 PM + 60->48 BPM & 0.10 Hz (4s in / 6s out) calming audio
 *     + Roku TV warm no-blue picture mode (if TV is on) + cat heated pad on.
 *  2. ASLEEP_LIGHT: Armband confirms sleep -> turns LIFX light 100% OFF (0%), smoothly
 *     fades bedtime audio completely OFF over 45s, turns Roku TV OFF, engages night climate.
 *  3. DEEP_SLEEP: First 3.5 hours only -> whisper-soft 50 ms paired pink-noise pulses
 *     (1.075 s pair gap ~0.93 Hz + 2.5 s refractory rest, 5 ms raised-cosine ramps)
 *     with <20 ms instant shutoff on any stir.
 *  4. COLD-SLEEP GUARD: Preserves cool bedroom for the first 3.0 hours of deep N3 sleep,
 *     blocks heat if warm microclimate signs appear, and pulses Fireplace Heat gently for
 *     10 minutes (then turns heat back OFF) only if cool late-night restlessness clusters appear.
 *  5. WAKE_PREHEAT & ULTRA-SLOW SUNRISE: Starts 45-min t^2.6 dawn sunrise and 40-min
 *     Fireplace Heat BEFORE morning wake time so the bulb hits 100% full-blast 6500K
 *     daylight and the bedroom is ALREADY warm right at morning wake-up time.
 *  6. AWAKE & MOVING: Resets Roku TV picture mode back to Normal (TV ON -> Normal -> TV OFF)
 *     and starts a 5-minute post-wake timer after armband removal / morning movement
 *     to play Devin's Pandora playlist on his Bluetooth Bose speaker.
 */

export const PHASES = {
  IDLE: 'IDLE',
  FALLING_ASLEEP: 'FALLING_ASLEEP',
  ASLEEP_LIGHT: 'ASLEEP_LIGHT',
  DEEP_SLEEP: 'DEEP_SLEEP',
  PAUSED_STIR: 'PAUSED_STIR',
  WAKE_PREHEAT: 'WAKE_PREHEAT',
  SUNRISE_WAKE: 'SUNRISE_WAKE',
};

export const PHASE_META = {
  IDLE: { label: 'Ready for Bed', shortStage: 'Standby', badge: 'Standby', color: '#9d8df1', orb: 'idle' },
  FALLING_ASLEEP: { label: 'Settling Into Sleep', shortStage: 'Wind-Down', badge: '1% Red & Calm Audio', color: '#f29263', orb: 'sunset' },
  ASLEEP_LIGHT: { label: 'Asleep (Quiet Sleep)', shortStage: 'Quiet Sleep', badge: 'Pitch Dark & Silent', color: '#6fa8dc', orb: 'light' },
  DEEP_SLEEP: { label: 'Deep Restorative Sleep', shortStage: 'Deep Sleep', badge: 'Pink Pulses Active', color: '#64c4b8', orb: 'deep' },
  PAUSED_STIR: { label: 'Light Stir (Paused)', shortStage: 'Stir Pause', badge: 'Instant Silence', color: '#e9c46a', orb: 'light' },
  WAKE_PREHEAT: { label: 'Warming Bedroom Early', shortStage: 'Warming', badge: 'Pre-Wake Heat', color: '#f4a261', orb: 'preheat' },
  SUNRISE_WAKE: { label: 'Natural Dawn Sunrise', shortStage: 'Sunrise', badge: 'Morning Sunlight', color: '#ffd166', orb: 'sunrise' },
};

export class OvernightSleepEngine {
  constructor(callbacks) {
    this.cb = callbacks;
    this.phase = PHASES.IDLE;
    this.running = false;
    this.settings = null;
    this.pandoraRealTimer = null;
    this.onsetRampTimer = null;
    this.wakeClockTimer = null;
    this._resetState();
  }

  _resetState() {
    this.sessionId = null;
    this.startedAtMs = null;
    this.simElapsedSec = 0;
    this.lastTickMs = null;

    // Strictly ephemeral in-RAM real-time triggers (NEVER saved or exported)
    this.hrBaseline = null;
    this.awakeHrBaseline = null;
    this._awakeHrSamples = [];
    this.deepDropCalmSec = 0;
    this.lowestHr = null;
    this.rmssdBaseline = null;
    this.tonicHrAvg = null;
    this.tonicRmssdAvg = null;

    this.breathHistory = [];
    this._hrSteadinessBuf = [];
    this.timeline = [];
    this.events = [];

    // Accumulators
    this.asleepConfirmed = false;
    this.asleepAtElapsedSec = null;
    this.onsetAudioFaded = false;
    this.onsetRampManualOverride = false;
    this.onsetDbCeilingHold = false;
    this.currentOnsetVolPct = 24;
    this.onsetStartCeilingPct = 24;
    this.scheduleStartPos = null;
    this.calmForAsleepSec = 0;
    this.deepStableSec = 0;
    this.cooldownSec = 0;
    this.deepSleepTotalSec = 0;
    this.lightSleepTotalSec = 0;
    this.burstCount = 0;
    this.safetyPauses = 0;
    this.lastBurstTs = 0;
    this.pairPulseIndex = 0;
    this.lastPhase = null;
    this.breathCycles = 0;
    this.lastBreathTriggerCycle = -1;

    // Room automation one-shot flags
    this.didSunsetStart = false;
    this.activeSunsetDurationMin = 150;
    this.didSunsetHoldLog = false;
    this.didSleepAcCool = false;
    this.didBedPadNight = false;
    this.didColdGuard = false;
    this.coldRescueCount = 0;
    this.overheatBlockCount = 0;
    this.lastColdRescueSec = -9999;
    this.coldRescueOffAtSec = null;
    this.stirTimestampsSec = [];
    this.lastStirRecordSec = -9999;
    this.didHeatStressGuard = false;
    this.didBedPadWakeOff = false;
    this.didPreHeat = false;
    this.didDownstairsHeat = false;
    this.didDownstairsHeatOff = false;
    this.calmRescueActive = false;
    this.calmRescueSpikeSec = 0;
    this.calmRescueCalmSec = 0;
    this.calmRescueStartedSec = -9999;
    this.lastCalmRescueEndedSec = -9999;
    this.didCatPadOn = false;
    this.didCatPadOff = false;
    this.didTvNightMode = false;
    this.didTvSleepOff = false;
    this.didTvMorningRestore = false;
    this.didPandoraScheduled = false;
    this.didPandoraMorning = false;
    this.pandoraDueAtSec = null;
    this.morningBandRemovedSec = 0;
    this.morningMovingSec = 0;
    this.didAcBoostOff = false;
    this.didSunrise = false;
    this.didWakeChime = false;
    this.didHeatAutoOff = false;
    this.preHeatElapsedSec = null;
    this.sunriseElapsedSec = null;
    this.lastTimelineBucket = -1;
    this.currentSteadiness = 100;
  }

  cancelPendingPandoraTimer() {
    if (this.pandoraRealTimer) {
      clearTimeout(this.pandoraRealTimer);
      this.pandoraRealTimer = null;
    }
  }

  cancelOnsetRampTimer() {
    if (this.onsetRampTimer) {
      clearInterval(this.onsetRampTimer);
      this.onsetRampTimer = null;
    }
  }

  cancelWakeClockTimer() {
    if (this.wakeClockTimer) {
      clearInterval(this.wakeClockTimer);
      this.wakeClockTimer = null;
    }
  }

  _startWakeClockWatcher() {
    this.cancelWakeClockTimer();
    if (this.simulatedMode) return;
    this.wakeClockTimer = setInterval(() => {
      if (!this.running || this.simulatedMode || !this.settings) {
        this.cancelWakeClockTimer();
        return;
      }
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
      const wakeMin = this._parseClockMinutes(this.settings.wakeWindowStart, '06:20');
      const sunriseDur = Math.max(10, Number(this.settings.sunriseDurationMin || 20));
      let minsUntilWake = wakeMin - nowMin;
      if (minsUntilWake > 720) minsUntilWake -= 1440;
      if (minsUntilWake < -720) minsUntilWake += 1440;

      if (!this.didSunrise && minsUntilWake <= sunriseDur && minsUntilWake >= -5) {
        const remMin = Math.max(2, Math.round(minsUntilWake > 0 ? minsUntilWake : 2));
        const maxPct = Math.min(70, this.settings.sunriseMaxPct || 70);
        this.didSunrise = true;
        this.asleepConfirmed = true;
        this.sunriseElapsedSec = this.simElapsedSec;
        this.cancelOnsetRampTimer();
        this._setPhase(
          PHASES.SUNRISE_WAKE,
          `Starting ultra-slow ${sunriseDur}-min natural dawn sunrise (1% deep red ramping smoothly to ${maxPct}% max daylight by wake time).`
        );
        if (this.calmRescueActive) {
          this.calmRescueActive = false;
          this._roomAction('calm_rescue_stop', { fadeSec: 4 });
        }
        if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
          this._roomAction('sunrise_start', {
            durationMin: remMin,
            startPct: this.settings.sunriseStartPct || 1,
            maxPct,
            endWarmthK: this.settings.sunriseEndWarmthK || 6500,
          });
        }
        if (this.settings.dawnChorusEnabled !== false) {
          this._roomAction('dawn_chorus_start', {
            durationMin: remMin,
            startVolPct: 6,
            maxVolPct: this.settings.dawnChorusMaxVolPct ?? 48,
          });
          this._logEvent('Dawn chorus started: gentle morning rain and songbirds swelling softly toward your wake time.');
        }
      }

      if (!this.didWakeChime && this.settings.wakeChimeEnabled && minsUntilWake <= 0 && minsUntilWake >= -5) {
        this.didWakeChime = true;
        this._roomAction('wake_chime', { volumePct: this.settings.wakeChimeVolumePct });
        this._logEvent('Morning wake time reached at full natural daylight: playing gentle 105 BPM wake melody.');
      }
    }, 15000);
  }

  setManualOnsetVolumeOverride(newPct = null) {
    if (typeof newPct === 'number' && !Number.isNaN(newPct)) {
      const clamped = Math.max(4, Math.min(100, Math.round(newPct)));
      this.onsetStartCeilingPct = clamped;
      this.currentOnsetVolPct = clamped;
    }
  }

  setDbCeilingHold(held) {
    this.onsetDbCeilingHold = !!held;
  }

  nudgeOnsetVolumeDown(delta = 3) {
    if (!this.running || this.asleepConfirmed) return;
    const prev = this.currentOnsetVolPct ?? Number(this.settings?.onsetStartVolumePct ?? 20);
    const next = Math.max(8, prev - Math.max(1, Number(delta) || 3));
    if (next !== prev) {
      this.currentOnsetVolPct = next;
      this._roomAction('onset_volume_set', { volumePct: next, auto: true, reason: 'db_limit' });
    }
  }

  computeSchedulePosition(settings = this.settings, nowDate = new Date()) {
    const s = settings || {};
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const bedMin = this._parseClockMinutes(s.bedtime, '22:30');
    const sunsetDur = Math.max(15, Number(s.sunsetDurationMin) || 120);
    const wakeMin = this._parseClockMinutes(s.wakeWindowStart, '06:20');
    const sunriseDur = Math.max(10, Number(s.sunriseDurationMin) || 20);
    const startVol = Math.max(5, Math.min(75, Number(s.onsetStartVolumePct ?? 12)));
    const peakVol = Math.max(startVol, Math.min(100, Number(s.onsetPeakVolumePct ?? 75)));

    let minsUntilBed = bedMin - nowMin;
    if (minsUntilBed > 720) minsUntilBed -= 1440;
    if (minsUntilBed < -720) minsUntilBed += 1440;

    let minsUntilWake = wakeMin - nowMin;
    if (minsUntilWake > 720) minsUntilWake -= 1440;
    if (minsUntilWake < -720) minsUntilWake += 1440;

    if (minsUntilWake >= 0 && minsUntilWake <= sunriseDur) {
      return {
        stage: 'sunrise',
        nowMin,
        bedMin,
        wakeMin,
        remainingSunriseMin: Math.max(2, Math.round(minsUntilWake)),
        progress: 1,
        minsUntilBed: Math.round(minsUntilBed),
        sunsetDur,
        startVol,
        peakVol,
        initialVolPct: 0,
      };
    }

    if (minsUntilBed > 1 && minsUntilBed <= sunsetDur) {
      const progress = Math.min(0.98, Math.max(0, (sunsetDur - minsUntilBed) / sunsetDur));
      const initialVolPct = Math.round(startVol + progress * (peakVol - startVol));
      return {
        stage: 'winddown',
        nowMin,
        bedMin,
        wakeMin,
        progress,
        minsUntilBed: Math.round(minsUntilBed),
        sunsetDur,
        startVol,
        peakVol,
        initialVolPct,
      };
    }

    if (minsUntilBed <= 1 && minsUntilBed >= -360) {
      return {
        stage: 'post_bedtime',
        nowMin,
        bedMin,
        wakeMin,
        progress: 1,
        minsUntilBed: 0,
        sunsetDur,
        startVol,
        peakVol,
        initialVolPct: Math.max(15, startVol),
      };
    }

    return {
      stage: 'pre_winddown',
      nowMin,
      bedMin,
      wakeMin,
      progress: 0,
      minsUntilBed: Math.round(minsUntilBed),
      sunsetDur,
      startVol,
      peakVol,
      initialVolPct: startVol,
    };
  }

  _startOnsetVolumeRamp() {
    this.cancelOnsetRampTimer();
    if (this.simulatedMode) return;
    if (!this.settings?.onsetSoundMode || this.settings.onsetSoundMode === 'off') return;

    this.onsetRampTimer = setInterval(() => {
      if (!this.running || this.asleepConfirmed) {
        this.cancelOnsetRampTimer();
        return;
      }
      const ceilVol = Math.max(4, Math.min(100, Number(this.onsetStartCeilingPct ?? this.settings.onsetVolumePct ?? 24)));
      const floorVol = Math.max(4, Math.round(ceilVol * 0.22));
      const elapsedMin = Math.max(0, (Date.now() - this.startedAtMs) / 60000);
      const armbandCloseness = Math.min(1, Math.max(this.deepDropCalmSec / 540, this.calmForAsleepSec / 1080));
      const timeCloseness = Math.min(0.65, (elapsedMin / 35) * 0.65);
      const closeness = Math.min(1, Math.max(armbandCloseness, timeCloseness));

      let targetPct = Math.round(ceilVol - closeness * (ceilVol - floorVol));
      // Strictly downward-only guard: volume can NEVER increase above current or starting level
      targetPct = Math.min(this.currentOnsetVolPct ?? ceilVol, Math.max(floorVol, targetPct));

      if (targetPct < (this.currentOnsetVolPct ?? ceilVol)) {
        this.currentOnsetVolPct = targetPct;
        this._roomAction('onset_volume_set', { volumePct: targetPct, auto: true });
      }
    }, 10000);
  }

  updateSettings(settings) {
    this.settings = { ...settings };
  }

  _parseClockMinutes(str, fallback) {
    const m = String(str || fallback).match(/^(\d{1,2}):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
  }

  start(settings, opts = {}) {
    this.cancelPendingPandoraTimer();
    this.cancelOnsetRampTimer();
    this.cancelWakeClockTimer();
    this.settings = { ...settings };
    this._resetState();
    this.running = true;
    this.sessionId = 'slp_' + Date.now().toString(36);
    this.startedAtMs = Date.now();
    this.lastTickMs = this.startedAtMs;
    this.simulatedMode = !!opts.simulated;
    this.targetNightHours = opts.targetNightHours || this._computeNightDurationHours();

    const pos = this.simulatedMode
      ? {
          stage: 'winddown',
          nowMin: 20 * 60,
          progress: 0,
          minsUntilBed: this.settings.sunsetDurationMin || 150,
          sunsetDur: this.settings.sunsetDurationMin || 150,
          startVol: Number(this.settings.onsetStartVolumePct ?? 12),
          peakVol: Number(this.settings.onsetPeakVolumePct ?? 75),
          initialVolPct: Number(this.settings.onsetStartVolumePct ?? 12),
        }
      : this.computeSchedulePosition(this.settings);
    this.scheduleStartPos = pos;
    const chosenStartVol = Math.max(4, Math.min(100, Number(this.settings.onsetVolumePct ?? 24)));
    this.onsetStartCeilingPct = chosenStartVol;
    this.currentOnsetVolPct = chosenStartVol;

    if (!this.simulatedMode && pos.stage === 'sunrise') {
      this.didSunsetStart = true;
      this.didSunrise = true;
      this.asleepConfirmed = true;
      this.sunriseElapsedSec = 0;
      const maxPct = Math.min(70, this.settings.sunriseMaxPct || 70);
      this._setPhase(
        PHASES.SUNRISE_WAKE,
        'Jumped straight to morning sunrise window (finishing right at wake time).'
      );
      if (this.calmRescueActive) {
        this.calmRescueActive = false;
        this._roomAction('calm_rescue_stop', { fadeSec: 4 });
      }
      if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
        this._roomAction('sunrise_start', {
          durationMin: pos.remainingSunriseMin,
          startPct: this.settings.sunriseStartPct || 1,
          maxPct,
          endWarmthK: this.settings.sunriseEndWarmthK || 6500,
        });
      }
      if (this.settings.dawnChorusEnabled !== false) {
        this._roomAction('dawn_chorus_start', {
          durationMin: pos.remainingSunriseMin,
          startVolPct: 10,
          maxVolPct: this.settings.dawnChorusMaxVolPct ?? 48,
        });
      }
      this._startWakeClockWatcher();
      return;
    }

    let startMsg = 'Goodnight. Starting zero-blue evening wind-down and calm bedtime sleep sound.';
    if (!this.simulatedMode && pos.stage === 'winddown') {
      startMsg = `Jumped to ${this._formatClock(Math.round(pos.nowMin))} in your sleep schedule (${Math.round(pos.progress * 100)}% through evening wind-down, ${pos.minsUntilBed} min to bedtime). Sleep sound starting at ${chosenStartVol}% and slowly getting quieter as you drift closer to sleep.`;
    } else if (!this.simulatedMode && pos.stage === 'post_bedtime') {
      startMsg = `Jumped to post-bedtime (${this._formatClock(Math.round(pos.nowMin))}): bedside light set directly to 1% zero-blue sleep red, sleep sound starting at ${chosenStartVol}% and slowly getting quieter until sleep is confirmed.`;
    } else if (!this.simulatedMode) {
      startMsg = `Starting your sleep schedule: sleep sound starting at ${chosenStartVol}% and slowly getting quieter as you drift closer to sleep.`;
    }

    this._setPhase(PHASES.FALLING_ASLEEP, startMsg);
    if (!this.simulatedMode && this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
      this._roomAction('onset_volume_set', { volumePct: chosenStartVol, auto: true });
      this._startOnsetVolumeRamp();
    }
    this._startWakeClockWatcher();

    // 1. Evening Light Wind-Down calibrated to hit barely-visible 1% zero-blue ~630nm red BY 10:30 PM (bedtime)
    if (this.settings.lightEnabled) {
      this.didSunsetStart = true;
      let sunsetDur = this.settings.sunsetDurationMin || 120;

      if (!this.simulatedMode && this.settings.sunsetFinishByBedtime !== false) {
        const now = new Date();
        const nowMin = now.getHours() * 60 + now.getMinutes();
        const bedMin = this._parseClockMinutes(this.settings.bedtime, '22:30');
        let minsUntilBed = bedMin - nowMin;
        if (minsUntilBed > 720) minsUntilBed -= 1440;
        if (minsUntilBed < -720) minsUntilBed += 1440;

        if (minsUntilBed >= 2 && minsUntilBed <= 240) {
          const fullDur = Math.max(sunsetDur, minsUntilBed);
          const initProg = Math.min(0.96, Math.max(0, (fullDur - minsUntilBed) / Math.max(1, fullDur)));
          sunsetDur = minsUntilBed;
          this.activeSunsetDurationMin = sunsetDur;
          this._roomAction('sunset_start', {
            durationMin: fullDur,
            startWarmthK: this.settings.sunsetStartWarmthK || 1800,
            endZeroBlueRed: this.settings.sunsetEndZeroBlueRed !== false,
            startBriPct: this.settings.sunsetStartBriPct || 45,
            initialProgress: initProg,
          });
          this._logEvent(
            `Dimming bedside light slowly over ${sunsetDur} min so it reaches barely-visible 1% zero-blue sleep red right at ${this._formatClock(bedMin)}.`
          );
        } else if (minsUntilBed < 2 && minsUntilBed >= -300) {
          this.activeSunsetDurationMin = 1;
          this.didSunsetHoldLog = true;
          this._roomAction('light_barely_visible_red', { pct: 1 });
          this._logEvent(
            'Past 10:30 PM bedtime: setting bedside light directly to barely-visible 1% zero-blue sleep red until your armband shows you asleep.'
          );
        } else {
          this.activeSunsetDurationMin = sunsetDur;
          this._roomAction('sunset_start', {
            durationMin: sunsetDur,
            startWarmthK: this.settings.sunsetStartWarmthK || 1800,
            endZeroBlueRed: this.settings.sunsetEndZeroBlueRed !== false,
            startBriPct: this.settings.sunsetStartBriPct || 45,
          });
        }
      } else {
        this.activeSunsetDurationMin = sunsetDur;
        this._roomAction('sunset_start', {
          durationMin: sunsetDur,
          startWarmthK: this.settings.sunsetStartWarmthK || 1800,
          endZeroBlueRed: this.settings.sunsetEndZeroBlueRed !== false,
          startBriPct: this.settings.sunsetStartBriPct || 45,
        });
      }
    }

    if (this.settings.bedPadEnabled && this.settings.bedPadPreCoolEnabled) {
      this._roomAction('bed_pad_precool', { level: 'high' });
    }
    if (this.settings.catPadEnabled && this.settings.catPadAutoOnAtBedtime) {
      this.didCatPadOn = true;
      this._roomAction('cat_pad_on', { plugIp: this.settings.catPadPlugIp || '' });
      this._logEvent("Turned on your cat's heated pad in his room so he stays cozy and leaves you alone all night.");
    }
    if (this.settings.rokuTvEnabled && this.settings.rokuTvNightModeAtBedtime) {
      this.didTvNightMode = true;
      this._roomAction('tv_night_mode_on', {
        ip: this.settings.rokuTvIp || '',
        macro: this.settings.rokuTvNightMacro || 'Info,Down,Select,Down,Right,Back',
        delayMs: this.settings.rokuTvStepDelayMs || 600,
      });
      this._logEvent('Following your evening light timeline: if your Roku TV is on, switching picture mode to warm no-blue light.');
    }
    if (!this.simulatedMode && this.settings.acEnabled && this.settings.acDisplayLightOff) {
      this._roomAction('ac_quiet_arm', { displayOff: true });
      this._logEvent('Tapped Carrier AC LED button once to turn off display and silence AC beeps for the night.');
    }
  }

  _formatClock(totalMin) {
    const m = ((totalMin % 1440) + 1440) % 1440;
    const h24 = Math.floor(m / 60);
    const min = m % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(min).padStart(2, '0')} ${suffix}`;
  }

  markTvNightModeSkipped() {
    this.didTvNightMode = false;
    this._logEvent('Roku TV was already off at bedtime, so morning picture reset is not needed.');
  }

  notifyArmbandRemoved() {
    if (!this.running || !this.settings) return;
    const elapsedMin = this.simElapsedSec / 60;
    const wakeUpMin = this.targetNightHours * 60;
    const inMorningWindow = this.didSunrise || elapsedMin >= Math.max(45, wakeUpMin - 35);
    if (!inMorningWindow) return;
    this._triggerMorningTvRestore('Armband removed in the morning');
    if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
      this._scheduleMorningPandora('Armband removed in the morning');
    }
  }

  _triggerMorningTvRestore(reason) {
    if (this.didTvMorningRestore || !this.settings?.rokuTvEnabled || !this.settings?.rokuTvMorningRestore) return;
    if (this.settings.rokuTvOnlyRestoreIfUsed && !this.didTvNightMode) return;
    this.didTvMorningRestore = true;
    this._roomAction('tv_morning_restore', {
      ip: this.settings.rokuTvIp || '',
      macro: this.settings.rokuTvNormalMacro || 'Info,Down,Select,Down,Left,Back',
      delayMs: this.settings.rokuTvStepDelayMs || 600,
      wakeWaitSec: 6.0,
      reason,
    });
    this._logEvent('You are awake and moving: turning Roku TV on briefly to restore Normal picture color, then shutting it back off.');
  }

  _scheduleMorningPandora(reason) {
    if (this.didPandoraScheduled || this.didPandoraMorning || !this.settings?.pandoraEnabled) return;
    this.didPandoraScheduled = true;
    this._roomAction('stop_sleep_audio', { reason });

    const delayMin = Math.max(0, Number(this.settings.pandoraDelayAfterWakeMin ?? 5));
    if (delayMin <= 0) {
      this._fireMorningPandoraNow(reason);
      return;
    }

    this.pandoraDueAtSec = this.simElapsedSec + delayMin * 60;
    this._logEvent(
      `Awake and armband off: waiting ${delayMin} min while you get up and move around, then starting your Pandora playlist on your Bose speaker.`
    );

    if (!this.simulatedMode) {
      this.cancelPendingPandoraTimer();
      const stationUrl = this.settings.pandoraStationUrl || 'https://www.pandora.com';
      const volumePct = this.settings.pcSpeakerVolumePct ?? 55;
      this.pandoraRealTimer = setTimeout(() => {
        this.pandoraRealTimer = null;
        if (!this.didPandoraMorning) {
          this.didPandoraMorning = true;
          this._roomAction('pandora_play', { stationUrl, volumePct, reason });
          this._logEvent('5 minutes post-wake reached: starting your Pandora playlist on your Bluetooth Bose speaker.');
        }
      }, Math.round(delayMin * 60 * 1000));
    }
  }

  _fireMorningPandoraNow(reason) {
    if (this.didPandoraMorning || !this.settings?.pandoraEnabled) return;
    this.didPandoraMorning = true;
    this.cancelPendingPandoraTimer();
    this._roomAction('stop_sleep_audio', { reason });
    this._roomAction('pandora_play', {
      stationUrl: this.settings.pandoraStationUrl || 'https://www.pandora.com',
      volumePct: this.settings.pcSpeakerVolumePct ?? 55,
      reason,
    });
    this._logEvent('Good morning. Starting your Pandora playlist on your Bluetooth Bose speaker.');
  }

  stop(saveReport = true) {
    if (!this.running) return null;
    this.cancelOnsetRampTimer();
    this.cancelWakeClockTimer();
    if (this.simulatedMode) {
      this.cancelPendingPandoraTimer();
    }
    const elapsedMin = this.simElapsedSec / 60;
    const wakeUpMin = this.targetNightHours * 60;
    if (this.didSunrise || elapsedMin >= Math.max(45, wakeUpMin - 35)) {
      this._triggerMorningTvRestore('Sleep session ended in the morning');
    }
    this.running = false;
    const summary = this.getSummary();
    const record = {
      id: this.sessionId,
      startedAt: new Date(this.startedAtMs).toISOString(),
      endedAt: new Date().toISOString(),
      summary,
      timeline: this.timeline,
    };
    this._setPhase(PHASES.IDLE, 'Sleep session finished.');
    if (saveReport && this.simElapsedSec >= 20 && this.cb.onSessionComplete) {
      this.cb.onSessionComplete(record);
    }
    return record;
  }

  _computeNightDurationHours() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const wakeStart = this._parseClockMinutes(this.settings?.wakeWindowStart, '06:30');
    let diff = wakeStart - nowMin;
    if (diff <= 30) diff += 1440;
    return Math.max(1.5, Math.min(11, diff / 60));
  }

  /**
   * Process a live or simulated biometric tick.
   * All pulse values stay strictly ephemeral in RAM and are never recorded or stored.
   */
  ingest(reading) {
    if (!this.running || !this.settings) return;
    const now = reading.t || Date.now();
    const dtSec =
      typeof reading.simDtSec === 'number'
        ? reading.simDtSec
        : this.lastTickMs
          ? Math.min(6.0, Math.max(0.05, (now - this.lastTickMs) / 1000))
          : 0.2;
    this.lastTickMs = now;
    this.simElapsedSec += dtSec;

    const elapsedHours = this.simElapsedSec / 3600;
    const elapsedMin = this.simElapsedSec / 60;
    const wakeUpMin = this.targetNightHours * 60;

    // 1. Ephemeral in-RAM autonomic state tracking (never stored or displayed as BPM)
    if (typeof reading.hr === 'number' && !Number.isNaN(reading.hr)) {
      if (reading.hr > 30 && !this.asleepConfirmed && (this.simElapsedSec < 90 || this._awakeHrSamples.length < 20)) {
        this._awakeHrSamples.push(reading.hr);
        if (this._awakeHrSamples.length >= 6) {
          const sorted = [...this._awakeHrSamples].sort((a, b) => a - b);
          this.awakeHrBaseline = sorted[Math.floor(sorted.length / 2)];
        }
      }
      if (this.hrBaseline === null) this.hrBaseline = reading.hr;
      if (reading.hr > 30) {
        this._hrSteadinessBuf.push({ t: this.simElapsedSec, hr: reading.hr });
        while (this._hrSteadinessBuf.length && this.simElapsedSec - this._hrSteadinessBuf[0].t > 45) {
          this._hrSteadinessBuf.shift();
        }
      }
      if (this.lowestHr === null || reading.hr < this.lowestHr) this.lowestHr = reading.hr;
      if (reading.movement < this.settings.movementCutoffPct && Math.abs(reading.hr - this.hrBaseline) < this.settings.hrJumpStopBpm) {
        this.hrBaseline = this.hrBaseline * 0.99 + reading.hr * 0.01;
        this.tonicHrAvg = this.tonicHrAvg === null ? reading.hr : this.tonicHrAvg * 0.995 + reading.hr * 0.005;
      }
    }
    if (typeof reading.rmssd === 'number' && !Number.isNaN(reading.rmssd)) {
      if (this.asleepConfirmed && reading.movement < this.settings.movementCutoffPct) {
        this.rmssdBaseline = this.rmssdBaseline === null ? reading.rmssd : this.rmssdBaseline * 0.985 + reading.rmssd * 0.015;
        this.tonicRmssdAvg = this.tonicRmssdAvg === null ? reading.rmssd : this.tonicRmssdAvg * 0.995 + reading.rmssd * 0.005;
      }
    }
    if (typeof reading.br === 'number' && !Number.isNaN(reading.br)) {
      this.breathHistory.push({ t: this.simElapsedSec, br: reading.br });
      while (this.breathHistory.length && this.simElapsedSec - this.breathHistory[0].t > 35) {
        this.breathHistory.shift();
      }
    }
    const steadiness = this._computeSteadiness(reading.irregularFlag, reading);
    this.currentSteadiness = steadiness;

    if (reading.hasWaveform && typeof reading.phase === 'number') {
      if (this.lastPhase !== null && reading.phase < this.lastPhase - Math.PI) this.breathCycles++;
      this.lastPhase = reading.phase;
    }

    // Log when evening wind-down hits barely-visible 1% zero-blue red while still awake
    if (
      !this.asleepConfirmed &&
      this.didSunsetStart &&
      !this.didSunsetHoldLog &&
      elapsedMin >= Math.max(1, this.activeSunsetDurationMin)
    ) {
      this.didSunsetHoldLog = true;
      this._logEvent('Evening wind-down reached barely-visible 1% zero-blue sleep red. Light turns completely off once you fall asleep.');
    }

    // 2. Sleep-onset detection (Stage 1 -> Stage 2)
    //    Requires either a real sleep-onset pulse drop (>= 6% / 4+ BPM below awake resting baseline)
    //    sustained while motionless, or prolonged complete stillness (prevents false shutoff while awake watching TV).
    const reqDropBpm = this.awakeHrBaseline !== null ? Math.max(4, Math.round(this.awakeHrBaseline * 0.06)) : 4;
    const hasSleepHrDrop =
      reading.hr !== null && this.awakeHrBaseline !== null && reading.hr <= this.awakeHrBaseline - reqDropBpm;
    const pulseSettled = reading.hr !== null && this.hrBaseline !== null && reading.hr <= this.hrBaseline + 1;
    const isStill = reading.present !== false && (reading.movement ?? 0) < Math.min(12, this.settings.movementCutoffPct);
    const brSlow = reading.br === null || reading.br <= this.settings.maxBreathRate + 1.5;

    if (!this.asleepConfirmed) {
      if (isStill && hasSleepHrDrop && brSlow && steadiness >= 70) {
        this.deepDropCalmSec += dtSec;
      } else {
        this.deepDropCalmSec = Math.max(0, this.deepDropCalmSec - dtSec * 1.5);
      }

      if (isStill && pulseSettled && brSlow && steadiness >= 72) {
        this.calmForAsleepSec += dtSec;
      } else {
        this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - dtSec * 2.0);
      }

      const inPreBedWindow =
        !this.simulatedMode &&
        this.scheduleStartPos?.stage === 'winddown' &&
        this.computeSchedulePosition(this.settings).stage === 'winddown';
      const hasLiveArmband = this.hrBaseline !== null;
      const fallbackTriggered =
        !inPreBedWindow &&
        elapsedMin >= this.settings.onsetFallbackTimerMin &&
        (!hasLiveArmband || this.calmForAsleepSec >= 420);

      const tvReady = this.simulatedMode
        ? this.calmForAsleepSec >= 110
        : this.deepDropCalmSec >= 420 || this.calmForAsleepSec >= 960;
      const sleepReady = this.simulatedMode
        ? this.calmForAsleepSec >= 180
        : this.deepDropCalmSec >= 540 || this.calmForAsleepSec >= 1080;

      if (
        !this.didTvSleepOff &&
        this.settings.rokuTvEnabled &&
        this.settings.rokuTvAutoOffOnSleep &&
        tvReady
      ) {
        this.didTvSleepOff = true;
        this._roomAction('tv_power_off', {
          ip: this.settings.rokuTvIp || '',
          usedNightMode: this.didTvNightMode,
        });
        this._logEvent('Armband shows genuine sleep-onset pulse drop and stillness: automatically turning your Roku TV off.');
      }

      if (sleepReady || fallbackTriggered) {
        this.asleepConfirmed = true;
        this.asleepAtElapsedSec = this.simElapsedSec;
        this._transitionToAsleep(
          fallbackTriggered
            ? 'Backup sleep timer reached: turning bedside light off and fading bedtime audio silent.'
            : 'Sleep confirmed: turning bedside light 100% off and smoothly fading bedtime audio silent.'
        );
      }
    }

    // 3. Pre-Wake Bed Pad Shutoff (early so bed warms naturally)
    if (
      this.settings.bedPadEnabled &&
      !this.didBedPadWakeOff &&
      elapsedMin >= wakeUpMin - this.settings.bedPadAutoOffBeforeWakeMin
    ) {
      this.didBedPadWakeOff = true;
      this._roomAction('bed_pad_off', { reason: 'Pre-wake bed warming' });
      this._logEvent('Bed cooling pad turned off early so your mattress warms naturally before wake-up.');
    }

    // 4. Pre-Wake Room Heating (40 min early so room is ALREADY warm BY morning wake-up time)
    const preHeatTriggerMin = Math.max(5, wakeUpMin - (this.settings.heatLeadTimeMin || 40));
    if (this.settings.heatEnabled && !this.didPreHeat && elapsedMin >= preHeatTriggerMin) {
      this.didPreHeat = true;
      this.preHeatElapsedSec = this.simElapsedSec;
      if (this.settings.acEnabled && this.settings.heatSource !== 'both_boost' && this.settings.heatSource !== 'ac_heat_only') {
        this._roomAction('ac_off', { reason: 'Switching to pre-wake heat' });
      }
      if (!this.simulatedMode && this.settings.heatSource === 'fireplace_only') {
        this._logEvent('24/7 PC Hub Scheduler handles single morning Fireplace Heat ON toggle (no double-toggle).');
      } else if (!this.simulatedMode && this.settings.heatSource === 'both_boost') {
        this._roomAction('preheat_start', {
          source: 'ac_heat_only',
          leadTimeMin: this.settings.heatLeadTimeMin,
        });
        this._logEvent('Pre-heating Carrier Wall AC Heat while 24/7 PC Hub Scheduler handles single Fireplace Heat ON toggle.');
      } else {
        this._roomAction('preheat_start', {
          source: this.settings.heatSource,
          leadTimeMin: this.settings.heatLeadTimeMin,
        });
      }
      if (this.phase !== PHASES.SUNRISE_WAKE) {
        const srcName =
          this.settings.heatSource === 'both_boost'
            ? 'Fireplace + Wall AC Heat Boost'
            : this.settings.heatSource === 'ac_heat_only'
              ? 'Wall AC Heat'
              : 'Fireplace Heat';
        this._setPhase(
          PHASES.WAKE_PREHEAT,
          `Pre-heating bedroom (${this.settings.heatLeadTimeMin} min early) via ${srcName} so your room is warm by wake-up.`
        );
      }
    }

    if (
      this.didPreHeat &&
      !this.didAcBoostOff &&
      this.settings.heatSource === 'both_boost' &&
      this.preHeatElapsedSec !== null &&
      (this.simElapsedSec - this.preHeatElapsedSec) / 60 >= this.settings.heatAcBoostShutoffMin
    ) {
      this.didAcBoostOff = true;
      this._roomAction('ac_heat_boost_off', {});
      this._logEvent('Wall AC heat boost finished: letting fireplace hold steady morning warmth.');
    }

    // 4b. Downstairs Morning Coffee Pre-Heat (2nd BestCon Puck Downstairs)
    const dsTriggerMin = Math.max(5, wakeUpMin - (this.settings.downstairsHeatLeadTimeMin ?? 30));
    if (this.settings.downstairsHeatEnabled && !this.didDownstairsHeat && elapsedMin >= dsTriggerMin) {
      this.didDownstairsHeat = true;
      this._roomAction('downstairs_heat_on', { leadTimeMin: this.settings.downstairsHeatLeadTimeMin ?? 30 });
      this._logEvent(
        `Pre-heating downstairs (${this.settings.downstairsHeatLeadTimeMin ?? 30} min early) so it is warm when you grab coffee.`
      );
    }

    // 5. Ultra-Slow Natural Dawn Sunrise (starts `sunriseDurationMin` BEFORE wakeUpMin so it reaches 100% full blast AT wake-up time)
    const sunriseDur = Math.max(10, Number(this.settings.sunriseDurationMin || 45));
    const sunriseStartMin = Math.max(5, wakeUpMin - sunriseDur);
    if (!this.didSunrise && elapsedMin >= sunriseStartMin) {
      this.didSunrise = true;
      this.sunriseElapsedSec = this.simElapsedSec;
      this._setPhase(
        PHASES.SUNRISE_WAKE,
        `Starting ultra-slow ${sunriseDur}-min natural dawn sunrise (1% deep red ramping smoothly to ${Math.min(70, this.settings.sunriseMaxPct || 70)}% max daylight by wake time).`
      );
      if (this.calmRescueActive) {
        this.calmRescueActive = false;
        this._roomAction('calm_rescue_stop', { fadeSec: 4 });
      }
      if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
        this._roomAction('sunrise_start', {
          durationMin: sunriseDur,
          startPct: this.settings.sunriseStartPct || 1,
          maxPct: Math.min(70, this.settings.sunriseMaxPct || 70),
          endWarmthK: this.settings.sunriseEndWarmthK || 6500,
        });
      }
      if (this.settings.dawnChorusEnabled !== false) {
        this._roomAction('dawn_chorus_start', {
          durationMin: sunriseDur,
          startVolPct: 6,
          maxVolPct: this.settings.dawnChorusMaxVolPct ?? 48,
        });
        this._logEvent('Dawn chorus started: gentle morning rain and songbirds swelling softly toward your wake time.');
      }
    }

    // Morning wake melody right at full 100% sunrise (or up to 10 min early if light sleep surfaces) + post-wake auto-offs
    if (this.didSunrise && this.sunriseElapsedSec !== null) {
      const sinceSunriseMin = (this.simElapsedSec - this.sunriseElapsedSec) / 60;
      const nearFullDawn = sinceSunriseMin >= Math.max(5, sunriseDur - 10);
      const lightSleepSurfaced =
        this.settings.smartLightSleepWake &&
        nearFullDawn &&
        ((reading.movement ?? 0) >= 10 || (reading.hr !== null && this.lowestHr !== null && reading.hr >= this.lowestHr + 5));

      if (!this.didWakeChime && this.settings.wakeChimeEnabled && (sinceSunriseMin >= sunriseDur || lightSleepSurfaced)) {
        this.didWakeChime = true;
        this._roomAction('wake_chime', { volumePct: this.settings.wakeChimeVolumePct });
        this._logEvent('Morning wake time reached at full natural daylight: playing gentle 105 BPM wake melody.');
      }
      if (!this.didHeatAutoOff && this.settings.heatEnabled && sinceSunriseMin >= sunriseDur + this.settings.heatAutoOffAfterWakeMin) {
        this.didHeatAutoOff = true;
        if (!this.simulatedMode && this.settings.masterAllOffEnabled && this.settings.masterAllOffTargets?.heat !== false) {
          if (this.settings.heatSource === 'fireplace_only') {
            this._logEvent('Skipping early fireplace toggle so 7:20 AM Master All-Off turns it off once cleanly.');
          } else if (this.settings.heatSource === 'both_boost') {
            this._roomAction('preheat_off', { source: 'ac_heat_only' });
            this._logEvent('Turned off Carrier Wall AC morning heat; 7:20 AM Master All-Off handles single Fireplace Off toggle.');
          } else {
            this._roomAction('preheat_off', { source: this.settings.heatSource });
            this._logEvent('Post-wake auto shutoff: turned off morning room heating.');
          }
        } else {
          this._roomAction('preheat_off', { source: this.settings.heatSource });
          this._logEvent('Post-wake auto shutoff: turned off morning room heating.');
        }
      }
      if (!this.didCatPadOff && this.settings.catPadEnabled && this.settings.catPadAutoOffAtWake && sinceSunriseMin >= sunriseDur + 15) {
        this.didCatPadOff = true;
        this._roomAction('cat_pad_off', { plugIp: this.settings.catPadPlugIp || '' });
        this._logEvent("Morning auto shutoff: turned off your cat's heated pad.");
      }
      if (
        !this.didDownstairsHeatOff &&
        this.settings.downstairsHeatEnabled &&
        sinceSunriseMin >= sunriseDur + (this.settings.downstairsHeatAutoOffAfterWakeMin ?? 60)
      ) {
        this.didDownstairsHeatOff = true;
        this._roomAction('downstairs_heat_off', {});
        this._logEvent('Morning auto shutoff: turned off downstairs heat.');
      }
    }

    // 5b. Awake & Moving / Armband Off -> Roku TV Color Reset + 5-Minute Pandora Countdown
    const inMorningWindow = this.didSunrise || elapsedMin >= Math.max(45, wakeUpMin - 35);
    if (inMorningWindow) {
      if (reading.present === false) {
        this.morningBandRemovedSec += dtSec;
      } else {
        this.morningBandRemovedSec = Math.max(0, this.morningBandRemovedSec - dtSec);
      }

      const awakeMoving =
        reading.present !== false &&
        ((reading.movement ?? 0) >= 15 ||
          (reading.hr !== null && this.lowestHr !== null && reading.hr >= this.lowestHr + 12));
      if (awakeMoving) {
        this.morningMovingSec += dtSec;
      } else {
        this.morningMovingSec = Math.max(0, this.morningMovingSec - dtSec * 0.25);
      }

      const bandOffNeed = this.simulatedMode ? 4 : 8;
      const moveNeed = this.simulatedMode ? 10 : 18;

      if (this.morningBandRemovedSec >= bandOffNeed) {
        this._triggerMorningTvRestore('Armband removed in the morning');
        if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
          this._scheduleMorningPandora('Armband removed in the morning');
        }
      }

      if (this.morningMovingSec >= moveNeed) {
        this._triggerMorningTvRestore('Up and moving in the morning');
        if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnMoving) {
          this._scheduleMorningPandora('Up and moving in the morning');
        }
      }
    }

    // Check if 5-minute post-wake Pandora countdown has completed
    if (
      this.didPandoraScheduled &&
      !this.didPandoraMorning &&
      this.pandoraDueAtSec !== null &&
      this.simElapsedSec >= this.pandoraDueAtSec
    ) {
      this._fireMorningPandoraNow('5-minute post-wake movement timer completed');
    }

    // 6. Cold-Sleep Protection Without Overheating (NCBI Thermoregulation Synthesis)
    //    - Preserves cold bedroom during onset and first 3.0 hrs of N3 slow-wave sleep.
    //    - Blocks heat automatically if warm sleep microclimate signs appear.
    //    - Pulses Fireplace Heat gently for 10 min (then shuts it right back off) only if
    //      cool late-night micro-arousal clusters appear after hour 3.0.
    if (this.coldRescueOffAtSec !== null && this.simElapsedSec >= this.coldRescueOffAtSec && !this.didPreHeat) {
      this.coldRescueOffAtSec = null;
      if (!this.simulatedMode && this.settings.heatSource !== 'ac_heat_only') {
        this._logEvent('10-minute Cold Rescue pulse finished (PC Hub auto-off toggle completed).');
      } else {
        this._roomAction('cold_rescue_heat_off', { reason: '10-minute gentle warm-up pulse complete' });
        this._logEvent('10-minute Cold Rescue pulse finished: turned heat back off so your bedroom stays cool and crisp.');
      }
    }

    const acuteStir = (reading.movement ?? 0) >= this.settings.movementCutoffPct || steadiness < 62;
    if (this.asleepConfirmed && acuteStir && this.simElapsedSec - this.lastStirRecordSec >= 90) {
      this.lastStirRecordSec = this.simElapsedSec;
      this.stirTimestampsSec.push(this.simElapsedSec);
    }
    while (this.stirTimestampsSec.length && this.simElapsedSec - this.stirTimestampsSec[0] > 1200) {
      this.stirTimestampsSec.shift();
    }

    const tonicOverheated =
      this.tonicHrAvg !== null &&
      this.lowestHr !== null &&
      this.tonicHrAvg - this.lowestHr >= 4.0 &&
      (this.tonicRmssdAvg === null || this.rmssdBaseline === null || this.tonicRmssdAvg < this.rmssdBaseline * 0.8);

    if (
      this.asleepConfirmed &&
      tonicOverheated &&
      !this.didHeatStressGuard &&
      !this.didPreHeat &&
      !this.didSunrise &&
      elapsedHours >= 1.5
    ) {
      this.didHeatStressGuard = true;
      this.overheatBlockCount++;
      if (this.coldRescueOffAtSec !== null) {
        this.coldRescueOffAtSec = null;
        this._roomAction('cold_rescue_heat_off', { reason: 'Warm sleep comfort shutoff' });
      }
      this._logEvent('Warm sleep microclimate detected: keeping heat off so you stay comfortably cool (zero AC IR beep).');
    }

    const coolTonicGate =
      !tonicOverheated &&
      (this.tonicHrAvg === null || this.hrBaseline === null || this.tonicHrAvg <= this.hrBaseline + 2.0);
    const phasicColdFlip =
      reading.hr !== null &&
      this.tonicHrAvg !== null &&
      reading.hr - this.tonicHrAvg >= 6 &&
      (reading.rmssd === null || this.tonicRmssdAvg === null || reading.rmssd < this.tonicRmssdAvg * 0.78);
    const coldFragmentationCluster = this.stirTimestampsSec.length >= 2;
    const coldRescueCue = coolTonicGate && (coldFragmentationCluster || phasicColdFlip);

    if (
      this.asleepConfirmed &&
      this.settings.acColdGuardEnabled &&
      this.settings.acColdGuardOnRestless &&
      !this.didPreHeat &&
      !this.didSunrise &&
      elapsedHours >= 3.0 &&
      coldRescueCue &&
      this.coldRescueCount < 3 &&
      this.simElapsedSec - this.lastColdRescueSec >= 2700
    ) {
      this.lastColdRescueSec = this.simElapsedSec;
      this.coldRescueCount++;
      this.stirTimestampsSec = [];
      if (this.settings.acSeasonMode === 'winter_heat_hold') {
        this.coldRescueOffAtSec = this.simElapsedSec + 10 * 60;
        this._roomAction('cold_rescue_heat', { pulseMin: 10, source: this.settings.heatSource });
        this._logEvent('Cool late-night restlessness detected: pulsing Fireplace Heat gently for 10 min, then turning back off.');
      } else if (!this.didColdGuard) {
        this.didColdGuard = true;
        this._roomAction(this.settings.acColdGuardAction === 'turn_off' ? 'ac_off' : 'ac_step_up', {
          reason: 'Late-night cold restlessness detected',
          displayOff: this.settings.acDisplayLightOff !== false,
        });
        this._logEvent('Cool late-night restlessness detected: nudging Wall AC slightly warmer to protect dream sleep.');
      } else {
        this.coldRescueOffAtSec = this.simElapsedSec + 10 * 60;
        this._roomAction('cold_rescue_heat', { pulseMin: 10, source: this.settings.heatSource });
        this._logEvent('Still chilly late in the night: pulsing gentle heat for 10 min, then turning back off.');
      }
    }

    if (
      this.asleepConfirmed &&
      this.settings.acEnabled &&
      this.settings.acSeasonMode !== 'winter_heat_hold' &&
      this.settings.acColdGuardEnabled &&
      !this.didColdGuard &&
      !this.didPreHeat &&
      elapsedHours >= this.settings.acColdGuardAfterHours
    ) {
      this.didColdGuard = true;
      this._roomAction(this.settings.acColdGuardAction === 'turn_off' ? 'ac_off' : 'ac_step_up', {
        reason: 'Second-half dream-sleep cold protection',
        displayOff: this.settings.acDisplayLightOff !== false,
      });
      this._logEvent(
        this.settings.acColdGuardAction === 'turn_off'
          ? 'Cold Guard: turned Wall AC cooling off before early-morning dream sleep.'
          : 'Cold Guard: eased Wall AC slightly warmer before early-morning dream sleep.'
      );
    }

    // 7. Deep Sleep Detection & Pink-Noise Burst Safety Guardrails (strictly first 3.5 hours)
    const stirSpike =
      reading.hr !== null && this.hrBaseline !== null && reading.hr - this.hrBaseline >= this.settings.hrJumpStopBpm;
    const moving = (reading.movement ?? 0) >= this.settings.movementCutoffPct;
    const irregular = steadiness < 62;
    const outOfRange = reading.present === false;
    const safetyBreak = stirSpike || moving || irregular || outOfRange;

    if (this.asleepConfirmed && !this.didSunrise) {
      // 6b. Nightmare / Sudden Pulse-Spike Calm Rescue (strictly opt-in only)
      if (this.settings.calmRescueEnabled === true) {
        const spikeDelta = reading.hr !== null && this.hrBaseline !== null ? reading.hr - this.hrBaseline : 0;
        const isBigSpike = reading.present !== false && spikeDelta >= (this.settings.calmRescueSpikeThreshold ?? 14);
        if (!this.calmRescueActive) {
          if (isBigSpike && (this.simElapsedSec - this.lastCalmRescueEndedSec) >= 720) {
            this.calmRescueSpikeSec += dtSec;
          } else {
            this.calmRescueSpikeSec = Math.max(0, this.calmRescueSpikeSec - dtSec);
          }
          if (this.calmRescueSpikeSec >= (this.simulatedMode ? 8 : 12)) {
            this.calmRescueActive = true;
            this.calmRescueStartedSec = this.simElapsedSec;
            this.calmRescueCalmSec = 0;
            this.calmRescueSpikeSec = 0;
            this.deepStableSec = 0;
            this._roomAction('calm_rescue_start', { volumePct: this.settings.calmRescueVolumePct ?? 38 });
            this._logEvent('Sudden restlessness detected: gently fading in slow 62 -> 48 BPM calm beat and 0.10 Hz breathing wave to settle your rhythm back to sleep.');
          }
        } else {
          const settled = reading.hr !== null && this.hrBaseline !== null && spikeDelta <= 4;
          if (settled) {
            this.calmRescueCalmSec += dtSec;
          } else {
            this.calmRescueCalmSec = Math.max(0, this.calmRescueCalmSec - dtSec * 0.5);
          }
          if (
            this.calmRescueCalmSec >= (this.simulatedMode ? 20 : 60) ||
            (this.simElapsedSec - this.calmRescueStartedSec) >= 360
          ) {
            this.calmRescueActive = false;
            this.lastCalmRescueEndedSec = this.simElapsedSec;
            this._roomAction('calm_rescue_stop', { fadeSec: 18 });
            this._logEvent('Rhythm settled again: gently fading calm rescue audio back to silence.');
          }
        }
      }
      const inDeepWindow = elapsedHours <= this.settings.activeWindowHours;
      if (this.phase === PHASES.DEEP_SLEEP) {
        if (!inDeepWindow) {
          this._setPhase(PHASES.ASLEEP_LIGHT, 'First 3.5-hour deep-sleep audio window complete: staying 100% silent for dream sleep.');
        } else if (safetyBreak) {
          this.safetyPauses++;
          this.deepStableSec = 0;
          this.cooldownSec = this.settings.cooldownSec;
          const reason = outOfRange
            ? 'armband contact paused'
            : moving
              ? 'body movement'
              : irregular
                ? 'breathing shift'
                : 'light sleep stir';
          this._setPhase(PHASES.PAUSED_STIR, `Pink noise silenced immediately (${reason}).`);
        } else {
          this.deepSleepTotalSec += dtSec;
          if (this.settings.deepPinkEnabled === true) this._maybeScheduleBurst(now, reading);
        }
      } else if (this.phase === PHASES.PAUSED_STIR || this.phase === PHASES.ASLEEP_LIGHT) {
        this.lightSleepTotalSec += dtSec;
        if (this.cooldownSec > 0) {
          this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
        } else if (
          inDeepWindow &&
          !safetyBreak &&
          isStill &&
          pulseSettled &&
          steadiness >= 74 &&
          (reading.br === null || reading.br <= this.settings.maxBreathRate)
        ) {
          this.deepStableSec += dtSec;
          const reqSec = this.simulatedMode
            ? Math.min(90, this.settings.stableMinutesRequired * 60)
            : this.settings.stableMinutesRequired * 60;
          if (this.deepStableSec >= reqSec) {
            if (this.settings.deepPinkEnabled === true) {
              this._setPhase(PHASES.DEEP_SLEEP, 'Steady deep sleep locked in: playing whisper-soft paired 50 ms pink-noise pulses.');
            } else {
              this._setPhase(PHASES.DEEP_SLEEP, 'Steady deep sleep locked in: keeping bedroom 100% pitch-dark and silent.');
            }
          }
        } else {
          this.deepStableSec = Math.max(0, this.deepStableSec - dtSec * 0.4);
        }
      }
    } else if (this.asleepConfirmed && this.didSunrise) {
      this.lightSleepTotalSec += dtSec;
    }

    // 8. Record non-biometric sleep-stage timeline sample every 2 minutes (ZERO HR / ZERO RMSSD)
    const bucket = Math.floor(elapsedMin / 2);
    if (bucket > this.lastTimelineBucket) {
      this.lastTimelineBucket = bucket;
      this.timeline.push({
        min: Math.round(elapsedMin),
        phase: this.phase,
        br: reading.br ? Number(reading.br.toFixed(1)) : null,
        steadiness,
      });
    }

    if (this.cb.onMetrics) {
      this.cb.onMetrics({
        phase: this.phase,
        elapsedSec: this.simElapsedSec,
        br: reading.br,
        steadiness,
        movement: reading.movement ?? 0,
        deepMinutes: Math.round(this.deepSleepTotalSec / 60),
        lightMinutes: Math.round(this.lightSleepTotalSec / 60),
        burstCount: this.burstCount,
        safetyPauses: this.safetyPauses,
        sunsetProgress: this.didSunsetStart ? Math.min(1, elapsedMin / Math.max(1, this.activeSunsetDurationMin)) : 0,
        sunriseProgress:
          this.didSunrise && this.sunriseElapsedSec !== null
            ? Math.min(1, (this.simElapsedSec - this.sunriseElapsedSec) / 60 / Math.max(1, this.settings.sunriseDurationMin))
            : 0,
        preHeatActive: this.didPreHeat && !this.didHeatAutoOff,
      });
    }
  }

  _transitionToAsleep(reason) {
    this.cancelOnsetRampTimer();
    this._setPhase(PHASES.ASLEEP_LIGHT, reason);
    if (!this.onsetAudioFaded) {
      this.onsetAudioFaded = true;
      this._roomAction('onset_audio_fade_off', { fadeSec: this.settings.onsetFadeOutSec });
    }
    if (this.settings.lightEnabled && this.settings.sunsetAutoOffOnSleep) {
      this._roomAction('light_off', { reason: 'Sleep confirmed' });
    }
    if (!this.didTvSleepOff && this.settings.rokuTvEnabled && this.settings.rokuTvAutoOffOnSleep) {
      this.didTvSleepOff = true;
      this._roomAction('tv_power_off', {
        ip: this.settings.rokuTvIp || '',
        usedNightMode: this.didTvNightMode,
      });
    }
    if (this.settings.acEnabled && this.settings.acCoolOnSleep && !this.didSleepAcCool) {
      this.didSleepAcCool = true;
      const acCmd = this.settings.acSeasonMode === 'winter_heat_hold' ? 'ac_winter_hold' : 'ac_sleep_cool';
      this._roomAction(acCmd, { displayOff: this.settings.acDisplayLightOff });
    }
    if (this.settings.bedPadEnabled && !this.didBedPadNight) {
      this.didBedPadNight = true;
      this._roomAction('bed_pad_night_level', { level: this.settings.bedPadDeepLevel });
    }
  }

  _maybeScheduleBurst(now, reading) {
    if (this.settings.burstMode === 'breath' && reading.hasWaveform && typeof reading.phase === 'number') {
      const br = reading.br || 12;
      const radPerSec = (br / 60) * Math.PI * 2;
      const leadRad = (this.settings.btLatencyMs / 1000) * radPerSec;
      const target = (Math.PI / 2 - leadRad + Math.PI * 2) % (Math.PI * 2);
      const diff = Math.abs(reading.phase - target);
      if (diff < 0.35 && this.lastBreathTriggerCycle !== this.breathCycles) {
        this.lastBreathTriggerCycle = this.breathCycles;
        this.burstCount++;
        if (this.cb.onBurstDue) this.cb.onBurstDue();
      }
      return;
    }

    // Ngo et al. (2015, J Neurosci PMC4412888) self-limiting 2-click slow-wave protocol:
    // 2 soft 50 ms bursts spaced ~1.075 s apart (~0.93 Hz) followed by a mandatory 2.5 s refractory rest.
    const pairGapMs = 1000 / Math.max(0.5, Math.min(1.2, this.settings.fixedRateHz || 0.93));
    const neededGapMs = this.pairPulseIndex === 1 ? pairGapMs : 2500;
    if (this.lastBurstTs === 0 || now - this.lastBurstTs >= neededGapMs) {
      this.lastBurstTs = now;
      this.pairPulseIndex = this.pairPulseIndex === 1 ? 0 : 1;
      this.burstCount++;
      if (this.cb.onBurstDue) this.cb.onBurstDue();
    }
  }

  _computeSteadiness(irregularFlag, reading = null) {
    if (irregularFlag) return 38;
    const movePen = Math.min(35, Math.round((reading?.movement ?? 0) * 1.4));
    let brScore = null;
    if (this.breathHistory.length >= 4) {
      const vals = this.breathHistory.map((x) => x.br);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (mean > 0) {
        const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
        const cv = Math.sqrt(variance) / mean;
        brScore = Math.max(15, Math.min(100, 100 - cv * 380));
      }
    }
    let hrScore = null;
    if (this._hrSteadinessBuf.length >= 3) {
      const hvals = this._hrSteadinessBuf.map((x) => x.hr);
      const hmean = hvals.reduce((a, b) => a + b, 0) / hvals.length;
      if (hmean > 0) {
        const hvar = hvals.reduce((a, b) => a + (b - hmean) ** 2, 0) / hvals.length;
        const hcv = Math.sqrt(hvar) / hmean;
        hrScore = Math.max(15, Math.min(100, 99 - hcv * 460));
      }
    }
    if (brScore !== null && hrScore !== null) {
      return Math.round(Math.max(10, Math.min(99, brScore * 0.5 + hrScore * 0.5 - movePen * 0.5)));
    }
    if (hrScore !== null) {
      return Math.round(Math.max(10, Math.min(99, hrScore - movePen * 0.6)));
    }
    if (brScore !== null) {
      return Math.round(Math.max(10, Math.min(99, brScore - movePen * 0.4)));
    }
    return Math.max(45, Math.min(98, 92 - movePen));
  }

  _setPhase(next, message) {
    const prev = this.phase;
    this.phase = next;
    this._logEvent(message);
    if (this.cb.onPhaseChange) this.cb.onPhaseChange(next, prev, message);
  }

  _roomAction(action, payload) {
    if (this.cb.onRoomAction) this.cb.onRoomAction(action, payload);
  }

  _logEvent(message) {
    const entry = { ts: new Date().toISOString(), simMin: Math.round(this.simElapsedSec / 60), phase: this.phase, message };
    this.events.unshift(entry);
    if (this.events.length > 60) this.events.pop();
    if (this.cb.onEvent) this.cb.onEvent(entry);
  }

  getSummary() {
    const totalSleepMin = Math.round((this.deepSleepTotalSec + this.lightSleepTotalSec) / 60);
    return {
      totalDurationMin: Math.round(this.simElapsedSec / 60),
      totalSleepMin,
      timeToFallAsleepMin: this.asleepAtElapsedSec !== null ? Math.round(this.asleepAtElapsedSec / 60) : null,
      deepSleepMin: Math.round(this.deepSleepTotalSec / 60),
      lightSleepMin: Math.round(this.lightSleepTotalSec / 60),
      burstCount: this.burstCount,
      safetyPauses: this.safetyPauses,
      coldRescues: this.coldRescueCount,
      overheatBlocks: this.overheatBlockCount,
      onsetSoundMode: this.settings?.onsetSoundMode || 'studio_hypnotic_master',
      fixedRateHz: Number(this.settings?.fixedRateHz || 0.93),
      heatSource: this.settings?.heatSource || 'fireplace_only',
      preHeatTriggered: this.didPreHeat,
      sunriseTriggered: this.didSunrise,
      simulated: !!this.simulatedMode,
    };
  }
}
