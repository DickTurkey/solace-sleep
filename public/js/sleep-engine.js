/**
 * sleep-engine.js — Complete Overnight Sleep-Stage & Bedroom Automation Engine.
 *
 * Orchestrates the entire human overnight cycle:
 *  1. FALLING_ASLEEP: Zero-blue sunset ramp + science-backed falling-asleep audio
 *     (+ optional bed cooling pad pre-cool).
 *  2. ASLEEP_LIGHT: Sleep onset confirmed -> smoothly fades falling-asleep audio OFF,
 *     turns sunset lamp OFF, triggers Wall AC Sleep Cool (+ display off), sets bed pad
 *     to night cooling level.
 *  3. DEEP_SLEEP: Calm low heart rate + slow metronome-steady breathing for stable
 *     minutes inside the first N hours -> activates rhythmic 0.8 Hz pink-noise bursts.
 *  4. PAUSED_STIR: Instant burst shutoff on movement, HR jump, or irregular breathing;
 *     triggers Wall AC Cold Guard if late-night restlessness suggests you're getting chilly.
 *  5. WAKE_PREHEAT: Fires `heatLeadTimeMin` minutes BEFORE wake window -> switches
 *     Wall AC Cool OFF, turns Bed Cooler Pad OFF early, and fires Fireplace Heat
 *     (and/or Wall AC Heat Boost) so the room is warm before you wake!
 *  6. SUNRISE_WAKE: Triggers inside wake window the moment light sleep is detected ->
 *     exponential real-dawn LIFX sunrise curve (t^2.2) + optional gentle wake chime +
 *     automatic post-wake heat shutoff.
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
  IDLE: { label: 'Ready for Bed', badge: 'Standby', color: '#9d8df1', orb: 'idle' },
  FALLING_ASLEEP: { label: 'Settling Into Sleep', badge: 'Sunset & Audio', color: '#f29263', orb: 'sunset' },
  ASLEEP_LIGHT: { label: 'Asleep — Light / Dream', badge: 'Quiet Sleep', color: '#6fa8dc', orb: 'light' },
  DEEP_SLEEP: { label: 'Deep Restorative Sleep', badge: 'Pink Noise Active', color: '#64c4b8', orb: 'deep' },
  PAUSED_STIR: { label: 'Light Stir — Paused', badge: 'Safety Pause', color: '#e9c46a', orb: 'light' },
  WAKE_PREHEAT: { label: 'Pre-Heating Room', badge: 'Warming Up', color: '#f4a261', orb: 'preheat' },
  SUNRISE_WAKE: { label: 'Sunrise Wake-Up', badge: 'Morning Light', color: '#ffd166', orb: 'sunrise' },
};

export class OvernightSleepEngine {
  constructor(callbacks) {
    // callbacks: { onPhaseChange, onBurstDue, onRoomAction, onEvent, onMetrics, onSessionComplete }
    this.cb = callbacks;
    this.phase = PHASES.IDLE;
    this.running = false;
    this.settings = null;
    this._resetState();
  }

  _resetState() {
    this.sessionId = null;
    this.startedAtMs = null;
    this.simElapsedSec = 0;
    this.lastTickMs = null;
    this.hrBaseline = null;
    this.lowestHr = null;
    this.breathHistory = [];
    this.rmssdHistory = [];
    this.timeline = [];
    this.events = [];

    // Accumulators
    this.asleepConfirmed = false;
    this.asleepAtElapsedSec = null;
    this.onsetAudioFaded = false;
    this.calmForAsleepSec = 0;
    this.deepStableSec = 0;
    this.cooldownSec = 0;
    this.deepSleepTotalSec = 0;
    this.lightSleepTotalSec = 0;
    this.burstCount = 0;
    this.safetyPauses = 0;
    this.lastBurstTs = 0;
    this.pairPulseIndex = 0; // 0 = first pulse of pair, 1 = second pulse (1.25s later), then 2.75s rest (Ngo 2015)
    this.lastPhase = null;
    this.breathCycles = 0;
    this.lastBreathTriggerCycle = -1;

    // Room automation one-shot flags
    this.didSunsetStart = false;
    this.didSleepAcCool = false;
    this.didBedPadNight = false;
    this.didColdGuard = false;
    this.coldRescueCount = 0;
    this.lastColdRescueSec = -9999;
    this.coldRescueOffAtSec = null;
    this.rmssdBaseline = null;
    this.tonicHrAvg = null;
    this.tonicRmssdAvg = null;
    this.stirTimestampsSec = [];
    this.lastStirRecordSec = -9999;
    this.didHeatStressGuard = false;
    this.didBedPadWakeOff = false;
    this.didPreHeat = false;
    this.didDownstairsHeat = false;
    this.didDownstairsHeatOff = false;
    this.didCatPadOn = false;
    this.didCatPadOff = false;
    this.didTvNightMode = false;
    this.didTvSleepOff = false;
    this.didTvMorningRestore = false;
    this.didPandoraMorning = false;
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

  updateSettings(settings) {
    this.settings = { ...settings };
  }

  start(settings, opts = {}) {
    this.settings = { ...settings };
    this._resetState();
    this.running = true;
    this.sessionId = 'slp_' + Date.now().toString(36);
    this.startedAtMs = Date.now();
    this.lastTickMs = this.startedAtMs;
    this.simulatedMode = !!opts.simulated;
    this.targetNightHours = opts.targetNightHours || this._computeNightDurationHours();

    this._setPhase(PHASES.FALLING_ASLEEP, 'Goodnight — starting zero-blue sunset and falling-asleep sound.');

    // Trigger Bedtime room actions
    if (this.settings.lightEnabled) {
      this.didSunsetStart = true;
      this._roomAction('sunset_start', {
        durationMin: this.settings.sunsetDurationMin,
        startWarmthK: this.settings.sunsetStartWarmthK,
        endZeroBlueRed: this.settings.sunsetEndZeroBlueRed,
      });
    }
    if (this.settings.bedPadEnabled && this.settings.bedPadPreCoolEnabled) {
      this._roomAction('bed_pad_precool', { level: 'high' });
    }
    if (this.settings.catPadEnabled && this.settings.catPadAutoOnAtBedtime) {
      this.didCatPadOn = true;
      this._roomAction('cat_pad_on', { plugIp: this.settings.catPadPlugIp || '' });
      this._logEvent("Turned on your cat's heated pad in his room so he curls up cozy and leaves you alone all night.");
    }
    if (this.settings.rokuTvEnabled && this.settings.rokuTvNightModeAtBedtime) {
      this.didTvNightMode = true;
      this._roomAction('tv_night_mode_on', {
        ip: this.settings.rokuTvIp || '',
        macro: this.settings.rokuTvNightMacro || 'Info,Down,Select,Down,Right,Back',
        delayMs: this.settings.rokuTvStepDelayMs || 600,
      });
      this._logEvent('Following your sunset timeline: if your Roku TV is on, switching it to warm no-blue-light mode.');
    }
  }

  markTvNightModeSkipped() {
    this.didTvNightMode = false;
    this._logEvent('Roku TV was already off at bedtime — skipping morning picture reset.');
  }

  notifyArmbandRemoved() {
    if (!this.running || !this.settings) return;
    const elapsedMin = this.simElapsedSec / 60;
    const wakeWindowStartMin = this.targetNightHours * 60;
    const inMorningWindow = this.didSunrise || elapsedMin >= Math.max(60, wakeWindowStartMin - 30);
    if (!inMorningWindow) return;
    this._triggerMorningTvRestore('Armband taken off in the morning');
    if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
      this._triggerMorningPandora('Armband taken off in the morning');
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
    this._logEvent('Morning armband removal detected: waking Roku TV briefly to restore Normal picture settings, then turning it cleanly back off.');
  }

  _triggerMorningPandora(reason) {
    if (this.didPandoraMorning || !this.settings?.pandoraEnabled) return;
    this.didPandoraMorning = true;
    this._roomAction('stop_sleep_audio', { reason });
    this._roomAction('pandora_play', {
      stationUrl: this.settings.pandoraStationUrl || 'https://www.pandora.com',
      reason,
    });
    this._logEvent('Good morning! Switching your Bluetooth speaker over to your Pandora station.');
  }

  stop(saveReport = true) {
    if (!this.running) return null;
    const elapsedMin = this.simElapsedSec / 60;
    const wakeWindowStartMin = this.targetNightHours * 60;
    if (this.didSunrise || elapsedMin >= Math.max(60, wakeWindowStartMin - 30)) {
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
    const parseHM = (str, fallback) => {
      const m = String(str || fallback).match(/^(\d{1,2}):(\d{2})$/);
      return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
    };
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const wakeStart = parseHM(this.settings?.wakeWindowStart, '06:15');
    let diff = wakeStart - nowMin;
    if (diff <= 30) diff += 1440;
    return Math.max(1.5, Math.min(11, diff / 60));
  }

  /**
   * Process a live or simulated biometric tick.
   * reading = { t, hr, rmssd, br, movement, present, wave, phase, hasWaveform, simDtSec? }
   */
  ingest(reading) {
    if (!this.running || !this.settings) return;
    const now = reading.t || Date.now();
    const dtSec =
      typeof reading.simDtSec === 'number'
        ? reading.simDtSec
        : this.lastTickMs
          ? Math.min(2.5, Math.max(0.05, (now - this.lastTickMs) / 1000))
          : 0.2;
    this.lastTickMs = now;
    this.simElapsedSec += dtSec;

    const elapsedHours = this.simElapsedSec / 3600;
    const elapsedMin = this.simElapsedSec / 60;
    const wakeWindowStartMin = this.targetNightHours * 60;
    const wakeWindowSpanMin = this._wakeWindowSpanMinutes();
    const wakeWindowEndMin = wakeWindowStartMin + wakeWindowSpanMin;

    // 1. Track vitals (separating slow tonic baseline from acute phasic spikes — Okamoto-Mizuno 2009; Kräuchi 2025; O'Connor 2025)
    if (typeof reading.hr === 'number' && !Number.isNaN(reading.hr)) {
      if (this.hrBaseline === null) this.hrBaseline = reading.hr;
      if (this.lowestHr === null || reading.hr < this.lowestHr) this.lowestHr = reading.hr;
      if (reading.movement < this.settings.movementCutoffPct && Math.abs(reading.hr - this.hrBaseline) < this.settings.hrJumpStopBpm) {
        this.hrBaseline = this.hrBaseline * 0.99 + reading.hr * 0.01;
        this.tonicHrAvg = this.tonicHrAvg === null ? reading.hr : this.tonicHrAvg * 0.995 + reading.hr * 0.005;
      }
    }
    if (typeof reading.rmssd === 'number' && !Number.isNaN(reading.rmssd)) {
      this.rmssdHistory.push(reading.rmssd);
      if (this.rmssdHistory.length > 180) this.rmssdHistory.shift();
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
    const steadiness = this._computeSteadiness(reading.irregularFlag);
    this.currentSteadiness = steadiness;

    if (reading.hasWaveform && typeof reading.phase === 'number') {
      if (this.lastPhase !== null && reading.phase < this.lastPhase - Math.PI) this.breathCycles++;
      this.lastPhase = reading.phase;
    }

    // 2. Check sleep-onset detection (Stage 1 -> Stage 2)
    const hrCalm = reading.hr !== null && this.hrBaseline !== null && reading.hr <= this.hrBaseline + 2;
    const isStill = reading.present !== false && (reading.movement ?? 0) < this.settings.movementCutoffPct;
    const brSlow = reading.br === null || reading.br <= this.settings.maxBreathRate + 1.5;

    if (!this.asleepConfirmed) {
      if (isStill && hrCalm && brSlow && steadiness >= 68) {
        this.calmForAsleepSec += dtSec;
      } else {
        this.calmForAsleepSec = Math.max(0, this.calmForAsleepSec - dtSec * 0.5);
      }

      const onsetNeedSec = this.simulatedMode ? 180 : 300; // 5 calm minutes confirms sleep onset
      const tvAutoOffSec = this.simulatedMode ? 110 : 180; // 3 calm minutes -> drifting off -> auto-turn TV off!
      const fallbackTriggered = elapsedMin >= this.settings.onsetFallbackTimerMin;

      if (
        !this.didTvSleepOff &&
        this.settings.rokuTvEnabled &&
        this.settings.rokuTvAutoOffOnSleep &&
        this.calmForAsleepSec >= tvAutoOffSec
      ) {
        this.didTvSleepOff = true;
        this._roomAction('tv_power_off', {
          ip: this.settings.rokuTvIp || '',
          usedNightMode: this.didTvNightMode,
        });
        this._logEvent('Armband shows you are about to fall asleep — automatically turning your Roku TV off.');
      }

      if (this.calmForAsleepSec >= onsetNeedSec || fallbackTriggered) {
        this.asleepConfirmed = true;
        this.asleepAtElapsedSec = this.simElapsedSec;
        this._transitionToAsleep(fallbackTriggered ? 'Timer reached — transitioning to quiet sleep.' : 'Sleep detected — fading falling-asleep audio off and cooling bedroom.');
      }
    }

    // 3. Check Pre-Wake Bed Pad Shutoff (early so bed warms gently)
    if (
      this.settings.bedPadEnabled &&
      !this.didBedPadWakeOff &&
      elapsedMin >= wakeWindowStartMin - this.settings.bedPadAutoOffBeforeWakeMin
    ) {
      this.didBedPadWakeOff = true;
      this._roomAction('bed_pad_off', { reason: 'Pre-wake bed warming' });
      this._logEvent('Bed cooling pad turned off early so your mattress warms naturally.');
    }

    // 4. Check Pre-Wake Room Heating Lead Time (Devin's Fireplace / Wall AC Heat setting!)
    const preHeatTriggerMin = Math.max(5, wakeWindowStartMin - this.settings.heatLeadTimeMin);
    if (this.settings.heatEnabled && !this.didPreHeat && elapsedMin >= preHeatTriggerMin) {
      this.didPreHeat = true;
      this.preHeatElapsedSec = this.simElapsedSec;
      // Always shut off Wall AC Cooling before turning on Heat!
      if (this.settings.acEnabled) {
        this._roomAction('ac_off', { reason: 'Switching to pre-wake heat' });
      }
      this._roomAction('preheat_start', {
        source: this.settings.heatSource,
        leadTimeMin: this.settings.heatLeadTimeMin,
      });
      if (this.phase !== PHASES.SUNRISE_WAKE) {
        const srcName =
          this.settings.heatSource === 'both_boost'
            ? 'Fireplace + Wall AC Heat Boost'
            : this.settings.heatSource === 'ac_heat_only'
              ? 'Wall AC Heat'
              : 'Fireplace Heat';
        this._setPhase(PHASES.WAKE_PREHEAT, `Pre-heating room (${this.settings.heatLeadTimeMin} min early) via ${srcName}.`);
      }
    }

    // If using 'both_boost', shut off AC heat boost after quick warm-up while fireplace finishes
    if (
      this.didPreHeat &&
      !this.didAcBoostOff &&
      this.settings.heatSource === 'both_boost' &&
      this.preHeatElapsedSec !== null &&
      (this.simElapsedSec - this.preHeatElapsedSec) / 60 >= this.settings.heatAcBoostShutoffMin
    ) {
      this.didAcBoostOff = true;
      this._roomAction('ac_heat_boost_off', {});
      this._logEvent('Wall AC heat boost off — letting fireplace maintain cozy morning warmth.');
    }

    // 4b. Downstairs Morning Coffee Pre-Heat (2nd BestCon Puck Downstairs!)
    const dsTriggerMin = Math.max(5, wakeWindowStartMin - (this.settings.downstairsHeatLeadTimeMin ?? 30));
    if (this.settings.downstairsHeatEnabled && !this.didDownstairsHeat && elapsedMin >= dsTriggerMin) {
      this.didDownstairsHeat = true;
      this._roomAction('downstairs_heat_on', { leadTimeMin: this.settings.downstairsHeatLeadTimeMin ?? 30 });
      this._logEvent(`Pre-heating downstairs (${this.settings.downstairsHeatLeadTimeMin ?? 30} min early) so it's warm when you grab your morning coffee!`);
    }

    // 5. Check Wake Window -> Light-Sleep-Synced Sunrise!
    const inWakeWindow = elapsedMin >= wakeWindowStartMin;
    const isLightSleepCue =
      !this.settings.smartLightSleepWake ||
      this.phase === PHASES.ASLEEP_LIGHT ||
      this.phase === PHASES.PAUSED_STIR ||
      this.phase === PHASES.WAKE_PREHEAT ||
      (reading.hr !== null && this.lowestHr !== null && reading.hr >= this.lowestHr + 4) ||
      elapsedMin >= wakeWindowEndMin;

    if (inWakeWindow && !this.didSunrise && isLightSleepCue) {
      this.didSunrise = true;
      this.sunriseElapsedSec = this.simElapsedSec;
      this._setPhase(PHASES.SUNRISE_WAKE, 'Light sleep caught in wake window — starting slow exponential sunrise.');
      if (this.settings.lightEnabled && this.settings.sunriseEnabled) {
        this._roomAction('sunrise_start', {
          durationMin: this.settings.sunriseDurationMin,
          startPct: this.settings.sunriseStartPct,
          maxPct: this.settings.sunriseMaxPct,
          endWarmthK: this.settings.sunriseEndWarmthK,
        });
      }
    }

    // Wake chime & post-wake automatic heat shutoff
    if (this.didSunrise && this.sunriseElapsedSec !== null) {
      const sinceSunriseMin = (this.simElapsedSec - this.sunriseElapsedSec) / 60;
      if (!this.didWakeChime && this.settings.wakeChimeEnabled && sinceSunriseMin >= this.settings.sunriseDurationMin) {
        this.didWakeChime = true;
        this._roomAction('wake_chime', { volumePct: this.settings.wakeChimeVolumePct });
        this._logEvent('Sunrise complete — playing gentle harmonic morning chime.');
      }
      if (!this.didHeatAutoOff && this.settings.heatEnabled && sinceSunriseMin >= this.settings.sunriseDurationMin + this.settings.heatAutoOffAfterWakeMin) {
        this.didHeatAutoOff = true;
        this._roomAction('preheat_off', { source: this.settings.heatSource });
        this._logEvent('Auto shutoff: turned off morning room heating.');
      }
      if (!this.didCatPadOff && this.settings.catPadEnabled && this.settings.catPadAutoOffAtWake && sinceSunriseMin >= this.settings.sunriseDurationMin + 15) {
        this.didCatPadOff = true;
        this._roomAction('cat_pad_off', { plugIp: this.settings.catPadPlugIp || '' });
        this._logEvent("Morning auto-off: turned off your cat's heated pad.");
      }
      if (!this.didDownstairsHeatOff && this.settings.downstairsHeatEnabled && sinceSunriseMin >= this.settings.sunriseDurationMin + (this.settings.downstairsHeatAutoOffAfterWakeMin ?? 60)) {
        this.didDownstairsHeatOff = true;
        this._roomAction('downstairs_heat_off', {});
        this._logEvent('Auto shutoff: turned off downstairs morning coffee pre-heat.');
      }
    }

    // 5b. Morning Armband Removal (Roku TV Picture Restore) & Up-and-Moving (Pandora on Bose Speaker!)
    const inMorningWindow = this.didSunrise || elapsedMin >= Math.max(60, wakeWindowStartMin - 30);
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
      const moveNeed = this.simulatedMode ? 10 : 20;

      if (this.morningBandRemovedSec >= bandOffNeed) {
        this._triggerMorningTvRestore('Armband removed in the morning');
        if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnBandOff) {
          this._triggerMorningPandora('Armband removed in the morning');
        }
      }

      if (this.settings.pandoraEnabled && this.settings.pandoraTriggerOnMoving && this.morningMovingSec >= moveNeed) {
        this._triggerMorningPandora('Up and moving in the morning');
      }
    }

    // 6. Medically-Exact Body-Driven Cold Rescue vs. Overheating Guard
    //    Peer-reviewed physiology (Okamoto-Mizuno 2009/2012; Kuo 2014; Hong 2016; Ko & Lee 2018;
    //    Herberger 2024; Kräuchi 2025; O'Connor/Xu 2025):
    //    - Getting TOO HOT elevates tonic NREM HR (+4-5+ bpm) & crushes RMSSD -> NEVER fire heat!
    //    - Getting TOO COLD lowers tonic NREM HR (cold bradycardia) early, then hits REM HARDEST
    //      in hours 3.25-7.5 via clustered tossing/micro-arousals (+80% movement, 2x awakenings)
    //      and sharp NREM->REM HR/LF:HF autonomic flips!
    if (this.coldRescueOffAtSec !== null && this.simElapsedSec >= this.coldRescueOffAtSec && !this.didPreHeat) {
      this.coldRescueOffAtSec = null;
      this._roomAction('cold_rescue_heat_off', { reason: 'Room warmed back into comfort zone' });
      this._logEvent('Cold Rescue warm-up finished — turned heat back off so you never overheat.');
    }

    //    Track micro-arousal / restlessness clusters over a rolling 20-min window
    const acuteStir =
      (reading.movement ?? 0) >= this.settings.movementCutoffPct ||
      steadiness < 62;
    if (this.asleepConfirmed && acuteStir && this.simElapsedSec - this.lastStirRecordSec >= 90) {
      this.lastStirRecordSec = this.simElapsedSec;
      this.stirTimestampsSec.push(this.simElapsedSec);
    }
    while (this.stirTimestampsSec.length && this.simElapsedSec - this.stirTimestampsSec[0] > 1200) {
      this.stirTimestampsSec.shift();
    }

    //    Overheating Safety Interlock (O'Connor/Xu 2025 PMC12751657):
    //    Elevated tonic calm HR (+4 bpm over lowest settled HR) + chronically depressed tonic RMSSD = HEAT STRESS!
    const tonicOverheated =
      this.tonicHrAvg !== null &&
      this.lowestHr !== null &&
      this.tonicHrAvg - this.lowestHr >= 4.0 &&
      (this.tonicRmssdAvg === null || this.rmssdBaseline === null || this.tonicRmssdAvg < this.rmssdBaseline * 0.80);

    if (
      this.asleepConfirmed &&
      tonicOverheated &&
      !this.didHeatStressGuard &&
      !this.didPreHeat &&
      !this.didSunrise &&
      elapsedHours >= 1.5
    ) {
      this.didHeatStressGuard = true;
      if (this.coldRescueOffAtSec !== null) {
        this.coldRescueOffAtSec = null;
        this._roomAction('cold_rescue_heat_off', { reason: 'Heat-stress safety shutoff' });
      }
      if (this.settings.acEnabled && this.settings.acSeasonMode === 'summer_cool') {
        this._roomAction('ac_sleep_cool', { displayOff: this.settings.acDisplayLightOff });
        this._logEvent('Armband caught heat-stress signs (rising resting HR + lower calmness) — kept heat blocked and reinforced cooling.');
      } else {
        this._logEvent('Armband caught warm/overheated resting HR — automatically keeping Cold Rescue heat blocked.');
      }
    }

    //    True Late-Night Cold-Stress Trigger (Armed at >= 3.25 hrs so early cool N3 deep sleep is preserved!)
    //    Requires NOT overheated (cool/settled tonic HR) + EITHER:
    //      (a) >= 2 restless / irregular-breathing micro-arousals within 20 min (Ko & Lee 2018; Kuo 2014), OR
    //      (b) Sharp phasic NREM->REM cold flip (+6 bpm acute jump + sudden calmness drop out of a cool tonic trough; Hong 2016)
    const coolTonicGate =
      !tonicOverheated &&
      (this.tonicHrAvg === null || this.hrBaseline === null || this.tonicHrAvg <= this.hrBaseline + 2.0);
    const phasicFlip =
      reading.hr !== null &&
      this.tonicHrAvg !== null &&
      reading.hr - this.tonicHrAvg >= 6 &&
      (reading.rmssd === null || this.tonicRmssdAvg === null || reading.rmssd < this.tonicRmssdAvg * 0.78);
    const coldFragmentationCluster = this.stirTimestampsSec.length >= 2;
    const coldRescueCue = coolTonicGate && (coldFragmentationCluster || phasicFlip);

    if (
      this.asleepConfirmed &&
      this.settings.acColdGuardEnabled &&
      this.settings.acColdGuardOnRestless &&
      !this.didPreHeat &&
      !this.didSunrise &&
      elapsedHours >= 3.25 &&
      coldRescueCue &&
      this.coldRescueCount < 3 &&
      this.simElapsedSec - this.lastColdRescueSec >= 2700 // 45-min cooldown between rescues
    ) {
      this.lastColdRescueSec = this.simElapsedSec;
      this.coldRescueCount++;
      this.stirTimestampsSec = [];
      if (this.settings.acSeasonMode === 'winter_heat_hold') {
        this.coldRescueOffAtSec = this.simElapsedSec + 12 * 60; // 12-min gentle warm-up pulse
        this._roomAction('cold_rescue_heat', { pulseMin: 12, source: this.settings.heatSource });
        this._logEvent('Armband caught late-night cold fragmentation (cool resting HR + stirring) — automatically pulsing Fireplace Heat for 12 min!');
      } else if (!this.didColdGuard) {
        this.didColdGuard = true;
        this._roomAction(this.settings.acColdGuardAction === 'turn_off' ? 'ac_off' : 'ac_step_up', {
          reason: 'Late-night cold fragmentation detected by armband',
        });
        this._logEvent('Armband caught late-night cold fragmentation — automatically eased Wall AC warmer!');
      } else {
        // Already eased AC earlier and STILL showing cold fragmentation -> fire gentle heat pulse!
        this.coldRescueOffAtSec = this.simElapsedSec + 10 * 60;
        this._roomAction('cold_rescue_heat', { pulseMin: 10, source: this.settings.heatSource });
        this._logEvent('Still showing late-night cold signs after easing AC — firing a 10-min gentle heat pulse!');
      }
    }

    //    Scheduled 4.5h backup Cold Guard in Summer Cooling Mode (before dream-sleep temp drop)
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
      });
      this._logEvent(
        this.settings.acColdGuardAction === 'turn_off'
          ? 'Cold Rescue: turned Wall AC off before early-morning dream sleep.'
          : 'Cold Rescue: bumped Wall AC temperature up before early-morning dream sleep.'
      );
    }

    // 7. Deep Sleep Detection & Pink-Noise Burst Safety Guardrails (first N hours)
    const hrJump = reading.hr !== null && this.hrBaseline !== null && reading.hr - this.hrBaseline >= this.settings.hrJumpStopBpm;
    const moving = (reading.movement ?? 0) >= this.settings.movementCutoffPct;
    const irregular = steadiness < 62;
    const outOfRange = reading.present === false;
    const safetyBreak = hrJump || moving || irregular || outOfRange;

    if (this.asleepConfirmed && !this.didSunrise) {
      const inDeepWindow = elapsedHours <= this.settings.activeWindowHours;
      if (this.phase === PHASES.DEEP_SLEEP) {
        if (!inDeepWindow) {
          this._setPhase(PHASES.ASLEEP_LIGHT, 'Deep-sleep audio window complete — staying quiet for dream sleep.');
        } else if (safetyBreak) {
          this.safetyPauses++;
          this.deepStableSec = 0;
          this.cooldownSec = this.settings.cooldownSec;
          const reason = outOfRange
            ? 'Armband contact lost'
            : moving
              ? 'Movement detected'
              : hrJump
                ? `Heart rate jumped (+${Math.round(reading.hr - this.hrBaseline)} bpm)`
                : 'Breathing rhythm shifted';
          this._setPhase(PHASES.PAUSED_STIR, `Pink noise paused immediately (${reason}).`);
        } else {
          this.deepSleepTotalSec += dtSec;
          if (this.settings.deepPinkEnabled) this._maybeScheduleBurst(now, reading);
        }
      } else if (this.phase === PHASES.PAUSED_STIR || this.phase === PHASES.ASLEEP_LIGHT) {
        this.lightSleepTotalSec += dtSec;
        if (this.cooldownSec > 0) {
          this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
        } else if (inDeepWindow && !safetyBreak && isStill && hrCalm && steadiness >= 74 && (reading.br === null || reading.br <= this.settings.maxBreathRate)) {
          this.deepStableSec += dtSec;
          const reqSec = this.simulatedMode
            ? Math.min(90, this.settings.stableMinutesRequired * 60)
            : this.settings.stableMinutesRequired * 60;
          if (this.deepStableSec >= reqSec) {
            this._setPhase(PHASES.DEEP_SLEEP, 'Deep restorative sleep locked in — fading in gentle pink-noise bursts.');
          }
        } else {
          this.deepStableSec = Math.max(0, this.deepStableSec - dtSec * 0.4);
        }
      }
    }

    // 8. Record timeline sample every 2 simulated minutes (for morning hypnogram chart)
    const bucket = Math.floor(elapsedMin / 2);
    if (bucket > this.lastTimelineBucket) {
      this.lastTimelineBucket = bucket;
      this.timeline.push({
        min: Math.round(elapsedMin),
        phase: this.phase,
        hr: reading.hr ? Math.round(reading.hr) : null,
        br: reading.br ? Number(reading.br.toFixed(1)) : null,
        rmssd: reading.rmssd || null,
      });
    }

    if (this.cb.onMetrics) {
      this.cb.onMetrics({
        phase: this.phase,
        elapsedSec: this.simElapsedSec,
        hr: reading.hr,
        hrBaseline: this.hrBaseline ? Math.round(this.hrBaseline) : null,
        rmssd: reading.rmssd,
        br: reading.br,
        steadiness,
        movement: reading.movement ?? 0,
        deepMinutes: Math.round(this.deepSleepTotalSec / 60),
        lightMinutes: Math.round(this.lightSleepTotalSec / 60),
        burstCount: this.burstCount,
        safetyPauses: this.safetyPauses,
        sunsetProgress: this.didSunsetStart ? Math.min(1, elapsedMin / Math.max(1, this.settings.sunsetDurationMin)) : 0,
        sunriseProgress:
          this.didSunrise && this.sunriseElapsedSec !== null
            ? Math.min(1, (this.simElapsedSec - this.sunriseElapsedSec) / 60 / Math.max(1, this.settings.sunriseDurationMin))
            : 0,
        preHeatActive: this.didPreHeat && !this.didHeatAutoOff,
      });
    }
  }

  _transitionToAsleep(reason) {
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
      // Trigger near inhale peak (PI/2) shifted slightly early for Bluetooth latency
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

    // Default: Ngo et al. (2015, J Neurosci PMC4412888) self-limiting 2-click slow-wave protocol:
    // 2 soft 50 ms bursts spaced 1.075 s apart (~0.93 Hz) followed by a mandatory 2.5 s refractory lockout!
    const pairGapMs = 1000 / Math.max(0.5, Math.min(1.2, this.settings.fixedRateHz || 0.93));
    const neededGapMs = this.pairPulseIndex === 1 ? pairGapMs : 2500;
    if (this.lastBurstTs === 0 || now - this.lastBurstTs >= neededGapMs) {
      this.lastBurstTs = now;
      this.pairPulseIndex = this.pairPulseIndex === 1 ? 0 : 1;
      this.burstCount++;
      if (this.cb.onBurstDue) this.cb.onBurstDue();
    }
  }

  _wakeWindowSpanMinutes() {
    const p = (s, d) => {
      const m = String(s || d).match(/^(\d{1,2}):(\d{2})$/);
      return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
    };
    let span = p(this.settings?.wakeWindowEnd, '06:45') - p(this.settings?.wakeWindowStart, '06:15');
    if (span < 0) span += 1440;
    return Math.max(10, Math.min(90, span));
  }

  _computeSteadiness(irregularFlag) {
    if (irregularFlag) return 38;
    if (this.breathHistory.length < 4) return 86;
    const vals = this.breathHistory.map((x) => x.br);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    if (mean <= 0) return 75;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    const cv = Math.sqrt(variance) / mean;
    return Math.round(Math.max(10, Math.min(100, 100 - cv * 380)));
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
    const avgRmssd = this.rmssdHistory.length
      ? Math.round(this.rmssdHistory.reduce((a, b) => a + b, 0) / this.rmssdHistory.length)
      : null;
    const totalSleepMin = Math.round((this.deepSleepTotalSec + this.lightSleepTotalSec) / 60);
    return {
      totalDurationMin: Math.round(this.simElapsedSec / 60),
      totalSleepMin,
      timeToFallAsleepMin: this.asleepAtElapsedSec !== null ? Math.round(this.asleepAtElapsedSec / 60) : null,
      deepSleepMin: Math.round(this.deepSleepTotalSec / 60),
      lightSleepMin: Math.round(this.lightSleepTotalSec / 60),
      burstCount: this.burstCount,
      safetyPauses: this.safetyPauses,
      lowestHr: this.lowestHr ? Math.round(this.lowestHr) : null,
      avgCalmnessMs: avgRmssd,
      onsetSoundMode: this.settings?.onsetSoundMode || 'breathing_ocean',
      heatSource: this.settings?.heatSource || 'fireplace_only',
      preHeatTriggered: this.didPreHeat,
      sunriseTriggered: this.didSunrise,
      simulated: !!this.simulatedMode,
    };
  }
}
