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
 *     1% ~630 nm red BY 10:30 PM + beatless 0.10 Hz (4s in / 6s out) calming audio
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
  ARMED_STANDBY: 'ARMED_STANDBY',
  FALLING_ASLEEP: 'FALLING_ASLEEP',
  ASLEEP_LIGHT: 'ASLEEP_LIGHT',
  DEEP_SLEEP: 'DEEP_SLEEP',
  REM_SLEEP: 'REM_SLEEP',
  PAUSED_STIR: 'PAUSED_STIR',
  WAKE_PREHEAT: 'WAKE_PREHEAT',
  SUNRISE_WAKE: 'SUNRISE_WAKE',
};

export const PHASE_META = {
  IDLE: { label: 'Ready for Bed', shortStage: 'Standby', badge: 'Standby', color: '#9d8df1', orb: 'idle' },
  ARMED_STANDBY: { label: 'Schedule Armed', shortStage: 'Armed', badge: 'Starts on Schedule', color: '#9d8df1', orb: 'idle' },
  FALLING_ASLEEP: { label: 'Settling Into Sleep', shortStage: 'Wind-Down', badge: '1% Red & Calm Audio', color: '#f29263', orb: 'sunset' },
  ASLEEP_LIGHT: { label: 'Asleep (Quiet Sleep)', shortStage: 'Quiet Sleep', badge: 'REM-Safe Whisper', color: '#6fa8dc', orb: 'light' },
  DEEP_SLEEP: { label: 'Deep Restorative Sleep', shortStage: 'Deep Sleep', badge: 'Deep Slow-Wave Lock', color: '#64c4b8', orb: 'deep' },
  REM_SLEEP: { label: 'Continuous REM Dream Sleep', shortStage: 'REM Protected', badge: 'Smooth REM Velvet Shield', color: '#b39ddb', orb: 'light' },
  PAUSED_STIR: { label: 'Light Stir (Shielded)', shortStage: 'Stir Shield', badge: 'Smooth Quiet Cushion', color: '#e9c46a', orb: 'light' },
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
    this.phase = PHASES.IDLE;
    this.simulatedMode = false;
    this.sessionWakeDayKey = null;
    this.sessionId = null;
    this.startedAtMs = null;
    this.simElapsedSec = 0;
    this.lastTickMs = null;

    // Strictly ephemeral in-RAM real-time triggers (NEVER saved or exported)
    this.hrBaseline = null;
    this.awakeHrBaseline = null;
    this._awakeHrSamples = [];
    this.awakeRmssdBaseline = null;
    this._awakeRmssdSamples = [];
    this.deepDropCalmSec = 0;
    this.lowestHr = null;
    this.rmssdBaseline = null;
    this.tonicHrAvg = null;
    this.tonicRmssdAvg = null;

    this.breathHistory = [];
    this._hrSteadinessBuf = [];
    this._hrWindow12 = [];
    this._hrWindow60 = [];
    this._hrWindow180 = [];
    this._epoch30Samples = [];
    this._epochs30 = [];
    this._lastEpochCloseSec = 0;
    this._lastPenalizedEpochT = -1;
    this.unbrokenQuietSec = 0;
    this.sleepConfidencePct = 0;
    this.biometricSleepVerified = false;
    this.didNoArmbandLampCourtesyOff = false;
    this.didAcQuietArm = false;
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
    this.arousalRefractorySec = 0;
    this.remEntrySec = 0;
    this.remExitCalmSec = 0;
    this.nightmareSurgeSec = 0;
    this.nightmareSootheActive = false;
    this.nightmareCalmSec = 0;
    this.currentBioAudioStage = 'onset';
    this.deepSleepTotalSec = 0;
    this.remSleepTotalSec = 0;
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
    this.didWinddownAudioStart = false;
    this.didBedtimeLock = false;
    this.manualLightOverride = false;
    this._lastRedHoldAssertMs = 0;
    this.bedtimeReachedAtMs = null;
    this.scheduledWinddownAtMs = null;
    this.scheduledBedAtMs = null;
    this.scheduledWakeAtMs = null;
    this.preHeatAtMs = null;
    this.didWakeTimeReached = false;
    this.didMorningBoost = false;
    this.didRevertSleepVolume = false;
    this.preBoostSpeakerVolumePct = null;
    this.didSunriseBandOffStop = false;
    this.bandRemovedDuringSunrise = false;
    this.didWakeAudioAutoStop = false;
    this.skipAcLedTap = false;
    this.forceImmediateWinddown = false;
    this.hasCatPlug = false;
    this.sensorContactLostSec = 0;
    this.activeSunsetDurationMin = 150;
    this.didSunsetHoldLog = false;
    this.didSleepAcCool = false;
    this.didBedPadNight = false;
    this.didColdGuard = false;
    this.coldRescueCount = 0;
    this.overheatBlockCount = 0;
    this.lastColdRescueSec = -9999;
    this.coldRescueOffAtSec = null;
    this.coldRescueOffAtMs = null;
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
    this.calmRescueStartedAtMs = null;
    this.lastCalmRescueEndedSec = -9999;
    this.nightWakeAssistActive = false;
    this.wasoAwakeSec = 0;
    this.wasoCalmBackSec = 0;
    this.wasoStartedSec = -9999;
    this.wasoStartedAtMs = null;
    this.lastWasoEndedSec = -9999;
    this.nightWakeAssistCount = 0;
    this.didCatPadOn = false;
    this.didCatPadOff = false;
    this.didTvNightMode = false;
    this.didTvSleepOff = false;
    this._hadWakeStirSinceTvOff = false;
    this._reSleepCalmSec = 0;
    this._lastTvReoffSec = -9999;
    this.didTvMorningRestore = false;
    this.didPandoraScheduled = false;
    this.didPandoraMorning = false;
    this.pandoraDueAtSec = null;
    this.morningBandRemovedSec = 0;
    this.morningMovingSec = 0;
    this.didAcBoostOff = false;
    this.didSunrise = false;
    this.didSunrisePeakHold = false;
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

  _computeScheduleAnchors(pos, nowMs = Date.now()) {
    if (!pos) return null;
    const nightSpanMin = ((pos.wakeMin - pos.bedMin) % 1440 + 1440) % 1440;
    const sunsetDur = Math.max(15, Number(pos.sunsetDur || 150));
    let bedAtMs;
    let wakeAtMs;
    if (pos.stage === 'sunrise') {
      const minsLeft = pos.minsUntilWakeForward !== undefined
        ? pos.minsUntilWakeForward
        : (((pos.wakeMin - pos.nowMin) % 1440 + 1440) % 1440);
      wakeAtMs = nowMs + minsLeft * 60000;
      bedAtMs = wakeAtMs - nightSpanMin * 60000;
    } else if (pos.stage === 'post_bedtime') {
      const minsSinceBed = pos.minsSinceBedtimeExact !== undefined
        ? pos.minsSinceBedtimeExact
        : (((pos.nowMin - pos.bedMin) % 1440 + 1440) % 1440);
      bedAtMs = nowMs - minsSinceBed * 60000;
      wakeAtMs = bedAtMs + nightSpanMin * 60000;
    } else {
      const minsToBed = pos.minsUntilBedExact !== undefined
        ? pos.minsUntilBedExact
        : (((pos.bedMin - pos.nowMin) % 1440 + 1440) % 1440);
      bedAtMs = nowMs + minsToBed * 60000;
      wakeAtMs = bedAtMs + nightSpanMin * 60000;
    }
    const winddownAtMs = bedAtMs - sunsetDur * 60000;
    return { winddownAtMs, bedAtMs, wakeAtMs };
  }

  _isPastWakeTime(nowDate = new Date()) {
    const elapsedMin = this.simElapsedSec / 60;
    const wakeUpMin = this.targetNightHours * 60;
    if (this.simulatedMode) {
      return elapsedMin >= wakeUpMin;
    }
    if (this.phase === PHASES.ARMED_STANDBY) return false;
    if (this.didWakeTimeReached) return true;
    if (typeof this.scheduledWakeAtMs === 'number') {
      return nowDate.getTime() >= this.scheduledWakeAtMs;
    }
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const wakeMin = this.getEffectiveWakeMinutes(this.settings, nowDate);
    let minsUntilWake = wakeMin - nowMin;
    if (minsUntilWake > 720) minsUntilWake -= 1440;
    if (minsUntilWake < -720) minsUntilWake += 1440;
    return minsUntilWake <= 0 && minsUntilWake >= -240;
  }

  _armAcLedOnce() {
    if (!this.simulatedMode && this.settings.acEnabled && this.settings.acDisplayLightOff && !this.skipAcLedTap && !this.didAcQuietArm) {
      this.didAcQuietArm = true;
      this._roomAction('ac_quiet_arm', { displayOff: true, force: false });
      this._logEvent('Verified Carrier AC front LED numbers and beeps are off for the night.');
    }
  }

  _enterWinddownStage(pos, fromArmed = false) {
    const scheduledVol = this.onsetRampManualOverride
      ? Math.max(1, Math.min(100, Number(this.currentOnsetVolPct ?? this.settings.onsetVolumePct ?? 24)))
      : Math.max(1, Math.min(100, Number(pos.initialVolPct ?? this.settings.onsetVolumePct ?? 24)));
    this.currentOnsetVolPct = scheduledVol;
    this.didSunsetStart = true;
    this.activeSunsetDurationMin = Math.max(2, Math.round(pos.minsUntilBed || pos.sunsetDur || 150));
    const lifxDur = this.forceImmediateWinddown && !fromArmed ? this.activeSunsetDurationMin : pos.sunsetDur;
    const pctDone = Math.round((pos.progress || 0) * 100);
    const msg = fromArmed
      ? `Scheduled evening wind-down reached (${this._formatClock(pos.winddownStartMin)}): starting ${pos.sunsetDur}-min sunset fade to 1% dark red by ${this._formatClock(pos.bedMin)} and slow relaxation audio swell (${scheduledVol}% rising gently to ${pos.bedtimeVol}%).`
      : `Picked up schedule at ${this._formatClock(Math.round(pos.nowMin))} (${pctDone}% through wind-down, ${pos.minsUntilBed} min to ${this._formatClock(pos.bedMin)} bedtime): matching sunset dimness and relaxation audio at ${scheduledVol}% (swelling gently to ${pos.bedtimeVol}% by bedtime).`;
    this._setPhase(PHASES.FALLING_ASLEEP, msg);

    if (!this.didWinddownAudioStart && this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
      this.didWinddownAudioStart = true;
      this._roomAction('winddown_audio_start', { volumePct: scheduledVol });
    } else if (this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
      this._roomAction('onset_volume_set', { volumePct: scheduledVol, auto: true });
    }
    if (this.settings.lightEnabled) {
      this._roomAction('sunset_start', {
        durationMin: lifxDur,
        startWarmthK: this.settings.sunsetStartWarmthK || 2600,
        endZeroBlueRed: this.settings.sunsetEndZeroBlueRed !== false,
        startBriPct: this.settings.sunsetStartBriPct || 45,
        initialProgress: pos.progress || 0,
      });
    }
    this._armAcLedOnce();
  }

  _enterPostBedtimeStage(pos, fromEarlierStage = false) {
    const bedtimeVol = Math.max(1, Math.min(100, Number(this.settings.onsetVolumePct ?? 24)));
    this.onsetStartCeilingPct = this.onsetRampManualOverride
      ? Math.max(1, Math.min(100, Number(this.currentOnsetVolPct ?? bedtimeVol)))
      : bedtimeVol;
    if (!this.onsetRampManualOverride) {
      this.currentOnsetVolPct = bedtimeVol;
    }
    this.didSunsetStart = true;
    this.didSunsetHoldLog = true;
    this.didBedtimeLock = true;
    this.activeSunsetDurationMin = 1;
    if (!this.bedtimeReachedAtMs) this.bedtimeReachedAtMs = Date.now();

    const msg = fromEarlierStage
      ? `${this._formatClock(pos.bedMin)} bedtime reached: holding bedside light at barely-visible 1% dark sleep red, silencing room alerts, and gently softening audio down from ${this.currentOnsetVolPct}% as you drift off.`
      : `Picked up schedule past bedtime (${this._formatClock(Math.round(pos.nowMin))}): setting bedside light straight to 1% dark sleep red and starting sleep audio (${this.currentOnsetVolPct}% gently softening as you fall asleep).`;
    if (!this.asleepConfirmed) {
      this._setPhase(PHASES.FALLING_ASLEEP, msg);
    }

    if (!this.asleepConfirmed && !this.didWinddownAudioStart && this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
      this.didWinddownAudioStart = true;
      this._roomAction('winddown_audio_start', { volumePct: this.currentOnsetVolPct ?? bedtimeVol });
    }
    if (!this.simulatedMode && this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off' && !this.asleepConfirmed) {
      this._roomAction('onset_volume_set', { volumePct: this.currentOnsetVolPct ?? bedtimeVol, auto: true });
      if (!this.onsetRampManualOverride) {
        this._startOnsetVolumeRamp();
      }
    }
    if (this.settings.lightEnabled && !this.asleepConfirmed && !this.manualLightOverride) {
      this._roomAction('light_barely_visible_red', { pct: 1 });
    }
    if (!this.asleepConfirmed && this.settings.bedPadEnabled && this.settings.bedPadPreCoolEnabled) {
      this._roomAction('bed_pad_precool', { level: 'high' });
    }
    if (this.settings.catPadEnabled && this.settings.catPadAutoOnAtBedtime && !this.didCatPadOn && (this.hasCatPlug || this.settings.catPadPlugIp)) {
      this.didCatPadOn = true;
      this._roomAction('cat_pad_on', { plugIp: this.settings.catPadPlugIp || '' });
      this._logEvent("Turned on your cat's heated pad in his room so he stays cozy all night.");
    }
    this._armAcLedOnce();
    if (!this.asleepConfirmed && !this.simulatedMode && this.settings.rokuTvEnabled && this.settings.rokuTvNightModeAtBedtime && !this.didTvNightMode) {
      this.didTvNightMode = true;
      this._roomAction('tv_night_mode_on', {
        ip: this.settings.rokuTvIp || '',
        macro:
          this.settings.rokuTvNightMacro ||
          'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Down,Select,Wait1,Down,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Select,Wait1,Down,Select,Wait1,Info',
        delayMs: this.settings.rokuTvStepDelayMs || 650,
      });
    }
    if (!this.simulatedMode) {
      this._roomAction('bedtime_quiet_lock', {});
    }
  }

  _effectiveHeatOffAfterWakeMin(nowDate = new Date()) {
    const baseAfter = Math.max(10, Number(this.settings?.heatAutoOffAfterWakeMin ?? 60));
    if (this.settings?.masterAllOffEnabled !== false) {
      const ctx = this._resolveWakeDayContext(this.settings, nowDate);
      const dayKey =
        this.running && !this.simulatedMode && this.sessionWakeDayKey
          ? this.sessionWakeDayKey
          : ctx.dayKey;
      const effSched = this.getDayScheduleForKey(dayKey, this.settings, { applyOverride: true, nowDate });
      const wakeMin = effSched.wakeMin;
      const mMatch = String(this.settings?.masterAllOffTime || '07:20').match(/^(\d{1,2}):(\d{2})$/);
      if (mMatch) {
        let masterMin = parseInt(mMatch[1], 10) * 60 + parseInt(mMatch[2], 10);
        if (masterMin >= 180 && masterMin < 720) {
          const baseW = String(this.settings?.wakeWindowStart || '06:20').match(/^(\d{1,2}):(\d{2})$/);
          if (baseW) {
            let shift = wakeMin - (parseInt(baseW[1], 10) * 60 + parseInt(baseW[2], 10));
            if (shift > 720) shift -= 1440;
            if (shift < -720) shift += 1440;
            if (shift !== 0) masterMin = ((masterMin + shift) % 1440 + 1440) % 1440;
          }
        }
        const delta = (masterMin - wakeMin + 1440) % 1440;
        if (delta >= 15 && delta <= 180) {
          return Math.max(baseAfter, delta);
        }
      }
    }
    return baseAfter;
  }

  _wakeSoundLeadMin() {
    return Math.max(0.5, Math.min(20, Number(this.settings?.wakeSoundLeadMin ?? 2)));
  }

  _startWakeSound(logMsg) {
    if (this.didWakeChime || this.didSunriseBandOffStop) return;
    this.didWakeChime = true;
    if (!this.didMorningBoost) {
      this.didMorningBoost = true;
      this.preBoostSpeakerVolumePct = Number(this.settings.pcSpeakerVolumePct ?? 55);
      this._roomAction('morning_volume_boost', { deltaPct: this.settings.morningVolumeBoostPct ?? 20, rampDurationMin: 0 });
    }
    if (this.settings.dawnChorusEnabled !== false) {
      const targetDawnVol = this.settings.dawnChorusMaxVolPct ?? 68;
      this._roomAction('dawn_chorus_start', {
        durationMin: 0,
        instant: true,
        startVolPct: targetDawnVol,
        maxVolPct: targetDawnVol,
      });
    }
    if (this.settings.wakeChimeEnabled) {
      this._roomAction('wake_chime', {
        volumePct: this.settings.wakeChimeVolumePct,
        fadeInSec: 0.35,
        durationSec: 1320,
      });
    }
    this._logEvent(logMsg);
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
      const nowMs = now.getTime();
      const pos = this.computeSchedulePosition(this.settings, now);
      if (typeof this.scheduledWakeAtMs !== 'number') {
        const anchors = this._computeScheduleAnchors(pos, nowMs);
        if (anchors) {
          this.scheduledWinddownAtMs = anchors.winddownAtMs;
          this.scheduledBedAtMs = anchors.bedAtMs;
          this.scheduledWakeAtMs = anchors.wakeAtMs;
        }
      }

      // 0. If user armed early at 5:30 PM / 1:30 PM, stay 100% quiet until scheduled wind-down or bedtime arrives!
      if (this.phase === PHASES.ARMED_STANDBY) {
        if (typeof this.scheduledBedAtMs === 'number' && nowMs >= this.scheduledBedAtMs && !this.didBedtimeLock && !this.didSunrise) {
          this._enterPostBedtimeStage(pos, true);
        } else if (typeof this.scheduledWinddownAtMs === 'number' && nowMs >= this.scheduledWinddownAtMs && !this.didSunsetStart && !this.didSunrise) {
          this._enterWinddownStage(pos, true);
        }
        return;
      }

      const sunriseDur = Math.max(10, Number(this.settings.sunriseDurationMin || 15));
      const heatLeadMin = Math.max(3, Number(this.settings.heatLeadTimeMin || 20));
      const heatOffAfterMin = this._effectiveHeatOffAfterWakeMin(now);
      const dsLeadMin = Math.max(3, Number(this.settings.downstairsHeatLeadTimeMin ?? 10));
      const dsOffAfterMin = Math.max(5, Number(this.settings.downstairsHeatAutoOffAfterWakeMin ?? 20));
      const bedPadOffBeforeMin = Math.max(5, Number(this.settings.bedPadAutoOffBeforeWakeMin ?? 20));
      const acBoostShutoffMin = Math.max(3, Number(this.settings.heatAcBoostShutoffMin ?? 10));
      const minsUntilWake = (this.scheduledWakeAtMs - nowMs) / 60000;

      if (!this.didSunsetStart && pos.stage === 'winddown' && !this.didSunrise) {
        this._enterWinddownStage(pos, true);
      } else if (
        this.didSunsetStart &&
        !this.didBedtimeLock &&
        !this.asleepConfirmed &&
        pos.stage === 'winddown' &&
        !this.onsetRampManualOverride &&
        !this.onsetDbCeilingHold &&
        this.settings.onsetSoundMode &&
        this.settings.onsetSoundMode !== 'off'
      ) {
        // Smooth evening relaxation audio volume swell upward toward bedtime sleep volume while light dims down
        const targetSwellVol = pos.initialVolPct;
        if (typeof targetSwellVol === 'number' && targetSwellVol !== this.currentOnsetVolPct) {
          this.currentOnsetVolPct = targetSwellVol;
          this._roomAction('onset_volume_set', { volumePct: targetSwellVol, auto: true });
        }
      }
      if (
        !this.didBedtimeLock &&
        !this.didSunrise &&
        (pos.stage === 'post_bedtime' ||
          (pos.stage === 'winddown' && typeof pos.minsUntilBedExact === 'number' && pos.minsUntilBedExact <= 1.5))
      ) {
        this._enterPostBedtimeStage(pos, true);
      }
      if (
        !this.asleepConfirmed &&
        !this.biometricSleepVerified &&
        this.hrBaseline === null &&
        !this.didNoArmbandLampCourtesyOff &&
        this.bedtimeReachedAtMs &&
        nowMs - this.bedtimeReachedAtMs >= Math.max(90, Number(this.settings.onsetFallbackTimerMin || 35) * 2.5) * 60000
      ) {
        this.didNoArmbandLampCourtesyOff = true;
        if (this.settings.lightEnabled && this.settings.sunsetAutoOffOnSleep) {
          this._roomAction('light_off', { reason: 'No-armband late-night lamp courtesy off' });
          this._logEvent('90+ minutes past bedtime with no armband connected: dimmed 1% red lamp off quietly (Roku TV untouched).');
        }
      }
      if (
        this.running &&
        !this.asleepConfirmed &&
        !this.didSunrise &&
        !this.manualLightOverride &&
        !this.didNoArmbandLampCourtesyOff &&
        this.settings.lightEnabled &&
        (pos.stage === 'post_bedtime' || this.didBedtimeLock) &&
        nowMs - (this._lastRedHoldAssertMs || 0) >= 15000
      ) {
        this._lastRedHoldAssertMs = nowMs;
        this._roomAction('light_barely_visible_red', { pct: 1 });
      }

      // Wall-clock 4-minute Cold Rescue shutoff & 5-minute Calm Rescue auto-clear (guaranteed even if BLE stream pauses)
      if (this.coldRescueOffAtMs !== null && nowMs >= this.coldRescueOffAtMs && !this.didPreHeat) {
        this.coldRescueOffAtMs = null;
        this.coldRescueOffAtSec = null;
        this._roomAction('cold_rescue_heat_off', { reason: '4-minute Cool Ceiling micro-pulse complete' });
        this._logEvent('4-minute Cold Rescue micro-pulse finished: turned heat back off so your bed never warms up.');
      }
      if (this.calmRescueActive && this.calmRescueStartedAtMs !== null && nowMs - this.calmRescueStartedAtMs >= 300000) {
        this.calmRescueActive = false;
        this.calmRescueStartedAtMs = null;
        this.lastCalmRescueEndedSec = this.simElapsedSec;
        this._roomAction('calm_rescue_stop', { fadeSec: 20 });
      }
      if (this.nightWakeAssistActive && this.wasoStartedAtMs !== null && nowMs - this.wasoStartedAtMs >= 35 * 60000) {
        this.nightWakeAssistActive = false;
        this.wasoStartedAtMs = null;
        this.lastWasoEndedSec = this.simElapsedSec;
        const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
        this._roomAction('night_wake_assist_end', { floorRatio, allNight: this._isAllNightAudioMode() });
      }

      // Pre-wake water bed pad shutoff so mattress warms naturally
      if (this.settings.bedPadEnabled && !this.didBedPadWakeOff && minsUntilWake <= bedPadOffBeforeMin && minsUntilWake >= -15) {
        this.didBedPadWakeOff = true;
        this._roomAction('bed_pad_off', { reason: 'Pre-wake bed warming' });
        this._logEvent('Bed cooling pad turned off early so your mattress warms naturally before wake-up.');
      }

      // Wall-clock bedroom pre-heat trigger (never misses even if screen-off browser timers throttle overnight)
      if (this.settings.heatEnabled && !this.didPreHeat && minsUntilWake <= heatLeadMin && minsUntilWake >= -5) {
        this.didPreHeat = true;
        this.coldRescueOffAtSec = null;
        this.coldRescueOffAtMs = null;
        this.preHeatElapsedSec = this.simElapsedSec;
        this.preHeatAtMs = nowMs;
        if (this.settings.acEnabled && this.settings.heatSource !== 'both_boost' && this.settings.heatSource !== 'ac_heat_only') {
          this._roomAction('ac_off', { reason: 'Switching to pre-wake heat' });
        }
        this._roomAction('preheat_start', {
          source: this.settings.heatSource,
          leadTimeMin: heatLeadMin,
          autoOffMin: Math.min(90, heatLeadMin + heatOffAfterMin + 5),
        });
        if (this.phase !== PHASES.SUNRISE_WAKE) {
          const srcName =
            this.settings.heatSource === 'both_boost'
              ? 'Fireplace + Wall AC Heat Boost'
              : this.settings.heatSource === 'ac_heat_only'
                ? 'Wall AC Heat'
                : 'Fireplace Heat';
          this._setPhase(
            PHASES.WAKE_PREHEAT,
            `Pre-heating bedroom (${heatLeadMin} min early) via ${srcName} so your room is warm by wake-up.`
          );
        }
      }

      if (
        this.didPreHeat &&
        !this.didAcBoostOff &&
        this.settings.heatSource === 'both_boost' &&
        this.preHeatAtMs &&
        (nowMs - this.preHeatAtMs) / 60000 >= acBoostShutoffMin
      ) {
        this.didAcBoostOff = true;
        this._roomAction('ac_heat_boost_off', {});
        this._logEvent('Wall AC heat boost finished: letting fireplace hold steady morning warmth.');
      }

      // Wall-clock downstairs pre-heat trigger
      if (this.settings.downstairsHeatEnabled && !this.didDownstairsHeat && minsUntilWake <= dsLeadMin && minsUntilWake >= -5) {
        this.didDownstairsHeat = true;
        this._roomAction('downstairs_heat_on', { leadTimeMin: dsLeadMin });
        this._logEvent(`Pre-heating downstairs (${dsLeadMin} min early) so it is warm when you grab coffee.`);
      }

      if (!this.didSunrise && minsUntilWake <= sunriseDur && minsUntilWake >= -15) {
        const remMin = Math.max(2, Math.round(minsUntilWake > 0 ? minsUntilWake : 2));
        const rampMin = Math.max(2, remMin > 3 ? remMin - 1 : remMin);
        const maxPct = Math.min(100, this.settings.sunriseMaxPct || 100);
        this.didSunrise = true;
        this.asleepConfirmed = true;
        this.sunriseElapsedSec = this.simElapsedSec;
        this.cancelOnsetRampTimer();
        this._setPhase(
          PHASES.SUNRISE_WAKE,
          `Starting ultra-slow ${sunriseDur}-min natural dawn sunrise (1% twilight purple-orange ramping smoothly to ${maxPct}% 5000K morning sun by wake time).`
        );
        if (this.calmRescueActive) {
          this.calmRescueActive = false;
          this._roomAction('calm_rescue_stop', { fadeSec: 4 });
        }
        if (this.nightWakeAssistActive) {
          this.nightWakeAssistActive = false;
          this.wasoStartedAtMs = null;
        }
        this._roomAction('onset_audio_fade_off', { fadeSec: 18 });
        if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
          this._roomAction('sunrise_start', {
            durationMin: rampMin,
            startPct: this.settings.sunriseStartPct || 1,
            maxPct,
            endWarmthK: this.settings.sunriseEndWarmthK || 5000,
          });
        }
        // Wake sounds (melody + birds) wait until wakeSoundLeadMin before wake time (default 2 min -> 6:18)
      }

      if (minsUntilWake <= 0 && minsUntilWake >= -240) {
        this.didWakeTimeReached = true;
        if (
          this.didSunrise &&
          !this.didSunrisePeakHold &&
          !this.manualLightOverride &&
          this.settings.lightEnabled &&
          this.settings.sunriseEnabled !== false
        ) {
          this.didSunrisePeakHold = true;
          const peakPct = Math.min(100, this.settings.sunriseMaxPct || 100);
          this._roomAction('light_set', {
            brightnessPct: peakPct,
            warmthPct: 82,
            durationMs: 1200,
            target: 'both',
          });
          this._logEvent(`Wake time reached: locked bedside sunrise light cleanly to full ${peakPct}% crisp morning daylight.`);
        }
        if (this.bandRemovedDuringSunrise) {
          this.bandRemovedDuringSunrise = false;
          this.didRevertSleepVolume = true;
          this._roomAction('revert_sleep_volume', { reason: 'Wake time reached after sunrise armband removal' });
          this._triggerMorningTvRestore('Wake time reached after sunrise armband removal');
          if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
            this._scheduleMorningPandora('Wake time reached after sunrise armband removal');
          }
        }
      }

      if (
        !this.didWakeChime &&
        !this.didSunriseBandOffStop &&
        (this.settings.wakeChimeEnabled || this.settings.dawnChorusEnabled !== false) &&
        minsUntilWake <= this._wakeSoundLeadMin() &&
        minsUntilWake >= -20
      ) {
        this._startWakeSound('Wake audio went live at full wake volume (2 min before wake): 105 BPM C-Major melody and morning birdsong.');
      }

      // Safety shutoff for morning dawn/wake audio + volume boost revert if armband wasn't worn
      if (!this.didWakeAudioAutoStop && this.didSunrise && minsUntilWake <= -20 && minsUntilWake >= -180) {
        this.didWakeAudioAutoStop = true;
        this.didRevertSleepVolume = true;
        this._roomAction('stop_sleep_audio', { reason: 'Post-wake safety shutoff' });
        this._roomAction('revert_sleep_volume', { reason: 'Post-wake safety shutoff' });
      }

      // Wall-clock post-wake auto-shutoffs (guaranteed even if biometric stream paused)
      if (this.didPreHeat && !this.didHeatAutoOff && this.settings.heatEnabled && minsUntilWake <= -heatOffAfterMin && minsUntilWake >= -180) {
        this.didHeatAutoOff = true;
        this._roomAction('preheat_off', { source: this.settings.heatSource });
        this._logEvent('Post-wake auto shutoff: turned off morning room heating.');
      }
      if (!this.didCatPadOff && this.settings.catPadEnabled && this.settings.catPadAutoOffAtWake && (this.hasCatPlug || this.settings.catPadPlugIp) && minsUntilWake <= -15 && minsUntilWake >= -180) {
        this.didCatPadOff = true;
        this._roomAction('cat_pad_off', { plugIp: this.settings.catPadPlugIp || '' });
        this._logEvent("Morning auto shutoff: turned off your cat's heated pad.");
      }
      if (this.didDownstairsHeat && !this.didDownstairsHeatOff && this.settings.downstairsHeatEnabled && minsUntilWake <= -dsOffAfterMin && minsUntilWake >= -180) {
        this.didDownstairsHeatOff = true;
        this._roomAction('downstairs_heat_off', {});
        this._logEvent('Morning auto shutoff: turned off downstairs heat.');
      }

      // Automatic post-morning session completion so the app resets cleanly for the next night even if Stop was never tapped
      const autoFinishAfterMin = Math.max(heatOffAfterMin + 20, dsOffAfterMin + 20, 110);
      if (minsUntilWake <= -autoFinishAfterMin) {
        if (this.cb && typeof this.cb.onAutoStop === 'function') {
          this.cb.onAutoStop();
        } else {
          this.stop(true);
        }
      }
    }, 10000);
  }

  setManualOnsetVolumeOverride(newPct = null) {
    if (typeof newPct === 'number' && !Number.isNaN(newPct)) {
      const clamped = Math.max(1, Math.min(100, Math.round(newPct)));
      this.onsetRampManualOverride = true;
      this.onsetStartCeilingPct = clamped;
      this.currentOnsetVolPct = clamped;
      this.cancelOnsetRampTimer();
    }
  }

  setDbCeilingHold(held) {
    this.onsetDbCeilingHold = !!held;
  }

  setManualLightOverride(v = true) {
    this.manualLightOverride = !!v;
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

  _formatLocalDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  _getValidOverrideForDate(settings, dateStr) {
    const ov = settings?.tonightWakeOverride;
    if (!ov || typeof ov !== 'object') return null;
    if (ov.forDate !== dateStr) return null;
    if (!/^\d{1,2}:\d{2}$/.test(String(ov.wakeTime || ''))) return null;
    return String(ov.wakeTime);
  }

  _resolveWakeDayContext(settings = this.settings, nowDate = new Date()) {
    const keyOrder = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const d = nowDate.getDay(); // 0=Sun .. 6=Sat
    const hr = nowDate.getHours();
    const nowMin = hr * 60 + nowDate.getMinutes();
    const todayKey = keyOrder[d];
    const todayDateStr = this._formatLocalDateStr(nowDate);
    const todayOv = this._getValidOverrideForDate(settings, todayDateStr);
    const ws = settings?.weeklySchedule;
    let todayWakeMin = 380;
    if (todayOv) {
      todayWakeMin = this._parseClockMinutes(todayOv, '06:20');
    } else if (ws && ws[todayKey]?.wakeTime) {
      todayWakeMin = this._parseClockMinutes(ws[todayKey].wakeTime, d === 0 || d === 6 ? '09:30' : '06:20');
    } else {
      const isWknd = (d === 0 || d === 6) && settings?.weekendSleepInEnabled !== false;
      todayWakeMin = this._parseClockMinutes(isWknd ? (settings?.weekendWakeStart || '09:30') : (settings?.wakeWindowStart || '06:20'), '06:20');
    }
    // Stay on today's sleep/wake cycle until 45 min after today's effective wake (supports late sleep-ins like 10:59 AM or noon cleanly!)
    const useUpcomingNight = nowMin >= todayWakeMin + 45;
    const wakeIdx = useUpcomingNight ? (d + 1) % 7 : d;
    const wakeDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + (useUpcomingNight ? 1 : 0));
    const wakeDateStr = this._formatLocalDateStr(wakeDate);
    return { dayKey: keyOrder[wakeIdx], useUpcomingNight, wakeDateStr };
  }

  getActiveWakeDayKey(settings = this.settings, nowDate = new Date()) {
    return this._resolveWakeDayContext(settings, nowDate).dayKey;
  }

  getActiveWakeDateStr(settings = this.settings, nowDate = new Date()) {
    return this._resolveWakeDayContext(settings, nowDate).wakeDateStr;
  }

  getUpcomingWakeDayIndex(nowDate = new Date()) {
    const keyOrder = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const k = this.getActiveWakeDayKey(this.settings, nowDate);
    return Math.max(0, keyOrder.indexOf(k));
  }

  isUpcomingWakeWeekend(settings = this.settings, nowDate = new Date()) {
    const k = this.getActiveWakeDayKey(settings, nowDate);
    return k === 'sat' || k === 'sun';
  }

  getDayScheduleForKey(dayKey, settings = this.settings, opts = {}) {
    const s = settings || {};
    const isWknd = dayKey === 'sat' || dayKey === 'sun';
    const fallbackBed = s.bedtime || '22:30';
    const fallbackWake = isWknd && s.weekendSleepInEnabled !== false
      ? (s.weekendWakeStart || '09:30')
      : (s.wakeWindowStart || '06:20');
    const row = s.weeklySchedule && s.weeklySchedule[dayKey];
    const bedStr = row?.bedtime || fallbackBed;
    const scheduledWakeStr = row?.wakeTime || fallbackWake;
    let wakeStr = scheduledWakeStr;
    let isOverride = false;
    let wakeDateStr = null;
    if (opts && opts.applyOverride) {
      const ctx = this._resolveWakeDayContext(s, opts.nowDate || new Date());
      wakeDateStr = ctx.wakeDateStr;
      if (ctx.dayKey === dayKey) {
        const ovWake = this._getValidOverrideForDate(s, ctx.wakeDateStr);
        if (ovWake) {
          wakeStr = ovWake;
          isOverride = true;
        }
      }
    }
    return {
      dayKey,
      bedtime: bedStr,
      wakeTime: wakeStr,
      scheduledWakeTime: scheduledWakeStr,
      isOverride,
      wakeDateStr,
      bedMin: this._parseClockMinutes(bedStr, '22:30'),
      wakeMin: this._parseClockMinutes(wakeStr, '06:20'),
    };
  }

  getEffectiveBedtimeMinutes(settings = this.settings, nowDate = new Date()) {
    const k = this.getActiveWakeDayKey(settings, nowDate);
    return this.getDayScheduleForKey(k, settings, { applyOverride: true, nowDate }).bedMin;
  }

  getWeekendShiftMinutes(settings = this.settings, nowDate = new Date()) {
    const baseWake = this._parseClockMinutes(settings?.wakeWindowStart, '06:20');
    const effWake = this.getEffectiveWakeMinutes(settings, nowDate);
    let diff = effWake - baseWake;
    if (diff > 720) diff -= 1440;
    if (diff < -720) diff += 1440;
    return diff;
  }

  getEffectiveWakeMinutes(settings = this.settings, nowDate = new Date()) {
    const k = this.getActiveWakeDayKey(settings, nowDate);
    return this.getDayScheduleForKey(k, settings, { applyOverride: true, nowDate }).wakeMin;
  }

  computeSchedulePosition(settings = this.settings, nowDate = new Date()) {
    const s = settings || {};
    const { dayKey: activeDayKey, useUpcomingNight, wakeDateStr } = this._resolveWakeDayContext(s, nowDate);
    const daySched = this.getDayScheduleForKey(activeDayKey, s, { applyOverride: true, nowDate });
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const bedMin = daySched.bedMin;
    const sunsetDur = Math.max(15, Number(s.sunsetDurationMin) || 150);
    const winddownStartMin = (bedMin - sunsetDur + 1440) % 1440;
    const wakeMin = daySched.wakeMin;
    const sunriseDur = Math.max(10, Number(s.sunriseDurationMin) || 20);
    const bedtimeVol = Math.max(1, Math.min(100, Number(s.onsetVolumePct ?? 24)));
    const winddownFloorVol = Math.max(1, Math.min(bedtimeVol, Math.round(bedtimeVol * 0.42)));

    const minsUntilWakeForward = ((wakeMin - nowMin) % 1440 + 1440) % 1440;
    const minsSinceBedtime = ((nowMin - bedMin) % 1440 + 1440) % 1440;
    const nightSpanMin = ((wakeMin - bedMin) % 1440 + 1440) % 1440;
    const minsUntilBedForward = ((bedMin - nowMin) % 1440 + 1440) % 1440;

    // Only enter morning sunrise for LAST NIGHT's cycle (!useUpcomingNight), never tomorrow morning's sunrise on Friday morning!
    if (!useUpcomingNight && minsUntilWakeForward > 0 && minsUntilWakeForward <= sunriseDur) {
      const sunriseProgress = Math.min(0.98, Math.max(0, (sunriseDur - minsUntilWakeForward) / sunriseDur));
      return {
        stage: 'sunrise',
        activeDayKey,
        nowMin,
        bedMin,
        winddownStartMin,
        wakeMin,
        minsUntilWakeForward,
        sunriseProgress,
        remainingSunriseMin: Math.max(1, Math.round(minsUntilWakeForward)),
        progress: 1,
        minsUntilBed: 0,
        sunsetDur,
        startVol: winddownFloorVol,
        bedtimeVol,
        peakVol: bedtimeVol,
        initialVolPct: 0,
      };
    }

    // When looking ahead to tonight (useUpcomingNight), we are only past bedtime once tonight's evening bedtime has actually arrived
    const inTonightPostBedtime = !useUpcomingNight
      ? minsSinceBedtime < nightSpanMin
      : bedMin >= 720 && nowMin >= bedMin && minsSinceBedtime < nightSpanMin;

    if (inTonightPostBedtime) {
      return {
        stage: 'post_bedtime',
        activeDayKey,
        nowMin,
        bedMin,
        winddownStartMin,
        wakeMin,
        minsSinceBedtimeExact: minsSinceBedtime,
        minsSinceBedtime: Math.round(minsSinceBedtime),
        progress: 1,
        minsUntilBed: 0,
        sunsetDur,
        startVol: winddownFloorVol,
        bedtimeVol,
        peakVol: bedtimeVol,
        initialVolPct: bedtimeVol,
      };
    }

    if (minsUntilBedForward > 0 && minsUntilBedForward <= sunsetDur) {
      const progress = Math.min(0.98, Math.max(0, (sunsetDur - minsUntilBedForward) / sunsetDur));
      const swellVol = Math.round(winddownFloorVol + progress * (bedtimeVol - winddownFloorVol));
      return {
        stage: 'winddown',
        activeDayKey,
        nowMin,
        bedMin,
        winddownStartMin,
        wakeMin,
        minsUntilBedExact: minsUntilBedForward,
        progress,
        minsUntilBed: Math.round(minsUntilBedForward),
        sunsetDur,
        startVol: winddownFloorVol,
        bedtimeVol,
        peakVol: bedtimeVol,
        initialVolPct: swellVol,
      };
    }

    return {
      stage: 'pre_winddown',
      activeDayKey,
      nowMin,
      bedMin,
      winddownStartMin,
      wakeMin,
      minsUntilBedExact: minsUntilBedForward,
      minsUntilWinddown: Math.max(1, Math.round(minsUntilBedForward - sunsetDur)),
      progress: 0,
      minsUntilBed: Math.round(minsUntilBedForward),
      sunsetDur,
      startVol: winddownFloorVol,
      bedtimeVol,
      peakVol: bedtimeVol,
      initialVolPct: winddownFloorVol,
    };
  }

  _isAllNightAudioMode() {
    if (!this.settings || !this.settings.onsetSoundMode || this.settings.onsetSoundMode === 'off') return false;
    return this.settings.allNightAudioEnabled !== false;
  }

  _startOnsetVolumeRamp() {
    this.cancelOnsetRampTimer();
    if (this.simulatedMode || this.onsetRampManualOverride) return;
    if (!this.settings?.onsetSoundMode || this.settings.onsetSoundMode === 'off') return;

    this.onsetRampTimer = setInterval(() => {
      if (!this.running || this.asleepConfirmed || this.didSunrise || this.onsetRampManualOverride) {
        this.cancelOnsetRampTimer();
        return;
      }
      const ceilVol = Math.max(4, Math.min(100, Number(this.onsetStartCeilingPct ?? this.settings.onsetVolumePct ?? 24)));
      const floorPctSetting = Math.max(25, Math.min(80, Number(this.settings.allNightWhisperFloorPct ?? 55)));
      const floorRatio = this._isAllNightAudioMode() ? (floorPctSetting / 100) : 0.22;
      const floorVol = Math.max(4, Math.round(ceilVol * floorRatio));
      const elapsedMin = Math.max(0, (Date.now() - (this.bedtimeReachedAtMs || this.startedAtMs)) / 60000);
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
    if (this.running && !this.simulatedMode) {
      const nowMs = Date.now();
      const pos = this.computeSchedulePosition(this.settings, new Date(nowMs));
      this.scheduleStartPos = pos;
      if (this.phase === PHASES.ARMED_STANDBY && !this.didSunsetStart && pos.activeDayKey) {
        this.sessionWakeDayKey = pos.activeDayKey;
      }
      this.targetNightHours = this._computeNightDurationHours();
      if (!this.didWakeTimeReached) {
        const anchors = this._computeScheduleAnchors(pos, nowMs);
        if (anchors) {
          this.scheduledWinddownAtMs = anchors.winddownAtMs;
          this.scheduledBedAtMs = anchors.bedAtMs;
          this.scheduledWakeAtMs = anchors.wakeAtMs;
        }
      }
      if (this.phase === PHASES.ARMED_STANDBY && !this.didSunsetStart) {
        if (pos.stage === 'winddown') {
          this._enterWinddownStage(pos, true);
        } else if (pos.stage === 'post_bedtime') {
          this._enterPostBedtimeStage(pos, true);
        } else if (this.cb.onPhaseChange) {
          this.cb.onPhaseChange(
            PHASES.ARMED_STANDBY,
            PHASES.ARMED_STANDBY,
            `Schedule updated: waiting quietly until ${this._formatClock(pos.winddownStartMin)} to begin your sunset fade and sleep audio.`
          );
        }
      }
    }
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
    this.skipAcLedTap = !!opts.skipAcLedTap;
    this.forceImmediateWinddown = !!opts.forceImmediateWinddown;
    this.hasCatPlug = !!opts.hasCatPlug;
    this.targetNightHours = opts.targetNightHours || this._computeNightDurationHours();

    const pos = this.simulatedMode
      ? {
          stage: 'winddown',
          nowMin: 20 * 60 + 30,
          bedMin: 22 * 60 + 30,
          winddownStartMin: 20 * 60 + 30,
          progress: 0,
          minsUntilBed: this.settings.sunsetDurationMin || 120,
          sunsetDur: this.settings.sunsetDurationMin || 120,
          startVol: Number(this.settings.onsetVolumePct ?? 24),
          peakVol: Number(this.settings.onsetPeakVolumePct ?? 75),
          initialVolPct: Number(this.settings.onsetVolumePct ?? 24),
        }
      : this.computeSchedulePosition(this.settings);
    this.scheduleStartPos = pos;
    this.sessionWakeDayKey = pos.activeDayKey || this.getActiveWakeDayKey(this.settings);
    if (!this.simulatedMode) {
      const anchors = this._computeScheduleAnchors(pos, this.startedAtMs);
      if (anchors) {
        this.scheduledWinddownAtMs = anchors.winddownAtMs;
        this.scheduledBedAtMs = anchors.bedAtMs;
        this.scheduledWakeAtMs = anchors.wakeAtMs;
      }
    }
    const chosenStartVol = Math.max(1, Math.min(100, Number(this.settings.onsetVolumePct ?? 24)));
    this.onsetStartCeilingPct = chosenStartVol;
    this.currentOnsetVolPct = chosenStartVol;

    if (!this.simulatedMode && pos.stage === 'sunrise') {
      this.didSunsetStart = true;
      this.didBedtimeLock = true;
      this.didSunrise = true;
      this.asleepConfirmed = true;
      this.sunriseElapsedSec = 0;
      const maxPct = Math.min(100, this.settings.sunriseMaxPct || 100);
      const startPctNow = Math.max(
        this.settings.sunriseStartPct || 1,
        Math.round(1 + (pos.sunriseProgress || 0) * (maxPct - 1))
      );
      this._setPhase(
        PHASES.SUNRISE_WAKE,
        `Picked up schedule inside morning sunrise (${pos.remainingSunriseMin} min left to ${this._formatClock(pos.wakeMin)} wake time).`
      );
      if (this.calmRescueActive) {
        this.calmRescueActive = false;
        this._roomAction('calm_rescue_stop', { fadeSec: 4 });
      }
      if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
        this._roomAction('sunrise_start', {
          durationMin: pos.remainingSunriseMin,
          startPct: startPctNow,
          maxPct,
          endWarmthK: this.settings.sunriseEndWarmthK || 5000,
        });
      }
      // Wake sounds start from the wake clock watcher at wakeSoundLeadMin before wake time
      this._startWakeClockWatcher();
      return;
    }

    if (this.simulatedMode) {
      this.didWinddownAudioStart = true;
      this.didSunsetStart = true;
      this.activeSunsetDurationMin = this.settings.sunsetDurationMin || 120;
      this._setPhase(PHASES.FALLING_ASLEEP, 'Fast Sleep Preview started: simulating evening wind-down through morning sunrise.');
      return;
    }

    // Real session: jump straight to the exact current position in tonight's schedule!
    if (pos.stage === 'pre_winddown') {
      if (this.forceImmediateWinddown) {
        this._enterWinddownStage({ ...pos, stage: 'winddown', progress: 0 }, false);
        this._startWakeClockWatcher();
        return;
      }
      this._setPhase(
        PHASES.ARMED_STANDBY,
        `Tonight's sleep schedule is armed early (${this._formatClock(Math.round(pos.nowMin))}). Waiting quietly until ${this._formatClock(pos.winddownStartMin)} to begin your warm sunset fade and sleep audio.`
      );
      this._startWakeClockWatcher();
      return;
    }

    if (pos.stage === 'winddown') {
      this._enterWinddownStage(pos, false);
      this._startWakeClockWatcher();
      return;
    }

    // pos.stage === 'post_bedtime' (clicked at or after bedtime, e.g. 10:30 PM or 1:50 AM -> straight to 1% dark red + sleep audio!)
    this._enterPostBedtimeStage(pos, false);
    this._startWakeClockWatcher();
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
    // If Devin wakes during morning sunrise before exact wake clock and removes the band, fade wake audio & revert +20% boost
    if (this.didSunrise && !this.didSunriseBandOffStop) {
      this.didSunriseBandOffStop = true;
      this.didRevertSleepVolume = true;
      this._roomAction('stop_sleep_audio', { reason: 'Armband removed during morning sunrise' });
      this._roomAction('revert_sleep_volume', { reason: 'Armband removed during morning sunrise' });
    }
    // STRICT RULE: NEVER trigger TV restore or Pandora before the scheduled wake-up time!
    if (!this._isPastWakeTime()) {
      if (this.didSunrise) this.bandRemovedDuringSunrise = true;
      return;
    }
    this.didRevertSleepVolume = true;
    this._roomAction('revert_sleep_volume', { reason: 'Armband removed after wake time' });
    this._triggerMorningTvRestore('Armband removed after wake time');
    if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
      this._scheduleMorningPandora('Armband removed after wake time');
    }
  }

  _triggerMorningTvRestore(reason) {
    if (this.didTvMorningRestore || !this.settings?.rokuTvEnabled || !this.settings?.rokuTvMorningRestore) return;
    if (this.settings.rokuTvOnlyRestoreIfUsed && !this.didTvNightMode) return;
    this.didTvMorningRestore = true;
    this._roomAction('tv_morning_restore', {
      ip: this.settings.rokuTvIp || '',
      macro: this.settings.rokuTvNormalMacro || 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Down,Down,Down,Select,Wait1,Info',
      delayMs: this.settings.rokuTvStepDelayMs || 650,
      wakeWaitSec: 6.0,
      reason,
    });
    this._logEvent('You are awake and moving: turning Roku TV on briefly to restore Normal picture color, then shutting it back off.');
  }

  _resolveNormalPandoraVolumePct() {
    if (this.didMorningBoost && !this.didRevertSleepVolume && typeof this.preBoostSpeakerVolumePct === 'number') {
      return this.preBoostSpeakerVolumePct;
    }
    return this.settings?.pcSpeakerVolumePct ?? 55;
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
      let fired = false;
      this.pandoraRealTimer = setTimeout(() => {
        this.pandoraRealTimer = null;
        if (!fired && !this.didPandoraMorning) {
          fired = true;
          this.didPandoraMorning = true;
          const stationUrl = this.settings?.pandoraStationUrl || 'https://www.pandora.com';
          const volumePct = this._resolveNormalPandoraVolumePct();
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
      volumePct: this._resolveNormalPandoraVolumePct(),
      reason,
    });
    this._logEvent('Good morning. Starting your Pandora playlist on your Bluetooth Bose speaker.');
  }

  stop(saveReport = true) {
    if (!this.running) return null;
    const wasSimulated = this.simulatedMode;
    const wasPastWake = this._isPastWakeTime();
    this.cancelOnsetRampTimer();
    this.cancelWakeClockTimer();
    if (wasSimulated || !wasPastWake || !saveReport) {
      this.cancelPendingPandoraTimer();
    }
    if (this.coldRescueOffAtSec !== null || this.coldRescueOffAtMs !== null) {
      this.coldRescueOffAtSec = null;
      this.coldRescueOffAtMs = null;
      this._roomAction('cold_rescue_heat_off', { reason: 'Sleep session stopped' });
    }
    if (wasPastWake) {
      this._triggerMorningTvRestore('Sleep session ended after wake time');
    }
    this.running = false;
    const summary = this.getSummary();
    const record = {
      id: this.sessionId,
      startedAt: new Date(this.startedAtMs).toISOString(),
      endedAt: new Date().toISOString(),
      summary,
      timeline: [...this.timeline],
    };
    const shouldSave = saveReport && this.simElapsedSec >= 20 && this.cb.onSessionComplete;
    this._setPhase(PHASES.IDLE, 'Sleep session finished.');
    if (shouldSave) {
      this.cb.onSessionComplete(record);
    }
    const keepPandoraTimer = this.pandoraRealTimer;
    this._resetState();
    this.pandoraRealTimer = keepPandoraTimer;
    return record;
  }

  _computeNightDurationHours() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const wakeStart = this.getEffectiveWakeMinutes(this.settings, now);
    let diff = wakeStart - nowMin;
    if (diff <= 30) diff += 1440;
    return Math.max(1.5, Math.min(23, diff / 60));
  }

  /**
   * Process a live or simulated biometric tick.
   * All pulse values stay strictly ephemeral in RAM and are never recorded or stored.
   */
  ingest(reading) {
    if (!this.running || !this.settings) return;
    // While armed early before tonight's scheduled wind-down start (e.g. clicked at 5:30 PM waiting for 7:30 or 8:30 PM),
    // stay 100% quiet and hands-off until the scheduled wind-down time arrives!
    if (!this.simulatedMode && this.phase === PHASES.ARMED_STANDBY && !this.didSunsetStart) {
      this.lastTickMs = reading.t || Date.now();
      if (reading.present === false || typeof reading.hr !== 'number' || reading.hr <= 35) {
        this.currentSteadiness = null;
      } else {
        this._hrSteadinessBuf.push({ t: this.simElapsedSec, hr: reading.hr });
        while (this._hrSteadinessBuf.length > 20) this._hrSteadinessBuf.shift();
        this.currentSteadiness = this._computeSteadiness(reading.irregularFlag, reading);
      }
      return;
    }
    const now = reading.t || Date.now();
    const dtSec =
      typeof reading.simDtSec === 'number'
        ? reading.simDtSec
        : this.lastTickMs
          ? Math.min(15.0, Math.max(0.05, (now - this.lastTickMs) / 1000))
          : 0.2;
    this.lastTickMs = now;
    this.simElapsedSec += dtSec;

    const elapsedHours = this.simElapsedSec / 3600;
    const elapsedMin = this.simElapsedSec / 60;
    const asleepHours = this.asleepAtElapsedSec !== null ? Math.max(0, (this.simElapsedSec - this.asleepAtElapsedSec) / 3600) : 0;
    const asleepMin = asleepHours * 60;
    const wakeUpMin = this.targetNightHours * 60;

    // Prune rolling steadiness & breath windows on every tick so off-wrist stalls never freeze stale metrics
    while (this._hrSteadinessBuf.length && this.simElapsedSec - this._hrSteadinessBuf[0].t > 45) {
      this._hrSteadinessBuf.shift();
    }
    while (this._hrWindow12.length && this.simElapsedSec - this._hrWindow12[0].t > 12) {
      this._hrWindow12.shift();
    }
    while (this._hrWindow60.length && this.simElapsedSec - this._hrWindow60[0].t > 60) {
      this._hrWindow60.shift();
    }
    while (this._hrWindow180.length && this.simElapsedSec - this._hrWindow180[0].t > 180) {
      this._hrWindow180.shift();
    }
    while (this.breathHistory.length && this.simElapsedSec - this.breathHistory[0].t > 35) {
      this.breathHistory.shift();
    }

    // 1. Ephemeral in-RAM autonomic state tracking (never stored or displayed as BPM)
    if (reading.present !== false && typeof reading.hr === 'number' && !Number.isNaN(reading.hr) && reading.hr > 35) {
      if (!this.asleepConfirmed && (this.simElapsedSec < 210 || this._awakeHrSamples.length < 36)) {
        this._awakeHrSamples.push(reading.hr);
        if (this._awakeHrSamples.length >= 5) {
          const sorted = [...this._awakeHrSamples].sort((a, b) => a - b);
          this.awakeHrBaseline = sorted[Math.floor(sorted.length * 0.50)];
        }
      }

      // Rolling 30-second epoch analyzer (averages out 6-8 RSA breath cycles per epoch to separate true N2 sleep from awake TV watching)
      this._epoch30Samples.push(reading.hr);
      if (this.simElapsedSec - this._lastEpochCloseSec >= 30) {
        if (this._epoch30Samples.length >= 3) {
          const eMean = this._epoch30Samples.reduce((a, b) => a + b, 0) / this._epoch30Samples.length;
          const eStd = Math.sqrt(
            this._epoch30Samples.reduce((a, b) => a + (b - eMean) ** 2, 0) / this._epoch30Samples.length
          );
          const prevEpoch = this._epochs30.length ? this._epochs30[this._epochs30.length - 1] : null;
          const epochJump = prevEpoch ? eMean - prevEpoch.meanHr : 0;
          this._epochs30.push({
            t: this.simElapsedSec,
            meanHr: eMean,
            stdHr: eStd,
            epochJump,
          });
          if (this._epochs30.length > 18) this._epochs30.shift();
        }
        this._epoch30Samples = [];
        this._lastEpochCloseSec = this.simElapsedSec;
      }
      if (this.hrBaseline === null) this.hrBaseline = reading.hr;
      this._hrSteadinessBuf.push({ t: this.simElapsedSec, hr: reading.hr });
      this._hrWindow12.push({ t: this.simElapsedSec, hr: reading.hr });
      this._hrWindow60.push({ t: this.simElapsedSec, hr: reading.hr });
      this._hrWindow180.push({ t: this.simElapsedSec, hr: reading.hr });
      if (this.lowestHr === null || reading.hr < this.lowestHr) this.lowestHr = reading.hr;
      if (reading.movement < this.settings.movementCutoffPct && reading.hr <= this.hrBaseline + this.settings.hrJumpStopBpm) {
        this.hrBaseline = this.hrBaseline * 0.99 + reading.hr * 0.01;
        this.tonicHrAvg = this.tonicHrAvg === null ? reading.hr : this.tonicHrAvg * 0.995 + reading.hr * 0.005;
      }
    } else if (reading.present === false || (typeof reading.hr === 'number' && reading.hr <= 35)) {
      // Armband removed / off-wrist guard: never trigger fake pulse-spike rescue on sensor take-off!
      this.calmRescueSpikeSec = 0;
      this.nightmareSurgeSec = 0;
    }
    if (reading.present !== false && typeof reading.rmssd === 'number' && !Number.isNaN(reading.rmssd)) {
      if (!this.asleepConfirmed && this._awakeRmssdSamples.length < 20) {
        this._awakeRmssdSamples.push(reading.rmssd);
        if (this._awakeRmssdSamples.length >= 4) {
          const sr = [...this._awakeRmssdSamples].sort((a, b) => a - b);
          this.awakeRmssdBaseline = sr[Math.floor(sr.length / 2)];
        }
      }
      if (this.asleepConfirmed && reading.movement < this.settings.movementCutoffPct) {
        this.rmssdBaseline = this.rmssdBaseline === null ? reading.rmssd : this.rmssdBaseline * 0.985 + reading.rmssd * 0.015;
        this.tonicRmssdAvg = this.tonicRmssdAvg === null ? reading.rmssd : this.tonicRmssdAvg * 0.995 + reading.rmssd * 0.005;
      }
    }
    if (reading.present !== false && reading.brMeasured !== false && typeof reading.br === 'number' && !Number.isNaN(reading.br)) {
      this.breathHistory.push({ t: this.simElapsedSec, br: reading.br });
    }
    const steadiness = reading.present === false ? null : this._computeSteadiness(reading.irregularFlag, reading);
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

    // 2. Clinical 4-Gate Consolidated Stage N2 Biometric Sleep Verification
    //    NEVER fakes sleep on a blind timer, NEVER shuts off the TV while awake watching a show,
    //    and NEVER triggers any bursts. Waits until 4 simultaneous autonomic markers prove solid Stage N2 sleep:
    //      Gate 1: Unbroken surge-free quiet window (zero sympathetic orienting reactions to TV or posture shifts)
    //      Gate 2: Multi-epoch non-bouncing HR trajectory across 7-9 consecutive 30-sec epochs (3.5 to 4.5 min)
    //      Gate 3: Parasympathetic shift (sustained >=5.5% / >=3.5 BPM drop + vagal rise, OR rock-steady near-floor supine rhythm)
    //      Gate 4: Brainstem respiratory & beat-to-beat steadiness
    const hrSlope12s =
      reading.present !== false && typeof reading.hr === 'number' && this._hrWindow12.length >= 2
        ? reading.hr - this._hrWindow12[0].hr
        : 0;
    let onsetHrMean60 = typeof reading.hr === 'number' ? reading.hr : null;
    let onsetHrStd60 = 1.4;
    if (this._hrWindow60.length >= 6) {
      const wVals = this._hrWindow60.map((x) => x.hr);
      onsetHrMean60 = wVals.reduce((a, b) => a + b, 0) / wVals.length;
      onsetHrStd60 = Math.sqrt(wVals.reduce((a, b) => a + (b - onsetHrMean60) ** 2, 0) / wVals.length);
    }
    let onsetBrCv = 0.08;
    if (this.breathHistory.length >= 5) {
      const bVals = this.breathHistory.map((x) => x.br);
      const bMean = bVals.reduce((a, b) => a + b, 0) / bVals.length;
      if (bMean > 0) {
        onsetBrCv = Math.sqrt(bVals.reduce((a, b) => a + (b - bMean) ** 2, 0) / bVals.length) / bMean;
      }
    }

    const lastEpoch = this._epochs30.length ? this._epochs30[this._epochs30.length - 1] : null;
    const recentEpochJump =
      lastEpoch && lastEpoch.t !== this._lastPenalizedEpochT && this.simElapsedSec - lastEpoch.t <= 32
        ? lastEpoch.epochJump
        : 0;
    if (recentEpochJump >= 3.2 && lastEpoch) {
      this._lastPenalizedEpochT = lastEpoch.t;
    }
    const bodyShift = (reading.movement ?? 0) >= 13.5;
    const phasicOrientingSpike = hrSlope12s >= 4.8 || recentEpochJump >= 3.2;

    // If unmistakable waking activity/reaction happens before sleep, update waking baseline upward accurately
    if (
      !this.asleepConfirmed &&
      reading.present !== false &&
      typeof reading.hr === 'number' &&
      this.awakeHrBaseline !== null &&
      (bodyShift || phasicOrientingSpike || this.unbrokenQuietSec < 75) &&
      reading.hr > this.awakeHrBaseline &&
      reading.hr < 122
    ) {
      this.awakeHrBaseline = this.awakeHrBaseline * 0.90 + reading.hr * 0.10;
    }

    const reqDropBpm = this.awakeHrBaseline !== null ? Math.max(5.5, Number((this.awakeHrBaseline * 0.085).toFixed(1))) : 5.5;
    const hasVagalRise =
      typeof reading.rmssd === 'number' &&
      this.awakeRmssdBaseline !== null &&
      reading.rmssd >= this.awakeRmssdBaseline * 1.28 &&
      (this.awakeHrBaseline === null || (onsetHrMean60 !== null && onsetHrMean60 <= this.awakeHrBaseline - 3.5));
    const hasSleepHrDrop =
      (onsetHrMean60 !== null && this.awakeHrBaseline !== null && onsetHrMean60 <= this.awakeHrBaseline - reqDropBpm) ||
      hasVagalRise;
    const nearRestingFloor =
      onsetHrMean60 !== null &&
      this.awakeHrBaseline !== null &&
      onsetHrMean60 <= 64 &&
      (onsetHrMean60 <= this.awakeHrBaseline - 3.5 ||
        (hasVagalRise && onsetHrMean60 <= this.awakeHrBaseline - 2.5) ||
        (this.awakeHrBaseline <= 60 && onsetHrMean60 <= 58 && onsetHrStd60 <= 1.35 && onsetHrMean60 <= this.awakeHrBaseline - 1.5));
    const pulseSettled =
      reading.hr !== null &&
      this.hrBaseline !== null &&
      reading.hr <= this.hrBaseline + 3.5 &&
      hrSlope12s < 4.8 &&
      onsetHrStd60 <= 3.1;
    const isStill =
      reading.present !== false &&
      !bodyShift &&
      (reading.movement ?? 0) < Math.max(14, this.settings.movementCutoffPct) &&
      hrSlope12s < 4.8;
    const brSlow =
      reading.br === null ||
      reading.brMeasured === false ||
      reading.br <= Math.max(18.5, this.settings.maxBreathRate + 3.0);

    const sensorContactLost = reading.present === false || reading.hr === null || reading.hr <= 35;
    if (sensorContactLost) {
      this.sensorContactLostSec += dtSec;
      this._epoch30Samples = [];
      this._lastEpochCloseSec = this.simElapsedSec;
    } else {
      this.sensorContactLostSec = 0;
    }

    const liveScheduleStage = this.simulatedMode ? 'winddown' : this.computeSchedulePosition(this.settings).stage;
    if (!this.simulatedMode && liveScheduleStage === 'pre_winddown' && !this.forceImmediateWinddown) {
      // Armed early (e.g. 5:30 PM): hold quietly until evening wind-down clock arrives
      return;
    }

    if (!this.asleepConfirmed) {
      if (sensorContactLost) {
        // Armband slipped or briefly lost skin contact: FREEZE progress so it picks right back up where it left off!
      } else {
        if (bodyShift || hrSlope12s >= 6.5) {
          this.unbrokenQuietSec = 0;
          this.deepDropCalmSec = Math.max(0, this.deepDropCalmSec - 90);
          this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - 120);
        } else if (phasicOrientingSpike) {
          this.unbrokenQuietSec = Math.max(0, this.unbrokenQuietSec - dtSec * 4.5);
          this.deepDropCalmSec = Math.max(0, this.deepDropCalmSec - dtSec * 1.5);
          this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - dtSec * 1.8);
        } else {
          this.unbrokenQuietSec += dtSec;
        }

        if (isStill && !phasicOrientingSpike && hasSleepHrDrop && brSlow && (steadiness ?? 0) >= 66) {
          this.deepDropCalmSec += dtSec;
        } else if (!isStill || phasicOrientingSpike) {
          this.deepDropCalmSec = Math.max(0, this.deepDropCalmSec - dtSec * 0.9);
        } else {
          this.deepDropCalmSec = Math.max(0, this.deepDropCalmSec - dtSec * 0.2);
        }

        if (isStill && !phasicOrientingSpike && pulseSettled && (nearRestingFloor || this.simulatedMode) && brSlow && (steadiness ?? 0) >= 70) {
          this.calmForAsleepSec += dtSec;
        } else if (!isStill || phasicOrientingSpike) {
          this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - dtSec * 1.0);
        } else {
          this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - dtSec * 0.25);
        }
      }

      const epochCheck9 = this._evaluateEpochTrajectory(9);
      const epochCheck11 = this._evaluateEpochTrajectory(11);

      const path1Confirmed =
        !this.simulatedMode &&
        !sensorContactLost &&
        this.deepDropCalmSec >= 840 &&
        this.unbrokenQuietSec >= 600 &&
        epochCheck9.ready &&
        epochCheck9.maxBounce <= 2.0 &&
        epochCheck9.netDrift <= 1.0;

      const path2Confirmed =
        !this.simulatedMode &&
        !sensorContactLost &&
        this.calmForAsleepSec >= 1080 &&
        this.unbrokenQuietSec >= 780 &&
        (steadiness ?? 0) >= 76 &&
        (reading.brMeasured === false || onsetBrCv <= 0.125) &&
        epochCheck11.ready &&
        epochCheck11.maxBounce <= 1.8 &&
        epochCheck11.netDrift <= 0.8;

      const simConfirmed = this.simulatedMode && this.calmForAsleepSec >= 150;
      const sleepReady = simConfirmed || path1Confirmed || path2Confirmed;

      const p1Pct = Math.min(
        99,
        Math.round(
          Math.min(1, this.deepDropCalmSec / 840) * 55 +
            Math.min(1, this.unbrokenQuietSec / 600) * 30 +
            (epochCheck9.ready && epochCheck9.maxBounce <= 2.0 ? 15 : Math.min(12, this._epochs30.length * 1.5))
        )
      );
      const p2Pct = Math.min(
        99,
        Math.round(
          Math.min(1, this.calmForAsleepSec / 1080) * 55 +
            Math.min(1, this.unbrokenQuietSec / 780) * 30 +
            (epochCheck11.ready && epochCheck11.maxBounce <= 1.8 ? 15 : Math.min(12, this._epochs30.length * 1.2))
        )
      );
      this.sleepConfidencePct = sleepReady ? 100 : Math.max(0, p1Pct, p2Pct);

      // Courtesy lamp-only dim-off ONLY if no armband was ever worn for 90+ min past bedtime (NEVER fakes sleep or shuts off TV!)
      const inPreBedWindow = !this.simulatedMode && (liveScheduleStage === 'winddown' || liveScheduleStage === 'pre_winddown');
      const postBedElapsedMin = this.simulatedMode
        ? elapsedMin
        : (this.bedtimeReachedAtMs ? Math.max(0, (Date.now() - this.bedtimeReachedAtMs) / 60000) : 0);
      const neverConnectedArmband = this.hrBaseline === null;
      if (
        !inPreBedWindow &&
        neverConnectedArmband &&
        !this.didNoArmbandLampCourtesyOff &&
        postBedElapsedMin >= Math.max(90, Number(this.settings.onsetFallbackTimerMin || 35) * 2.5)
      ) {
        this.didNoArmbandLampCourtesyOff = true;
        if (this.settings.lightEnabled && this.settings.sunsetAutoOffOnSleep) {
          this._roomAction('light_off', { reason: 'No-armband late-night lamp courtesy off' });
          this._logEvent('90+ minutes past bedtime with no armband connected: dimmed 1% red lamp off quietly (Roku TV untouched).');
        }
      }

      if (sleepReady) {
        this.asleepConfirmed = true;
        this.biometricSleepVerified = !this.simulatedMode;
        this.sleepConfidencePct = 100;
        this.asleepAtElapsedSec = this.simElapsedSec;
        const allNight = this._isAllNightAudioMode();
        if (
          !this.didTvSleepOff &&
          this.settings.rokuTvEnabled &&
          this.settings.rokuTvAutoOffOnSleep
        ) {
          this.didTvSleepOff = true;
          this._roomAction('tv_power_off', {
            ip: this.settings.rokuTvIp || '',
            usedNightMode: this.didTvNightMode,
          });
          this._logEvent('Armband verified consolidated Stage N2 sleep: automatically powering your Roku TV off over Wi-Fi.');
        }
        this._transitionToAsleep(
          allNight
            ? 'Consolidated Stage N2 sleep verified by armband: turning bedside light 100% off, powering Roku TV off, and gliding audio into whisper-quiet REM-safe sleep mode.'
            : 'Consolidated Stage N2 sleep verified by armband: turning bedside light 100% off, powering Roku TV off, and smoothly fading bedtime audio silent.'
        );
      } else {
        // Keep bedtime biometric slow hum & synced pacer tuned live to your relaxing pulse and breathing
        this._roomAction('biometric_audio_update', {
          stage: 'onset',
          liveHr: reading.present !== false ? reading.hr : null,
          liveBr: reading.br,
          floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
          lateNight: false,
        });
      }
    }

    // 3-5. Simulated-mode fast-forward morning timeline (real mode is driven accurately by _startWakeClockWatcher)
    if (this.simulatedMode) {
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

      // 4. Pre-Wake Room Heating
      const preHeatTriggerMin = Math.max(5, wakeUpMin - (this.settings.heatLeadTimeMin || 10));
      if (this.settings.heatEnabled && !this.didPreHeat && elapsedMin >= preHeatTriggerMin) {
        this.didPreHeat = true;
        this.preHeatElapsedSec = this.simElapsedSec;
        if (this.settings.acEnabled && this.settings.heatSource !== 'both_boost' && this.settings.heatSource !== 'ac_heat_only') {
          this._roomAction('ac_off', { reason: 'Switching to pre-wake heat' });
        }
        const simHeatOffAfter = this._effectiveHeatOffAfterWakeMin();
        this._roomAction('preheat_start', {
          source: this.settings.heatSource,
          leadTimeMin: this.settings.heatLeadTimeMin,
          autoOffMin: Math.min(90, (this.settings.heatLeadTimeMin || 20) + simHeatOffAfter + 5),
        });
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

      // 4b. Downstairs Morning Coffee Pre-Heat
      const dsTriggerMin = Math.max(5, wakeUpMin - (this.settings.downstairsHeatLeadTimeMin ?? 10));
      if (this.settings.downstairsHeatEnabled && !this.didDownstairsHeat && elapsedMin >= dsTriggerMin) {
        this.didDownstairsHeat = true;
        this._roomAction('downstairs_heat_on', { leadTimeMin: this.settings.downstairsHeatLeadTimeMin ?? 10 });
        this._logEvent(
          `Pre-heating downstairs (${this.settings.downstairsHeatLeadTimeMin ?? 10} min early) so it is warm when you grab coffee.`
        );
      }

      // 5. Ultra-Slow Natural Dawn Sunrise
      const sunriseDur = Math.max(10, Number(this.settings.sunriseDurationMin || 20));
      const sunriseStartMin = Math.max(5, wakeUpMin - sunriseDur);
      if (!this.didSunrise && elapsedMin >= sunriseStartMin) {
        const maxPct = Math.min(100, this.settings.sunriseMaxPct || 100);
        this.didSunrise = true;
        this.sunriseElapsedSec = this.simElapsedSec;
        this.cancelOnsetRampTimer();
        this._setPhase(
          PHASES.SUNRISE_WAKE,
          `Starting ultra-slow ${sunriseDur}-min natural dawn sunrise (1% twilight purple-orange ramping smoothly to ${maxPct}% 5000K morning sun by wake time).`
        );
        if (this.calmRescueActive) {
          this.calmRescueActive = false;
          this._roomAction('calm_rescue_stop', { fadeSec: 4 });
        }
        if (this.nightWakeAssistActive) {
          this.nightWakeAssistActive = false;
          this.wasoStartedAtMs = null;
        }
        this._roomAction('onset_audio_fade_off', { fadeSec: 18 });
        if (this.settings.lightEnabled && this.settings.sunriseEnabled !== false) {
          this._roomAction('sunrise_start', {
            durationMin: sunriseDur,
            startPct: this.settings.sunriseStartPct || 1,
            maxPct,
            endWarmthK: this.settings.sunriseEndWarmthK || 5000,
          });
        }
      }

      if (this.didSunrise && this.sunriseElapsedSec !== null) {
        const sinceSunriseMin = (this.simElapsedSec - this.sunriseElapsedSec) / 60;
        const wakeAudioTriggerMin = Math.max(1, sunriseDur - this._wakeSoundLeadMin());
        const nearFullDawn = sinceSunriseMin >= Math.max(5, sunriseDur - 10);
        const lightSleepSurfaced =
          this.settings.smartLightSleepWake &&
          nearFullDawn &&
          ((reading.movement ?? 0) >= 10 || (reading.hr !== null && this.lowestHr !== null && reading.hr >= this.lowestHr + 5));

        if (
          !this.didWakeChime &&
          (this.settings.wakeChimeEnabled || this.settings.dawnChorusEnabled !== false) &&
          (sinceSunriseMin >= wakeAudioTriggerMin || lightSleepSurfaced)
        ) {
          this._startWakeSound('Wake audio went live at full wake volume (2 min before wake): 105 BPM C-Major melody and morning birdsong.');
        }
        if (!this.didSunrisePeakHold && !this.manualLightOverride && this.settings.lightEnabled && this.settings.sunriseEnabled !== false && sinceSunriseMin >= sunriseDur) {
          this.didSunrisePeakHold = true;
          const peakPct = Math.min(100, this.settings.sunriseMaxPct || 100);
          this._roomAction('light_set', { brightnessPct: peakPct, warmthPct: 82, durationMs: 1200, target: 'both' });
        }
        if (!this.didWakeAudioAutoStop && sinceSunriseMin >= sunriseDur + 20) {
          this.didWakeAudioAutoStop = true;
          this._roomAction('stop_sleep_audio', { reason: 'Post-wake safety shutoff' });
          this._roomAction('revert_sleep_volume', { reason: 'Post-wake safety shutoff' });
        }
        if (!this.didHeatAutoOff && this.settings.heatEnabled && sinceSunriseMin >= sunriseDur + this._effectiveHeatOffAfterWakeMin()) {
          this.didHeatAutoOff = true;
          this._roomAction('preheat_off', { source: this.settings.heatSource });
          this._logEvent('Post-wake auto shutoff: turned off morning room heating.');
        }
        if (!this.didCatPadOff && this.settings.catPadEnabled && this.settings.catPadAutoOffAtWake && sinceSunriseMin >= sunriseDur + 15) {
          this.didCatPadOff = true;
          this._roomAction('cat_pad_off', { plugIp: this.settings.catPadPlugIp || '' });
          this._logEvent("Morning auto shutoff: turned off your cat's heated pad.");
        }
        if (
          !this.didDownstairsHeatOff &&
          this.settings.downstairsHeatEnabled &&
          sinceSunriseMin >= sunriseDur + (this.settings.downstairsHeatAutoOffAfterWakeMin ?? 20)
        ) {
          this.didDownstairsHeatOff = true;
          this._roomAction('downstairs_heat_off', {});
          this._logEvent('Morning auto shutoff: turned off downstairs heat.');
        }
      }
    } else if (
      this.didSunrise &&
      !this.didWakeChime &&
      !this.didSunriseBandOffStop &&
      (this.settings.wakeChimeEnabled || this.settings.dawnChorusEnabled !== false) &&
      this.settings.smartLightSleepWake &&
      typeof this.scheduledWakeAtMs === 'number'
    ) {
      const minsLeft = (this.scheduledWakeAtMs - Date.now()) / 60000;
      if (
        minsLeft <= this._wakeSoundLeadMin() &&
        minsLeft >= 0 &&
        ((reading.movement ?? 0) >= 10 || (reading.hr !== null && this.lowestHr !== null && reading.hr >= this.lowestHr + 5))
      ) {
        this._startWakeSound('Light sleep surfaced near wake time: wake audio went live at full wake volume.');
      }
    }

    // 5b. Awake & Moving / Armband Off -> ONLY AFTER SCHEDULED WAKE-UP TIME!
    const pastWakeTime = this._isPastWakeTime();
    if (pastWakeTime) {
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
        this.didRevertSleepVolume = true;
        this._roomAction('revert_sleep_volume', { reason: 'Armband removed in the morning' });
        this._triggerMorningTvRestore('Armband removed in the morning');
        if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
          this._scheduleMorningPandora('Armband removed in the morning');
        }
      }

      if (this.morningMovingSec >= moveNeed) {
        this.didRevertSleepVolume = true;
        this._roomAction('revert_sleep_volume', { reason: 'Up and moving in the morning' });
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

    // 6. Biometric Cold-Sleep Protection With Hard Anti-Overheat Ceiling (NCBI Thermoregulation Synthesis)
    //    - Preserves cold bedroom during onset and first 3.0 hrs of N3 slow-wave sleep.
    //    - Cancels and permanently blocks heat at the very first sign your pulse warms up (+2.5 bpm).
    //    - Biometric-only (zero blind clock timer): never warms above your cool sleep ceiling (zero 68°F boost).
    if (this.coldRescueOffAtSec !== null && this.simElapsedSec >= this.coldRescueOffAtSec && !this.didPreHeat) {
      this.coldRescueOffAtSec = null;
      this.coldRescueOffAtMs = null;
      this._roomAction('cold_rescue_heat_off', { reason: '4-minute Cool Ceiling micro-pulse complete' });
      this._logEvent('4-minute Cold Rescue micro-pulse finished: turned heat back off so your bed never warms up.');
    }

    const acuteStir = (reading.movement ?? 0) >= this.settings.movementCutoffPct || (steadiness !== null && steadiness < 62);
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
      this.tonicHrAvg - this.lowestHr >= 2.5 &&
      (this.tonicRmssdAvg === null || this.rmssdBaseline === null || this.tonicRmssdAvg < this.rmssdBaseline * 0.85);

    if (
      this.asleepConfirmed &&
      tonicOverheated &&
      !this.didHeatStressGuard &&
      !this.didPreHeat &&
      !this.didSunrise &&
      asleepHours >= 1.5
    ) {
      this.didHeatStressGuard = true;
      this.overheatBlockCount++;
      if (this.coldRescueOffAtSec !== null || this.coldRescueOffAtMs !== null) {
        this.coldRescueOffAtSec = null;
        this.coldRescueOffAtMs = null;
        this._roomAction('cold_rescue_heat_off', { reason: 'Warm sleep comfort shutoff' });
      }
      this._logEvent('Warm sleep sign detected (+2.5 bpm above nightly low): blocking any heating so you never wake up hot.');
    }

    const coolTonicGate =
      !tonicOverheated &&
      (this.tonicHrAvg === null || this.hrBaseline === null || this.tonicHrAvg <= this.hrBaseline + 1.0);
    const phasicColdFlip =
      reading.hr !== null &&
      this.tonicHrAvg !== null &&
      reading.hr - this.tonicHrAvg >= 6 &&
      (reading.rmssd === null || this.tonicRmssdAvg === null || reading.rmssd < this.tonicRmssdAvg * 0.78);
    const coldFragmentationCluster = this.stirTimestampsSec.length >= 2;
    const coldRescueCue = coolTonicGate && (coldFragmentationCluster || phasicColdFlip);

    const tooCloseToMorningPreheat =
      !this.simulatedMode &&
      typeof this.scheduledWakeAtMs === 'number' &&
      (this.scheduledWakeAtMs - Date.now()) / 60000 <= Number(this.settings.heatLeadTimeMin || 20) + 6;

    if (
      this.asleepConfirmed &&
      !this.didHeatStressGuard &&
      this.settings.acColdGuardEnabled &&
      this.settings.acColdGuardOnRestless &&
      !this.didPreHeat &&
      !this.didSunrise &&
      !tooCloseToMorningPreheat &&
      asleepHours >= 3.0 &&
      coldRescueCue &&
      this.coldRescueCount < 2 &&
      this.simElapsedSec - this.lastColdRescueSec >= 3600
    ) {
      this.lastColdRescueSec = this.simElapsedSec;
      this.coldRescueCount++;
      this.stirTimestampsSec = [];
      if (this.settings.acSeasonMode === 'winter_heat_hold') {
        this.coldRescueOffAtSec = this.simElapsedSec + 4 * 60;
        this.coldRescueOffAtMs = this.simulatedMode ? null : Date.now() + 4 * 60000;
        this._roomAction('cold_rescue_heat', {
          pulseMin: 4,
          autoOffMin: 4,
          source: 'fireplace_only',
          allowAcHeatFallback: false,
        });
        this._logEvent('Cold-disrupted sleep detected: 4-minute gentle micro-pulse (capped below cool ceiling, auto-off in 4 min).');
      } else if (!this.didColdGuard && this.settings.acColdGuardAction !== 'turn_off') {
        this.didColdGuard = true;
        this._roomAction('ac_step_up', {
          reason: 'Late-night cold restlessness detected (cool ceiling cap)',
          displayOff: this.settings.acDisplayLightOff !== false,
        });
        this._logEvent('Cold-disrupted sleep detected: stepping Wall AC to cool ceiling (2°F below old max, never turning AC off).');
      }
    }

    if (
      this.settings.acColdGuardTimerFallback === true &&
      this.asleepConfirmed &&
      this.settings.acEnabled &&
      this.settings.acSeasonMode !== 'winter_heat_hold' &&
      this.settings.acColdGuardEnabled &&
      !this.didHeatStressGuard &&
      !this.didColdGuard &&
      !this.didPreHeat &&
      asleepHours >= this.settings.acColdGuardAfterHours
    ) {
      this.didColdGuard = true;
      this._roomAction('ac_step_up', {
        reason: 'Second-half dream-sleep cold protection',
        displayOff: this.settings.acDisplayLightOff !== false,
      });
      this._logEvent('Cold Guard timer: eased Wall AC to cool ceiling before early-morning dream sleep.');
    }

    // 7. Deep Sleep Detection & Pink-Noise Burst Safety Guardrails (strictly first 3.5 hours)
    const stirSpike =
      reading.hr !== null && this.hrBaseline !== null && reading.hr - this.hrBaseline >= this.settings.hrJumpStopBpm;
    const moving = (reading.movement ?? 0) >= this.settings.movementCutoffPct;
    const irregular = steadiness !== null && steadiness < 62;
    const outOfRange = reading.present === false;
    const safetyBreak = stirSpike || moving || irregular || outOfRange;

    if (this.asleepConfirmed && !this.didSunrise) {
      // Compute live Cardiorespiratory REM vs. Deep NREM vs. Micro-Arousal metrics (Sridhar 2020; Walch 2019; Ermis 2010)
      let hrMean60 = reading.hr;
      let hrStd60 = 1.2;
      if (this._hrWindow60.length >= 5) {
        const vals = this._hrWindow60.map((x) => x.hr);
        hrMean60 = vals.reduce((a, b) => a + b, 0) / vals.length;
        hrStd60 = Math.sqrt(vals.reduce((a, b) => a + (b - hrMean60) ** 2, 0) / vals.length);
      }
      let hrIqr180 = 2.0;
      if (this._hrWindow180.length >= 10) {
        const s180 = this._hrWindow180.map((x) => x.hr).sort((a, b) => a - b);
        hrIqr180 = s180[Math.floor(s180.length * 0.75)] - s180[Math.floor(s180.length * 0.25)];
      }
      const hrSlope8s =
        reading.present !== false && reading.hr !== null && this._hrWindow12.length >= 2
          ? reading.hr - this._hrWindow12[0].hr
          : 0;
      let brCv = 0.08;
      if (this.breathHistory.length >= 5) {
        const bvals = this.breathHistory.map((x) => x.br);
        const bmean = bvals.reduce((a, b) => a + b, 0) / bvals.length;
        if (bmean > 0) {
          brCv = Math.sqrt(bvals.reduce((a, b) => a + (b - bmean) ** 2, 0) / bvals.length) / bmean;
        }
      }

      this.arousalRefractorySec = Math.max(0, this.arousalRefractorySec - dtSec);
      const acuteArousal =
        (reading.present !== false && hrSlope8s >= 7 && hrSlope8s < 24) ||
        (reading.movement ?? 0) >= this.settings.movementCutoffPct;
      if (acuteArousal) {
        this.arousalRefractorySec = Math.max(this.arousalRefractorySec, this.simulatedMode ? 24 : 180);
        this._hadWakeStirSinceTvOff = true;
        this._reSleepCalmSec = 0;
      } else if (
        this.settings.rokuTvEnabled &&
        this.settings.rokuTvAutoOffOnSleep &&
        this._hadWakeStirSinceTvOff &&
        !sensorContactLost
      ) {
        // If user woke briefly overnight, turned the Roku TV back on, and fell back asleep: shut TV off again cleanly via discrete Wi-Fi PowerOff!
        if (isStill && pulseSettled && !moving && this.hrBaseline !== null && onsetHrMean60 !== null && onsetHrMean60 <= this.hrBaseline - 2.0) {
          this._reSleepCalmSec += dtSec;
          if (this._reSleepCalmSec >= (this.simulatedMode ? 45 : 780) && this.simElapsedSec - this._lastTvReoffSec >= 600) {
            this._hadWakeStirSinceTvOff = false;
            this._reSleepCalmSec = 0;
            this._lastTvReoffSec = this.simElapsedSec;
            this._roomAction('tv_power_off', {
              ip: this.settings.rokuTvIp || '',
              usedNightMode: false,
              silentRecheck: true,
            });
          }
        } else {
          this._reSleepCalmSec = Math.max(0, this._reSleepCalmSec - dtSec * 0.5);
        }
      }

      // Motionless REM tachycardia / nightmare detection (strictly on-wrist & motionless, never triggered by removing band!)
      const motionlessHighPulse =
        reading.present !== false &&
        (reading.movement ?? 0) < 18 &&
        reading.hr !== null &&
        this.hrBaseline !== null &&
        reading.hr - this.hrBaseline >= 12 &&
        Math.abs(hrSlope8s) < 22;
      if (!this.nightmareSootheActive) {
        if (motionlessHighPulse) {
          this.nightmareSurgeSec += dtSec;
        } else {
          this.nightmareSurgeSec = Math.max(0, this.nightmareSurgeSec - dtSec);
        }
        if (this.nightmareSurgeSec >= (this.simulatedMode ? 8 : 20)) {
          this.nightmareSootheActive = true;
          this.nightmareCalmSec = 0;
          this.nightmareSurgeSec = 0;
          if (this._isAllNightAudioMode()) {
            this._logEvent('Elevated dream pulse detected while asleep: gently swelling 0.10 Hz vagal warmth inside your slow hum until settled.');
          }
        }
      } else {
        const settledBack =
          reading.present === false ||
          (reading.hr !== null && this.hrBaseline !== null && reading.hr - this.hrBaseline <= 4.5);
        if (settledBack) {
          this.nightmareCalmSec += dtSec;
        } else {
          this.nightmareCalmSec = Math.max(0, this.nightmareCalmSec - dtSec * 0.5);
        }
        if (this.nightmareCalmSec >= (this.simulatedMode ? 15 : 45)) {
          this.nightmareSootheActive = false;
        }
      }

      // 6b. Optional Standalone Calm Rescue (motionless late-night/REM HR surge ONLY — holds flat during early-night N3/movement night terrors per Pilon 2008 / Griefahn 2008, strictly <= bedtime Bose volume ceiling!)
      if (this.settings.calmRescueEnabled === true && (this.biometricSleepVerified || this.simulatedMode)) {
        const spikeDelta = reading.hr !== null && this.hrBaseline !== null ? reading.hr - this.hrBaseline : 0;
        const lateOrRemWindow = asleepHours >= (this.simulatedMode ? 0.1 : 2.5) || this.phase === PHASES.REM_SLEEP;
        const isBigSpike =
          reading.present !== false &&
          this.sensorContactLostSec === 0 &&
          lateOrRemWindow &&
          (reading.movement ?? 0) < 14 &&
          Math.abs(hrSlope8s) < 18 &&
          spikeDelta >= (this.settings.calmRescueSpikeThreshold ?? 14);
        if (!this.calmRescueActive) {
          if (isBigSpike && (this.simElapsedSec - this.lastCalmRescueEndedSec) >= 720) {
            this.calmRescueSpikeSec += dtSec;
          } else {
            this.calmRescueSpikeSec = Math.max(0, this.calmRescueSpikeSec - dtSec);
          }
          if (this.calmRescueSpikeSec >= (this.simulatedMode ? 8 : 20)) {
            this.calmRescueActive = true;
            this.calmRescueStartedSec = this.simElapsedSec;
            this.calmRescueStartedAtMs = this.simulatedMode ? null : Date.now();
            this.calmRescueCalmSec = 0;
            this.calmRescueSpikeSec = 0;
            this.deepStableSec = 0;
            const nightCap = Number(this.settings.onsetVolumePct ?? 24);
            const rescueVol = Math.min(Number(this.settings.calmRescueVolumePct ?? 24), nightCap);
            this._roomAction('calm_rescue_start', {
              volumePct: rescueVol,
              maxCeilingVolPct: nightCap,
              durationSec: 300,
            });
            this._logEvent('Sustained motionless late-night pulse surge detected: gently crossfading whisper-soft beatless brown warmth (<= your Bose ceiling).');
          }
        } else {
          const settled = reading.present === false || (reading.hr !== null && this.hrBaseline !== null && spikeDelta <= 4);
          if (settled) {
            this.calmRescueCalmSec += dtSec;
          } else {
            this.calmRescueCalmSec = Math.max(0, this.calmRescueCalmSec - dtSec * 0.5);
          }
          if (
            this.calmRescueCalmSec >= (this.simulatedMode ? 20 : 60) ||
            (this.simElapsedSec - this.calmRescueStartedSec) >= 300
          ) {
            this.calmRescueActive = false;
            this.calmRescueStartedAtMs = null;
            this.lastCalmRescueEndedSec = this.simElapsedSec;
            this._roomAction('calm_rescue_stop', { fadeSec: 20 });
            this._logEvent('Rhythm settled again: gently fading calm rescue audio back down.');
          }
        }
      }

      // 6c. Armband Middle-of-the-Night Awakening (WASO) Back-to-Sleep Assist:
      //     Ignores brief 5-15s roll-overs & motionless REM dreams; once genuinely awake for 45s (at least 30 min before wake),
      //     smoothly swells calming back-to-sleep warmth + breathing sync overlay (pitch-dark, strictly <= Bose ceiling)
      //     and automatically glides back down into soft REM-safe mode once the armband confirms you are back asleep!
      const minsLeftToWake = this.simulatedMode
        ? (wakeUpMin - elapsedMin)
        : (typeof this.scheduledWakeAtMs === 'number' ? (this.scheduledWakeAtMs - Date.now()) / 60000 : 120);
      const hrAboveNadir = reading.hr !== null && this.lowestHr !== null ? reading.hr - this.lowestHr : 0;
      const hrMeanAboveNadir = hrMean60 !== null && this.lowestHr !== null ? hrMean60 - this.lowestHr : 0;
      const nearAwakeHr = this.awakeHrBaseline !== null && reading.hr !== null && reading.hr >= this.awakeHrBaseline - 2.0;
      const inQuietRem = this.phase === PHASES.REM_SLEEP && (reading.movement ?? 0) < 8;

      if (!this.nightWakeAssistActive) {
        const canEnterWaso =
          minsLeftToWake > 30 &&
          asleepMin >= (this.simulatedMode ? 10 : 15) &&
          (this.simElapsedSec - this.lastWasoEndedSec) >= (this.simulatedMode ? 30 : 240) &&
          this.settings.onsetSoundMode &&
          this.settings.onsetSoundMode !== 'off';
        const awakeCue =
          canEnterWaso &&
          reading.present !== false &&
          this.sensorContactLostSec === 0 &&
          !inQuietRem &&
          (((reading.movement ?? 0) >= 8 && hrAboveNadir >= 4.5) ||
            ((this.phase === PHASES.PAUSED_STIR || this.arousalRefractorySec > 0) && hrAboveNadir >= 5.0) ||
            hrMeanAboveNadir >= 7.5 ||
            (nearAwakeHr && hrAboveNadir >= 5.0));
        if (awakeCue) {
          this.wasoAwakeSec += dtSec;
        } else {
          this.wasoAwakeSec = Math.max(0, this.wasoAwakeSec - dtSec * 0.6);
        }
        if (this.wasoAwakeSec >= (this.simulatedMode ? 10 : 45)) {
          this.nightWakeAssistActive = true;
          this.nightWakeAssistCount++;
          this.wasoStartedSec = this.simElapsedSec;
          this.wasoStartedAtMs = this.simulatedMode ? null : Date.now();
          this.wasoAwakeSec = 0;
          this.wasoCalmBackSec = 0;
          this.deepStableSec = 0;
          const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
          this._roomAction('night_wake_assist_start', {
            volumePct: this.onsetStartCeilingPct ?? this.settings.onsetVolumePct ?? 24,
            floorRatio,
          });
          this._logEvent('Middle-of-the-night awakening detected by armband: gently swelling calming back-to-sleep sound and breathing sync overlay (staying pitch-dark and below your Bose ceiling).');
        }
      } else {
        const settledBackAsleep =
          !sensorContactLost &&
          isStill &&
          !moving &&
          (steadiness ?? 0) >= 68 &&
          hrAboveNadir <= 4.5;
        if (settledBackAsleep) {
          this.wasoCalmBackSec += dtSec;
        } else if (moving || hrAboveNadir >= 7.0) {
          this.wasoCalmBackSec = Math.max(0, this.wasoCalmBackSec - dtSec * 1.5);
        } else {
          this.wasoCalmBackSec = Math.max(0, this.wasoCalmBackSec - dtSec * 0.35);
        }
        if (
          this.wasoCalmBackSec >= (this.simulatedMode ? 25 : 240) ||
          (this.simElapsedSec - this.wasoStartedSec) >= 2100 ||
          minsLeftToWake <= 30
        ) {
          this.nightWakeAssistActive = false;
          this.wasoStartedAtMs = null;
          this.wasoCalmBackSec = 0;
          this.lastWasoEndedSec = this.simElapsedSec;
          const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
          this._roomAction('night_wake_assist_end', { floorRatio, allNight: this._isAllNightAudioMode() });
          this._logEvent(
            this._isAllNightAudioMode()
              ? 'Back asleep confirmed by armband: gliding back down into soft REM-safe overnight mode.'
              : 'Back asleep confirmed by armband: smoothly fading back-to-sleep sound silent again.'
          );
        }
      }

      // REM Dream-Sleep Detection: Physical muscle atonia (stillness) + elevated HR/respiratory non-stationarity
      const hasLiveHr = reading.present !== false && this._hrWindow60.length >= 6;
      const cyclePosMin = ((asleepMin - 20) % 90 + 90) % 90;
      const ultradianRemFallback = !hasLiveHr && this.hrBaseline === null && asleepMin >= 55 && cyclePosMin >= (asleepHours >= 3.5 ? 42 : 64);
      const biometricRemSignature =
        hasLiveHr &&
        isStill &&
        !moving &&
        asleepMin >= (this.simulatedMode ? 12 : 35) &&
        (reading.irregularFlag === true ||
          hrStd60 >= 2.15 ||
          hrIqr180 >= 3.4 ||
          brCv >= 0.135 ||
          (asleepHours >= 3.5 &&
            this.lowestHr !== null &&
            hrMean60 - this.lowestHr >= 3.5 &&
            (hrStd60 >= 1.65 || brCv >= 0.095)));
      const isRemCandidate = biometricRemSignature || ultradianRemFallback;

      const remEnterNeed = this.simulatedMode ? 10 : 35;
      const remExitNeed = this.simulatedMode ? 16 : 60;

      if (isRemCandidate) {
        this.remEntrySec = Math.min(remEnterNeed + 25, this.remEntrySec + dtSec);
        this.remExitCalmSec = 0;
      } else {
        this.remEntrySec = Math.max(0, this.remEntrySec - dtSec * 1.5);
        if (isStill && !moving && (steadiness ?? 0) >= 72) {
          this.remExitCalmSec += dtSec;
        }
      }

      const nearNightlyNadir = this.lowestHr === null || hrMean60 === null || hrMean60 <= this.lowestHr + 3.0;
      const inDeepWindow = asleepHours <= Math.max(3.5, Number(this.settings.activeWindowHours || 3.5));
      if (this.phase === PHASES.REM_SLEEP) {
        if (moving) {
          this.safetyPauses++;
          this.cooldownSec = this.settings.cooldownSec;
          this.remEntrySec = 0;
          this.remExitCalmSec = 0;
          this._setPhase(PHASES.PAUSED_STIR, 'Body movement detected: holding smooth whisper-quiet cushion while you settle.');
        } else if (!isRemCandidate && this.remExitCalmSec >= remExitNeed) {
          this.remEntrySec = 0;
          this.remExitCalmSec = 0;
          this._setPhase(PHASES.ASLEEP_LIGHT, 'REM dream cycle completed cleanly: returning to quiet NREM sleep.');
        } else {
          this.remSleepTotalSec += dtSec;
        }
      } else if (isRemCandidate && this.remEntrySec >= remEnterNeed && !moving) {
        this.deepStableSec = 0;
        this.remSleepTotalSec += dtSec;
        this._setPhase(
          PHASES.REM_SLEEP,
          this._isAllNightAudioMode()
            ? 'REM dream sleep detected: softening to a flat <195 Hz Velvet Horizon to protect continuous unbroken REM.'
            : 'REM dream sleep detected: keeping bedroom 100% pitch-dark and silent to protect continuous REM.'
        );
      } else if (this.phase === PHASES.DEEP_SLEEP) {
        if ((!inDeepWindow && this.settings.deepPinkEnabled === true) || !nearNightlyNadir) {
          this._setPhase(PHASES.ASLEEP_LIGHT, 'Shifted from deep slow-wave trough into quiet light sleep.');
        } else if (safetyBreak) {
          if (outOfRange) {
            // Armband briefly slipped off skin: pause bursts safely WITHOUT wiping out deep-sleep lock progress!
            this.deepStableSec = Math.max(0, this.deepStableSec - 12);
            this.cooldownSec = Math.min(10, this.settings.cooldownSec);
            this._setPhase(PHASES.PAUSED_STIR, 'Armband contact paused briefly: holding your exact sleep spot until contact returns.');
          } else {
            this.safetyPauses++;
            this.deepStableSec = 0;
            this.cooldownSec = this.settings.cooldownSec;
            const reason = moving
              ? 'body movement'
              : irregular
                ? 'REM / breathing shift'
                : 'light sleep stir';
            this._setPhase(PHASES.PAUSED_STIR, `Smoothing audio immediately (${reason}).`);
          }
        } else {
          this.deepSleepTotalSec += dtSec;
          if (this.settings.deepPinkEnabled === true && inDeepWindow) this._maybeScheduleBurst(now, reading);
        }
      } else if (this.phase === PHASES.PAUSED_STIR || this.phase === PHASES.ASLEEP_LIGHT) {
        this.lightSleepTotalSec += dtSec;
        if (this.cooldownSec > 0) {
          this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
        } else if (
          (this.simulatedMode || (hasLiveHr && this.biometricSleepVerified)) &&
          !isRemCandidate &&
          nearNightlyNadir &&
          this.arousalRefractorySec <= 0 &&
          !safetyBreak &&
          isStill &&
          pulseSettled &&
          (steadiness ?? 0) >= 74 &&
          (reading.br === null || reading.brMeasured === false || reading.br <= this.settings.maxBreathRate)
        ) {
          this.deepStableSec += dtSec;
          const reqSec = this.simulatedMode
            ? Math.min(90, this.settings.stableMinutesRequired * 60)
            : this.settings.stableMinutesRequired * 60;
          if (this.deepStableSec >= reqSec) {
            if (this.settings.deepPinkEnabled === true && inDeepWindow) {
              this._setPhase(PHASES.DEEP_SLEEP, 'Steady deep sleep locked in: playing whisper-soft paired 50 ms pink-noise pulses.');
            } else if (this._isAllNightAudioMode()) {
              this._setPhase(PHASES.DEEP_SLEEP, 'Steady deep sleep locked in: holding whisper-soft <245 Hz Velvet Horizon deep resonance.');
            } else {
              this._setPhase(PHASES.DEEP_SLEEP, 'Steady deep sleep locked in: keeping bedroom 100% pitch-dark and silent.');
            }
          }
        } else if (!sensorContactLost) {
          this.deepStableSec = Math.max(0, this.deepStableSec - dtSec * 0.4);
        }
      }

      // Drive live closed-loop biometric parameters on All-Night Velvet Horizon & Synced Pacer Add-On
      let bioStage = 'nrem_light';
      if (this.nightmareSootheActive) {
        bioStage = 'nightmare_soothe';
      } else if (this.nightWakeAssistActive) {
        bioStage = 'night_wake_soothe';
      } else if (acuteArousal || this.phase === PHASES.PAUSED_STIR) {
        bioStage = 'micro_arousal';
      } else if (this.phase === PHASES.REM_SLEEP || isRemCandidate) {
        bioStage = 'rem_velvet';
      } else if (this.phase === PHASES.DEEP_SLEEP) {
        bioStage = 'nrem_deep';
      }
      this.currentBioAudioStage = bioStage;
      this._roomAction('biometric_audio_update', {
        stage: bioStage,
        liveHr: reading.present !== false ? reading.hr : null,
        liveBr: reading.br,
        floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
        lateNight: asleepHours >= 4.5,
      });
    } else if (this.asleepConfirmed && this.asleepAtElapsedSec !== null && this.didSunrise) {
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
        remMinutes: Math.round((this.remSleepTotalSec || 0) / 60),
        lightMinutes: Math.round(this.lightSleepTotalSec / 60),
        burstCount: this.burstCount,
        safetyPauses: this.safetyPauses,
        sunsetProgress: this.didSunsetStart ? Math.min(1, elapsedMin / Math.max(1, this.activeSunsetDurationMin)) : 0,
        sunriseProgress:
          this.didSunrise && this.sunriseElapsedSec !== null
            ? Math.min(1, (this.simElapsedSec - this.sunriseElapsedSec) / 60 / Math.max(1, this.settings.sunriseDurationMin))
            : 0,
        preHeatActive: this.didPreHeat && !this.didHeatAutoOff,
        sleepConfidencePct: this.sleepConfidencePct || 0,
        biometricSleepVerified: !!this.biometricSleepVerified,
      });
    }
  }

  _transitionToAsleep(reason) {
    this.cancelOnsetRampTimer();
    this._setPhase(PHASES.ASLEEP_LIGHT, reason);
    if (this._hrWindow60.length >= 3) {
      const sleepAnchorHr = this._hrWindow60.reduce((a, x) => a + x.hr, 0) / this._hrWindow60.length;
      this.hrBaseline = sleepAnchorHr;
      this.tonicHrAvg = sleepAnchorHr;
      this.lowestHr = sleepAnchorHr;
    }
    if (!this.onsetAudioFaded) {
      this.onsetAudioFaded = true;
      if (this._isAllNightAudioMode()) {
        const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
        this._roomAction('onset_transition_overnight', {
          floorRatio,
          ceilingVolumePct: this.onsetStartCeilingPct ?? this.settings.onsetVolumePct ?? 24,
        });
      } else {
        this._roomAction('onset_audio_fade_off', { fadeSec: this.settings.onsetFadeOutSec });
      }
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

  _evaluateEpochTrajectory(count = 7) {
    if (!this._epochs30 || this._epochs30.length < count) {
      return { ready: false, maxBounce: 99, netDrift: 99 };
    }
    const slice = this._epochs30.slice(-count);
    let minSeen = slice[0].meanHr;
    let maxBounce = 0;
    for (let i = 1; i < slice.length; i++) {
      const m = slice[i].meanHr;
      if (m < minSeen) {
        minSeen = m;
      } else if (m - minSeen > maxBounce) {
        maxBounce = m - minSeen;
      }
    }
    const netDrift = slice[slice.length - 1].meanHr - slice[0].meanHr;
    return { ready: true, maxBounce, netDrift };
  }

  _maybeScheduleBurst(now, reading) {
    // Hard triple-lock: NEVER play pink-noise bursts unless explicitly enabled AND biometric sleep is verified AND live pulse is on-wrist!
    if (this.settings.deepPinkEnabled !== true) return;
    if (!this.simulatedMode && (!this.biometricSleepVerified || reading.present === false || typeof reading.hr !== 'number' || reading.hr <= 35)) {
      return;
    }
    if (this.settings.burstMode === 'breath' && reading.hasWaveform && typeof reading.phase === 'number') {
      const br = reading.br || 12;
      const radPerSec = (br / 60) * Math.PI * 2;
      const leadRad = (this.settings.btLatencyMs / 1000) * radPerSec;
      const target = (Math.PI / 2 - leadRad + Math.PI * 2) % (Math.PI * 2);
      const rawDiff = Math.abs(reading.phase - target);
      const diff = Math.min(rawDiff, Math.PI * 2 - rawDiff);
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
    const totalSleepMin = Math.round((this.deepSleepTotalSec + (this.remSleepTotalSec || 0) + this.lightSleepTotalSec) / 60);
    return {
      totalDurationMin: Math.round(this.simElapsedSec / 60),
      totalSleepMin,
      timeToFallAsleepMin: this.asleepAtElapsedSec !== null ? Math.round(this.asleepAtElapsedSec / 60) : null,
      deepSleepMin: Math.round(this.deepSleepTotalSec / 60),
      remSleepMin: Math.round((this.remSleepTotalSec || 0) / 60),
      lightSleepMin: Math.round(this.lightSleepTotalSec / 60),
      burstCount: this.burstCount,
      safetyPauses: this.safetyPauses,
      coldRescues: this.coldRescueCount,
      overheatBlocks: this.overheatBlockCount,
      onsetSoundMode: this.settings?.onsetSoundMode || 'biometric_rem_hum',
      fixedRateHz: Number(this.settings?.fixedRateHz || 0.93),
      heatSource: this.settings?.heatSource || 'fireplace_only',
      preHeatTriggered: this.didPreHeat,
      sunriseTriggered: this.didSunrise,
      simulated: !!this.simulatedMode,
    };
  }
}
