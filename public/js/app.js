/**
 * app.js — Solace Personal Sleep Sanctuary Frontend Controller.
 *
 * Connects the serene UI to:
 *  - Cloud Account & Device Sync (Cloudflare Worker + D1)
 *  - Local Bedroom Hub Bridge (Windows Surface Pro / Mac)
 *  - Science-Backed Multi-Stage Audio Engine (Bose Speaker + Headphones + Logic Pro import)
 *  - Direct Bluetooth Armband Manager + 8-Hour Fast-Forward Sleep Simulator
 *  - Overnight Sleep-Stage & Bedroom Automation Engine (LIFX, Wall AC, Fireplace Heat, Bed Pad)
 */

import { DEFAULT_SETTINGS, WEEKLY_DAY_META, SolaceApi, mergeWithDefaults } from './api.js?v=20261220b';
import { AdaptiveSleepCoach } from './adaptive-coach.js?v=20261220b';
import { SolaceAudioEngine, RoomDecibelMonitor } from './audio-engine.js?v=20261220b';
import { BleArmbandManager } from './ble-armband.js?v=20261220b';
import { OvernightSleepEngine, PHASES, PHASE_META } from './sleep-engine.js?v=20261220b';
import { OvernightSimulator } from './simulator.js?v=20261220b';
import { BiometricWaveChart, drawHypnogram } from './charts.js?v=20261220b';

const LATEST_HUB_BUILD = 2026121306;
const MIN_SAFE_WIN_QUIET_HUB_BUILD = 2026121203;

const DEVICE_SCHEDULE_META = [
  { key: 'light', title: 'Bedside LIFX Light', desc: 'Starts warm sunset at ON time; shuts light off at OFF time.' },
  { key: 'heat', title: 'Bedroom Fireplace & Wall Heat', desc: 'Warms bedroom at ON time; shuts heat off at OFF time.' },
  { key: 'ac', title: 'Bedroom Wall AC (Cool / Night Hold)', desc: 'Starts night climate at ON time; turns AC off at OFF time.' },
  { key: 'downstairs', title: 'Downstairs Morning Coffee Heat', desc: 'Pre-heats downstairs via 2nd puck; shuts off at OFF time.' },
  { key: 'catPad', title: 'Cat Heated Bed (Kasa Plug)', desc: 'Turns his heated pad on at bedtime; shuts off at OFF time.' },
  { key: 'bedPad', title: 'Water-Cooled Bed Pad', desc: 'Pre-chills bed at ON time; shuts off cleanly at OFF time.' },
  { key: 'tv', title: 'Bedroom Roku TV', desc: 'Switches to warm no-blue mode at ON time; powers off at OFF time.' },
  { key: 'pandora', title: 'Morning Pandora Music', desc: 'Starts your Pandora station at ON time; stops at OFF time.' },
];

const REMOTE_SLOTS = [
  // 1. Fireplace (Single On / Off Toggle Button — learns On + Off automatically!)
  { key: 'fireplace_heat_on', mirrorKey: 'fireplace_heat_off', label: 'Fireplace Heat (Same Button On / Off)', group: 'fireplace', essential: true, hint: 'Single toggle button! Click Pair -> press Fireplace Heat once -> press it 1 more time when prompted. Solace tracks state so it never double-toggles.' },
  // 2. Carrier Wall AC - Direct Mode + Temp Presets (every Carrier IR press sends Power On + Mode + Exact Temp in 1 flash)
  { key: 'ac_winter_hold', label: 'Carrier AC: Winter Night Hold (Heat 60°F — 2°F Drop)', group: 'ac', essential: true, hint: 'Point Carrier remote at floor, set HEAT 61°F -> click Pair -> point at puck & press < (Down) ONCE to 60°F (2°F cooler than old 62°F).' },
  { key: 'ac_heat_on', label: 'Carrier AC: Morning Heat (Heat 68°F)', group: 'ac', essential: true, hint: 'Point at floor, set HEAT 67°F -> click Pair -> point at puck & press > (Up) ONCE to 68°F. Unchanged warm morning target.' },
  { key: 'ac_sleep_cool', label: 'Carrier AC: Sleep Cool (Cool 60°F — 2°F Drop)', group: 'ac', essential: true, hint: 'Point at floor, set COOL 61°F -> click Pair -> point at puck & press < (Down) ONCE to 60°F (2°F cooler than old 62°F).' },
  { key: 'ac_step_up', label: 'Carrier AC: Cool Ceiling (Max 63°F Cap)', group: 'ac', hint: 'Optional Cold Rescue cap: point at floor, set COOL 62°F -> click Pair -> point at puck & press > (Up) ONCE to 63°F (never above sleep max).' },
  { key: 'ac_display_off', label: 'Carrier AC: Front LED Display Off', group: 'ac', hint: 'Click Pair -> point Carrier remote at puck & press the LED button once.' },
  { key: 'ac_off', label: 'Carrier AC: Power Off', group: 'ac', essential: true, hint: 'With Carrier remote screen ON, click Pair -> point at puck & press the orange Power button once (turns remote off and saves Power Off).' },
  // Optional Downstairs AC Buttons (2nd BestCon Puck — Morning Coffee Pre-Heat!)
  { key: 'downstairs_heat_on', label: 'Downstairs AC Heat On', group: 'downstairs', hint: 'Point your downstairs AC remote at your 2nd puck set to Heat (70–72°F) and press once' },
  { key: 'downstairs_heat_off', label: 'Downstairs AC Off', group: 'downstairs', hint: 'Press Power Off on your downstairs AC remote pointed at the 2nd puck' },
  // Future Water-Cooled Mattress Pad
  { key: 'bed_pad_power', label: 'Bed Pad Power Toggle', group: 'bed_pad', hint: 'Press Power on your water cooling pad remote' },
  { key: 'bed_pad_low', label: 'Bed Pad Low Cool', group: 'bed_pad', hint: 'Press Low / Gentle cooling speed' },
  { key: 'bed_pad_medium', label: 'Bed Pad Medium Cool', group: 'bed_pad', hint: 'Press Medium cooling speed' },
  { key: 'bed_pad_high', label: 'Bed Pad High Pre-Chill', group: 'bed_pad', hint: 'Press High / Turbo pre-chill speed' },
  { key: 'bed_pad_off', label: 'Bed Pad Off', group: 'bed_pad', hint: 'Press Off on your bed cooling pad remote' },
  // Optional Roku TV IR Backup (only needed if TV isn't on home Wi-Fi)
  { key: 'tv_power', label: 'Roku TV Power', group: 'tv', hint: 'Press Power on your Roku TV remote once' },
  { key: 'tv_options_star', label: 'Roku Star (*) Button', group: 'tv', hint: 'Press the Star (*) Options button on your Roku remote' },
  { key: 'tv_up', label: 'Roku Up Arrow', group: 'tv', hint: 'Press Up Arrow on your Roku remote' },
  { key: 'tv_down', label: 'Roku Down Arrow', group: 'tv', hint: 'Press Down Arrow on your Roku remote' },
  { key: 'tv_left', label: 'Roku Left Arrow', group: 'tv', hint: 'Press Left Arrow on your Roku remote' },
  { key: 'tv_right', label: 'Roku Right Arrow', group: 'tv', hint: 'Press Right Arrow on your Roku remote' },
  { key: 'tv_ok', label: 'Roku OK / Select', group: 'tv', hint: 'Press OK / Select on your Roku remote' },
  { key: 'tv_back', label: 'Roku Back', group: 'tv', hint: 'Press Back on your Roku remote' },
  // Optional Alfolive Corner Lamp IR Remote Backup (only needed if using its physical IR remote instead of Bluetooth)
  { key: 'corner_lamp_on', label: 'Corner Lamp IR On (Optional)', group: 'corner_lamp', hint: 'Optional backup: point your Alfolive physical remote at the BestCon puck and press On' },
  { key: 'corner_lamp_red', label: 'Corner Lamp IR Red (Optional)', group: 'corner_lamp', hint: 'Optional backup: point your Alfolive physical remote at the BestCon puck and press Red' },
  { key: 'corner_lamp_off', label: 'Corner Lamp IR Off (Optional)', group: 'corner_lamp', hint: 'Optional backup: point your Alfolive physical remote at the BestCon puck and press Off' },
];

const $ = (id) => document.getElementById(id);

class SolaceApp {
  constructor() {
    this.api = new SolaceApi();
    this.audio = new SolaceAudioEngine();
    this._dbOverSinceMs = 0;
    this._lastDbNudgeMs = 0;
    this.dbMonitor = new RoomDecibelMonitor({
      onReading: (r) => this._handleRoomDbReading(r),
      onStatus: (st) => this._handleRoomDbStatus(st),
    });
    this.settings = mergeWithDefaults({});
    this.sessions = [];
    this.learnedCodes = new Map();
    this.selectedSessionId = null;

    this.saveDebounce = null;
    this._isSavingSettings = false;
    this._lastLocalSettingEditMs = 0;
    this.volumeDebounce = null;
    this.isUserAdjustingVolume = false;
    this._volumeLockTimer = null;
    this._volumeHoldUntilMs = 0;
    this.pcMuted = false;
    this._hwBaselineVolumePct = null;
    this._webAudioVolumeOverrideActive = false;
    this._hubPollInFlight = false;
    this._hubEventsSeeded = false;
    this._pushedInitialLocalSettings = false;
    this._startingSleepSession = false;
    this._autoOledTimer = null;
    this.lastProcessedUiEventSeq = 0;
    this.onsetPreviewPlaying = false;
    this.pacerPreviewPlaying = false;
    this.dawnPreviewPlaying = false;
    this.rescuePreviewPlaying = false;
    this.catMusicPlaying = false;
    this.authMode = 'login';
    this.wakeLock = null;
    this.deferredInstallPrompt = null;
    this.hubPollTimer = null;
    this.clockTimer = null;
    this.bedPadQuickOn = false;
    this.catPadQuickOn = false;
    this.hubArmbandLive = false;
    this._hubHrBuffer = [];
    this._hubLastBr = null;
    this._hubLastHr = null;
    this._hubSmoothMove = 2;
    this._hubWavePhase = 0;
    this._lastHubPacketSeq = null;
    this._armbandOffDebounceTimer = null;
    this._morningBoostTimers = [];

    this.waveChart = new BiometricWaveChart($('waveCanvas'));

    this.ble = new BleArmbandManager({
      onReading: (r) => {
        if (!this.simulator.running) this._handleBiometricReading(r);
      },
      onStatusChange: (s) => this._handleBleStatus(s),
    });

    this.simulator = new OvernightSimulator({
      onReading: (r) => this._handleBiometricReading(r),
    });

    this.sleepEngine = new OvernightSleepEngine({
      onPhaseChange: (next, prev, msg) => this._onPhaseChange(next, prev, msg),
      onBurstDue: () => this._onBurstDue(),
      onRoomAction: (action, payload) => this._onRoomAction(action, payload),
      onEvent: (entry) => this._appendEvent(entry),
      onMetrics: (m) => this._updateLiveMetrics(m),
      onSessionComplete: (rec) => this._onSessionComplete(rec),
      onAutoStop: () => this._stopSleepSession(),
    });
  }

  async init() {
    this._bindNavigation();
    this._bindTonightControls();
    this._bindRemotesAndLightStudio();
    this._bindCatSpaControls();
    this._bindAudioControls();
    this._bindRoomControls();
    this._bindScheduleControls();
    this._bindHubControls();
    this._bindAccountControls();
    this._bindOledAndPwa();

    this._renderRemoteGrid();
    this._updateGreetingAndClock();
    this.waveChart.draw('#d96b43');
    window.addEventListener('resize', () => this.waveChart.draw('#d96b43'));
    this.clockTimer = setInterval(() => this._updateGreetingAndClock(), 10000);

    // Register Service Worker for offline / Home Screen install across iOS, Android, Mac, PC
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    // Unlock Web Audio on first user interaction so scheduled/remote bedtime triggers play without autoplay blocks
    const unlockOnce = () => {
      this.audio.ensureContext({ resume: true }).catch(() => {});
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });

    try {
      const savedPreBoost = localStorage.getItem('solace_pre_boost_vol');
      if (savedPreBoost !== null && Number.isFinite(Number(savedPreBoost))) {
        this._sleepSavedPcVolumePct = Number(savedPreBoost);
        this._morningVolumeBoostApplied = true;
      }
    } catch {}

    // Load Cloud Account + Synced Settings (or offline local defaults)
    const { user, settings } = await this.api.init();
    this.settings = mergeWithDefaults(settings);
    this._applySettingsToUI();
    this._renderAccountState(user);

    // Restore any permanently saved downloaded studio WAV/FLAC/M4A/MP3 track from browser IndexedDB vault
    this.audio.restoreSavedCustomTrack().then((restored) => {
      if (restored) {
        const mins = Math.floor(restored.durationSec / 60);
        const secs = String(restored.durationSec % 60).padStart(2, '0');
        if ($('customTrackStatus')) {
          $('customTrackStatus').textContent = `Vault ready: "${restored.name}" (${mins}:${secs}, seamless 8-sec crossfade loop active).`;
        }
        if ($('customTrackDesc')) {
          $('customTrackDesc').textContent = `Saved in vault: "${restored.name}" (${mins}:${secs}). Loops seamlessly with zero cuts and softens automatically once asleep.`;
        }
      }
    }).catch(() => {});

    // Load saved sessions & learned IR buttons
    await this._refreshSessions();
    await this._refreshIrCodes();

    // Poll Bedroom Hub (1.5s direct on Bedside PC; stays fast at 1.5s-2.5s whenever a sleep session is running, even with screen pitch-black off!)
    const scheduleNextPoll = async () => {
      if (!document.hidden || this.sleepEngine.running || this.api.localHubReachable) {
        await this._pollHubStatus();
      }
      const delayMs = this.api.localHubReachable
        ? 1500
        : this.sleepEngine.running
          ? 2500
          : (document.hidden ? 30000 : 8000);
      this.hubPollTimer = setTimeout(scheduleNextPoll, delayMs);
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this._pollHubStatus();
    });
    await scheduleNextPoll();
  }

  // =========================================================================
  // NAVIGATION & GREETING
  // =========================================================================
  _bindNavigation() {
    this.activeRealm = 'human';
    this.lastHumanView = 'tonight';

    const syncRealmButtons = (realm) => {
      this.activeRealm = realm;
      document.querySelectorAll('[data-realm]').forEach((b) => {
        b.classList.toggle('active', b.dataset.realm === realm);
      });
      if ($('humanSideNavGroup')) $('humanSideNavGroup').style.display = realm === 'human' ? 'flex' : 'none';
      if ($('catSideNavGroup')) $('catSideNavGroup').style.display = realm === 'cat' ? 'flex' : 'none';
    };

    const switchView = (viewName) => {
      const nextRealm = viewName === 'cat' ? 'cat' : 'human';
      if (nextRealm === 'human') this.lastHumanView = viewName;
      syncRealmButtons(nextRealm);

      document.querySelectorAll('.view-panel').forEach((p) => p.classList.remove('active'));
      const target = $(`view-${viewName}`);
      if (target) target.classList.add('active');

      document.querySelectorAll('[data-view]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === viewName);
      });

      if (viewName === 'history') {
        setTimeout(() => this._renderSelectedSession(), 40);
      }
      if (viewName === 'tonight') {
        setTimeout(() => this.waveChart.draw('#d96b43'), 40);
      }
      if (viewName === 'cat') {
        this._renderCatSpaUI();
      }
    };

    document.querySelectorAll('[data-realm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.realm === 'cat') {
          switchView('cat');
        } else {
          switchView(this.lastHumanView || 'tonight');
        }
      });
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('btnTopAccount').addEventListener('click', () => switchView('history'));
    this.switchView = switchView;
  }

  _updateGreetingAndClock() {
    const now = new Date();
    const hr = now.getHours();
    const name = this.api.user?.displayName ? `, ${this.api.user.displayName}` : '';
    const greet = hr < 5 ? 'Rest easy' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    $('greetingTitle').textContent = `${greet}${name}`;

    const timeStr = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('oledClock').textContent = timeStr;
    if (!this.sleepEngine.running) {
      $('orbClock').textContent = timeStr;
    }
  }

  // =========================================================================
  // TONIGHT VIEW & SESSION LIFECYCLE
  // =========================================================================
  _bindTonightControls() {
    $('btnStartNight').addEventListener('click', () => this._openPreSleepModal());
    $('btnStopNight').addEventListener('click', () => this._stopSleepSession());
    $('btnRunPreview').addEventListener('click', () => this._startSleepSession(true));
    if ($('btnCancelPreSleep')) {
      $('btnCancelPreSleep').addEventListener('click', () => this._closePreSleepModal());
    }
    if ($('btnConfirmStartNight')) {
      $('btnConfirmStartNight').addEventListener('click', () => {
        const skipAcLedTap = !!$('chkModalAcLedAlreadyOff')?.checked;
        this._closePreSleepModal();
        this._startSleepSession(false, { skipAcLedTap });
      });
    }
    if ($('btnStartImmediateWinddown')) {
      $('btnStartImmediateWinddown').addEventListener('click', () => {
        const skipAcLedTap = !!$('chkModalAcLedAlreadyOff')?.checked;
        this._closePreSleepModal();
        this._startSleepSession(false, { skipAcLedTap, forceImmediateWinddown: true });
      });
    }
    if ($('preSleepModal')) {
      $('preSleepModal').addEventListener('click', (e) => {
        if (e.target === $('preSleepModal')) this._closePreSleepModal();
      });
    }

    $('btnConnectArmbandHero').addEventListener('click', () => this._connectDirectArmband());
    if ($('inpTonightWake')) {
      $('inpTonightWake').addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (/^\d{1,2}:\d{2}$/.test(val)) {
          this._setTonightWakeOverride(val);
        }
      });
    }
    if ($('btnTonightWakeMinus')) {
      $('btnTonightWakeMinus').addEventListener('click', () => this._nudgeTonightWake(-15));
    }
    if ($('btnTonightWakePlus')) {
      $('btnTonightWakePlus').addEventListener('click', () => this._nudgeTonightWake(15));
    }
    if ($('btnResetTonightWake')) {
      $('btnResetTonightWake').addEventListener('click', () => this._setTonightWakeOverride(null));
    }
    if ($('btnQuickConnectArmband')) {
      $('btnQuickConnectArmband').addEventListener('click', () => this._connectDirectArmband());
    }
    if ($('btnTogglePreflight')) {
      $('btnTogglePreflight').addEventListener('click', () => {
        const card = $('preflightCard');
        if (!card) return;
        const pinned = card.classList.toggle('pinned-open');
        $('btnTogglePreflight').setAttribute('aria-expanded', pinned ? 'true' : 'false');
      });
    }
    if ($('btnQuickDarkRed1Pct')) {
      $('btnQuickDarkRed1Pct').addEventListener('click', async () => {
        if (this.sleepEngine?.running) this.sleepEngine.setManualLightOverride(true);
        const res = await this.api.sendHubCommand('light_barely_visible_red', { pct: 1 }, this.settings.localHubUrl);
        this._syncTonightLightReadout(1, 0);
        this._toast(res.via === 'offline' ? 'Hub offline: check PC connection.' : 'Bedside LIFX bulb set to 1% dark sleep red.');
      });
    }
    if ($('btnQuickReconnectLifx')) {
      $('btnQuickReconnectLifx').addEventListener('click', async () => {
        this._toast('Scanning home Wi-Fi for your LIFX bulb...');
        await this.api.sendHubCommand('discover_lights', {}, this.settings.localHubUrl);
        setTimeout(() => this._pollHubStatus(), 1800);
      });
    }
    if ($('btnQuickReconnectPuck')) {
      $('btnQuickReconnectPuck').addEventListener('click', async () => {
        this._toast('Scanning home Wi-Fi for your BestCon IR puck...');
        await this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl);
        setTimeout(() => this._pollHubStatus(), 1800);
      });
    }
    if ($('btnRecheckAllGear')) {
      $('btnRecheckAllGear').addEventListener('click', async () => {
        this._toast('Re-checking bulb, puck, Roku TV, and smart plugs...');
        await Promise.all([
          this.api.sendHubCommand('discover_lights', {}, this.settings.localHubUrl).catch(() => {}),
          this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl).catch(() => {}),
          this.api.sendHubCommand('discover_roku', {}, this.settings.localHubUrl).catch(() => {}),
          this.api.sendHubCommand('discover_plugs', {}, this.settings.localHubUrl).catch(() => {}),
        ]);
        setTimeout(() => this._pollHubStatus(), 2200);
      });
    }
    $('btnOledMode').addEventListener('click', () => this._enterOledMode());
    $('btnCalmRescueHero').addEventListener('click', () => this._toggleManualCalmRescue());
    $('btnReloadApp').addEventListener('click', async () => {
      const btn = $('btnReloadApp');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Updating...';
      }
      try {
        if (this.lastHubStatus?.hubBuild && Number(this.lastHubStatus.hubBuild) < LATEST_HUB_BUILD) {
          const upd = await this.api.sendHubCommand('self_update', {}, this.settings.localHubUrl).catch(() => null);
          if (upd?.updating) {
            await new Promise((r) => setTimeout(r, 12000));
          }
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
        }
      } catch {}
      location.href = `${location.origin}${location.pathname}?r=${Date.now()}`;
    });

    $('simSpeedSelect').addEventListener('change', (e) => {
      const spd = Number(e.target.value) || 60;
      this.simulator.setSpeed(spd);
      this._toast(`Preview speed set to ${spd}×`);
    });

    $('btnSimStir').addEventListener('click', () => {
      this.simulator.triggerStir(4);
      this._toast('Simulated toss and turn: watch pink noise pause immediately.');
    });

    $('btnSimJumpHeat').addEventListener('click', () => {
      const leadMax = Math.max(this.settings.heatLeadTimeMin || 40, this.settings.sunriseDurationMin || 45);
      const targetMin = Math.max(210, Math.round(this.sleepEngine.targetNightHours * 60 - leadMax - 3));
      this.simulator.jumpToMinute(targetMin);
      this.sleepEngine.simElapsedSec = targetMin * 60;
      this._toast('Jumped right before pre-wake room heating and ultra-slow dawn sunrise.');
    });

    // 7-Day Per-Day Bedtime & Wake Schedule Quick Sync Buttons
    ['btnCopyWorkdays', 'btnCopyWorkdaysTab'].forEach((id) => {
      if ($(id)) {
        $(id).addEventListener('click', () => this._syncWeeklyGroup('workdays'));
      }
    });
    ['btnCopyWeekends', 'btnCopyWeekendsTab'].forEach((id) => {
      if ($(id)) {
        $(id).addEventListener('click', () => this._syncWeeklyGroup('weekends'));
      }
    });

    // Legacy hidden inputs kept safely bound
    ['inpBedtime', 'inpWakeStart', 'inpWakeEnd'].forEach((id) => {
      if (!$(id)) return;
      $(id).addEventListener('change', () => {
        this.settings.bedtime = $('inpBedtime').value || '22:30';
        this.settings.wakeWindowStart = $('inpWakeStart').value || '06:20';
        this.settings.wakeWindowEnd = $('inpWakeEnd').value || '06:35';
        this._renderWeeklyScheduleGrid();
        this._renderNightTimeline();
        this._renderPreHeatBanner();
        this._renderMasterAllOffBanner();
        this._scheduleSave();
      });
    });

    if ($('chkWeekendSleepIn')) {
      this._bindSwitch('chkWeekendSleepIn', 'weekendSleepInEnabled', () => {
        this._renderWeeklyScheduleGrid();
        this._renderNightTimeline();
        this._renderPreHeatBanner();
        this._renderMasterAllOffBanner();
      });
    }
    if ($('inpWeekendWake')) {
      $('inpWeekendWake').addEventListener('change', (e) => {
        const val = e.target.value || '09:30';
        this.settings.weekendWakeStart = val;
        this.sleepEngine.updateSettings(this.settings);
        this._renderWeeklyScheduleGrid();
        this._renderNightTimeline();
        this._renderPreHeatBanner();
        this._renderMasterAllOffBanner();
        this._scheduleSave();
      });
    }

    // Smart Self-Learning Sleep Optimizer controls
    this._bindSwitch('chkAutoAdaptEnabled', 'autoAdaptEnabled', () => this._renderAdaptiveCoachUI());
    $('btnFeelGroggy').addEventListener('click', () => this._handleMorningCheckIn('groggy'));
    $('btnFeelGood').addEventListener('click', () => this._handleMorningCheckIn('good'));
    $('btnFeelGreat').addEventListener('click', () => this._handleMorningCheckIn('great'));
    $('btnUndoAdapt').addEventListener('click', () => this._handleUndoAdapt());

    // Quick Bedroom Controls (work across both Tonight, Schedules, and Room tabs)
    document.querySelectorAll('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => this._handleQuickControl(btn.dataset.quick));
    });

    // Live Bedside Light Brightness, Light Color/Warmth & Sleep Sound Volume Sliders on Tonight Screen
    const sendLiveLight = (briPct, warmthPct, immediate = false) => {
      if (this.sleepEngine?.running) this.sleepEngine.setManualLightOverride(true);
      const bri = Math.max(0, Math.min(100, Math.round(Number(briPct) || 0)));
      const warmth = Math.max(0, Math.min(100, Math.round(Number(warmthPct) || 0)));
      this.settings.liveLightBriPct = bri;
      this.settings.liveLightWarmthPct = warmth;
      if ($('rngLiveLightBri')) {
        $('rngLiveLightBri').value = String(bri);
        this._syncRangeFill($('rngLiveLightBri'));
      }
      if ($('valLiveLightBri')) $('valLiveLightBri').textContent = bri <= 0 ? 'Off' : `${bri}%`;
      if ($('rngLiveLightWarmth')) {
        $('rngLiveLightWarmth').value = String(warmth);
        this._syncRangeFill($('rngLiveLightWarmth'));
      }
      if ($('valLiveLightWarmth')) {
        $('valLiveLightWarmth').textContent =
          warmth <= 20 ? 'Pure Sleep Red' : warmth <= 55 ? 'Warm Amber' : warmth <= 80 ? 'Soft Morning' : 'Crisp Daylight';
      }
      clearTimeout(this._lightSliderDebounce);
      const runSend = async () => {
        this._scheduleSave();
        const hubBuild = Number(this.lastHubStatus?.hubBuild || 0);
        if (hubBuild === 0 || hubBuild >= 2026121301) {
          const kel = warmth <= 20 ? 1500 : warmth <= 55 ? 2400 : warmth <= 80 ? 3600 : 5000;
          await this.api.sendHubCommand(
            'light_hsbk',
            { hue: warmth <= 20 ? 0 : 28, saturation: warmth <= 20 ? 100 : 0, brightnessPct: bri, kelvin: kel, power: bri > 0, target: this.settings.liveLightTarget || 'both', durationMs: 400 },
            this.settings.localHubUrl
          );
        } else if (hubBuild >= 2026121204) {
          await this.api.sendHubCommand('light_set', { brightnessPct: bri, warmthPct: warmth, durationMs: 400 }, this.settings.localHubUrl);
        } else if (bri <= 0) {
          await this.api.sendHubCommand('light_off', {}, this.settings.localHubUrl);
        } else if (bri <= 2 && warmth <= 25) {
          await this.api.sendHubCommand('light_barely_visible_red', {}, this.settings.localHubUrl);
        } else if (bri <= 10 && warmth <= 25) {
          await this.api.sendHubCommand('light_zero_blue', {}, this.settings.localHubUrl);
        } else {
          const kel = warmth <= 25 ? 1500 : warmth <= 60 ? 2700 : 6500;
          await this.api.sendHubCommand(
            'sunrise_start',
            { durationMin: 0.25, startPct: bri, maxPct: bri, endWarmthK: kel },
            this.settings.localHubUrl
          );
        }
      };
      if (immediate) runSend();
      else this._lightSliderDebounce = setTimeout(runSend, 180);
    };

    $('rngLiveLightBri') && $('rngLiveLightBri').addEventListener('input', (e) => {
      sendLiveLight(e.target.value, $('rngLiveLightWarmth')?.value ?? this.settings.liveLightWarmthPct ?? 85);
    });
    if ($('rngLiveLightWarmth')) {
      $('rngLiveLightWarmth').addEventListener('input', (e) => {
        const curBri = Math.max(1, Number($('rngLiveLightBri')?.value ?? this.settings.liveLightBriPct ?? 70));
        sendLiveLight(curBri, e.target.value);
      });
    }
    document.querySelectorAll('[data-light-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [b, w] = String(btn.dataset.lightPreset || '70,85').split(',').map(Number);
        sendLiveLight(b, w, true);
        this._toast(b <= 0 ? 'Turned bedside lamp off.' : `Set bedside lamp to ${b}%.`);
      });
    });

    if ($('btnOpenLightStudio')) {
      $('btnOpenLightStudio').addEventListener('click', () => this.switchView('remotes'));
    }
    if ($('btnTogglePacerOverlayTonight')) {
      $('btnTogglePacerOverlayTonight').addEventListener('click', () => this._togglePacerOverlayPill());
    }
    if ($('btnTogglePacerOverlayRemote')) {
      $('btnTogglePacerOverlayRemote').addEventListener('click', () => this._togglePacerOverlayPill());
    }

    if ($('rngLiveSleepVol')) {
      $('rngLiveSleepVol').addEventListener('input', (e) => {
        const v = Math.max(1, Math.min(100, Number(e.target.value) || 24));
        this._lastLocalSettingEditMs = Date.now();
        this.settings.onsetVolumePct = v;
        this._syncOnsetVolumeUI(v);
        this.sleepEngine.setManualOnsetVolumeOverride(v);
        this.audio.setOnsetVolume(v);
        this._scheduleSave();
      });
    }

    if ($('btnSaveQuickPandora')) {
      $('btnSaveQuickPandora').addEventListener('click', async () => {
        const url = ($('inpQuickPandoraUrl')?.value || '').trim();
        this.settings.pandoraStationUrl = url;
        if ($('inpPandoraUrl')) $('inpPandoraUrl').value = url;
        this._scheduleSave();
        await this._handleQuickControl('pandora_play');
      });
    }

    // Master Max Volume Slider & +/- Buttons (works live 0-100% EVEN DURING ACTIVE SLEEP & WINDOWS QUIET MODE!)
    $('rngPcVolume').addEventListener('input', (e) => {
      const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
      this._applyUserMasterVolume(pct, { immediate: false });
    });

    $('btnVolDown').addEventListener('click', () => {
      const next = Math.max(0, (this.settings.pcSpeakerVolumePct ?? 55) - 5);
      this._applyUserMasterVolume(next, { deltaStep: -5, immediate: true });
    });

    $('btnVolUp').addEventListener('click', () => {
      const next = Math.min(100, (this.settings.pcSpeakerVolumePct ?? 55) + 5);
      this._applyUserMasterVolume(next, { deltaStep: 5, immediate: true });
    });

    $('btnJumpSchedules').addEventListener('click', () => this.switchView('schedules'));
  }

  _handleMorningCheckIn(feeling) {
    const res = AdaptiveSleepCoach.applyMorningFeeling(feeling, this.settings);
    this.sleepEngine.updateSettings(this.settings);
    this._applySettingsToUI();
    this._scheduleSave();
    this._toast(res.message);
  }

  _handleUndoAdapt() {
    const res = AdaptiveSleepCoach.undoLast(this.settings);
    if (res.restored) {
      this.sleepEngine.updateSettings(this.settings);
      this._applySettingsToUI();
      this._scheduleSave();
    }
    this._toast(res.message);
  }

  _renderAdaptiveCoachUI() {
    const learner = this.settings.adaptiveLearner || {};
    const nights = Number(learner.nightsAnalyzed) || 0;
    $('badgeAdaptiveNights').textContent = `${nights} night${nights === 1 ? '' : 's'} learned`;
    $('btnUndoAdapt').style.display = learner.lastUndoSnapshot ? 'inline-flex' : 'none';

    const box = $('adaptiveCoachNotes');
    const notes = Array.isArray(learner.historyNotes) ? learner.historyNotes : [];
    if (!notes.length) {
      box.textContent =
        this.settings.autoAdaptEnabled === false
          ? 'Smart Sleep Optimizer is currently paused. Turn the switch above back on anytime you want automatic fine-tuning.'
          : 'Smart Sleep Optimizer is armed for tonight. After each real night (or morning check-in above), Solace refines your volume, sound, slow-wave rhythm, sunrise, and morning warmth automatically.';
      return;
    }
    box.innerHTML = '';
    notes.slice(0, 4).forEach((item) => {
      const row = document.createElement('div');
      row.style.marginBottom = '4px';
      const label = item.dateLabel ? `[${item.dateLabel}] ` : '';
      row.textContent = `${label}${item.text || ''}`;
      box.appendChild(row);
    });
  }

  _openPreSleepModal() {
    const modal = $('preSleepModal');
    if (!modal) {
      this._startSleepSession(false);
      return;
    }
    const pos = this.sleepEngine.computeSchedulePosition(this.settings);
    const activeMeta = WEEKLY_DAY_META.find((d) => d.key === pos.activeDayKey) || WEEKLY_DAY_META[0];
    const wakeLabel = this._fmtHM(pos.wakeMin);
    const bedLabel = this._fmtHM(pos.bedMin);
    const windLabel = this._fmtHM(pos.winddownStartMin);

    if ($('chkModalAcLedAlreadyOff')) {
      $('chkModalAcLedAlreadyOff').checked = !!this.lastHubStatus?.acLedSilenced;
    }
    if ($('preSleepStageBadge')) {
      $('preSleepStageBadge').textContent =
        pos.stage === 'pre_winddown'
          ? `${activeMeta.wakeShort} • Arms ${windLabel}`
          : pos.stage === 'winddown'
            ? `${activeMeta.wakeShort} • Mid-Wind-Down`
            : pos.stage === 'sunrise'
              ? `${activeMeta.wakeShort} • Sunrise`
              : `${activeMeta.wakeShort} • Bedtime Ready`;
    }
    if ($('btnStartImmediateWinddown')) {
      $('btnStartImmediateWinddown').style.display = pos.stage === 'pre_winddown' ? 'inline-flex' : 'none';
    }
    if ($('btnConfirmStartNight')) {
      $('btnConfirmStartNight').textContent =
        pos.stage === 'pre_winddown' ? `Arm for ${windLabel} Schedule` : 'All Set, Start Sleep Now';
    }
    if ($('preSleepScheduleBanner')) {
      if (pos.stage === 'pre_winddown') {
        $('preSleepScheduleBanner').innerHTML = `<strong>${activeMeta.label} Armed Early:</strong> Your ${pos.sunsetDur}-min warm sunset fade and slow relaxation audio swell (${pos.startVol}% to ${pos.bedtimeVol}%) will start automatically at <strong>${windLabel}</strong>, hit 1% dark red at <strong>${bedLabel}</strong>, and wake you at <strong>${wakeLabel}</strong>. (Or tap <strong>Dim Light &amp; Start Audio Now</strong> below to begin immediately.)`;
      } else if (pos.stage === 'winddown') {
        const pct = Math.round((pos.progress || 0) * 100);
        $('preSleepScheduleBanner').innerHTML = `<strong>${activeMeta.label} (${pct}% through wind-down):</strong> Lamp jumps straight to tonight's current sunset dimness and starts your relaxation audio at <strong>${pos.initialVolPct}%</strong> (swelling gently to ${pos.bedtimeVol}% by <strong>${bedLabel}</strong>). Wake: <strong>${wakeLabel}</strong>.`;
      } else if (pos.stage === 'sunrise') {
        $('preSleepScheduleBanner').innerHTML = `<strong>${activeMeta.label} Sunrise:</strong> Jumps straight into your remaining <strong>${pos.remainingSunriseMin} min</strong> dawn light &amp; wake melody for <strong>${wakeLabel}</strong>.`;
      } else {
        $('preSleepScheduleBanner').innerHTML = `<strong>${activeMeta.label} Bedtime Catch-Up:</strong> Lamp goes <strong>straight to 1% dark sleep red</strong> (shutting 100% off + powering off Roku TV once asleep) and starts your sleep audio at <strong>${pos.bedtimeVol}%</strong> right now. Morning wake: <strong>${wakeLabel}</strong>.`;
      }
    }

    try {
      if ($('preSleepFireplaceDesc')) {
        const heatLead = Math.max(3, Number(this.settings.heatLeadTimeMin || 20));
        const heatStartLabel = this._fmtHM((pos.wakeMin - heatLead + 1440) % 1440);
        const heatOffLabel = this._fmtHM(this._getEffectiveHeatOffClockMin(pos.activeDayKey, pos.wakeMin));
        $('preSleepFireplaceDesc').textContent = `Make sure fireplace heat is OFF right now so your ${heatStartLabel} warm-up turns heat ON cleanly and keeps your room warm until your ${heatOffLabel} shutoff.`;
      }
    } catch (err) {
      console.warn('Pre-sleep checklist label warning:', err);
    }

    const st = this.lastHubStatus || {};
    if ($('preSleepGearStatus')) {
      const lifxOk = Number(st.lifxCount || 0) > 0;
      const puckOk = !!st.puckConnected;
      const tvOk = !!st.rokuTvIp;
      $('preSleepGearStatus').textContent = `${lifxOk ? 'LIFX bulb ready' : 'Check lamp wall switch'} • ${puckOk ? 'BestCon IR puck ready' : 'IR puck standby'} • ${tvOk ? 'Roku TV Wi-Fi auto-off ready' : 'Roku TV standby'}.`;
    }
    if ($('preSleepArmbandStatus')) {
      const bandLive = this.ble.connected || !!st.armbandConnected;
      $('preSleepArmbandStatus').textContent = bandLive
        ? `Armband connected and streaming! If it slips overnight, Solace freezes your spot and only triggers Pandora after ${wakeLabel}.`
        : `Slip on your armband (connects automatically). If it slips overnight, Solace freezes your spot and only triggers Pandora after ${wakeLabel}.`;
    }

    modal.classList.add('active');
    setTimeout(() => $('btnConfirmStartNight')?.focus(), 40);
  }

  _closePreSleepModal() {
    $('preSleepModal')?.classList.remove('active');
  }

  _resetAllAudioPreviewStates() {
    this.onsetPreviewPlaying = false;
    this.pacerPreviewPlaying = false;
    this.dawnPreviewPlaying = false;
    this.rescuePreviewPlaying = false;
    this.catMusicPlaying = false;
    if ($('btnPreviewOnset')) $('btnPreviewOnset').textContent = 'Listen to Preview';
    if ($('btnPreviewPacer')) $('btnPreviewPacer').textContent = 'Test Pacer Layer';
    if ($('btnPreviewDawn')) $('btnPreviewDawn').textContent = 'Test Dawn Rain & Birds';
    if ($('btnCalmRescueHero')) $('btnCalmRescueHero').textContent = 'Calm Me Down Now';
    if ($('btnTestCalmRescue')) $('btnTestCalmRescue').textContent = 'Test Calm Rescue';
    this._renderCatSpaUI();
  }

  _syncOnsetVolumeUI(pct) {
    const v = Math.max(1, Math.min(100, Math.round(Number(pct) || 24)));
    if ($('rngOnsetVol')) {
      $('rngOnsetVol').value = String(v);
      this._syncRangeFill($('rngOnsetVol'));
    }
    if ($('valOnsetVol')) $('valOnsetVol').textContent = `${v}%`;
    if ($('rngLiveSleepVol')) {
      $('rngLiveSleepVol').value = String(v);
      this._syncRangeFill($('rngLiveSleepVol'));
    }
    if ($('valLiveSleepVol')) $('valLiveSleepVol').textContent = `${v}%`;
  }

  _syncTonightLightReadout(briPct, warmthPct = null) {
    const bri = Math.max(0, Math.min(100, Math.round(Number(briPct) || 0)));
    if ($('rngLiveLightBri')) {
      $('rngLiveLightBri').value = String(bri);
      this._syncRangeFill($('rngLiveLightBri'));
    }
    if ($('valLiveLightBri')) $('valLiveLightBri').textContent = bri <= 0 ? 'Off' : `${bri}%`;
    if (typeof warmthPct === 'number') {
      const warmth = Math.max(0, Math.min(100, Math.round(warmthPct)));
      if ($('rngLiveLightWarmth')) {
        $('rngLiveLightWarmth').value = String(warmth);
        this._syncRangeFill($('rngLiveLightWarmth'));
      }
      if ($('valLiveLightWarmth')) {
        $('valLiveLightWarmth').textContent =
          warmth <= 20 ? 'Pure Sleep Red' : warmth <= 55 ? 'Warm Amber' : warmth <= 80 ? 'Soft Morning' : 'Crisp Daylight';
      }
    }
  }

  _applyUserMasterVolume(targetPct, { deltaStep = null, toggleMute = false, immediate = false, silentToast = false } = {}) {
    const curPct = Math.max(0, Math.min(100, Math.round(Number(this.settings.pcSpeakerVolumePct ?? 55))));
    const pct = toggleMute ? curPct : Math.max(0, Math.min(100, Math.round(Number(targetPct ?? curPct))));
    const nextMuted = toggleMute ? !this.pcMuted : false;

    this.pcMuted = nextMuted;
    this.isUserAdjustingVolume = true;
    this._volumeHoldUntilMs = Date.now() + 3800;
    this._lastLocalSettingEditMs = Date.now();
    this.settings.pcSpeakerVolumePct = pct;

    if (this._morningVolumeBoostApplied) {
      this._morningVolumeBoostApplied = false;
      this._sleepSavedPcVolumePct = pct;
      try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
    } else if (!this.sleepEngine.didSunrise) {
      this._sleepSavedPcVolumePct = pct;
    }

    const hwBaseline =
      typeof this._hwBaselineVolumePct === 'number' && this._hwBaselineVolumePct > 0
        ? this._hwBaselineVolumePct
        : typeof this.lastHubStatus?.pcVolumePct === 'number' && this.lastHubStatus.pcVolumePct > 0
          ? this.lastHubStatus.pcVolumePct
          : 46;
    this._hwBaselineVolumePct = hwBaseline;

    this._renderPcVolumeUI(pct, this.pcMuted);
    // Apply 0ms real-time Web Audio volume scaling immediately while dragging (even if Windows Quiet Mode blocks OS keys!)
    this.audio.setMasterVolumeScale(pct, hwBaseline, this.pcMuted);

    clearTimeout(this.volumeDebounce);
    clearTimeout(this._volumeLockTimer);

    const dispatchToHub = async () => {
      this._scheduleSave();
      const cmd = toggleMute ? 'volume_mute_toggle' : (typeof deltaStep === 'number' && !this._webAudioVolumeOverrideActive ? 'volume_step' : 'volume_set');
      const cmdPayload = toggleMute ? {} : (cmd === 'volume_step' ? { delta: deltaStep } : { volumePct: pct });
      const res = await this.api.sendHubCommand(cmd, cmdPayload, this.settings.localHubUrl);
      this._volumeHoldUntilMs = Date.now() + (res.via === 'cloud' ? 7000 : 2800);

      if (res.via === 'local' && res.ok !== false) {
        const hwVol = typeof res.volumePct === 'number' ? res.volumePct : pct;
        const hwMuted = typeof res.muted === 'boolean' ? res.muted : this.pcMuted;
        this.pcMuted = hwMuted;
        this._hwBaselineVolumePct = hwVol > 0 ? hwVol : (this._hwBaselineVolumePct || 46);
        this._webAudioVolumeOverrideActive = false;
        this.settings.pcSpeakerVolumePct = hwVol;
        if (!this.sleepEngine.didSunrise && !this._morningVolumeBoostApplied) {
          this._sleepSavedPcVolumePct = hwVol;
        }
        this._renderPcVolumeUI(hwVol, hwMuted);
        this.audio.setMasterVolumeScale(hwVol, hwVol > 0 ? hwVol : 46, hwMuted);
        if (!silentToast) {
          this._toast(hwMuted ? 'Speaker muted' : `Speaker volume set to ${hwVol}%`);
        }
      } else if (res.via === 'cloud') {
        if (!silentToast) {
          this._toast(this.pcMuted ? 'Muted bedside speaker' : `Bedside speaker volume set to ${pct}%`);
        }
      } else {
        // Windows Quiet Mode active on 2026121306 OR offline preview: Web Audio masterIn scales live sleep audio smoothly with zero snap-back!
        this._webAudioVolumeOverrideActive = true;
        this.audio.setMasterVolumeScale(this.settings.pcSpeakerVolumePct, this._hwBaselineVolumePct, this.pcMuted);
        if (!silentToast && (immediate || toggleMute)) {
          this._toast(this.pcMuted ? 'Sleep audio muted' : `Sleep volume set to ${this.settings.pcSpeakerVolumePct}%`);
        }
      }

      this._volumeLockTimer = setTimeout(() => {
        this.isUserAdjustingVolume = false;
      }, 1400);
    };

    if (immediate) {
      dispatchToHub();
    } else {
      this.volumeDebounce = setTimeout(dispatchToHub, 180);
    }
  }

  async _startSleepSession(simulated = false, opts = {}) {
    if (this._startingSleepSession) return;
    this._startingSleepSession = true;
    try {
      if (this.sleepEngine.running) {
        this._stopSleepSession({ silent: true });
      }
      this.audio.stopAll();
      this._resetAllAudioPreviewStates();

      if (!simulated) {
        // Bedtime safety check: never pop up a blocking confirm on remote phone Start on PC
        const runningBuild = Number(this.lastHubStatus?.hubBuild || 0);
        if (!opts.remoteTriggered && runningBuild && runningBuild < LATEST_HUB_BUILD) {
          const goAnyway = window.confirm(
            'Your bedroom helper on this PC is out of date, so the light, fireplace, and AC may not respond tonight.\n\n' +
              'Press Cancel, then tap "Update PC Helper" and run the installer (takes about 10 seconds).\n' +
              'Press OK only if you want to start the night anyway.'
          );
          if (!goAnyway) return;
        }
        // Refresh the bulb and remote puck Wi-Fi addresses before every night
        this.api.sendHubCommand('discover_lights', {}, this.settings.localHubUrl).catch(() => {});
        this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl).catch(() => {});
      }

      // Unlock audio engine immediately on user gesture (never allow a stale Day-2 Bluetooth AudioContext to block sleep!)
      try {
        await Promise.race([
          this.audio.ensureContext({ freshIfStale: !this.sleepEngine.running }),
          new Promise((r) => setTimeout(r, 1800)),
        ]);
        this.audio.setOutputDevice(this.settings.audioOutputDevice);
        this.audio.setOnsetVolume(this.settings.onsetVolumePct);
        this.audio.setBurstVolume(this.settings.burstVolumePct);
        this.audio.setBurstDurationMs(this.settings.burstDurationMs);
        this.audio.setKeepAliveLevel(this.settings.keepAliveLevel);
        this.audio.setBreathPace(this.settings.onsetBreathInSec, this.settings.onsetBreathOutSec);
      } catch (err) {
        console.warn('Audio init non-blocking warning:', err);
      }

      const pos = simulated ? null : this.sleepEngine.computeSchedulePosition(this.settings);
      const shouldStartAudioImmediately =
        simulated ||
        !!opts.forceImmediateWinddown ||
        (pos && (pos.stage === 'winddown' || pos.stage === 'post_bedtime'));

      // Keep sub-sonic Bluetooth stream alive overnight if deep-sleep pulses OR morning wake audio are enabled
      try {
        const keepBtAwake =
          this.settings.allNightAudioEnabled !== false ||
          this.settings.deepPinkEnabled === true ||
          this.settings.dawnChorusEnabled !== false ||
          !!this.settings.wakeChimeEnabled;
        await this.audio.startKeepAlive(keepBtAwake);
      } catch (err) {
        console.warn('Keep-alive audio warning:', err);
      }
      if (shouldStartAudioImmediately) {
        const initVol = simulated ? this.settings.onsetVolumePct : (pos?.initialVolPct ?? this.settings.onsetVolumePct);
        this._syncOnsetVolumeUI(initVol);
        await this._startScheduledSleepAudio(initVol);
      }

      if (!simulated) {
        await this.api
          .sendHubCommand('set_ac_led_state', { silenced: !!opts.skipAcLedTap }, this.settings.localHubUrl)
          .catch(() => {});
      }

      $('eventFeed').innerHTML = '';
      this.waveChart.clear();
      this._tvPoweredOffTonight = false;
      this._previewDayKey = null;
      clearTimeout(this._tvOffVerifyTimer1);
      clearTimeout(this._tvOffVerifyTimer2);
      clearTimeout(this._autoOledTimer);
      const hasCatPlug = !!(this.settings.catPadPlugIp || (this.lastHubStatus?.kasaPlugs && this.lastHubStatus.kasaPlugs.length > 0));
      this.sleepEngine.start(this.settings, {
        simulated,
        skipAcLedTap: !!opts.skipAcLedTap,
        forceImmediateWinddown: !!opts.forceImmediateWinddown,
        hasCatPlug,
        targetNightHours: simulated ? 7.75 : undefined,
      });
      this._renderHardwareCheckCards();

      $('btnStartNight').style.display = 'none';
      $('btnRunPreview').style.display = 'none';
      $('btnStopNight').style.display = 'inline-flex';
      $('simBar').classList.toggle('active', simulated);

      if (simulated) {
        const spd = Number($('simSpeedSelect').value) || 60;
        this.simulator.start(spd);
        this._toast(`Fast Sleep Preview started (${spd}x speed): listen to the wind-down and audio.`);
      } else {
        if (this.settings.micDbGuardEnabled === true) {
          this.dbMonitor.setCalibrationOffset(this.settings.micCalibrationOffsetDb ?? 0);
          this.dbMonitor.start(false);
        }
        this._requestWakeLock();
        const currentHwVol =
          typeof this.lastHubStatus?.pcVolumePct === 'number' && this.lastHubStatus.pcVolumePct > 0
            ? this.lastHubStatus.pcVolumePct
            : (this.settings.pcSpeakerVolumePct ?? 46);
        this._hwBaselineVolumePct = currentHwVol;
        this._sleepSavedPcVolumePct = this.settings.pcSpeakerVolumePct ?? currentHwVol;
        this._morningVolumeBoostApplied = false;
        try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
        clearInterval(this._audioKeepAwakeTimer);
        this._audioKeepAwakeTimer = setInterval(() => {
          if (this.sleepEngine.running) {
            this.audio.keepContextAwake();
          }
        }, 25000);
        if (pos?.stage === 'pre_winddown' && !opts.forceImmediateWinddown) {
          this._toast(`Schedule armed! Wind-down light & sleep audio will start automatically at ${this._fmtHM(pos.winddownStartMin)}.`);
        } else if (pos?.stage === 'winddown' || opts.forceImmediateWinddown) {
          this._toast('Wind-down active! Bedside lamp dimming smoothly to 1% dark red with soothing relaxation audio.');
        } else {
          const hubBuildNum = Number(this.lastHubStatus?.hubBuild || 0);
          if (hubBuildNum >= MIN_SAFE_WIN_QUIET_HUB_BUILD) {
            clearTimeout(this._autoOledTimer);
            this._autoOledTimer = setTimeout(() => {
              this._autoOledTimer = null;
              if (this.sleepEngine.running && !this.sleepEngine.simulatedMode && !this.sleepEngine.didSunrise) {
                this._enterOledMode();
              }
            }, 20000);
          }
          this._toast(
            hubBuildNum >= MIN_SAFE_WIN_QUIET_HUB_BUILD
              ? 'Bedtime active: 1% dark red light & sleep audio running. Screen turning pitch-black in 20 seconds.'
              : 'Bedtime active: 1% dark red light & sleep audio running continuously. Goodnight.'
          );
        }
      }
    } finally {
      this._startingSleepSession = false;
    }
  }

  async _startScheduledSleepAudio(volumePct = null) {
    const startVolPct = volumePct ?? this.settings.onsetVolumePct;
    const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
    if (this.settings.onsetSoundMode === 'custom_track' && !this.audio.customTrackBuffer) {
      await this.audio.restoreSavedCustomTrack().catch(() => {});
    }
    if (this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
      try {
        await this.audio.startOnsetSound(this.settings.onsetSoundMode, {
          breathInSec: this.settings.onsetBreathInSec,
          breathOutSec: this.settings.onsetBreathOutSec,
          volumePct: startVolPct,
          outputDevice: this.settings.audioOutputDevice,
          bioStage: 'onset',
          floorRatio,
        });
      } catch (err) {
        console.warn('Bedtime audio fallback warning:', err);
      }
    }
    if (this.settings.syncedPacerEnabled !== false) {
      try {
        await this.audio.startSyncedPacer({
          style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
          depthPct: this.settings.syncedPacerDepthPct ?? 36,
          keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
          stage: 'onset',
          outputDevice: this.settings.audioOutputDevice,
        });
      } catch (err) {
        console.warn('Synced pacer audio warning:', err);
      }
    }
  }

  _stopSleepSession({ silent = false } = {}) {
    this.simulator.stop();
    clearInterval(this._audioKeepAwakeTimer);
    this._audioKeepAwakeTimer = null;
    clearTimeout(this._autoOledTimer);
    this._autoOledTimer = null;
    if (!this.dbMonitor.manualTest) {
      this.dbMonitor.stop();
    }
    this.audio.stopAll();
    this._resetAllAudioPreviewStates();
    if (Array.isArray(this._morningBoostTimers)) {
      this._morningBoostTimers.forEach((t) => clearTimeout(t));
      this._morningBoostTimers = [];
    }
    if (this._armbandOffDebounceTimer) {
      clearTimeout(this._armbandOffDebounceTimer);
      this._armbandOffDebounceTimer = null;
    }

    // Turn Windows Quiet Mode off FIRST so hardware volume restores cleanly
    if (Number(this.lastHubStatus?.hubBuild || 0) >= MIN_SAFE_WIN_QUIET_HUB_BUILD) {
      this.api.sendHubCommand('windows_quiet_off', {}, this.settings.localHubUrl).catch(() => {});
    }

    const hadWebOverride = this._webAudioVolumeOverrideActive;
    this._webAudioVolumeOverrideActive = false;
    this.pcMuted = false;
    this.audio.setMasterVolumeScale(100, 100, false);

    if (this._morningVolumeBoostApplied && typeof this._sleepSavedPcVolumePct === 'number') {
      const restoreVol = this._sleepSavedPcVolumePct;
      this._morningVolumeBoostApplied = false;
      try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
      this.settings.pcSpeakerVolumePct = restoreVol;
      this._hwBaselineVolumePct = restoreVol;
      this._renderPcVolumeUI(restoreVol, false);
      this.api.sendHubCommand('volume_set', { volumePct: restoreVol }, this.settings.localHubUrl).catch(() => {});
    } else if (hadWebOverride && typeof this.settings.pcSpeakerVolumePct === 'number') {
      const targetVol = this.settings.pcSpeakerVolumePct;
      this._hwBaselineVolumePct = targetVol;
      this.api.sendHubCommand('volume_set', { volumePct: targetVol }, this.settings.localHubUrl).catch(() => {});
    }

    // Keep Fireplace Heat on until 7:20 AM (or scheduled Master All-Off / post-wake duration) even if End Sleep Session is tapped on wake-up!
    if (this._fireplaceHeatCurrentlyOn) {
      clearTimeout(this._preheatSafetyOffTimer);
      const postWakeKeepMin = this._minutesUntilMorningHeatOff();
      this._preheatSafetyOffTimer = setTimeout(() => {
        this._preheatSafetyOffTimer = null;
        if (this._fireplaceHeatCurrentlyOn) {
          this._fireplaceHeatCurrentlyOn = false;
          this.api.sendHubCommand('preheat_off', { source: this.settings.heatSource || 'fireplace_only' }, this.settings.localHubUrl).catch(() => {});
        }
      }, postWakeKeepMin * 60000);
    }

    this._previewDayKey = null;
    this._exitOledMode();
    this._releaseWakeLock();
    clearTimeout(this._tvOffVerifyTimer1);
    clearTimeout(this._tvOffVerifyTimer2);
    clearTimeout(this._lightOffVerifyTimer);
    const record = this.sleepEngine.stop(true);
    this._syncOnsetVolumeUI(this.settings.onsetVolumePct);
    this._renderHardwareCheckCards();
    this._renderWeeklyScheduleGrid();
    this._renderNightTimeline();

    $('btnStartNight').style.display = 'inline-flex';
    $('btnRunPreview').style.display = 'inline-flex';
    $('btnStopNight').style.display = 'none';
    $('simBar').classList.remove('active');
    $('celestialOrb').dataset.mood = 'idle';
    $('orbPhaseLabel').textContent = 'Ready for Bed';
    $('orbSub').textContent = "Tap Begin Tonight's Sleep";
    $('oledStatus').textContent = 'Ready for Bed';
    $('valStage').textContent = 'Standby';
    this._updateGreetingAndClock();

    if (!silent && record && record.summary.totalDurationMin >= 1) {
      this._toast('Sleep session saved to your Morning Report (zero heart-rate data stored).');
    }
  }

  _handleBiometricReading(reading) {
    const meta = PHASE_META[this.sleepEngine.phase] || PHASE_META.IDLE;
    if ($('valTonightArmbandSignal')) {
      $('valTonightArmbandSignal').textContent = reading.present ? 'Live Pulse Signal OK' : 'Locking Pulse...';
    }
    if (this.sleepEngine.running) {
      $('valStage').textContent = meta.shortStage || 'Standby';
    } else {
      $('valStage').textContent = reading.present ? 'Live Signal OK' : 'Locking Pulse...';
    }
    if (reading.present === false) {
      $('valBr').textContent = '--';
    } else if (reading.br !== null && reading.br !== undefined) {
      $('valBr').textContent = reading.br.toFixed(1);
    }
    if (this.sleepEngine.running) {
      this.sleepEngine.ingest(reading);
      if (
        this.sleepEngine.simulatedMode &&
        this.simulator.running &&
        this.sleepEngine.simElapsedSec >= (this.sleepEngine.targetNightHours || 7.75) * 3600 + 3900
      ) {
        this._stopSleepSession();
        return;
      }
    }
    const liveSteadiness = this.sleepEngine.running
      ? Math.round(this.sleepEngine.currentSteadiness || 90)
      : reading.present
        ? Math.max(45, Math.min(99, Math.round(96 - (reading.movement ?? 0) * 1.5)))
        : 0;
    $('valSteadiness').textContent = liveSteadiness > 0 ? liveSteadiness : '--';
    const waveVal = reading.present === false
      ? 0
      : typeof reading.wave === 'number'
        ? reading.wave
        : Math.sin(Date.now() / 1200) * 0.4;
    const waveColor = meta.color === '#9d8df1' ? '#d96b43' : meta.color;
    if (!$('oledOverlay')?.classList.contains('active')) {
      this.waveChart.push(waveVal, waveColor);
    }

    // Live biometric sync for non-breathing Synced Sleep Pacer & All-Night Biometric Slow Hum
    if (this.settings.onsetAdaptivePace !== false && reading.present !== false) {
      this.audio.updateSyncedPacerBiometrics({
        hr: typeof reading.hr === 'number' ? reading.hr : null,
        br: typeof reading.br === 'number' ? reading.br : null,
      });
      if (
        this.sleepEngine.running &&
        (this.sleepEngine.phase === PHASES.FALLING_ASLEEP || this.sleepEngine.nightWakeAssistActive) &&
        reading.br &&
        reading.br >= 8 &&
        reading.br <= 22
      ) {
        const targetBr = Math.max(6.0, reading.br * 0.955);
        const cycleSec = 60 / targetBr;
        this.audio.setBreathPace(cycleSec * 0.4, cycleSec * 0.6);
      }
    }
  }

  _onPhaseChange(next, prev) {
    const meta = PHASE_META[next] || PHASE_META.IDLE;
    $('celestialOrb').dataset.mood = meta.orb;
    $('orbPhaseLabel').textContent = meta.label;
    if (next === PHASES.ARMED_STANDBY) {
      const pos = this.sleepEngine.computeSchedulePosition(this.settings);
      $('orbSub').textContent = `Waits quietly until ${this._fmtHM(pos.winddownStartMin)} wind-down`;
      $('oledStatus').textContent = `Armed for ${this._fmtHM(pos.winddownStartMin)}`;
    } else {
      $('orbSub').textContent = meta.badge;
      $('oledStatus').textContent = meta.label;
    }
    $('valStage').textContent = meta.shortStage || 'Standby';

    if (next === PHASES.PAUSED_STIR || next === PHASES.SUNRISE_WAKE || next === PHASES.IDLE) {
      this.audio.emergencySilenceBursts();
    }
    this._renderNightTimeline(next);
  }

  _onBurstDue() {
    this.audio.triggerPinkBurst();
    this.waveChart.flashBurst();
  }

  async _onRoomAction(action, payload = {}) {
    // Handle local browser audio & schedule-stage transitions directly
    if (action === 'winddown_audio_start') {
      if (!this.audio.isOnsetPlaying) {
        await this._startScheduledSleepAudio(payload.volumePct ?? this.settings.onsetVolumePct);
      }
      return;
    }
    if (action === 'bedtime_quiet_lock') {
      if (!this.sleepEngine.simulatedMode) {
        // Keep PC awake all night (never trigger Windows display-off Modern Standby!) while showing pure black sleep screen
        this._requestWakeLock();
        const hubBuildNum = Number(this.lastHubStatus?.hubBuild || 0);
        if (hubBuildNum >= MIN_SAFE_WIN_QUIET_HUB_BUILD) {
          this.api.sendHubCommand('windows_quiet_on', {}, this.settings.localHubUrl).catch(() => {});
          if (!$('oledOverlay')?.classList.contains('active') && !this._autoOledTimer) {
            this._autoOledTimer = setTimeout(() => {
              this._autoOledTimer = null;
              if (this.sleepEngine.running && !this.sleepEngine.simulatedMode && !this.sleepEngine.didSunrise) {
                this._enterOledMode();
              }
            }, 20000);
          }
        }
      }
      return;
    }
    if (action === 'onset_volume_set') {
      const vol = Math.max(1, Math.min(100, Math.round(Number(payload.volumePct) || 12)));
      this.audio.setOnsetVolume(vol);
      this._syncOnsetVolumeUI(vol);
      return;
    }
    if (action === 'onset_audio_fade_off') {
      this.audio.fadeOutOnset(payload.fadeSec || this.settings.onsetFadeOutSec);
      this.audio.stopSyncedPacer(Math.min(20, payload.fadeSec || 12));
      return;
    }
    if (action === 'onset_transition_overnight') {
      this.audio.transitionOnsetToOvernightHorizon({
        floorRatio: payload.floorRatio ?? 0.55,
        ceilingVolumePct: payload.ceilingVolumePct ?? null,
      });
      this.audio.updateSyncedPacerBiometrics({
        stage: 'nrem_light',
        keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
      });
      return;
    }
    if (action === 'biometric_audio_update') {
      this.audio.updateBiometricHumState(payload);
      return;
    }
    if (action === 'night_wake_assist_start') {
      const floorRatio = payload.floorRatio ?? Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
      this.audio.updateBiometricHumState({ stage: 'night_wake_soothe', floorRatio });
      if ((!this.audio.isOnsetPlaying || this.audio._onsetFadingOut) && this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
        await this.audio.startOnsetSound('biometric_rem_hum', {
          volumePct: payload.volumePct ?? this.settings.onsetVolumePct,
          outputDevice: this.settings.audioOutputDevice,
          bioStage: 'night_wake_soothe',
          floorRatio,
          fadeInSec: 16.0,
        });
      } else if (this.audio.isOnsetPlaying) {
        this.audio.swellOvernightHorizonForWakeAssist();
      }
      if (this.settings.syncedPacerEnabled !== false && !this.audio.pacerRunning) {
        await this.audio.startSyncedPacer({
          style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
          depthPct: this.settings.syncedPacerDepthPct ?? 36,
          keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
          stage: 'night_wake_soothe',
          outputDevice: this.settings.audioOutputDevice,
        });
      }
      return;
    }
    if (action === 'night_wake_assist_end') {
      const floorRatio = payload.floorRatio ?? Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
      if (payload.allNight) {
        this.audio.updateBiometricHumState({ stage: 'nrem_light', floorRatio });
        if (this.audio.onsetModeRunning && this.audio.onsetModeRunning !== 'biometric_rem_hum') {
          this.audio.transitionOnsetToOvernightHorizon({
            floorRatio,
            ceilingVolumePct: this.settings.onsetVolumePct,
          });
        }
      } else {
        this.audio.fadeOutOnset(this.settings.onsetFadeOutSec || 45);
        this.audio.stopSyncedPacer(15);
      }
      return;
    }
    if (action === 'morning_volume_boost') {
      if (!this.sleepEngine.simulatedMode && !this._morningVolumeBoostApplied) {
        const baseVol =
          typeof this._sleepSavedPcVolumePct === 'number'
            ? this._sleepSavedPcVolumePct
            : (this.settings.pcSpeakerVolumePct ?? this.lastHubStatus?.pcVolumePct ?? 46);
        this._sleepSavedPcVolumePct = baseVol;
        this._morningVolumeBoostApplied = true;
        try { localStorage.setItem('solace_pre_boost_vol', String(baseVol)); } catch {}
        const delta = Math.max(5, Math.min(35, Number(payload.deltaPct ?? 20)));
        const targetVol = Math.min(85, Math.round(baseVol + delta));
        if (Array.isArray(this._morningBoostTimers)) {
          this._morningBoostTimers.forEach((t) => clearTimeout(t));
        }
        this._morningBoostTimers = [];
        const applyBoostStep = async (stepPct) => {
          this._volumeHoldUntilMs = Date.now() + 3500;
          this.settings.pcSpeakerVolumePct = stepPct;
          this._renderPcVolumeUI(stepPct, false);
          const hwBase = this._hwBaselineVolumePct || this.lastHubStatus?.pcVolumePct || baseVol;
          this.audio.setMasterVolumeScale(stepPct, hwBase, false);
          const res = await this.api.sendHubCommand('volume_set', { volumePct: stepPct }, this.settings.localHubUrl).catch(() => ({ ok: false }));
          if (res?.via === 'local' && res.ok !== false) {
            const hwVol = typeof res.volumePct === 'number' ? res.volumePct : stepPct;
            this._hwBaselineVolumePct = hwVol > 0 ? hwVol : hwBase;
            this._webAudioVolumeOverrideActive = false;
            this.audio.setMasterVolumeScale(hwVol, hwVol > 0 ? hwVol : hwBase, false);
          } else {
            this._webAudioVolumeOverrideActive = true;
          }
        };
        applyBoostStep(targetVol);
      }
      return;
    }
    if (action === 'revert_sleep_volume') {
      if (Array.isArray(this._morningBoostTimers)) {
        this._morningBoostTimers.forEach((t) => clearTimeout(t));
        this._morningBoostTimers = [];
      }
      if (!this.sleepEngine.simulatedMode && this._morningVolumeBoostApplied && typeof this._sleepSavedPcVolumePct === 'number') {
        const restoreVol = this._sleepSavedPcVolumePct;
        this._morningVolumeBoostApplied = false;
        try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
        this._volumeHoldUntilMs = Date.now() + 3500;
        this.settings.pcSpeakerVolumePct = restoreVol;
        this._renderPcVolumeUI(restoreVol, false);
        const hwBase = this._hwBaselineVolumePct || this.lastHubStatus?.pcVolumePct || restoreVol;
        this.audio.setMasterVolumeScale(restoreVol, hwBase, false);
        this.api.sendHubCommand('volume_set', { volumePct: restoreVol }, this.settings.localHubUrl).then((res) => {
          if (res?.via === 'local' && res.ok !== false) {
            const hwVol = typeof res.volumePct === 'number' ? res.volumePct : restoreVol;
            this._hwBaselineVolumePct = hwVol > 0 ? hwVol : hwBase;
            this._webAudioVolumeOverrideActive = false;
            this.audio.setMasterVolumeScale(hwVol, hwVol > 0 ? hwVol : hwBase, false);
          } else {
            this._webAudioVolumeOverrideActive = true;
          }
        }).catch(() => {});
      }
      return;
    }
    if (action === 'dawn_chorus_start') {
      this.audio.startDawnChorus({ ...payload, preview: this.sleepEngine.simulatedMode });
      return;
    }
    if (action === 'calm_rescue_start') {
      this.audio.startCalmRescue(payload);
      return;
    }
    if (action === 'calm_rescue_stop') {
      this.audio.stopCalmRescue(payload.fadeSec || 18);
      return;
    }
    if (action === 'wake_chime') {
      this.audio.playGentleWakeChime(payload.volumePct || this.settings.wakeChimeVolumePct, {
        fadeInSec: payload.fadeInSec,
        durationSec: payload.durationSec,
      });
      return;
    }
    if (action === 'stop_sleep_audio') {
      this.audio.stopAll();
      this._resetAllAudioPreviewStates();
      return;
    }

    // Keep Tonight screen bedside light slider readout synced with automatic schedule transitions
    if (action === 'light_barely_visible_red') {
      this._syncTonightLightReadout(1, 0);
    } else if (action === 'light_off') {
      this._syncTonightLightReadout(0);
    } else if (action === 'sunrise_start') {
      this._syncTonightLightReadout(payload.maxPct || 100, 82);
    } else if (action === 'light_set' && typeof payload.brightnessPct === 'number') {
      this._syncTonightLightReadout(payload.brightnessPct, payload.warmthPct ?? 82);
    }

    // In Fast Sleep Preview, log hardware actions cleanly without blasting real bedroom gear mid-day
    if (this.sleepEngine.simulatedMode) {
      return;
    }

    // Frontend Single-Toggle Fireplace State Guard (prevents double-toggles even on older PC Hub builds + guarantees auto-shutoff!)
    if (action === 'cold_rescue_heat') {
      if (this._fireplaceHeatCurrentlyOn) {
        return;
      }
      this._fireplaceHeatCurrentlyOn = true;
      this._renderRemotesStatusBadges();
    } else if (action === 'cold_rescue_heat_off') {
      if (!this._fireplaceHeatCurrentlyOn) {
        return;
      }
      this._fireplaceHeatCurrentlyOn = false;
      this._renderRemotesStatusBadges();
    } else if (action === 'preheat_start') {
      const src = payload.source || this.settings.heatSource || 'fireplace_only';
      if (src === 'fireplace_only' && this._fireplaceHeatCurrentlyOn) {
        return;
      }
      if (src === 'fireplace_only' || src === 'both_boost') {
        this._fireplaceHeatCurrentlyOn = true;
        this._renderRemotesStatusBadges();
        clearTimeout(this._preheatSafetyOffTimer);
        const safetyMin = Math.min(
          90,
          Math.max(85, Number(payload.autoOffMin || ((this.settings.heatLeadTimeMin || 20) + (this.settings.heatAutoOffAfterWakeMin || 60) + 5)))
        );
        this._preheatSafetyOffTimer = setTimeout(() => {
          this._preheatSafetyOffTimer = null;
          if (this._fireplaceHeatCurrentlyOn) {
            this._fireplaceHeatCurrentlyOn = false;
            this._renderRemotesStatusBadges();
            this.api.sendHubCommand('preheat_off', { source: src }, this.settings.localHubUrl).catch(() => {});
          }
        }, safetyMin * 60000);
      }
    } else if (action === 'preheat_off') {
      const src = payload.source || this.settings.heatSource || 'fireplace_only';
      clearTimeout(this._preheatSafetyOffTimer);
      this._preheatSafetyOffTimer = null;
      if (src === 'fireplace_only' && !this._fireplaceHeatCurrentlyOn) {
        return;
      }
      this._fireplaceHeatCurrentlyOn = false;
      this._renderRemotesStatusBadges();
    } else if (action === 'pandora_play') {
      if (Array.isArray(this._morningBoostTimers)) {
        this._morningBoostTimers.forEach((t) => clearTimeout(t));
        this._morningBoostTimers = [];
      }
      if (this._armbandOffDebounceTimer) {
        clearTimeout(this._armbandOffDebounceTimer);
        this._armbandOffDebounceTimer = null;
      }
      this._webAudioVolumeOverrideActive = false;
      this.audio.setMasterVolumeScale(100, 100, false);
      if (this._morningVolumeBoostApplied && typeof this._sleepSavedPcVolumePct === 'number') {
        this._morningVolumeBoostApplied = false;
        try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
        this.settings.pcSpeakerVolumePct = this._sleepSavedPcVolumePct;
        this._renderPcVolumeUI(this._sleepSavedPcVolumePct, false);
        payload = { ...payload, volumePct: this._sleepSavedPcVolumePct };
      }
    }

    // Send real bedroom command to Local Hub (or Cloud Relay)
    if (action === 'sunrise_start') {
      clearTimeout(this._lightOffVerifyTimer);
    }
    const res = await this.api.sendHubCommand(action, payload, this.settings.localHubUrl);
    if (action === 'light_off' && this.sleepEngine.running && this.sleepEngine.asleepConfirmed && !this.sleepEngine.didSunrise) {
      clearTimeout(this._lightOffVerifyTimer);
      this._lightOffVerifyTimer = setTimeout(() => {
        if (this.sleepEngine.running && this.sleepEngine.asleepConfirmed && !this.sleepEngine.didSunrise) {
          this.api.sendHubCommand('light_off', { reason: 'Sleep confirmed backup check' }, this.settings.localHubUrl).catch(() => {});
        }
      }, 5000);
    }
    if (action === 'tv_power_off') {
      this._tvPoweredOffTonight = true;
      if ($('hwSubRoku')) {
        $('hwSubRoku').textContent = 'Auto-Off on Armband Sleep: Turned Off';
      }
      // Silent 6-sec & 14-sec discrete Wi-Fi PowerOff verification (checks /query/device-info first; 100% safe no-op if already off, guarantees off if Roku screensaver ate press 1!)
      const safeTvPayload = { ip: payload.ip || this.settings.rokuTvIp || '', usedNightMode: false };
      clearTimeout(this._tvOffVerifyTimer1);
      clearTimeout(this._tvOffVerifyTimer2);
      this._tvOffVerifyTimer1 = setTimeout(() => {
        if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
          this.api.sendHubCommand('tv_power_off', safeTvPayload, this.settings.localHubUrl).catch(() => {});
        }
      }, 6000);
      if (!res.ok && !res.alreadyOff) {
        this._tvOffVerifyTimer2 = setTimeout(() => {
          if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
            this.api.sendHubCommand('tv_power_off', safeTvPayload, this.settings.localHubUrl).catch(() => {});
          }
        }, 14000);
      }
    }
    if (action === 'tv_night_mode_on' && res.skipped) {
      this.sleepEngine.markTvNightModeSkipped();
    }
    if (res.via === 'offline') {
      if (action === 'pandora_play') {
        const url = payload.stationUrl || this.settings.pandoraStationUrl || 'https://www.pandora.com';
        window.open(url, '_blank', 'noopener');
        return;
      }
      this._appendEvent({
        simMin: Math.round(this.sleepEngine.simElapsedSec / 60),
        message: `Queued ${action.replace(/_/g, ' ')} (connect Bedroom Hub to trigger live gear).`,
      });
    }
  }

  async _handleQuickControl(action) {
    if (action === 'wake_chime') {
      await this.audio.playGentleWakeChime(this.settings.wakeChimeVolumePct);
      this._toast('Playing gentle morning wake chime');
      return;
    }
    if (action === 'volume_mute_toggle') {
      this._applyUserMasterVolume(this.settings.pcSpeakerVolumePct ?? 55, { toggleMute: true, immediate: true });
      return;
    }

    if (
      this.sleepEngine?.running &&
      (action === 'light_off' ||
        action === 'light_barely_visible_red' ||
        action === 'light_zero_blue' ||
        action === 'sunset_start' ||
        action === 'sunrise_start')
    ) {
      this.sleepEngine.setManualLightOverride(true);
    }

    let cmd = action;
    let payload = {};
    if (action === 'sunset_start') {
      payload = {
        durationMin: this.settings.sunsetDurationMin,
        startWarmthK: this.settings.sunsetStartWarmthK,
        endZeroBlueRed: this.settings.sunsetEndZeroBlueRed,
        startBriPct: this.settings.sunsetStartBriPct || 45,
      };
    } else if (action === 'sunrise_start') {
      payload = {
        durationMin: this.settings.sunriseDurationMin,
        startPct: this.settings.sunriseStartPct,
        maxPct: Math.min(100, this.settings.sunriseMaxPct || 100),
        endWarmthK: this.settings.sunriseEndWarmthK,
      };
    } else if (action === 'preheat_start') {
      payload = {
        source: 'fireplace_only',
        leadTimeMin: this.settings.heatLeadTimeMin,
        autoOffMin: Math.min(90, Math.max(85, (this.settings.heatLeadTimeMin || 20) + (this.settings.heatAutoOffAfterWakeMin || 60) + 5)),
      };
    } else if (action === 'preheat_off') {
      payload = { source: 'fireplace_only' };
    } else if (action === 'bed_pad_toggle') {
      this.bedPadQuickOn = !this.bedPadQuickOn;
      cmd = this.bedPadQuickOn ? 'bed_pad_night_level' : 'bed_pad_off';
      payload = { level: this.settings.bedPadDeepLevel };
    } else if (action === 'cat_pad_toggle') {
      this.catPadQuickOn = !this.catPadQuickOn;
      cmd = this.catPadQuickOn ? 'cat_pad_on' : 'cat_pad_off';
      payload = { plugIp: this.settings.catPadPlugIp || '' };
    } else if (action === 'cat_pad_on' || action === 'cat_pad_off') {
      this.catPadQuickOn = action === 'cat_pad_on';
      payload = { plugIp: this.settings.catPadPlugIp || '' };
    } else if (action === 'tv_night_mode_on') {
      payload = {
        ip: this.settings.rokuTvIp || '',
        macro: this.settings.rokuTvNightMacro || DEFAULT_SETTINGS.rokuTvNightMacro,
        delayMs: this.settings.rokuTvStepDelayMs || 650,
        force: true,
      };
    } else if (action === 'tv_power_off') {
      payload = { ip: this.settings.rokuTvIp || '', usedNightMode: false };
    } else if (action === 'tv_morning_restore') {
      payload = {
        ip: this.settings.rokuTvIp || '',
        macro: this.settings.rokuTvNormalMacro || DEFAULT_SETTINGS.rokuTvNormalMacro,
        delayMs: this.settings.rokuTvStepDelayMs || 650,
        wakeWaitSec: 6.0,
      };
    } else if (action === 'pandora_play') {
      if (Array.isArray(this._morningBoostTimers)) {
        this._morningBoostTimers.forEach((t) => clearTimeout(t));
        this._morningBoostTimers = [];
      }
      this._webAudioVolumeOverrideActive = false;
      this.audio.setMasterVolumeScale(100, 100, false);
      if (this._morningVolumeBoostApplied && typeof this._sleepSavedPcVolumePct === 'number') {
        this._morningVolumeBoostApplied = false;
        try { localStorage.removeItem('solace_pre_boost_vol'); } catch {}
        this.settings.pcSpeakerVolumePct = this._sleepSavedPcVolumePct;
        this._renderPcVolumeUI(this._sleepSavedPcVolumePct, false);
      }
      this.sleepEngine.cancelPendingPandoraTimer();
      this.audio.stopAll();
      this._resetAllAudioPreviewStates();
      payload = {
        stationUrl: this.settings.pandoraStationUrl || 'https://www.pandora.com',
        volumePct: this.settings.pcSpeakerVolumePct ?? 55,
      };
    } else if (action === 'pandora_stop') {
      this.sleepEngine.cancelPendingPandoraTimer();
      this.audio.stopAll();
      this._resetAllAudioPreviewStates();
    } else if (action === 'master_all_off') {
      clearTimeout(this._preheatSafetyOffTimer);
      this._preheatSafetyOffTimer = null;
      this._fireplaceHeatCurrentlyOn = false;
      this.sleepEngine.cancelPendingPandoraTimer();
      if (this.sleepEngine.running) {
        this._stopSleepSession({ silent: true });
      } else {
        this.audio.stopAll();
        this._resetAllAudioPreviewStates();
      }
      this._renderRemotesStatusBadges();
      payload = { targets: this.settings.masterAllOffTargets || {} };
    }

    const res = await this.api.sendHubCommand(cmd, payload, this.settings.localHubUrl);
    if (res.ok !== false) {
      if (cmd === 'preheat_start' || cmd === 'cold_rescue_heat') {
        this._fireplaceHeatCurrentlyOn = true;
        this._renderRemotesStatusBadges();
      } else if (cmd === 'preheat_off' || cmd === 'cold_rescue_heat_off') {
        this._fireplaceHeatCurrentlyOn = false;
        this._renderRemotesStatusBadges();
      }
    }
    if (typeof res.volumePct === 'number') {
      this.settings.pcSpeakerVolumePct = res.volumePct;
      this._renderPcVolumeUI(res.volumePct, !!res.muted);
    }
    if (res.via === 'local') {
      this._toast(res.message || `Sent directly to Bedroom Hub: ${cmd.replace(/_/g, ' ')}`);
    } else if (res.via === 'cloud') {
      this._toast(`Sent to your Bedside PC Hub over cloud sync!`);
    } else if (action === 'pandora_play') {
      const url = (this.settings.pandoraStationUrl || '').trim() || 'https://www.pandora.com';
      window.open(url, '_blank', 'noopener');
      this._toast('Opened your Pandora station!');
    } else {
      this._toast('Preview mode: start your Bedroom Hub on Surface Pro or Mac to control live gear.');
    }
  }

  _updateLiveMetrics(m) {
    $('valDeep').textContent = m.deepMinutes;
    $('valSteadiness').textContent = Math.round(m.steadiness ?? 88);
    $('badgeBurstCounter').textContent = `${m.burstCount} bursts`;
    if ($('hwSubRoku') && this.settings.rokuTvEnabled !== false && this.settings.rokuTvAutoOffOnSleep !== false) {
      if (this._tvPoweredOffTonight || this.sleepEngine.didTvSleepOff || m.biometricSleepVerified) {
        $('hwSubRoku').textContent = 'Verified Asleep -> Roku TV Off';
      } else if (typeof m.sleepConfidencePct === 'number' && m.sleepConfidencePct >= 15) {
        $('hwSubRoku').textContent = `Verifying N2 Sleep (${m.sleepConfidencePct}%) -> TV Off`;
      } else {
        $('hwSubRoku').textContent = 'Auto-Off on Armband Sleep: Armed';
      }
    }

    const hrs = Math.floor(m.elapsedSec / 3600);
    const mins = Math.floor((m.elapsedSec % 3600) / 60);
    const label = hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${mins}m`;
    $('orbClock').textContent = label;
    if (this.sleepEngine.simulatedMode) {
      $('simElapsedText').textContent = `${label} into night • ${m.safetyPauses} stir pauses`;
    }
  }

  _appendEvent(entry) {
    const feed = $('eventFeed');
    const div = document.createElement('div');
    div.className = 'event-item';
    const timeLabel = typeof entry.simMin === 'number' ? `+${entry.simMin}m` : 'Now';
    div.innerHTML = `<span class="event-time">${timeLabel}</span><span></span>`;
    div.querySelector('span:last-child').textContent = entry.message;
    feed.prepend(div);
    while (feed.children.length > 40) feed.removeChild(feed.lastChild);
  }

  async _onSessionComplete(record) {
    this.sessions = await this.api.saveSession(record);
    this.selectedSessionId = record.id;

    const learned = AdaptiveSleepCoach.analyzeAndAdapt(record.summary, this.settings);
    if (learned) {
      this._applySettingsToUI();
      await this.api.saveSettings(this.settings);
      if (learned.changed) {
        this._toast('Smart Sleep Optimizer learned from tonight and fine-tuned your next sleep.');
      }
    }

    this._renderSessionList();
    this._renderSelectedSession();
  }

  // =========================================================================
  // AUDIO & SCIENCE VIEW
  // =========================================================================
  _bindAudioControls() {
    // Output device (Bose Speaker vs Headphones)
    $('outputDeviceGrid').addEventListener('click', (e) => {
      const card = e.target.closest('[data-output]');
      if (!card) return;
      this.settings.audioOutputDevice = card.dataset.output;
      this.audio.setOutputDevice(this.settings.audioOutputDevice);
      this._applyOutputDeviceUI();
      this._scheduleSave();
      if (this.onsetPreviewPlaying) {
        this._toggleOnsetPreview(true);
      }
    });

    // Stage 1 soundscape choice
    $('onsetModeGrid').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-onset]');
      if (!card) return;
      this.settings.onsetSoundMode = card.dataset.onset;
      this._selectChoiceCard('onsetModeGrid', 'data-onset', this.settings.onsetSoundMode);
      this._scheduleSave();
      if (this.onsetPreviewPlaying) {
        this._toggleOnsetPreview(this.settings.onsetSoundMode !== 'off');
      }
      if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
        if (this.settings.onsetSoundMode === 'off') {
          this.audio.stopOnsetSound(0.6);
        } else if (this.settings.onsetSoundMode !== 'custom_track' || this.audio.customTrackBuffer) {
          await this.audio.startOnsetSound(this.settings.onsetSoundMode, {
            breathInSec: this.settings.onsetBreathInSec,
            breathOutSec: this.settings.onsetBreathOutSec,
            volumePct: this.sleepEngine.currentOnsetVolPct ?? this.settings.onsetVolumePct,
            outputDevice: this.settings.audioOutputDevice,
            bioStage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
            floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
          });
        }
        this.sleepEngine.updateSettings(this.settings);
        this._toast(`Switched live sleep sound to ${card.querySelector('.choice-card-title')?.textContent || this.settings.onsetSoundMode}.`);
      }
      if (this.settings.onsetSoundMode === 'custom_track' && !this.audio.customTrackBuffer) {
        await this.audio.restoreSavedCustomTrack().catch(() => {});
        if (!this.audio.customTrackBuffer) {
          $('inpCustomTrack').click();
        } else if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
          await this.audio.startOnsetSound('custom_track', {
            breathInSec: this.settings.onsetBreathInSec,
            breathOutSec: this.settings.onsetBreathOutSec,
            volumePct: this.sleepEngine.currentOnsetVolPct ?? this.settings.onsetVolumePct,
            outputDevice: this.settings.audioOutputDevice,
            bioStage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
            floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
          });
        }
      }
    });

    // Logic Pro custom audio track loader
    $('btnChooseCustomTrack').addEventListener('click', () => $('inpCustomTrack').click());
    $('inpCustomTrack').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const info = await this.audio.loadCustomAudioFile(file);
        const mins = Math.floor(info.durationSec / 60);
        const secs = String(info.durationSec % 60).padStart(2, '0');
        $('customTrackStatus').textContent = `Saved in vault: "${info.name}" (${mins}:${secs}, 8-sec seamless crossfade loop active).`;
        $('customTrackDesc').textContent = `Saved "${info.name}" permanently: loops seamlessly with zero cuts and softens automatically once asleep.`;
        this.settings.onsetSoundMode = 'custom_track';
        this._selectChoiceCard('onsetModeGrid', 'data-onset', 'custom_track');
        this._scheduleSave();
        if (this.onsetPreviewPlaying) {
          await this._toggleOnsetPreview(true);
        } else if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
          await this.audio.startOnsetSound('custom_track', {
            breathInSec: this.settings.onsetBreathInSec,
            breathOutSec: this.settings.onsetBreathOutSec,
            volumePct: this.sleepEngine.currentOnsetVolPct ?? this.settings.onsetVolumePct,
            outputDevice: this.settings.audioOutputDevice,
            bioStage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
            floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
          });
        }
        this._toast(`Saved "${info.name}" permanently with seamless loop crossfading.`);
      } catch {
        this._toast('Could not read that audio file. Try WAV, M4A, or MP3.');
      }
    });

    $('btnPreviewOnset').addEventListener('click', () => {
      this._toggleOnsetPreview(!this.onsetPreviewPlaying);
    });

    // Stage 2 deep-sleep burst mode
    $('burstModeGrid').addEventListener('click', (e) => {
      const card = e.target.closest('[data-burst]');
      if (!card) return;
      this.settings.burstMode = card.dataset.burst;
      this._selectChoiceCard('burstModeGrid', 'data-burst', this.settings.burstMode);
      this._scheduleSave();
    });

    $('btnTestBursts').addEventListener('click', async () => {
      this.audio.setBurstVolume(this.settings.burstVolumePct);
      this.audio.setBurstDurationMs(this.settings.burstDurationMs);
      await this.audio.previewFixedRhythm(this.settings.fixedRateHz, () => this.waveChart.flashBurst());
      this._toast('Playing 4 whisper-soft deep-sleep pink noise pulses...');
    });

    // Audio Sliders & Switches
    this._bindRange('rngOnsetVol', 'valOnsetVol', 'onsetVolumePct', (v) => `${v}%`, (v) => {
      this._syncOnsetVolumeUI(v);
      if (this.sleepEngine.running) {
        this.sleepEngine.setManualOnsetVolumeOverride(v);
      }
      this.audio.setOnsetVolume(v);
    });
    this._bindSwitch('chkAllNightAudio', 'allNightAudioEnabled', async (enabled) => {
      this._renderNightTimeline();
      if (this.sleepEngine.running && this.sleepEngine.asleepConfirmed && !this.sleepEngine.didSunrise) {
        if (!enabled) {
          this.audio.fadeOutOnset(8);
          this.audio.stopSyncedPacer(6);
        } else if (this.settings.onsetSoundMode && this.settings.onsetSoundMode !== 'off') {
          const floorRatio = Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100));
          if (!this.audio.isOnsetPlaying) {
            await this.audio.startOnsetSound(this.settings.onsetSoundMode, {
              breathInSec: this.settings.onsetBreathInSec,
              breathOutSec: this.settings.onsetBreathOutSec,
              volumePct: this.settings.onsetVolumePct,
              outputDevice: this.settings.audioOutputDevice,
              bioStage: this.sleepEngine.currentBioAudioStage || 'nrem_light',
              floorRatio,
              overnightHorizon: this.settings.onsetSoundMode !== 'biometric_rem_hum',
            });
          } else {
            await this.audio.transitionOnsetToOvernightHorizon({
              floorRatio,
              ceilingVolumePct: this.settings.onsetVolumePct,
            });
          }
        }
      }
    });
    this._bindRange('rngAllNightFloor', 'valAllNightFloor', 'allNightWhisperFloorPct', (v) => `${v}%`, (v) => {
      this.audio.updateBiometricHumState({ floorRatio: Math.max(0.25, Math.min(0.85, Number(v) / 100)) });
    });

    // Optional Add-On Layer: Biometric Synced Sleep Pacer
    this._bindSwitch('chkSyncedPacer', 'syncedPacerEnabled', async (enabled) => {
      this._renderPacerOverlayPills();
      if (this.sleepEngine.running && this.sleepEngine.phase !== PHASES.ARMED_STANDBY && !this.sleepEngine.didSunrise) {
        if (enabled) {
          await this.audio.startSyncedPacer({
            style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
            depthPct: this.settings.syncedPacerDepthPct ?? 36,
            keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
            stage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
            outputDevice: this.settings.audioOutputDevice,
          });
          this._toast('Breathing Sync Overlay layered on top of your sleep sound.');
        } else {
          this.audio.stopSyncedPacer(0.6);
          this._toast('Breathing Sync Overlay turned off.');
        }
      } else if (!enabled && this.pacerPreviewPlaying) {
        this._togglePacerPreview(false);
      }
    });

    $('pacerStyleGrid').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-pacer]');
      if (!card) return;
      await this._setPacerStyle(card.dataset.pacer, false);
    });

    $('btnPreviewPacer').addEventListener('click', () => {
      this._togglePacerPreview(!this.pacerPreviewPlaying);
    });

    this._bindRange('rngPacerDepth', 'valPacerDepth', 'syncedPacerDepthPct', (v) => `${v}%`, (v) => {
      this.audio.setSyncedPacerDepth(v);
    });
    this._bindSwitch('chkPacerKeepDeep', 'syncedPacerKeepSteadyInDeep', (keep) => {
      this.audio.updateSyncedPacerBiometrics({ keepInDeep: !!keep });
    });

    this._bindSwitch('chkOnsetRamp', 'onsetRampEnabled');
    this._bindRange('rngOnsetStartVol', 'valOnsetStartVol', 'onsetStartVolumePct', (v) => `${v}%`);
    this._bindRange('rngOnsetPeakVol', 'valOnsetPeakVol', 'onsetPeakVolumePct', (v) => `${v}%`);
    this._bindRange('rngBreathIn', 'valBreathIn', 'onsetBreathInSec', (v) => `${Number(v).toFixed(1)} s`, () =>
      this.audio.setBreathPace(this.settings.onsetBreathInSec, this.settings.onsetBreathOutSec)
    );
    this._bindRange('rngBreathOut', 'valBreathOut', 'onsetBreathOutSec', (v) => `${Number(v).toFixed(1)} s`, () =>
      this.audio.setBreathPace(this.settings.onsetBreathInSec, this.settings.onsetBreathOutSec)
    );
    this._bindSwitch('chkAdaptivePace', 'onsetAdaptivePace');
    this._bindRange('rngFadeOut', 'valFadeOut', 'onsetFadeOutSec', (v) => `${v} s`);
    this._bindRange('rngFallbackMin', 'valFallbackMin', 'onsetFallbackTimerMin', (v) => `${v} min`);

    this._bindSwitch('chkDeepPink', 'deepPinkEnabled', (enabled) => {
      this._renderNightTimeline();
      if (this.sleepEngine.running) {
        if (enabled) {
          this.audio.startKeepAlive(true).catch(() => {});
        } else {
          this.audio.emergencySilenceBursts();
        }
      }
    });
    this._bindRange('rngBurstVol', 'valBurstVol', 'burstVolumePct', (v) => `${v}%`, (v) => this.audio.setBurstVolume(v));
    this._bindRange('rngFixedRateHz', 'valFixedRateHz', 'fixedRateHz', (v) => `${Number(v).toFixed(2)} Hz`);
    this._bindRange('rngActiveWin', 'valActiveWin', 'activeWindowHours', (v) => `${Number(v).toFixed(1)} hrs`);
    this._bindRange('rngKeepAlive', 'valKeepAlive', 'keepAliveLevel', (v) => `Level ${v}`, (v) => this.audio.setKeepAliveLevel(v));
    this._bindRange('rngStableMin', 'valStableMin', 'stableMinutesRequired', (v) => `${v} min`);
    this._bindRange('rngHrJump', 'valHrJump', 'hrJumpStopBpm', (v) => `Level ${v}`);
    this._bindRange('rngCooldown', 'valCooldown', 'cooldownSec', (v) => `${v} s`);

    // Live Room Decibel Safety Guard (Built-In PC Mic Only)
    $('btnToggleMicMeter').addEventListener('click', async () => {
      if (this.dbMonitor.running) {
        this.dbMonitor.stop();
        return;
      }
      this.dbMonitor.setCalibrationOffset(this.settings.micCalibrationOffsetDb ?? 0);
      await this.dbMonitor.start(true);
    });
    this._bindSwitch('chkMicDbGuard', 'micDbGuardEnabled', (enabled) => {
      if (!enabled) {
        this._dbOverSinceMs = 0;
        this.sleepEngine.setDbCeilingHold(false);
        if (this.dbMonitor.running && !this.dbMonitor.manualTest) {
          this.dbMonitor.stop();
        }
      } else if (this.sleepEngine.running && !this.sleepEngine.simulatedMode && !this.dbMonitor.running) {
        this.dbMonitor.setCalibrationOffset(this.settings.micCalibrationOffsetDb ?? 0);
        this.dbMonitor.start(false);
      }
    });
    this._bindRange('rngMicMaxOnsetDb', 'valMicMaxOnsetDb', 'micMaxOnsetDb', (v) => `${v} dB`);
    this._bindRange('rngMicMaxDeepDb', 'valMicMaxDeepDb', 'micMaxDeepDb', (v) => `${v} dB`);
    this._bindRange('rngMicCalOffset', 'valMicCalOffset', 'micCalibrationOffsetDb', (v) => {
      const n = Number(v) || 0;
      return `${n > 0 ? '+' : ''}${n} dB`;
    }, (v) => this.dbMonitor.setCalibrationOffset(v));

    // Nightmare & Sudden Pulse-Spike Calm Rescue
    this._bindSwitch('chkCalmRescueEnabled', 'calmRescueEnabled');
    this._bindRange('rngCalmRescueVol', 'valCalmRescueVol', 'calmRescueVolumePct', (v) => `${v}%`, (v) => {
      this.audio.setCalmRescueVolume(v);
    });
    $('btnTestCalmRescue').addEventListener('click', () => this._toggleManualCalmRescue());
  }

  async _toggleManualCalmRescue() {
    if (this.rescuePreviewPlaying || this.audio.rescueRunning) {
      this.rescuePreviewPlaying = false;
      if (this.sleepEngine.running) {
        this.sleepEngine.calmRescueActive = false;
      }
      this.audio.stopCalmRescue(1.0);
      if ($('btnCalmRescueHero')) $('btnCalmRescueHero').textContent = 'Calm Me Down Now';
      if ($('btnTestCalmRescue')) $('btnTestCalmRescue').textContent = 'Test Calm Rescue';
      this._toast('Calm Rescue stopped.');
      return;
    }
    this.rescuePreviewPlaying = true;
    if ($('btnCalmRescueHero')) $('btnCalmRescueHero').textContent = 'Stop Calm Rescue';
    if ($('btnTestCalmRescue')) $('btnTestCalmRescue').textContent = 'Stop Calm Rescue';
    const inActiveSleep = this.sleepEngine.running && !this.sleepEngine.simulatedMode;
    const nightCap = inActiveSleep ? Number(this.settings.onsetVolumePct ?? 24) : null;
    const reqVol = Number(this.settings.calmRescueVolumePct ?? 24);
    await this.audio.startCalmRescue({
      volumePct: nightCap ? Math.min(reqVol, nightCap) : reqVol,
      maxCeilingVolPct: nightCap,
      durationSec: 300,
      preview: !inActiveSleep,
      onEnded: () => {
        this.rescuePreviewPlaying = false;
        if ($('btnCalmRescueHero')) $('btnCalmRescueHero').textContent = 'Calm Me Down Now';
        if ($('btnTestCalmRescue')) $('btnTestCalmRescue').textContent = 'Test Calm Rescue';
      },
    });
    this._toast('Calm Rescue active: deeply warm beatless brown cushion + gentle 0.10 Hz swell.');
  }

  _handleRoomDbStatus(st) {
    const btn = $('btnToggleMicMeter');
    const badge = $('badgeLiveRoomDb');
    const src = $('txtMicSource');
    if (st.running) {
      btn.textContent = 'Stop Mic Meter';
      badge.className = 'badge teal';
      badge.textContent = 'Listening Live';
      src.textContent = `Mic: ${st.micLabel || 'Built-In PC Microphone'} (zero audio saved)`;
    } else {
      btn.textContent = 'Test Mic Meter';
      badge.className = st.error ? 'badge warm' : 'badge';
      badge.textContent = st.error ? 'Mic Off' : 'Mic Standby';
      src.textContent = st.error || 'Uses built-in PC microphone only (zero recording)';
      $('valLiveRoomDb').textContent = '-- dB';
      $('valTonightRoomDb').textContent = '-- dB';
      $('barLiveRoomDb').style.width = '0%';
      this._dbOverSinceMs = 0;
    }
  }

  _handleRoomDbReading(r) {
    $('valLiveRoomDb').textContent = `${r.db} dB`;
    $('valTonightRoomDb').textContent = `${r.db} dB`;
    const pct = Math.max(0, Math.min(100, Math.round(((r.db - 25) / 50) * 100)));
    $('barLiveRoomDb').style.width = `${pct}%`;

    const badge = $('badgeLiveRoomDb');
    const guardActive = this.sleepEngine.running && !this.sleepEngine.simulatedMode && this.settings.micDbGuardEnabled !== false;
    if (!guardActive) {
      const maxShow = Number(this.settings.micMaxOnsetDb ?? 50);
      if (r.db > maxShow) {
        badge.className = 'badge warm';
        badge.textContent = `Above ${maxShow} dB`;
      } else {
        badge.className = 'badge teal';
        badge.textContent = 'Safe Room Level';
      }
      return;
    }

    const nowMs = Date.now();
    if (!this.sleepEngine.asleepConfirmed) {
      const cap = Number(this.settings.micMaxOnsetDb ?? 50);
      if (r.db > cap) {
        if (!this._dbOverSinceMs) this._dbOverSinceMs = nowMs;
        badge.className = 'badge warm';
        badge.textContent = `Limiting (${r.db} dB > ${cap} dB)`;
        this.sleepEngine.setDbCeilingHold(true);
        if (nowMs - this._dbOverSinceMs >= 2500 && nowMs - this._lastDbNudgeMs >= 4000) {
          this._lastDbNudgeMs = nowMs;
          this.sleepEngine.nudgeOnsetVolumeDown(3);
        }
      } else {
        badge.className = 'badge teal';
        badge.textContent = `Safe (< ${cap} dB)`;
        if (r.db <= cap - 4) {
          this._dbOverSinceMs = 0;
          this.sleepEngine.setDbCeilingHold(false);
        }
      }
    } else {
      const cap = Number(this.settings.micMaxDeepDb ?? 45);
      if (r.rawDb > cap) {
        badge.className = 'badge warm';
        badge.textContent = `Trimming Deep Noise (${r.rawDb} dB > ${cap} dB)`;
        if (nowMs - this._lastDbNudgeMs >= 8000) {
          this._lastDbNudgeMs = nowMs;
          this.settings.burstVolumePct = Math.max(4, (this.settings.burstVolumePct || 18) - 2);
          this.audio.setBurstVolume(this.settings.burstVolumePct);
          $('rngBurstVol').value = this.settings.burstVolumePct;
          this._syncRangeFill($('rngBurstVol'));
          $('valBurstVol').textContent = `${this.settings.burstVolumePct}%`;
        }
      } else {
        badge.className = 'badge teal';
        badge.textContent = `Safe Deep Sleep (< ${cap} dB)`;
      }
    }
  }

  async _togglePacerPreview(shouldPlay) {
    if (!shouldPlay) {
      this.pacerPreviewPlaying = false;
      this.audio.stopSyncedPacer(0.4);
      if ($('btnPreviewPacer')) $('btnPreviewPacer').textContent = 'Test Pacer Layer';
      return;
    }
    this.pacerPreviewPlaying = true;
    if ($('btnPreviewPacer')) $('btnPreviewPacer').textContent = 'Stop Pacer Test';
    await this.audio.startSyncedPacer({
      style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
      depthPct: this.settings.syncedPacerDepthPct ?? 36,
      keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
      stage: 'onset',
      outputDevice: this.settings.audioOutputDevice,
    });
    const styleName =
      this.settings.syncedPacerStyle === 'singing_bowl_halo'
        ? 'Warm Singing Bowl Halo (42% anxiety-drop floating harmonic bloom)'
        : this.settings.syncedPacerStyle === 'velvet_ocean_swell'
          ? 'Distant Velvet Ocean Tide (4s inhale swell / 6s exhale tide)'
          : 'Warm Harmonic Chord Bloom (4s warm lift / 6s melting release)';
    this._toast(`Previewing ${styleName} (layers cleanly over any sleep track).`);
  }

  async _toggleOnsetPreview(shouldPlay) {
    if (!shouldPlay) {
      this.onsetPreviewPlaying = false;
      this.pacerPreviewPlaying = false;
      this.audio.stopOnsetSound(0.4);
      this.audio.stopSyncedPacer(0.4);
      if ($('btnPreviewPacer')) $('btnPreviewPacer').textContent = 'Test Pacer Layer';
      $('btnPreviewOnset').textContent = 'Listen to Preview';
      return;
    }
    if (this.settings.onsetSoundMode === 'off') {
      this._toast('Choose a soundscape first to listen.');
      return;
    }
    if (this.settings.onsetSoundMode === 'custom_track' && !this.audio.customTrackBuffer) {
      await this.audio.restoreSavedCustomTrack().catch(() => {});
    }
    this.onsetPreviewPlaying = true;
    $('btnPreviewOnset').textContent = 'Stop Preview';
    await this.audio.startOnsetSound(this.settings.onsetSoundMode, {
      breathInSec: this.settings.onsetBreathInSec,
      breathOutSec: this.settings.onsetBreathOutSec,
      volumePct: this.settings.onsetVolumePct,
      outputDevice: this.settings.audioOutputDevice,
      bioStage: 'onset',
      floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
    });
    if (this.settings.syncedPacerEnabled !== false) {
      this.pacerPreviewPlaying = true;
      if ($('btnPreviewPacer')) $('btnPreviewPacer').textContent = 'Stop Pacer Test';
      await this.audio.startSyncedPacer({
        style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
        depthPct: this.settings.syncedPacerDepthPct ?? 36,
        keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
        stage: 'onset',
        outputDevice: this.settings.audioOutputDevice,
      });
    }
  }

  // =========================================================================
  // LIGHT, HEAT & COOLING (+ BED COOLER PAD) VIEW
  // =========================================================================
  _bindRoomControls() {
    this._bindSwitch('chkLightEnabled', 'lightEnabled', () => this._renderNightTimeline());
    this._bindRange('rngSunsetMin', 'valSunsetMin', 'sunsetDurationMin', (v) => `${v} min`, () => this._renderNightTimeline());
    this._bindRange('rngSunsetStartBri', 'valSunsetStartBri', 'sunsetStartBriPct', (v) => `${v}%`);
    this._bindRange('rngSunsetWarmth', 'valSunsetWarmth', 'sunsetStartWarmthK', (v) =>
      Number(v) <= 1600 ? `${v}K Pure Red` : Number(v) <= 2000 ? `${v}K Deep Red-Amber` : `${v}K Warm Sunset`
    );
    this._bindSwitch('chkSunsetByBedtime', 'sunsetFinishByBedtime', () => this._renderNightTimeline());
    this._bindSwitch('chkZeroBlue', 'sunsetEndZeroBlueRed');
    this._bindSwitch('chkSunsetAutoOff', 'sunsetAutoOffOnSleep');
    this._bindRange('rngSunriseMin', 'valSunriseMin', 'sunriseDurationMin', (v) => `${v} min`, () => this._renderNightTimeline());
    this._bindRange('rngSunriseMax', 'valSunriseMax', 'sunriseMaxPct', (v) => `${v}%`, () => this._renderNightTimeline());
    this._bindSwitch('chkSmartWake', 'smartLightSleepWake');
    this._bindSwitch('chkDawnChorus', 'dawnChorusEnabled');
    this._bindSwitch('chkWakeChime', 'wakeChimeEnabled');

    $('btnPreviewDawn').addEventListener('click', async () => {
      if (this.dawnPreviewPlaying) {
        this.dawnPreviewPlaying = false;
        this.audio.stopDawnChorus(0.5);
        $('btnPreviewDawn').textContent = 'Test Dawn Rain & Birds';
        return;
      }
      this.dawnPreviewPlaying = true;
      $('btnPreviewDawn').textContent = 'Stop Dawn Preview';
      await this.audio.startDawnChorus({
        preview: true,
        instant: true,
        startVolPct: this.settings.dawnChorusMaxVolPct ?? 68,
        maxVolPct: this.settings.dawnChorusMaxVolPct ?? 68,
      });
      this._toast('Previewing gentle morning rain and dawn songbirds...');
    });

    // Pre-Wake Room Heating
    this._bindSwitch('chkHeatEnabled', 'heatEnabled', () => {
      this._renderPreHeatBanner();
      this._renderNightTimeline();
    });
    this._bindRange('rngHeatLead', 'valHeatLead', 'heatLeadTimeMin', (v) => `${v} min early`, () => {
      this._renderPreHeatBanner();
      this._renderNightTimeline();
    });
    this._bindRange('rngAcBoostOff', 'valAcBoostOff', 'heatAcBoostShutoffMin', (v) => `${v} min`, () => this._renderPreHeatBanner());
    this._bindRange('rngHeatAutoOff', 'valHeatAutoOff', 'heatAutoOffAfterWakeMin', (v) => `${v} min after`, () => {
      this._renderPreHeatBanner();
      this._renderNightTimeline();
    });

    $('heatSourceGrid').addEventListener('click', (e) => {
      const card = e.target.closest('[data-heat]');
      if (!card) return;
      this.settings.heatSource = card.dataset.heat;
      this._selectChoiceCard('heatSourceGrid', 'data-heat', this.settings.heatSource);
      this._renderPreHeatBanner();
      this._renderNightTimeline();
      this._scheduleSave();
    });

    // Wall AC & Cold Guard
    this._bindSwitch('chkAcEnabled', 'acEnabled', () => this._renderNightTimeline());
    $('selAcSeasonMode').addEventListener('change', (e) => {
      this.settings.acSeasonMode = e.target.value;
      this._renderNightTimeline();
      this._scheduleSave();
    });
    this._bindSwitch('chkAcCoolOnSleep', 'acCoolOnSleep');
    this._bindSwitch('chkAcDisplayOff', 'acDisplayLightOff');
    this._bindSwitch('chkColdGuard', 'acColdGuardEnabled');
    $('selColdGuardAction').addEventListener('change', (e) => {
      this.settings.acColdGuardAction = e.target.value;
      this._scheduleSave();
    });
    this._bindRange('rngColdGuardHrs', 'valColdGuardHrs', 'acColdGuardAfterHours', (v) => `${Number(v).toFixed(1)} hrs`);
    this._bindSwitch('chkColdGuardRestless', 'acColdGuardOnRestless');

    // Water-Cooled Bed Pad (Future Ready)
    this._bindSwitch('chkBedPadEnabled', 'bedPadEnabled', () => {
      this._renderNightTimeline();
      this._updateQuickLabels();
    });
    this._bindSwitch('chkBedPadPreCool', 'bedPadPreCoolEnabled');
    this._bindRange('rngPadPreMin', 'valPadPreMin', 'bedPadPreCoolBeforeMin', (v) => `${v} min`);
    $('selBedPadLevel').addEventListener('change', (e) => {
      this.settings.bedPadDeepLevel = e.target.value;
      this._scheduleSave();
    });
    this._bindRange('rngPadOffMin', 'valPadOffMin', 'bedPadAutoOffBeforeWakeMin', (v) => `${v} min early`, () => this._renderNightTimeline());

    // Cat Heated Bed (Kasa Wi-Fi Smart Plug) & Downstairs Morning Coffee Pre-Heat (2nd Puck)
    this._bindSwitch('chkCatPadEnabled', 'catPadEnabled');
    this._bindSwitch('chkCatPadBedtime', 'catPadAutoOnAtBedtime');
    this._bindSwitch('chkCatPadWakeOff', 'catPadAutoOffAtWake');
    this._bindSwitch('chkDownstairsHeat', 'downstairsHeatEnabled');
    this._bindRange('rngDownstairsLead', 'valDownstairsLead', 'downstairsHeatLeadTimeMin', (v) => `${v} min early`);
    this._bindRange('rngDownstairsOff', 'valDownstairsOff', 'downstairsHeatAutoOffAfterWakeMin', (v) => `${v} min after`);

    // Bedtime Roku TV & Morning Pandora Music
    this._bindSwitch('chkRokuTvEnabled', 'rokuTvEnabled', () => this._renderNightTimeline());
    this._bindSwitch('chkRokuTvNight', 'rokuTvNightModeAtBedtime');
    this._bindSwitch('chkRokuTvAutoOff', 'rokuTvAutoOffOnSleep');
    this._bindSwitch('chkRokuTvMorningRestore', 'rokuTvMorningRestore');
    $('inpRokuTvIp').addEventListener('change', (e) => {
      this.settings.rokuTvIp = e.target.value.trim();
      this.sleepEngine.updateSettings(this.settings);
      this._scheduleSave();
    });
    $('inpRokuNightMacro').addEventListener('change', (e) => {
      this.settings.rokuTvNightMacro = e.target.value.trim() || DEFAULT_SETTINGS.rokuTvNightMacro;
      this.sleepEngine.updateSettings(this.settings);
      this._scheduleSave();
    });
    $('inpRokuNormalMacro').addEventListener('change', (e) => {
      this.settings.rokuTvNormalMacro = e.target.value.trim() || DEFAULT_SETTINGS.rokuTvNormalMacro;
      this.sleepEngine.updateSettings(this.settings);
      this._scheduleSave();
    });

    this._bindSwitch('chkPandoraEnabled', 'pandoraEnabled', () => this._renderNightTimeline());
    $('inpPandoraUrl').addEventListener('change', (e) => {
      this.settings.pandoraStationUrl = e.target.value.trim();
      this.sleepEngine.updateSettings(this.settings);
      this._scheduleSave();
    });
    this._bindRange(
      'rngPandoraDelay',
      'valPandoraDelay',
      'pandoraDelayAfterWakeMin',
      (v) => (Number(v) === 0 ? 'Immediate' : `${v} min`),
      () => this._renderNightTimeline()
    );
    this._bindSwitch('chkPandoraOnMoving', 'pandoraTriggerOnMoving');
    this._bindSwitch('chkPandoraOnBandOff', 'pandoraTriggerOnBandOff');
  }

  // =========================================================================
  // DAILY SCHEDULES & MASTER ALL-OFF (7:20 AM DEFAULT)
  // =========================================================================
  _bindScheduleControls() {
    this._bindSwitch('chkMasterAllOffEnabled', 'masterAllOffEnabled', () => this._renderMasterAllOffBanner());

    $('inpMasterAllOffTime').addEventListener('change', (e) => {
      this.settings.masterAllOffTime = e.target.value || '07:20';
      this._renderMasterAllOffBanner();
      this._scheduleSave();
    });

    $('selMasterAllOffDays').addEventListener('change', (e) => {
      this.settings.masterAllOffDays = e.target.value || 'all';
      this._renderMasterAllOffBanner();
      this._scheduleSave();
    });

    const targetMap = [
      ['chkAllOffHeat', 'heat'],
      ['chkAllOffAc', 'ac'],
      ['chkAllOffDownstairs', 'downstairs'],
      ['chkAllOffBedPad', 'bedPad'],
      ['chkAllOffCatPad', 'catPad'],
      ['chkAllOffLight', 'light'],
      ['chkAllOffTv', 'tv'],
      ['chkAllOffMusic', 'music'],
    ];
    targetMap.forEach(([id, key]) => {
      $(id).addEventListener('change', (e) => {
        this.settings.masterAllOffTargets = {
          ...(this.settings.masterAllOffTargets || {}),
          [key]: !!e.target.checked,
        };
        this._renderMasterAllOffBanner();
        this._scheduleSave();
      });
    });

    $('btnSyncAllOffTimes').addEventListener('click', () => {
      const masterTime = this.settings.masterAllOffTime || '07:20';
      const next = { ...(this.settings.deviceSchedules || {}) };
      DEVICE_SCHEDULE_META.forEach(({ key }) => {
        next[key] = { ...(next[key] || { enabled: false, onTime: '', days: 'all' }), offTime: masterTime };
      });
      this.settings.deviceSchedules = next;
      this._renderDeviceSchedules();
      this._scheduleSave();
      this._toast(`Updated every device's turn-off time to ${this._fmtHM(this._parseHM(masterTime, '07:20'))}!`);
    });
  }

  _renderDeviceSchedules() {
    const grid = $('deviceSchedulesGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const allSched = this.settings.deviceSchedules || {};
    let armedCount = 0;

    DEVICE_SCHEDULE_META.forEach((meta) => {
      const cfg = allSched[meta.key] || { enabled: false, onTime: '', offTime: '07:20', days: 'all' };
      if (cfg.enabled) armedCount++;
      const card = document.createElement('div');
      card.className = 'schedule-item' + (cfg.enabled ? ' armed' : '');
      card.innerHTML = `
        <div class="schedule-item-head">
          <div>
            <div class="control-label">${meta.title}</div>
            <div class="control-help">${meta.desc}</div>
          </div>
          <label class="switch"><input type="checkbox" data-sched-en="${meta.key}" ${cfg.enabled ? 'checked' : ''} /><span class="switch-track"></span></label>
        </div>
        <div class="schedule-time-row">
          <label class="field-stack" style="gap:3px;">
            <span style="font-size:0.72rem;color:var(--text-soft);">Turn On</span>
            <input type="time" data-sched-on="${meta.key}" value="${cfg.onTime || ''}" />
          </label>
          <label class="field-stack" style="gap:3px;">
            <span style="font-size:0.72rem;color:var(--text-soft);">Turn Off</span>
            <input type="time" data-sched-off="${meta.key}" value="${cfg.offTime || ''}" />
          </label>
          <label class="field-stack" style="gap:3px;">
            <span style="font-size:0.72rem;color:var(--text-soft);">Days</span>
            <select data-sched-days="${meta.key}">
              <option value="all" ${cfg.days === 'all' ? 'selected' : ''}>Every Day</option>
              <option value="weekdays" ${cfg.days === 'weekdays' ? 'selected' : ''}>Weekdays</option>
              <option value="weekends" ${cfg.days === 'weekends' ? 'selected' : ''}>Weekends</option>
            </select>
          </label>
        </div>
      `;

      const updateCfg = (patch) => {
        this.settings.deviceSchedules = {
          ...(this.settings.deviceSchedules || {}),
          [meta.key]: { ...(this.settings.deviceSchedules?.[meta.key] || cfg), ...patch },
        };
        this._scheduleSave();
      };

      card.querySelector('[data-sched-en]').addEventListener('change', (e) => {
        updateCfg({ enabled: !!e.target.checked });
        this._renderDeviceSchedules();
      });
      card.querySelector('[data-sched-on]').addEventListener('change', (e) => updateCfg({ onTime: e.target.value }));
      card.querySelector('[data-sched-off]').addEventListener('change', (e) => updateCfg({ offTime: e.target.value }));
      card.querySelector('[data-sched-days]').addEventListener('change', (e) => updateCfg({ days: e.target.value }));

      grid.appendChild(card);
    });

    $('badgeArmedSchedules').textContent = `${armedCount} schedule${armedCount === 1 ? '' : 's'} armed`;
  }

  _renderMasterAllOffBanner(hubStatus = null) {
    const enabled = this.settings.masterAllOffEnabled !== false;
    const baseMin = this._parseHM(this.settings.masterAllOffTime || '07:20', '07:20');
    const shiftMin = this.sleepEngine.getWeekendShiftMinutes(this.settings);
    const effMin = baseMin >= 180 && baseMin < 720 ? ((baseMin + shiftMin) % 1440 + 1440) % 1440 : baseMin;
    const tStr = this._fmtHM(effMin);
    const wkdStr = this._fmtHM(baseMin);
    const effWake = this.sleepEngine.getEffectiveWakeMinutes(this.settings);
    const wkndTag = shiftMin !== 0 ? ` (${this._fmtHM(effWake)} wake; ${wkdStr} weekday default)` : '';
    const daysLabel =
      this.settings.masterAllOffDays === 'weekdays'
        ? 'Weekdays (Mon - Fri)'
        : this.settings.masterAllOffDays === 'weekends'
          ? 'Weekends (Sat - Sun)'
          : 'Every Day';
    const targets = this.settings.masterAllOffTargets || {};
    const names = [];
    if (targets.heat !== false) names.push('heat');
    if (targets.ac !== false) names.push('AC');
    if (targets.downstairs !== false) names.push('downstairs');
    if (targets.bedPad !== false) names.push('bed pad');
    if (targets.catPad !== false) names.push('cat pad');
    if (targets.light !== false) names.push('light');
    if (targets.tv !== false) names.push('TV');
    if (targets.music !== false) names.push('music');

    const extra = hubStatus?.lastScheduledAction ? ` • Last run: ${hubStatus.lastScheduledAction}` : '';
    if (enabled) {
      $('tonightAllOffLabel').innerHTML = `Daily Master All-Off is armed for <strong>${tStr}</strong>${wkndTag} (${daysLabel}): shuts off ${names.join(', ') || 'selected devices'}.`;
      $('schedulerLiveNote').innerHTML = `Master All-Off is armed for <strong>${tStr}</strong>${wkndTag} (${daysLabel}) on your bedside PC Central Hub${extra}.`;
    } else {
      $('tonightAllOffLabel').innerHTML = '<strong>Manual Start Only:</strong> Nothing changes on its own. Your sleep routine only starts when you click <strong>Begin Tonight\'s Sleep</strong>.';
      $('schedulerLiveNote').innerHTML = 'All background clock timers are off. Solace only runs when you click Begin Tonight\'s Sleep.';
    }
  }

  _renderPcVolumeUI(pct, muted = false) {
    const clean = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    $('rngPcVolume').value = clean;
    this._syncRangeFill($('rngPcVolume'));
    $('valPcVolume').textContent = muted ? `${clean}% (Muted)` : `${clean}%`;
    $('badgePcVolume').textContent = muted ? 'Speaker Muted' : `Ceiling ${clean}%`;
    $('btnPcMute').textContent = muted ? 'Unmute' : 'Mute';
    if ($('rngRemotePcVolume')) {
      $('rngRemotePcVolume').value = String(clean);
      this._syncRangeFill($('rngRemotePcVolume'));
    }
    if ($('valRemotePcVolume')) $('valRemotePcVolume').textContent = muted ? `${clean}% (Muted)` : `${clean}%`;
    if ($('remoteSpeakerBadge')) $('remoteSpeakerBadge').textContent = muted ? 'Muted' : `${clean}%`;
    if ($('btnRemotePcMute')) $('btnRemotePcMute').textContent = muted ? 'Unmute' : 'Mute';
  }

  _pacerStyleShortLabel(style) {
    if (style === 'velvet_ocean_swell') return 'Ocean Tide';
    if (style === 'singing_bowl_halo' || style === 'cardiac_pendulum') return 'Singing Bowl';
    return 'Warm Chords';
  }

  async _setPacerStyle(style, autoEnableAndPreview = false) {
    const clean =
      style === 'velvet_ocean_swell'
        ? 'velvet_ocean_swell'
        : style === 'singing_bowl_halo' || style === 'cardiac_pendulum'
          ? 'singing_bowl_halo'
          : 'vagal_harmonic_tide';
    this.settings.syncedPacerStyle = clean;
    if (autoEnableAndPreview && !this.settings.syncedPacerEnabled) {
      this.settings.syncedPacerEnabled = true;
    }
    this.sleepEngine.updateSettings(this.settings);
    this._renderPacerOverlayPills();
    this._scheduleSave();

    if (this.sleepEngine.running && this.sleepEngine.phase !== PHASES.ARMED_STANDBY && this.settings.syncedPacerEnabled && !this.sleepEngine.didSunrise) {
      await this.audio.startSyncedPacer({
        style: clean,
        depthPct: this.settings.syncedPacerDepthPct ?? 36,
        keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
        stage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
        outputDevice: this.settings.audioOutputDevice,
      });
      this._toast(`Switched Breathing Sync Overlay to ${this._pacerStyleShortLabel(clean)}.`);
      return;
    }
    if (!this.sleepEngine.running && (this.pacerPreviewPlaying || (autoEnableAndPreview && this.settings.syncedPacerEnabled))) {
      await this._togglePacerPreview(true);
    }
  }

  _renderPacerOverlayPills() {
    if (this.settings.syncedPacerStyle === 'cardiac_pendulum') {
      this.settings.syncedPacerStyle = 'singing_bowl_halo';
    }
    const on = !!this.settings.syncedPacerEnabled;
    const style = this.settings.syncedPacerStyle || 'vagal_harmonic_tide';
    const shortStyle = this._pacerStyleShortLabel(style);
    const label = on
      ? `Breathing Sync Overlay: ON (${shortStyle})`
      : `+ Breathing Sync Overlay: Off`;
    ['btnTogglePacerOverlayTonight', 'btnTogglePacerOverlayRemote'].forEach((id) => {
      const btn = $(id);
      if (btn) {
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    });
    if ($('txtPacerOverlayTonight')) $('txtPacerOverlayTonight').textContent = label;
    if ($('txtPacerOverlayRemote')) $('txtPacerOverlayRemote').textContent = label;
    if ($('chkSyncedPacer')) $('chkSyncedPacer').checked = on;
    this._selectChoiceCard('pacerStyleGrid', 'data-pacer', style);
    document.querySelectorAll('[data-pacer-chip]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.pacerChip === style);
    });
  }

  async _togglePacerOverlayPill() {
    const next = !this.settings.syncedPacerEnabled;
    this.settings.syncedPacerEnabled = next;
    this.sleepEngine.updateSettings(this.settings);
    this._renderPacerOverlayPills();
    this._scheduleSave();

    if (this.sleepEngine.running) {
      if (this.sleepEngine.phase === PHASES.ARMED_STANDBY || this.sleepEngine.didSunrise) {
        this._toast(next ? 'Breathing Sync Overlay armed for your scheduled wind-down.' : 'Breathing Sync Overlay turned off.');
        return;
      }
      if (next) {
        await this.audio.startSyncedPacer({
          style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
          depthPct: this.settings.syncedPacerDepthPct ?? 36,
          keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
          stage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
          outputDevice: this.settings.audioOutputDevice,
        });
        this._toast('Breathing Sync Overlay layered on top of your live sleep audio.');
      } else {
        this.audio.stopSyncedPacer(0.6);
        this._toast('Breathing Sync Overlay turned off.');
      }
      return;
    }

    // Outside an active sleep session: let Devin hear the warm 4s-in / 6s-out overlay immediately on click!
    if (next) {
      await this._togglePacerPreview(true);
      this._toast('Breathing Sync Overlay armed (playing live preview now; tap again anytime to turn off).');
    } else {
      await this._togglePacerPreview(false);
      this._toast('Breathing Sync Overlay turned off.');
    }
  }

  // =========================================================================
  // REMOTES & FULL LIFX COLOR / SHADE / BRIGHTNESS STUDIO
  // =========================================================================
  _bindRemotesAndLightStudio() {
    const sendStudioLight = (immediate = false, forcePower = null) => {
      if (this.sleepEngine?.running) this.sleepEngine.setManualLightOverride(true);
      const bri = forcePower === false ? 0 : Math.max(0, Math.min(100, Math.round(Number(this.settings.liveLightBriPct ?? 85))));
      const hue = ((Number(this.settings.liveLightHue ?? 28) % 360) + 360) % 360;
      const sat = Math.max(0, Math.min(100, Math.round(Number(this.settings.liveLightSatPct ?? 0))));
      const kel = Math.max(1500, Math.min(9000, Math.round(Number(this.settings.liveLightKelvin ?? 5000))));
      const power = forcePower !== null ? !!forcePower : bri > 0;
      const target = this.settings.liveLightTarget || 'both';

      this._renderLightStudioUI();
      clearTimeout(this._studioLightDebounce);
      const run = async () => {
        this._scheduleSave();
        const hubBuild = Number(this.lastHubStatus?.hubBuild || 0);
        if (hubBuild === 0 || hubBuild >= 2026121301) {
          await this.api.sendHubCommand(
            'light_hsbk',
            { hue, saturation: sat, brightnessPct: power ? Math.max(1, bri) : 0, kelvin: kel, power, target, durationMs: 320 },
            this.settings.localHubUrl
          );
        } else if (!power || bri <= 0) {
          await this.api.sendHubCommand('light_off', { target }, this.settings.localHubUrl);
        } else if (hubBuild >= 2026121204) {
          const approxWarmth = sat >= 65 && hue <= 25
            ? Math.round((hue / 25) * 25)
            : Math.max(0, Math.min(100, Math.round(((kel - 1500) / 5000) * 100)));
          await this.api.sendHubCommand(
            'light_set',
            { brightnessPct: bri, warmthPct: approxWarmth, durationMs: 350 },
            this.settings.localHubUrl
          );
        } else if (sat >= 75 && (hue <= 18 || hue >= 345) && bri <= 2) {
          await this.api.sendHubCommand('light_barely_visible_red', {}, this.settings.localHubUrl);
        } else if (sat >= 75 && (hue <= 18 || hue >= 345) && bri <= 12) {
          await this.api.sendHubCommand('light_zero_blue', {}, this.settings.localHubUrl);
        } else {
          await this.api.sendHubCommand(
            'sunrise_start',
            { durationMin: 0.15, startPct: bri, maxPct: bri, endWarmthK: sat >= 50 ? 1800 : kel },
            this.settings.localHubUrl
          );
        }
      };
      if (immediate) run();
      else this._studioLightDebounce = setTimeout(run, 160);
    };

    if ($('rngStudioBri')) {
      $('rngStudioBri').addEventListener('input', (e) => {
        this.settings.liveLightBriPct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        if ($('rngLiveLightBri')) $('rngLiveLightBri').value = String(this.settings.liveLightBriPct);
        if ($('valLiveLightBri')) {
          $('valLiveLightBri').textContent = this.settings.liveLightBriPct <= 0 ? 'Off' : `${this.settings.liveLightBriPct}%`;
        }
        sendStudioLight(false);
      });
    }

    if ($('rngStudioKelvin')) {
      $('rngStudioKelvin').addEventListener('input', (e) => {
        const kel = Math.max(1500, Math.min(9000, Number(e.target.value) || 5000));
        this.settings.liveLightKelvin = kel;
        this.settings.liveLightColorMode = 'white';
        // Below 1900K adds natural candle ember tint; 2000K-9000K uses pure white spectrum
        this.settings.liveLightSatPct = kel < 1900 ? Math.round(((1900 - kel) / 400) * 55) : 0;
        if (kel < 1900) this.settings.liveLightHue = 24;
        if ((this.settings.liveLightBriPct ?? 0) <= 0) this.settings.liveLightBriPct = 50;
        sendStudioLight(false);
      });
    }

    if ($('rngStudioHue')) {
      $('rngStudioHue').addEventListener('input', (e) => {
        this.settings.liveLightHue = Math.max(0, Math.min(360, Number(e.target.value) || 0));
        this.settings.liveLightColorMode = 'color';
        if ((this.settings.liveLightSatPct ?? 0) < 35) {
          this.settings.liveLightSatPct = 88;
        }
        if ((this.settings.liveLightBriPct ?? 0) <= 0) this.settings.liveLightBriPct = 55;
        sendStudioLight(false);
      });
    }

    if ($('rngStudioSat')) {
      $('rngStudioSat').addEventListener('input', (e) => {
        this.settings.liveLightSatPct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        this.settings.liveLightColorMode = this.settings.liveLightSatPct > 5 ? 'color' : 'white';
        if ((this.settings.liveLightBriPct ?? 0) <= 0) this.settings.liveLightBriPct = 55;
        sendStudioLight(false);
      });
    }

    if ($('inpStudioColorPicker')) {
      $('inpStudioColorPicker').addEventListener('input', (e) => {
        const hex = String(e.target.value || '#ffffff').replace('#', '');
        if (hex.length === 6) {
          const r = parseInt(hex.slice(0, 2), 16) / 255;
          const g = parseInt(hex.slice(2, 4), 16) / 255;
          const b = parseInt(hex.slice(4, 6), 16) / 255;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const d = max - min;
          let h = 0;
          if (d > 0.0001) {
            if (max === r) h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h = Math.round(((h * 60) + 360) % 360);
          }
          const s = max <= 0 ? 0 : Math.round((d / max) * 100);
          const v = Math.max(5, Math.round(max * 100));
          this.settings.liveLightHue = h;
          this.settings.liveLightSatPct = s;
          this.settings.liveLightBriPct = v;
          this.settings.liveLightColorMode = s > 8 ? 'color' : 'white';
          sendStudioLight(false);
        }
      });
    }

    if ($('btnStudioLightOn')) {
      $('btnStudioLightOn').addEventListener('click', () => {
        if ((this.settings.liveLightBriPct ?? 0) <= 0) this.settings.liveLightBriPct = 75;
        sendStudioLight(true, true);
        this._toast(`Bedroom lighting turned ON (${this.settings.liveLightBriPct}%).`);
      });
    }

    if ($('btnStudioLightOff')) {
      $('btnStudioLightOff').addEventListener('click', () => {
        this.settings.liveLightBriPct = 0;
        sendStudioLight(true, false);
        this._toast('Bedroom lighting turned OFF.');
      });
    }

    document.querySelectorAll('[data-light-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tgt = btn.dataset.lightTarget || 'both';
        this.settings.liveLightTarget = tgt;
        document.querySelectorAll('[data-light-target]').forEach((b) => {
          b.classList.toggle('active', b.dataset.lightTarget === tgt);
        });
        if (tgt === 'both' && Number(this.lastHubStatus?.hubBuild || 0) >= 2026121301) {
          this.settings.cornerLampSync = true;
          this.api.sendHubCommand('corner_lamp_sync_set', { sync: true }, this.settings.localHubUrl).catch(() => {});
        }
        this._scheduleSave();
        const label = tgt === 'lifx' ? 'Bedside LIFX Bulb Only' : tgt === 'corner' ? 'Alfolive Corner Lamp Only' : 'Both Bedroom Lights Synced';
        this._toast(`Light Studio now controls: ${label}.`);
      });
    });

    document.querySelectorAll('[data-pacer-chip]').forEach((chip) => {
      chip.addEventListener('click', () => {
        this._setPacerStyle(chip.dataset.pacerChip, true);
      });
    });

    const pollCloudCornerCommand = (cmdId, expectedType, timeoutMs = 24000) => {
      if (!cmdId) return setTimeout(() => this._pollHubStatus(), 5500);
      const startedAt = Date.now();
      const checkNext = async () => {
        const info = await this.api.getHubStatus(this.settings.localHubUrl);
        if (info?.online && info.status) {
          this.lastHubStatus = info.status;
          const match = (info.recentCommands || []).find((c) => c.id === cmdId || c.commandType === expectedType);
          if (match && (match.status === 'completed' || match.status === 'failed')) {
            this._applyCornerLampScanResult(match.result || { connected: false, message: 'Scan finished. Close the Alfolive phone app and tap Connect Corner Lamp again.' });
            return;
          }
          if (info.status.cornerLampConnected && expectedType === 'pair_corner_lamp') {
            this._renderRemotesStatusBadges();
            this._toast(`Connected to ${info.status.cornerLampName || 'Alfolive Corner Lamp'}!`);
            return;
          }
        }
        if (Date.now() - startedAt < timeoutMs) {
          setTimeout(checkNext, 3000);
        } else {
          this._renderRemotesStatusBadges();
        }
      };
      setTimeout(checkNext, 3500);
    };

    if ($('btnConnectCornerLamp')) {
      $('btnConnectCornerLamp').addEventListener('click', async () => {
        const hubBuild = Number(this.lastHubStatus?.hubBuild || 0);
        if (this.lastHubStatus && hubBuild > 0 && hubBuild < 2026121301) {
          this._toast('Click Live Update in the top bar first (takes 20 seconds) so your PC Hub gets Bluetooth Corner Lamp support.');
          return;
        }
        $('btnConnectCornerLamp').disabled = true;
        $('btnConnectCornerLamp').textContent = 'Scanning Bluetooth...';
        if ($('txtCornerLampStatus')) {
          $('txtCornerLampStatus').textContent = 'Scanning bedroom Bluetooth for your Alfolive corner lamp (takes up to 15 seconds)...';
        }
        try {
          const res = await this.api.sendHubCommand('discover_corner_lamp', {}, this.settings.localHubUrl);
          if (res.via === 'cloud') {
            this._toast('Asked your bedroom Surface Pro to scan Bluetooth for your Alfolive corner lamp...');
            pollCloudCornerCommand(res.id, 'discover_corner_lamp', 24000);
          } else {
            this._applyCornerLampScanResult(res);
          }
        } finally {
          $('btnConnectCornerLamp').disabled = false;
          $('btnConnectCornerLamp').textContent = 'Connect Corner Lamp';
        }
      });
    }

    if ($('btnPairSelectedCornerLamp')) {
      $('btnPairSelectedCornerLamp').addEventListener('click', async () => {
        const sel = $('selCornerLampCandidate');
        const addr = sel?.value;
        const name = sel?.options?.[sel.selectedIndex]?.dataset?.name || '';
        if (!addr) return;
        $('btnPairSelectedCornerLamp').disabled = true;
        $('btnPairSelectedCornerLamp').textContent = 'Pairing...';
        try {
          const res = await this.api.sendHubCommand('pair_corner_lamp', { address: addr, name }, this.settings.localHubUrl);
          if (res.via === 'cloud') {
            this._toast('Asked your bedroom PC to pair with the selected Bluetooth lamp...');
            pollCloudCornerCommand(res.id, 'pair_corner_lamp', 18000);
          } else {
            this._applyCornerLampScanResult(res);
          }
        } finally {
          $('btnPairSelectedCornerLamp').disabled = false;
          $('btnPairSelectedCornerLamp').textContent = 'Pair Selected Lamp';
        }
      });
    }

    document.querySelectorAll('[data-hsbk-scene]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [h, s, b, k] = String(btn.dataset.hsbkScene || '38,0,85,5000').split(',').map(Number);
        this.settings.liveLightHue = h;
        this.settings.liveLightSatPct = s;
        this.settings.liveLightBriPct = b;
        this.settings.liveLightKelvin = k;
        this.settings.liveLightColorMode = s > 10 ? 'color' : 'white';
        if ($('rngLiveLightBri')) $('rngLiveLightBri').value = String(b);
        if ($('valLiveLightBri')) $('valLiveLightBri').textContent = b <= 0 ? 'Off' : `${b}%`;
        sendStudioLight(true, b > 0);
        const name = btn.innerText.trim();
        this._toast(`Set bedside LIFX light to ${name}.`);
      });
    });

    // Dedicated Roku TV Wi-Fi Remote Buttons
    document.querySelectorAll('[data-roku-key]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.rokuKey;
        const hubBuild = Number(this.lastHubStatus?.hubBuild || 0);
        let res;
        if (key === 'PowerOff' && hubBuild < 2026121301) {
          res = await this.api.sendHubCommand('tv_power_off', { ip: this.settings.rokuTvIp || '', usedNightMode: false }, this.settings.localHubUrl);
        } else {
          res = await this.api.sendHubCommand('roku_key', { key, ip: this.settings.rokuTvIp || '' }, this.settings.localHubUrl);
        }
        if (res.via === 'offline') {
          this._toast('Connect Bedroom Hub to control your Roku TV.');
        } else if (res.ok === false) {
          this._toast(res.message || `Roku TV didn't answer yet for ${key}. Check TV power & Fast TV Start.`);
        } else if (key === 'PowerOff' || key === 'PowerOn' || key === 'Home') {
          this._toast(`Sent Roku TV ${key === 'PowerOff' ? 'Power Off' : key === 'PowerOn' ? 'Power On' : 'Home'} over Wi-Fi.`);
        }
      });
    });

    // Dedicated Carrier AC Front LED Toggle Button
    if ($('btnRemoteToggleAcLed')) {
      $('btnRemoteToggleAcLed').addEventListener('click', async () => {
        const hubBuild = Number(this.lastHubStatus?.hubBuild || 0);
        const res = hubBuild >= 2026121301
          ? await this.api.sendHubCommand('ac_toggle_led', {}, this.settings.localHubUrl)
          : await this.api.sendHubCommand('send_ir', { slotKey: 'ac_display_off' }, this.settings.localHubUrl);
        if (typeof res.acLedSilenced === 'boolean' && this.lastHubStatus) {
          this.lastHubStatus.acLedSilenced = res.acLedSilenced;
        }
        this._renderRemotesStatusBadges();
        this._toast(res.ok === false ? (res.message || 'Check BestCon puck connection.') : 'Toggled Carrier AC front LED display & beep mute.');
      });
    }

    // Dedicated Bose Speaker Volume Controls on Remotes Tab (works live during active sleep & Quiet Mode!)
    if ($('rngRemotePcVolume')) {
      $('rngRemotePcVolume').addEventListener('input', (e) => {
        const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        this._applyUserMasterVolume(pct, { immediate: false });
      });
    }
    $('btnRemoteVolDown') && $('btnRemoteVolDown').addEventListener('click', () => $('btnVolDown')?.click());
    if ($('btnRemoteVolUp')) {
      $('btnRemoteVolUp').addEventListener('click', () => $('btnVolUp')?.click());
    }
  }

  _hueName(h) {
    const deg = ((Number(h) % 360) + 360) % 360;
    if (deg < 14 || deg >= 346) return 'Pure Red';
    if (deg < 32) return 'Sunset Coral';
    if (deg < 56) return 'Warm Gold';
    if (deg < 90) return 'Soft Lime';
    if (deg < 162) return 'Emerald Green';
    if (deg < 200) return 'Ocean Cyan';
    if (deg < 252) return 'Deep Blue';
    if (deg < 298) return 'Twilight Violet';
    return 'Rose Magenta';
  }

  _kelvinName(k) {
    const kel = Number(k) || 5000;
    if (kel <= 1700) return `${kel}K Candle Ember`;
    if (kel <= 2300) return `${kel}K Warm Sunset`;
    if (kel <= 3100) return `${kel}K Cozy Lamp`;
    if (kel <= 4300) return `${kel}K Soft Neutral`;
    if (kel <= 5600) return `${kel}K Natural Sun`;
    if (kel <= 7000) return `${kel}K Crisp Daylight`;
    return `${kel}K Cool Arctic Sky`;
  }

  _renderLightStudioUI() {
    if (!$('lightStudioCard')) return;
    const bri = Math.max(0, Math.min(100, Math.round(Number(this.settings.liveLightBriPct ?? 85))));
    const hue = Math.round(((Number(this.settings.liveLightHue ?? 28) % 360) + 360) % 360);
    const sat = Math.max(0, Math.min(100, Math.round(Number(this.settings.liveLightSatPct ?? 0))));
    const kel = Math.max(1500, Math.min(9000, Math.round(Number(this.settings.liveLightKelvin ?? 5000))));

    if ($('rngStudioBri')) {
      $('rngStudioBri').value = String(bri);
      this._syncRangeFill($('rngStudioBri'));
    }
    if ($('valStudioBri')) $('valStudioBri').textContent = bri <= 0 ? 'Off (0%)' : `${bri}%`;
    if ($('rngStudioKelvin')) $('rngStudioKelvin').value = String(kel);
    if ($('valStudioKelvin')) $('valStudioKelvin').textContent = this._kelvinName(kel);
    if ($('rngStudioHue')) $('rngStudioHue').value = String(hue);
    if ($('valStudioHue')) $('valStudioHue').textContent = `${hue}° ${this._hueName(hue)}`;
    if ($('rngStudioSat')) {
      $('rngStudioSat').value = String(sat);
      this._syncRangeFill($('rngStudioSat'));
    }
    if ($('valStudioSat')) {
      $('valStudioSat').textContent = sat <= 3 ? '0% Pure White' : sat <= 45 ? `${sat}% Soft Tint` : `${sat}% Vivid Color`;
    }

    const orb = $('studioPreviewOrb');
    if (orb) {
      if (bri <= 0) {
        orb.style.background = 'radial-gradient(circle at 38% 35%, #232a42 0%, #0d1222 100%)';
        orb.style.boxShadow = 'none';
        orb.style.opacity = '0.55';
      } else {
        let cssColor;
        if (sat > 8) {
          const lightL = Math.max(38, Math.min(86, 86 - sat * 0.36));
          cssColor = `hsl(${hue}, ${Math.max(25, sat)}%, ${lightL}%)`;
        } else {
          // Perceptual Kelvin preview tint from 1500K deep amber to 9000K cool sky white
          const u = (kel - 1500) / 7500;
          const kh = u < 0.55 ? 28 + u * 22 : 210;
          const ks = u < 0.55 ? Math.round((1 - u / 0.55) * 85) : Math.round(((u - 0.55) / 0.45) * 42);
          const kl = Math.round(62 + Math.min(1, u * 1.4) * 32);
          cssColor = `hsl(${Math.round(kh)}, ${ks}%, ${kl}%)`;
        }
        orb.style.opacity = String(Math.max(0.32, 0.32 + (bri / 100) * 0.68));
        orb.style.background = `radial-gradient(circle at 36% 32%, #ffffff 0%, ${cssColor} 64%)`;
        orb.style.boxShadow = `0 0 ${18 + Math.round(bri * 0.36)}px ${cssColor}`;
      }
    }
    if ($('studioPreviewPct')) {
      $('studioPreviewPct').textContent = bri <= 0 ? 'OFF' : `${bri}%`;
      $('studioPreviewPct').style.color = bri <= 0 ? '#cdd5f3' : '#090d1a';
    }
    if ($('studioPreviewLabel')) {
      $('studioPreviewLabel').textContent =
        bri <= 0
          ? 'Lamp Powered Off'
          : sat > 10
            ? `${this._hueName(hue)} (${sat}% Richness)`
            : this._kelvinName(kel);
    }
  }

  _applyCornerLampScanResult(res = {}) {
    if (res.connected) {
      if (this.lastHubStatus) {
        this.lastHubStatus.cornerLampConnected = true;
        this.lastHubStatus.cornerLampPaired = true;
        this.lastHubStatus.cornerLampName = res.name || 'Alfolive Corner Lamp';
        this.lastHubStatus.cornerLampAddress = res.address || '';
      }
      this._renderRemotesStatusBadges();
      this._toast(res.message || `Connected to ${res.name || 'Alfolive Corner Lamp'}!`);
      return;
    }
    if (Array.isArray(res.candidates) && res.candidates.length > 0) {
      if (this.lastHubStatus) this.lastHubStatus.cornerLampCandidates = res.candidates;
      this._renderRemotesStatusBadges(true);
    }
    this._toast(res.message || 'Close the Alfolive app on your phone once and tap Connect Corner Lamp again.');
  }

  _renderRemotesStatusBadges(forceShowCandidates = false) {
    const st = this.lastHubStatus || {};
    const tgt = this.settings.liveLightTarget || 'both';
    document.querySelectorAll('[data-light-target]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lightTarget === tgt);
    });

    if ($('badgeLightStudioState')) {
      const lifxOk = Number(st.lifxCount || 0) > 0;
      const cornerOk = !!st.cornerLampConnected;
      $('badgeLightStudioState').className = lifxOk || cornerOk ? 'badge teal' : 'badge';
      $('badgeLightStudioState').textContent =
        lifxOk && cornerOk
          ? 'LIFX + Alfolive Live'
          : lifxOk
            ? `Live (${(st.lifxLabels && st.lifxLabels[0]) || 'LIFX Ready'})`
            : cornerOk
              ? `Live (${st.cornerLampName || 'Alfolive Ready'})`
              : 'Standby';
    }
    if ($('badgeCornerLampState')) {
      if (st.cornerLampConnected) {
        $('badgeCornerLampState').className = 'badge teal';
        $('badgeCornerLampState').textContent = `Connected (${st.cornerLampName || 'Bluetooth'})`;
      } else if (st.cornerLampPaired) {
        $('badgeCornerLampState').className = 'badge gold';
        $('badgeCornerLampState').textContent = `Paired (${st.cornerLampName || 'Standby'})`;
      } else {
        $('badgeCornerLampState').className = 'badge';
        $('badgeCornerLampState').textContent = 'Ready to Pair';
      }
    }
    if ($('txtCornerLampStatus')) {
      if (st.cornerLampConnected) {
        $('txtCornerLampStatus').textContent = `${st.cornerLampName || 'Alfolive Corner Lamp'} is connected over Bluetooth and synced with your evening sunset, 1% dark red, sleep off, and morning dawn.`;
      } else if (st.cornerLampPaired) {
        $('txtCornerLampStatus').textContent = `${st.cornerLampName || 'Alfolive Corner Lamp'} is saved. Make sure the lamp has power and the Alfolive phone app is closed so your PC holds the Bluetooth link.`;
      } else {
        $('txtCornerLampStatus').textContent = 'Step 1: Swipe closed the Alfolive app on your iPhone (or toggle phone Bluetooth off for 20s so the lamp frees its Bluetooth slot). Step 2: Click Connect Corner Lamp so your bedroom PC takes over and syncs both lights from Solace.';
      }
    }
    if ($('cornerLampPickerRow') && $('selCornerLampCandidate')) {
      const cands = Array.isArray(st.cornerLampCandidates) ? st.cornerLampCandidates : [];
      if (cands.length > 0 && (!st.cornerLampConnected || forceShowCandidates)) {
        const sel = $('selCornerLampCandidate');
        const prev = sel.value;
        sel.innerHTML = '';
        cands.forEach((c) => {
          const opt = document.createElement('option');
          opt.value = c.address;
          opt.dataset.name = c.name || '';
          opt.textContent = `${c.name} (${c.address.slice(-5)}${c.matchedLamp ? ' • Lamp Match' : ''})`;
          sel.appendChild(opt);
        });
        if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
        $('cornerLampPickerRow').style.display = 'flex';
      } else if (st.cornerLampConnected) {
        $('cornerLampPickerRow').style.display = 'none';
      }
    }
    if ($('remoteRokuSub') && st.rokuTvName) {
      $('remoteRokuSub').textContent = `${st.rokuTvName} (${st.rokuTvIp || 'Wi-Fi'})`;
    }
    if ($('remoteRokuBadge')) {
      const tvOk = !!st.rokuTvIp;
      $('remoteRokuBadge').className = tvOk ? 'badge teal' : 'badge';
      $('remoteRokuBadge').textContent = tvOk ? (st.rokuTvPowerMode === 'PowerOn' ? 'TV On' : 'Wi-Fi Ready') : 'Standby';
    }
    if ($('remoteAcLedBadge')) {
      $('remoteAcLedBadge').className = st.acLedSilenced ? 'badge teal' : 'badge';
      $('remoteAcLedBadge').textContent = st.acLedSilenced ? 'LED Muted' : 'LED Lit';
    }
    if ($('remoteFireplaceBadge')) {
      const fpOn = !!this._fireplaceHeatCurrentlyOn;
      $('remoteFireplaceBadge').className = fpOn ? 'badge warm' : 'badge';
      $('remoteFireplaceBadge').textContent = fpOn ? 'Heat ON' : 'Heat Off';
    }
  }

  // =========================================================================
  // BEDROOM HUB, LIFX, BESTCON PUCK & REMOTE LEARNING
  // =========================================================================
  _bindHubControls() {
    $('inpLocalHubUrl').addEventListener('change', (e) => {
      this.settings.localHubUrl = e.target.value.trim() || 'http://localhost:8765';
      this._scheduleSave();
      this._pollHubStatus();
    });

    $('btnCheckHub').addEventListener('click', async () => {
      this.settings.localHubUrl = $('inpLocalHubUrl').value.trim() || 'http://localhost:8765';
      await this._pollHubStatus();
      this._toast(this.api.localHubReachable ? 'Connected to your Bedroom Hub!' : 'Bedroom Hub not detected yet.');
    });

    $('btnDiscoverLights').addEventListener('click', async () => {
      $('lifxDeviceList').textContent = 'Scanning your Wi-Fi for LIFX bulbs...';
      const res = await this.api.sendHubCommand('discover_lights', {}, this.settings.localHubUrl);
      if (res.lights && res.lights.length) {
        $('lifxDeviceList').textContent = `Found ${res.lights.length} LIFX bulb(s): ${res.lights.map((l) => l.label || l.ip).join(', ')}`;
        this._toast(`Found ${res.lights.length} LIFX bulb(s)!`);
      } else if (res.via === 'local') {
        $('lifxDeviceList').textContent = "Your PC Hub scanned home Wi-Fi and didn't find any LIFX bulbs yet. Check lamp power and 2.4 GHz Wi-Fi and try again.";
        this._toast('No LIFX bulbs answered on home Wi-Fi yet.');
      } else if (res.via === 'cloud') {
        $('lifxDeviceList').textContent = 'Scanning home Wi-Fi via your PC Hub...';
        this._toast('Asked your Bedroom Hub to scan for LIFX bulbs...');
        setTimeout(() => this._pollHubStatus(), 3500);
      } else {
        $('lifxDeviceList').textContent = 'Could not reach your PC Hub right now. Click Check Connection or reopen Solace Sleep from your Desktop.';
        this._toast('Could not reach your PC Hub right now.');
      }
    });

    $('btnDiscoverPuck').addEventListener('click', async () => {
      $('puckStatusText').textContent = 'Scanning your Wi-Fi for BestCon puck...';
      const res = await this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl);
      if (res.puck) {
        $('puckStatusText').textContent = `Found BestCon Puck (${res.puck.ip})`;
        this._toast('Found your BestCon wireless remote puck!');
      } else if (res.via === 'local') {
        const msg = 'Your PC Hub is running, but no BestCon puck answered on home Wi-Fi yet. If you added it in the BroadLink phone app, open BroadLink -> Puck -> ... -> Property -> turn Lock device OFF, then click Find Puck again. Otherwise connect Windows Wi-Fi to BroadLinkProv first, click Connect Puck to Wi-Fi, switch back to home Wi-Fi, and click Find Puck.';
        $('puckStatusText').textContent = msg;
        this._toast('PC Hub scanned Wi-Fi: unlock puck in BroadLink app (Property -> Lock device OFF) or finish BroadLinkProv setup, then click Find Puck.');
      } else if (res.via === 'cloud') {
        $('puckStatusText').textContent = 'Scanning home Wi-Fi via your PC Hub...';
        this._toast('Asked your Bedroom Hub to look for the BestCon puck...');
        setTimeout(() => this._pollHubStatus(), 4000);
      } else {
        $('puckStatusText').textContent = 'Could not reach your PC Hub right now. Click Check Connection or reopen Solace Sleep from your Desktop.';
        this._toast('Could not reach your PC Hub right now.');
      }
    });

    $('btnSetupPuckWifi').addEventListener('click', async () => {
      const ssid = $('inpWifiSsid').value.trim();
      const password = $('inpWifiPass').value;
      if (!ssid) {
        this._toast('Enter your home 2.4 GHz Wi-Fi name first.');
        return;
      }
      $('puckStatusText').textContent = 'Sending Wi-Fi credentials to BestCon puck...';
      const res = await this.api.sendHubCommand('setup_puck_wifi', { ssid, password }, this.settings.localHubUrl);
      if (res.via === 'cloud') {
        const warn = "Heads up: your PC is still on home Wi-Fi! Connect your PC's Wi-Fi to 'BroadLinkProv' first (it will say No Internet), then click Connect Puck to Wi-Fi again.";
        $('puckStatusText').textContent = warn;
        this._toast(warn);
      } else if (res.ok) {
        $('puckStatusText').textContent = 'Wi-Fi sent! Reconnect your computer to home Wi-Fi, wait 10 seconds, then tap Find Puck.';
        this._toast('Puck Wi-Fi setup sent! Switch back to home Wi-Fi, then click Find Puck.');
      } else {
        $('puckStatusText').textContent = res.message || 'Make sure your Bedroom Hub is running on your Windows PC / Mac.';
        this._toast(res.message || 'Could not reach your Bedroom Hub on your Windows PC / Mac.');
      }
    });

    $('btnConnectArmbandSetup').addEventListener('click', () => this._connectDirectArmband());
    $('btnDisconnectArmband').addEventListener('click', () => this.ble.disconnect());

    $('btnDiscoverPlugs').addEventListener('click', async () => {
      $('kasaPlugList').textContent = 'Scanning your Wi-Fi for Kasa plugs...';
      const res = await this.api.sendHubCommand('discover_plugs', {}, this.settings.localHubUrl);
      if (res.plugs && res.plugs.length) {
        if (res.catPlugIp) {
          this.settings.catPadPlugIp = res.catPlugIp;
          this._scheduleSave();
        }
        $('kasaPlugList').textContent = `Found ${res.plugs.length} Kasa plug(s): ${res.plugs.map((p) => `${p.alias} (${p.ip})`).join(', ')}`;
        this._toast(`Found ${res.plugs.length} Kasa smart plug(s)!`);
      } else if (res.via === 'local') {
        $('kasaPlugList').textContent = "Your PC Hub scanned home Wi-Fi and didn't find any Kasa plugs yet. Check power and 2.4 GHz Wi-Fi and try again.";
        this._toast('No Kasa plugs answered on home Wi-Fi yet.');
      } else if (res.via === 'cloud') {
        $('kasaPlugList').textContent = 'Scanning home Wi-Fi via your PC Hub...';
        this._toast('Asked your Bedroom Hub to scan for Kasa smart plugs...');
        setTimeout(() => this._pollHubStatus(), 3500);
      } else {
        $('kasaPlugList').textContent = 'Could not reach your PC Hub right now. Click Check Connection or reopen Solace Sleep from your Desktop.';
        this._toast('Could not reach your PC Hub right now.');
      }
    });

    $('btnDiscoverRoku').addEventListener('click', async () => {
      $('rokuTvStatusList').textContent = 'Scanning your Wi-Fi for Roku TV...';
      const res = await this.api.sendHubCommand('discover_roku', { ip: this.settings.rokuTvIp || '' }, this.settings.localHubUrl);
      if (res.ok && res.roku?.ip) {
        this.settings.rokuTvIp = res.roku.ip;
        $('inpRokuTvIp').value = res.roku.ip;
        this._scheduleSave();
        $('rokuTvStatusList').textContent = `Ready: ${res.roku.name || 'Roku TV'} (${res.roku.ip} • ${res.roku.isOn ? 'Currently On' : 'Standby'})`;
        this._toast(`Found ${res.roku.name || 'your Roku TV'} on home Wi-Fi!`);
      } else if (res.via === 'local') {
        $('rokuTvStatusList').textContent = res.message || "Your PC Hub scanned home Wi-Fi and didn't find a Roku TV yet. Check Settings -> System -> Advanced -> Control by mobile apps and try again.";
        this._toast('No Roku TV answered on home Wi-Fi yet.');
      } else if (res.via === 'cloud') {
        $('rokuTvStatusList').textContent = 'Scanning home Wi-Fi via your PC Hub...';
        this._toast('Asked your Bedroom Hub to scan for your Roku TV...');
        setTimeout(() => this._pollHubStatus(), 3500);
      } else {
        $('rokuTvStatusList').textContent = 'Could not reach your PC Hub right now. Click Check Connection or reopen Solace Sleep from your Desktop.';
        this._toast(res.message || 'Could not reach your PC Hub right now.');
      }
    });
  }

  async _connectDirectArmband() {
    if (this.hubArmbandLive) {
      this._toast('Your Coospo Armband is already connected automatically through your Bedroom Hub!');
      return;
    }
    try {
      await this.ble.connect();
    } catch (err) {
      if (err?.name !== 'NotFoundError') {
        this._toast(err.message || 'Could not connect to armband.');
      }
    }
  }

  _handleBleStatus(s) {
    const dot = $('dotArmband');
    const txt = $('txtArmband');
    dot.className = 'status-dot' + (s.connected ? ' online' : s.status === 'connecting' || s.status === 'reconnecting' ? ' warm' : '');
    txt.textContent = s.connected ? s.deviceName || 'Armband Connected' : s.status === 'connecting' ? 'Searching Armband...' : 'Armband Standby';
    $('btnDisconnectArmband').style.display = s.connected ? 'inline-flex' : 'none';
    $('btnConnectArmbandHero').textContent = s.connected ? 'Armband Connected' : 'Connect Armband';
    if (s.connected && this._armbandOffDebounceTimer) {
      clearTimeout(this._armbandOffDebounceTimer);
      this._armbandOffDebounceTimer = null;
    }
    if (!s.connected && s.status === 'disconnected' && this.sleepEngine.running) {
      clearTimeout(this._armbandOffDebounceTimer);
      this._armbandOffDebounceTimer = setTimeout(() => {
        this._armbandOffDebounceTimer = null;
        if (!this.ble.connected && !this.hubArmbandLive && this.sleepEngine.running) {
          this.sleepEngine.notifyArmbandRemoved();
        }
      }, 8000);
    }
  }

  _renderRemoteGrid() {
    const groups = {
      fireplace: $('remoteGridFireplace'),
      downstairs: $('remoteGridDownstairs'),
      ac: $('remoteGridAc'),
      bed_pad: $('remoteGridBedPad'),
      tv: $('remoteGridTv'),
    };
    Object.values(groups).forEach((el) => { if (el) el.innerHTML = ''; });

    let essentialLearned = 0;
    const essentialTotal = REMOTE_SLOTS.filter((s) => s.essential).length;
    REMOTE_SLOTS.forEach((slot) => {
      const isLearned = this.learnedCodes.has(slot.key);
      if (isLearned && slot.essential) essentialLearned++;
      const card = document.createElement('div');
      card.className = 'remote-slot' + (isLearned ? ' learned' : '');
      card.innerHTML = `
        <div class="remote-slot-top">
          <span class="remote-slot-name">${slot.label}</span>
          <span class="badge ${isLearned ? 'teal' : ''}">${isLearned ? 'Paired' : 'Not Paired'}</span>
        </div>
        <div class="control-help">${slot.hint}</div>
        <div class="remote-slot-actions">
          <button class="btn btn-sm btn-primary" data-learn="${slot.key}">Pair Button</button>
          <button class="btn btn-sm" data-test-ir="${slot.key}">Test</button>
        </div>
      `;
      card.querySelector('[data-learn]').addEventListener('click', () => this._learnRemoteSlot(slot));
      card.querySelector('[data-test-ir]').addEventListener('click', () => this._testRemoteSlot(slot));
      groups[slot.group]?.appendChild(card);
    });

    $('learnedCountBadge').textContent = `${essentialLearned} / ${essentialTotal} essential paired`;
    this._renderCatSpaUI();
  }

  async _learnRemoteSlot(slot) {
    this._toast(`Point your real remote at the puck and press "${slot.label}" once!`);
    const res = await this.api.sendHubCommand(
      'learn_ir',
      { slotKey: slot.key, label: slot.label, deviceGroup: slot.group },
      this.settings.localHubUrl
    );
    if (res.ok && res.codeB64) {
      this.learnedCodes.set(slot.key, { slot_key: slot.key, label: slot.label, code_b64: res.codeB64 });
      if (slot.mirrorKey) {
        this._toast('Got press 1 of 2! Press that SAME Fireplace Heat button 1 more time to lock in Auto-Off...');
        const res2 = await this.api.sendHubCommand(
          'learn_ir',
          { slotKey: slot.mirrorKey, label: `${slot.label} (Off)`, deviceGroup: slot.group },
          this.settings.localHubUrl
        );
        if (res2.ok && res2.codeB64) {
          this.learnedCodes.set(slot.mirrorKey, { slot_key: slot.mirrorKey, label: `${slot.label} (Off)`, code_b64: res2.codeB64 });
          this._renderRemoteGrid();
          this._toast('Fireplace single-button toggle paired and ready (with double-toggle protection)!');
          return;
        }
      }
      this._renderRemoteGrid();
      this._toast(`Learned "${slot.label}" and saved to your account!`);
    } else if (res.via === 'cloud') {
      this._toast(`Listening on Bedroom Hub. Press "${slot.label}" on your remote now!`);
      setTimeout(() => this._refreshIrCodes(), 9000);
    } else {
      this._toast(res.message || 'Connect your Bedroom Hub & BestCon puck first to learn buttons.');
    }
  }

  async _testRemoteSlot(slot) {
    const res = await this.api.sendHubCommand('send_ir', { slotKey: slot.key }, this.settings.localHubUrl);
    if (res.via === 'local') {
      if (res.ok) {
        this._toast(`Fired "${slot.label}" via BestCon puck!`);
      } else {
        this._toast(res.message || `Pair "${slot.label}" first before testing.`);
      }
    } else if (res.via === 'cloud') {
      this._toast(`Fired "${slot.label}" via BestCon puck!`);
    } else {
      this._toast('Start your Bedroom Hub first to test remote buttons.');
    }
  }

  async _refreshIrCodes() {
    const codes = await this.api.getIrCodes();
    this.learnedCodes.clear();
    for (const c of codes) {
      this.learnedCodes.set(c.slot_key || c.slotKey, c);
    }
    this._renderRemoteGrid();
  }

  async _pollHubStatus() {
    if (this._hubPollInFlight) return;
    this._hubPollInFlight = true;
    try {
      const info = await this.api.getHubStatus(this.settings.localHubUrl);
      const dot = $('dotHub');
      const txt = $('txtHub');
      const badge = $('hubViewBadge');
      const quickBadge = $('quickHubModeBadge');

      if (info.online) {
        const stCheck = info.status || {};
        const hubOutdatedEarly = Number(stCheck.hubBuild || 0) < LATEST_HUB_BUILD;
        if ($('hubInstallCardWrap')) $('hubInstallCardWrap').style.display = hubOutdatedEarly ? '' : 'none';
        if ($('hubConnectedCompactWrap')) $('hubConnectedCompactWrap').style.display = hubOutdatedEarly ? 'none' : '';
        dot.className = 'status-dot online';
        txt.textContent = info.mode === 'local' ? 'Bedroom Hub Direct' : 'Bedroom Hub Online';
        badge.className = 'badge teal';
        badge.textContent = info.mode === 'local' ? 'Direct LAN Connected' : 'Cloud Sync Connected';
        if (quickBadge) {
          quickBadge.style.display = 'inline-flex';
          quickBadge.className = 'badge teal';
          quickBadge.textContent = info.mode === 'local' ? 'Live Direct' : 'Live Cloud';
        }

        const st = info.status || {};
        this.lastHubStatus = st;
        this.lastHubMode = info.mode;
        if (info.mode === 'local' && !this._pushedInitialLocalSettings) {
          this._pushedInitialLocalSettings = true;
          this.api._pushSettingsToLocalHub(this.settings, this.settings.localHubUrl).catch(() => {});
        }
        if (typeof st.fireplaceHeatActive === 'boolean') {
          this._fireplaceHeatCurrentlyOn = st.fireplaceHeatActive;
        }
        const hubOutdated = Number(st.hubBuild || 0) < LATEST_HUB_BUILD;
        if ($('btnTopDownload')) {
          $('btnTopDownload').style.display = '';
          $('btnTopDownload').textContent = hubOutdated ? 'Update PC Helper (.exe)' : 'Download PC Helper';
        }
        if ($('btnSideDownload')) {
          $('btnSideDownload').style.display = '';
          $('btnSideDownload').textContent = hubOutdated ? 'Update PC Helper (.exe)' : 'Download PC Helper (.exe)';
        }

        // Automatic Background Self-Healing Discovery: if bulb or puck count is 0 while Hub is online, scan automatically!
        const nowAutoMs = Date.now();
        if ((!st.lifxCount || st.lifxCount < 1) && nowAutoMs - (this._lastAutoLifxScanMs || 0) > 45000) {
          this._lastAutoLifxScanMs = nowAutoMs;
          this.api.sendHubCommand('discover_lights', {}, this.settings.localHubUrl).catch(() => {});
        }
        if (!st.puckConnected && nowAutoMs - (this._lastAutoPuckScanMs || 0) > 45000) {
          this._lastAutoPuckScanMs = nowAutoMs;
          this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl).catch(() => {});
        }
        this._renderHardwareCheckCards(info);

        // Automatic Zero-Paste Cloud Pairing: if signed in on Bedside PC & local Hub isn't paired yet, pair automatically!
        if (
          info.mode === 'local' &&
          this.api.user?.hubToken &&
          (!st.cloudPaired || this._autoPairedToken !== this.api.user.hubToken)
        ) {
          const ok = await this.api.autoPairLocalHub(this.settings.localHubUrl);
          if (ok) {
            this._autoPairedToken = this.api.user.hubToken;
            if (!st.cloudPaired) {
              this._toast('Bedside PC Hub automatically paired to your Cloud Account & Phone!');
            }
          }
        }

        const parts = [];
        parts.push(st.lifxCount ? `${st.lifxCount} LIFX bulb(s)` : 'LIFX standby');
        parts.push(st.puckConnected ? 'BestCon Puck ready' : 'Puck standby');
        if (st.rokuTvIp) parts.push(`${st.rokuTvName || 'Roku TV'} ready`);
        parts.push(st.armbandConnected ? 'Armband Ready' : 'Armband standby');
        $('hubHardwareSummary').textContent = `Connected hardware: ${parts.join(' • ')}`;

        if (st.lifxLabels && st.lifxLabels.length) {
          $('lifxDeviceList').textContent = `Ready: ${st.lifxLabels.join(', ')}`;
        }
        if (st.puckIp) {
          $('puckStatusText').textContent = st.downstairsPuckIp
            ? `Bedroom Puck (${st.puckIp}) + Downstairs Puck (${st.downstairsPuckIp})`
            : `Ready on home Wi-Fi (${st.puckIp})`;
        }
        if (st.kasaPlugs && st.kasaPlugs.length) {
          $('kasaPlugList').textContent = `Ready: ${st.kasaPlugs.map((p) => `${p.alias} (${p.ip})`).join(', ')}`;
        }
        if (st.rokuTvIp) {
          $('rokuTvStatusList').textContent = `Ready: ${st.rokuTvName || 'Roku TV'} (${st.rokuTvIp})`;
        }

        // Live PC Speaker Volume, Remote Status & 24/7 Scheduler Sync
        if (
          typeof st.pcVolumePct === 'number' &&
          !this.isUserAdjustingVolume &&
          Date.now() >= (this._volumeHoldUntilMs || 0) &&
          !this._webAudioVolumeOverrideActive
        ) {
          this.pcMuted = !!st.pcMuted;
          if (st.pcVolumePct > 0) {
            this._hwBaselineVolumePct = st.pcVolumePct;
          }
          this.settings.pcSpeakerVolumePct = st.pcVolumePct;
          this._renderPcVolumeUI(st.pcVolumePct, this.pcMuted);
        } else if (typeof st.pcVolumePct === 'number' && st.pcVolumePct > 0 && this._hwBaselineVolumePct === null) {
          this._hwBaselineVolumePct = st.pcVolumePct;
        }
        $('pcRemoteStatusText').textContent =
          info.mode === 'local'
            ? `Direct connection to your Bedside PC Hub${st.pandoraActive ? ' • Pandora active' : ''} • All phone adjustments sync live.`
            : `Connected to your Bedside PC Hub over Cloud Sync${st.pandoraActive ? ' • Pandora active' : ''} • Tap below to control speaker & music from anywhere.`;
        this._renderMasterAllOffBanner(st);

        // Two-Way Real-Time Settings Sync (if changed on Mobile, PC Hub & PC Browser auto-update!)
        const recentlyEditedLocally =
          !!this.saveDebounce ||
          this._isSavingSettings ||
          Date.now() - (this._lastLocalSettingEditMs || 0) < 2500;
        if (
          !recentlyEditedLocally &&
          info.settingsUpdatedAt &&
          info.settingsUpdatedAt !== this.api.lastSettingsUpdatedAt
        ) {
          const updated = await this.api.pullRemoteSettingsIfChanged(info.settingsUpdatedAt);
          if (updated) {
            const prevMode = this.settings.onsetSoundMode;
            const prevPacer = this.settings.syncedPacerEnabled;
            const prevPacerStyle = this.settings.syncedPacerStyle;
            const prevOnsetVol = this.settings.onsetVolumePct;
            const prevPcVol = this.settings.pcSpeakerVolumePct;
            this.settings = mergeWithDefaults(updated);
            this.sleepEngine.updateSettings(this.settings);
            if (!this.settings.micDbGuardEnabled && this.dbMonitor.running && !this.dbMonitor.manualTest) {
              this.dbMonitor.stop();
            }
            if (this.sleepEngine.running && !this.sleepEngine.didSunrise && prevMode !== this.settings.onsetSoundMode) {
              if (this.settings.onsetSoundMode === 'off') {
                this.audio.stopOnsetSound(0.6);
              } else {
                if (this.settings.onsetSoundMode === 'custom_track' && !this.audio.customTrackBuffer) {
                  await this.audio.restoreSavedCustomTrack().catch(() => {});
                }
                if (this.settings.onsetSoundMode !== 'custom_track' || this.audio.customTrackBuffer) {
                  await this.audio.startOnsetSound(this.settings.onsetSoundMode, {
                    breathInSec: this.settings.onsetBreathInSec,
                    breathOutSec: this.settings.onsetBreathOutSec,
                    volumePct: this.sleepEngine.currentOnsetVolPct ?? this.settings.onsetVolumePct,
                    outputDevice: this.settings.audioOutputDevice,
                    bioStage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
                    floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
                  });
                }
              }
            }
            if (
              this.sleepEngine.running &&
              this.sleepEngine.phase !== PHASES.ARMED_STANDBY &&
              !this.sleepEngine.didSunrise &&
              (prevPacer !== this.settings.syncedPacerEnabled || prevPacerStyle !== this.settings.syncedPacerStyle)
            ) {
              if (this.settings.syncedPacerEnabled !== false) {
                await this.audio.startSyncedPacer({
                  style: this.settings.syncedPacerStyle || 'vagal_harmonic_tide',
                  depthPct: this.settings.syncedPacerDepthPct ?? 36,
                  keepInDeep: this.settings.syncedPacerKeepSteadyInDeep !== false,
                  stage: this.sleepEngine.asleepConfirmed ? (this.sleepEngine.currentBioAudioStage || 'nrem_light') : 'onset',
                  outputDevice: this.settings.audioOutputDevice,
                });
              } else {
                this.audio.stopSyncedPacer(0.6);
              }
            }
            this.audio.setSyncedPacerDepth(this.settings.syncedPacerDepthPct ?? 36);
            this.audio.updateBiometricHumState({
              floorRatio: Math.max(0.25, Math.min(0.85, Number(this.settings.allNightWhisperFloorPct ?? 55) / 100)),
            });
            if (prevOnsetVol !== this.settings.onsetVolumePct) {
              if (this.sleepEngine.running && !this.sleepEngine.didSunrise) {
                this.sleepEngine.setManualOnsetVolumeOverride(this.settings.onsetVolumePct);
              }
              this.audio.setOnsetVolume(this.settings.onsetVolumePct);
            }
            if (
              info.mode === 'local' &&
              prevPcVol !== this.settings.pcSpeakerVolumePct &&
              typeof this.settings.pcSpeakerVolumePct === 'number' &&
              typeof st.pcVolumePct === 'number' &&
              Math.abs(this.settings.pcSpeakerVolumePct - st.pcVolumePct) >= 2
            ) {
              // Remote phone adjusted Master Max Volume while PC is in Windows Quiet Mode: scale Web Audio live!
              this._webAudioVolumeOverrideActive = true;
              this._hwBaselineVolumePct = this._hwBaselineVolumePct || st.pcVolumePct || 46;
              this.audio.setMasterVolumeScale(this.settings.pcSpeakerVolumePct, this._hwBaselineVolumePct, this.pcMuted);
            }
            this.audio.setBurstVolume(this.settings.burstVolumePct);
            this._applySettingsToUI();
          }
        }

        // Execute remote mobile Sleep/Audio commands & 7:20 AM Master All-Off session reset when this browser IS the Bedside PC!
        if (info.mode === 'local' && st.lastUiEvent && typeof st.lastUiEvent.seq === 'number') {
          if (st.lastUiEvent.seq < this.lastProcessedUiEventSeq) {
            this.lastProcessedUiEventSeq = 0;
          }
          if (!this._hubEventsSeeded) {
            this._hubEventsSeeded = true;
            const bootAgeSec = (Date.now() - Number(st.lastUiEvent.ts || 0) * 1000) / 1000;
            if (bootAgeSec > 45) {
              this.lastProcessedUiEventSeq = st.lastUiEvent.seq;
            }
          }
          if (st.lastUiEvent.seq > this.lastProcessedUiEventSeq) {
            this.lastProcessedUiEventSeq = st.lastUiEvent.seq;
            const evTsMs = Number(st.lastUiEvent.ts || 0) * 1000;
            const ageSec = (Date.now() - evTsMs) / 1000;
            const act = st.lastUiEvent.action;
            const startedBeforeEvent =
              typeof this.sleepEngine.startedAtMs === 'number' && evTsMs >= this.sleepEngine.startedAtMs + 5000;
            if (act === 'pc_stop_sleep' && this.sleepEngine.running && ageSec < 57600 && startedBeforeEvent) {
              this._stopSleepSession();
            } else if (ageSec < 45) {
              if (act === 'pc_start_sleep' && !this.sleepEngine.running) {
                this._startSleepSession(false, { remoteTriggered: true });
              } else if (act === 'stop_sleep_audio' || act === 'pc_stop_audio') {
                this.audio.stopAll();
                this._resetAllAudioPreviewStates();
              }
            }
          }
        }

        // Feed live armband sleep signals streamed by Bedroom Hub (zero BPM displayed or saved)
        const hubHrAgeOk = typeof st.hrAgeSec !== 'number' || st.hrAgeSec <= 8.0;
        const hubPresentNow = st.armbandConnected && st.armbandPresent !== false && hubHrAgeOk;
        if (st.armbandConnected && !this.ble.connected && !this.simulator.running) {
          if (this._armbandOffDebounceTimer) {
            clearTimeout(this._armbandOffDebounceTimer);
            this._armbandOffDebounceTimer = null;
          }
          this.hubArmbandLive = true;
          const nowMs = Date.now();
          const rawHrVal = typeof st.hr === 'number' && !Number.isNaN(st.hr) ? st.hr : null;
          const present =
            info.mode === 'cloud'
              ? !!hubPresentNow && st.armbandPresent === true
              : !!hubPresentNow && rawHrVal !== null && rawHrVal > 30;
          const hrVal = present ? rawHrVal : null;
          $('dotArmband').className = 'status-dot' + (present ? ' online' : ' warm');
          $('txtArmband').textContent = present ? 'Armband Live (Signal OK)' : 'Off Wrist / Locking Pulse...';
          $('btnConnectArmbandHero').textContent = 'Armband Live (Hub)';

          const seqChanged = st.packetSeq === undefined || st.packetSeq === null || st.packetSeq !== this._lastHubPacketSeq;
          if (seqChanged && st.packetSeq !== undefined && st.packetSeq !== null) {
            this._lastHubPacketSeq = st.packetSeq;
          }

          let derivedBr = present && typeof st.br === 'number' ? st.br : null;
          let brMeasured = derivedBr !== null;
          const rawHubMove = Number(st.movement || 0);
          let movement = present ? Math.min(100, Math.round(rawHubMove)) : 0;
          let wave = 0;

          if (present && hrVal !== null) {
            if (seqChanged || !this._hubHrBuffer.length) {
              this._hubHrBuffer.push({ t: nowMs, hr: hrVal });
              while (this._hubHrBuffer.length && this._hubHrBuffer[0].t < nowMs - 60000) {
                this._hubHrBuffer.shift();
              }
              if (this._hubLastHr !== null) {
                const rawStep = Math.max(0, Math.abs(hrVal - this._hubLastHr) - 2.4) * 3.8;
                this._hubSmoothMove = (this._hubSmoothMove ?? 2) * 0.65 + rawStep * 0.35;
                movement = Math.max(1, Math.min(100, Math.round(this._hubSmoothMove)));
              }
              this._hubLastHr = hrVal;
            }

            const meanHr = this._hubHrBuffer.reduce((a, b) => a + b.hr, 0) / Math.max(1, this._hubHrBuffer.length);
            if (derivedBr === null) {
              if (this._hubHrBuffer.length >= 10) {
                const peaks = [];
                for (let i = 1; i < this._hubHrBuffer.length - 1; i++) {
                  const curV = this._hubHrBuffer[i].hr;
                  if (
                    curV > this._hubHrBuffer[i - 1].hr &&
                    curV >= this._hubHrBuffer[i + 1].hr &&
                    curV > meanHr + 0.35
                  ) {
                    if (!peaks.length || this._hubHrBuffer[i].t - peaks[peaks.length - 1] >= 3100) {
                      peaks.push(this._hubHrBuffer[i].t);
                    }
                  }
                }
                if (peaks.length >= 3) {
                  const spanMin = (peaks[peaks.length - 1] - peaks[0]) / 60000;
                  if (spanMin > 0.20) {
                    const est = (peaks.length - 1) / spanMin;
                    if (est >= 9.5 && est <= 20.0) {
                      derivedBr = Number(est.toFixed(1));
                      this._hubLastBr = derivedBr;
                      brMeasured = true;
                    }
                  }
                }
              }
              if (derivedBr === null) {
                if (this._hubLastBr !== null) {
                  derivedBr = this._hubLastBr;
                  brMeasured = true;
                } else {
                  derivedBr = Number(Math.max(8.5, Math.min(20.0, hrVal / 4.8)).toFixed(1));
                  brMeasured = false;
                }
              }
            }
            const cycleSec = Math.max(3.2, 60 / (derivedBr || 13));
            this._hubWavePhase = (this._hubWavePhase + (Math.PI * 2) * (1.5 / cycleSec)) % (Math.PI * 2);
            const dev = Math.max(-0.55, Math.min(0.55, (hrVal - meanHr) / 3.0));
            wave = Math.max(-0.92, Math.min(0.92, Math.sin(this._hubWavePhase) * 0.55 + dev));
          } else {
            this._hubHrBuffer = [];
            this._hubLastHr = null;
            this._hubLastBr = null;
            this._hubSmoothMove = 0;
            if (!present) {
              derivedBr = null;
              brMeasured = false;
              movement = 0;
              wave = 0;
              if ($('valSteadiness')) $('valSteadiness').textContent = '--';
            }
          }

          if (info.mode !== 'cloud') {
            this._handleBiometricReading({
              t: nowMs,
              hr: hrVal,
              rmssd: present ? (st.rmssd ?? null) : null,
              br: derivedBr,
              brMeasured,
              movement,
              present,
              hasWaveform: false,
              wave,
            });
          } else {
            if ($('valTonightArmbandSignal')) {
              $('valTonightArmbandSignal').textContent = present ? 'Live Pulse Signal OK' : 'Locking Pulse...';
            }
            if ($('valBr')) {
              $('valBr').textContent = present && derivedBr !== null ? Number(derivedBr).toFixed(1) : '--';
            }
          }
        } else if (this.hubArmbandLive && !st.armbandConnected && !this.ble.connected && !this.simulator.running) {
          this.hubArmbandLive = false;
          this._hubHrBuffer = [];
          this._hubLastHr = null;
          this._hubLastBr = null;
          this._hubSmoothMove = 0;
          this._lastHubPacketSeq = null;
          $('dotArmband').className = 'status-dot';
          $('txtArmband').textContent = 'Armband Standby';
          if ($('valSteadiness')) $('valSteadiness').textContent = '--';
          if ($('valTonightArmbandSignal')) $('valTonightArmbandSignal').textContent = 'Standby';
          $('btnConnectArmbandHero').textContent = 'Connect Armband';
          if (this.sleepEngine.running) {
            clearTimeout(this._armbandOffDebounceTimer);
            this._armbandOffDebounceTimer = setTimeout(() => {
              this._armbandOffDebounceTimer = null;
              if (!this.ble.connected && !this.hubArmbandLive && this.sleepEngine.running) {
                this.sleepEngine.notifyArmbandRemoved();
              }
            }, 8000);
          }
        }
      } else {
        this.lastHubStatus = null;
        this.lastHubMode = 'offline';
        this._pushedInitialLocalSettings = false;
        if ($('btnTopDownload')) $('btnTopDownload').style.display = '';
        if ($('btnSideDownload')) $('btnSideDownload').style.display = '';
        if ($('hubInstallCardWrap')) $('hubInstallCardWrap').style.display = '';
        if ($('hubConnectedCompactWrap')) $('hubConnectedCompactWrap').style.display = 'none';
        dot.className = 'status-dot';
        txt.textContent = 'Bedroom Hub Offline';
        badge.className = 'badge';
        badge.textContent = 'Offline / Preview';
        if (quickBadge) {
          quickBadge.style.display = 'inline-flex';
          quickBadge.className = 'badge';
          quickBadge.textContent = 'Preview Mode';
        }
        this._renderHardwareCheckCards(info);
      }
    } finally {
      this._hubPollInFlight = false;
    }
  }

  _renderHardwareCheckCards(info = null) {
    const online = !!(info && info.online);
    const st = (info && info.status) || this.lastHubStatus || {};
    const setTile = (tileId, stateId, ready, text) => {
      const tile = $(tileId);
      const stateEl = $(stateId);
      if (tile) {
        tile.classList.toggle('is-ready', !!ready);
        tile.classList.toggle('is-pending', !ready);
      }
      if (stateEl) stateEl.textContent = text;
    };

    const lifxReady = online && Number(st.lifxCount || 0) > 0;
    const lifxLabel = lifxReady
      ? `Connected (${(st.lifxLabels && st.lifxLabels[0]) || `${st.lifxCount} bulb`})`
      : online
        ? 'Scanning Wi-Fi for bulb...'
        : 'Waiting for PC Hub';
    setTile('hwTileLifx', 'hwStateLifx', lifxReady, lifxLabel);
    if ($('txtPreLifxLive')) {
      $('txtPreLifxLive').textContent = lifxReady
        ? `Connected & verified (${(st.lifxLabels && st.lifxLabels[0]) || 'LIFX ready'}).`
        : 'Make sure the physical lamp switch is ON so your LIFX bulb stays on Wi-Fi.';
    }
    if ($('chkPreLampOn') && lifxReady) $('chkPreLampOn').checked = true;

    const puckReady = online && !!st.puckConnected;
    const puckLabel = puckReady
      ? `Connected (${st.puckIp || 'Ready'})`
      : online
        ? 'Scanning Wi-Fi for puck...'
        : 'Waiting for PC Hub';
    setTile('hwTilePuck', 'hwStatePuck', puckReady, puckLabel);

    const rokuReady = online && !!st.rokuTvIp;
    const rokuLabel = rokuReady
      ? `Connected (${st.rokuTvName || st.rokuTvIp})`
      : online
        ? 'TV on Wi-Fi standby'
        : 'Waiting for PC Hub';
    setTile('hwTileRoku', 'hwStateRoku', rokuReady, rokuLabel);
    if ($('hwSubRoku')) {
      const autoOffOn = this.settings.rokuTvEnabled !== false && this.settings.rokuTvAutoOffOnSleep !== false;
      if (!autoOffOn) {
        $('hwSubRoku').textContent = 'Auto-Off on Sleep: Disabled';
      } else if (this.sleepEngine?.running && (this._tvPoweredOffTonight || this.sleepEngine.didTvSleepOff)) {
        $('hwSubRoku').textContent = 'Auto-Off on Armband Sleep: Turned Off';
      } else if (this.sleepEngine?.running) {
        $('hwSubRoku').textContent = 'Auto-Off on Armband Sleep: Armed';
      } else {
        $('hwSubRoku').textContent = 'Auto-Off on Armband Sleep: Ready';
      }
    }

    const armbandReady = !!(this.ble?.connected || st.armbandConnected || this.hubArmbandLive);
    const armbandLabel = armbandReady
      ? 'Connected & Live'
      : 'Tap Connect when wearing';
    setTile('hwTileArmband', 'hwStateArmband', armbandReady, armbandLabel);
    if ($('chkPreArmbandOn')) $('chkPreArmbandOn').checked = armbandReady;
    if ($('txtPreArmbandLive')) {
      $('txtPreArmbandLive').textContent = armbandReady
        ? 'Connected & receiving live sleep pulse (slip a dark wristband over the blue LED if needed).'
        : 'Put on armband and click Connect Armband (slip a dark wristband over the blinking blue LED if needed).';
    }

    const readyCount = [lifxReady, puckReady, rokuReady, armbandReady].filter(Boolean).length;
    if ($('badgePreflightStatus')) {
      $('badgePreflightStatus').textContent = `${readyCount}/4 Live Connected`;
    }

    this._renderRemotesStatusBadges();
    this._renderCatSpaUI(info);
  }

  _bindCatSpaControls() {
    this.catMusicPlaying = false;

    const toggleCatMusic = async () => {
      if (this.catMusicPlaying) {
        this.catMusicPlaying = false;
        this.audio.stopCatSpaAudio(0.9);
        this._renderCatSpaUI();
        this._toast('Cat Spa music faded off.');
        return;
      }
      this.catMusicPlaying = true;
      const mode = $('selCatMusicMode')?.value || this.settings.catMusicMode || 'purr_nursing_harp';
      const vol = Number($('rngCatMusicVol')?.value || this.settings.catMusicVolumePct || 28);
      this.settings.catMusicMode = mode;
      this.settings.catMusicVolumePct = vol;
      this._scheduleSave();
      await this.audio.startCatSpaAudio({ mode, volumePct: vol });
      this._renderCatSpaUI();
      this._toast('Playing scientifically tuned feline calming purr & soft harp music.');
    };

    if ($('btnToggleCatMusic')) $('btnToggleCatMusic').addEventListener('click', toggleCatMusic);
    if ($('btnCatMusicCardToggle')) $('btnCatMusicCardToggle').addEventListener('click', toggleCatMusic);

    if ($('selCatMusicMode')) {
      $('selCatMusicMode').addEventListener('change', async (e) => {
        this.settings.catMusicMode = e.target.value;
        this._scheduleSave();
        if (this.catMusicPlaying) {
          await this.audio.startCatSpaAudio({
            mode: this.settings.catMusicMode,
            volumePct: this.settings.catMusicVolumePct ?? 28,
          });
        }
        this._renderCatSpaUI();
      });
    }

    if ($('rngCatMusicVol')) {
      $('rngCatMusicVol').addEventListener('input', (e) => {
        const pct = Math.max(5, Math.min(85, Number(e.target.value) || 28));
        this.settings.catMusicVolumePct = pct;
        this._syncRangeFill(e.target);
        if ($('valCatMusicVol')) $('valCatMusicVol').textContent = `${pct}%`;
        this.audio.setCatSpaVolume(pct);
        this._scheduleSave();
      });
    }

    if ($('btnCatPadOnHero')) {
      $('btnCatPadOnHero').addEventListener('click', async () => {
        const res = await this.api.sendHubCommand('cat_pad_on', { plugIp: this.settings.catPadPlugIp || '' }, this.settings.localHubUrl);
        if ($('valCatPadState')) $('valCatPadState').textContent = 'Warming On';
        this._toast(res.via === 'offline' ? 'Connect Kasa Smart Plug to warm his bed.' : 'Turned His Majesty\'s heated cat bed ON.');
      });
    }
    if ($('btnCatPadOffHero')) {
      $('btnCatPadOffHero').addEventListener('click', async () => {
        await this.api.sendHubCommand('cat_pad_off', { plugIp: this.settings.catPadPlugIp || '' }, this.settings.localHubUrl);
        if ($('valCatPadState')) $('valCatPadState').textContent = 'Off';
        this._toast('Turned heated cat bed OFF.');
      });
    }
    if ($('btnCatAcWarmHero')) {
      $('btnCatAcWarmHero').addEventListener('click', async () => {
        const res = await this.api.sendHubCommand('cat_ac_warm', { puckIp: this.settings.catPuckIp || '' }, this.settings.localHubUrl);
        this._toast(res.ok ? 'Cat room AC set to Cozy 73°F!' : 'Pair his Cat Room AC button below once his BestCon puck arrives.');
      });
    }
    if ($('btnBackToHumanHero')) {
      $('btnBackToHumanHero').addEventListener('click', () => this.switchView(this.lastHumanView || 'tonight'));
    }
    if ($('btnDiscoverCatGear')) {
      $('btnDiscoverCatGear').addEventListener('click', async () => {
        this._toast('Scanning Wi-Fi for Cat Room Smart Plug and 2nd BestCon Puck...');
        await Promise.all([
          this.api.sendHubCommand('discover_plugs', {}, this.settings.localHubUrl).catch(() => {}),
          this.api.sendHubCommand('discover_puck', {}, this.settings.localHubUrl).catch(() => {}),
        ]);
        setTimeout(() => this._pollHubStatus(), 2000);
      });
    }

    if ($('inpCatDecoyTime')) {
      $('inpCatDecoyTime').addEventListener('change', (e) => {
        this.settings.catDecoySnackTime = e.target.value || '03:00';
        this._renderCatSpaUI();
        this._scheduleSave();
      });
    }
    if ($('inpCatBreakfastTime')) {
      $('inpCatBreakfastTime').addEventListener('change', (e) => {
        this.settings.catBreakfastTime = e.target.value || '09:20';
        this._scheduleSave();
      });
    }
    if ($('btnLogCatTreat')) {
      $('btnLogCatTreat').addEventListener('click', () => {
        this.settings.catTreatsLogged = Number(this.settings.catTreatsLogged || 0) + 1;
        this._renderCatSpaUI();
        this._scheduleSave();
        this._toast('Logged +1 royal treat delivered.');
      });
    }
    if ($('btnTestTreatCrinkle')) {
      $('btnTestTreatCrinkle').addEventListener('click', async () => {
        await this.audio.playTreatBagCrinkle(38);
        this._toast('Played realistic treat-bag crinkle sound.');
      });
    }

    document.querySelectorAll('[data-cat-ir-learn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._learnRemoteSlot({
          key: btn.dataset.catIrLearn,
          label: btn.dataset.label || btn.dataset.catIrLearn,
          group: 'cat',
        });
      });
    });
    document.querySelectorAll('[data-cat-ir-test]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.catIrTest;
        const res = await this.api.sendHubCommand(key, { puckIp: this.settings.catPuckIp || '' }, this.settings.localHubUrl);
        this._toast(res.ok ? `Sent ${key} to Cat Room Puck!` : 'Pair that Cat AC button first once his puck arrives.');
      });
    });
  }

  _renderCatSpaUI(info = null) {
    if (!$('view-cat')) return;
    const st = (info && info.status) || this.lastHubStatus || {};
    const online = !!(info ? info.online : this.lastHubStatus);

    if ($('selCatMusicMode') && this.settings.catMusicMode) {
      $('selCatMusicMode').value = this.settings.catMusicMode;
    }
    if ($('rngCatMusicVol')) {
      const v = Number(this.settings.catMusicVolumePct ?? 28);
      $('rngCatMusicVol').value = String(v);
      if ($('valCatMusicVol')) $('valCatMusicVol').textContent = `${v}%`;
    }
    if ($('inpCatDecoyTime') && this.settings.catDecoySnackTime) {
      $('inpCatDecoyTime').value = this.settings.catDecoySnackTime;
    }
    if ($('inpCatBreakfastTime') && this.settings.catBreakfastTime) {
      $('inpCatBreakfastTime').value = this.settings.catBreakfastTime;
    }
    if ($('valCatSnackState')) {
      $('valCatSnackState').textContent = this._fmtHM(this._parseHM(this.settings.catDecoySnackTime || '03:00', '03:00'));
    }
    if ($('catStateFeeder')) {
      $('catStateFeeder').textContent = `Armed for ${this._fmtHM(this._parseHM(this.settings.catDecoySnackTime || '03:00', '03:00'))}`;
    }
    const treats = Number(this.settings.catTreatsLogged || 0);
    if ($('badgeCatTreatCount')) {
      $('badgeCatTreatCount').textContent = `${treats} treat${treats === 1 ? '' : 's'} logged`;
    }

    const playing = !!this.catMusicPlaying;
    if ($('catPurrOrb')) $('catPurrOrb').dataset.purring = playing ? 'true' : 'false';
    if ($('valCatMusicState')) $('valCatMusicState').textContent = playing ? 'Purring Live' : 'Standby';
    if ($('catOrbSub')) $('catOrbSub').textContent = playing ? '26.4 Hz Purr & Harp Playing' : 'Purr, Warmth & Treats Ready';
    if ($('btnToggleCatMusic')) $('btnToggleCatMusic').textContent = playing ? 'Stop Cat Calming Music' : 'Play Cat Calming Music';
    if ($('btnCatMusicCardToggle')) $('btnCatMusicCardToggle').textContent = playing ? 'Stop Cat Music' : 'Start Cat Music Now';

    const plugReady = online && (!!st.catPlugIp || (Array.isArray(st.kasaPlugs) && st.kasaPlugs.length > 0));
    if ($('catTilePlug')) {
      $('catTilePlug').classList.toggle('is-ready', plugReady);
      $('catTilePlug').classList.toggle('is-pending', !plugReady);
    }
    if ($('catStatePlug')) {
      $('catStatePlug').textContent = plugReady ? `Connected (${st.catPlugIp || 'Kasa Plug'})` : 'Ready for Kasa Plug';
    }

    const catPuckIp = st.catPuckIp || this.settings.catPuckIp || '';
    const catPuckReady = online && (!!catPuckIp || Number(st.puckCount || 0) >= 2);
    if ($('catTilePuck')) {
      $('catTilePuck').classList.toggle('is-ready', catPuckReady);
      $('catTilePuck').classList.toggle('is-pending', !catPuckReady);
    }
    if ($('catStatePuck')) {
      $('catStatePuck').textContent = catPuckReady ? `Connected (${catPuckIp || '2nd Puck'})` : 'Ready for 2nd Puck';
    }

    ['cat_ac_warm', 'cat_ac_cool', 'cat_ac_display_off', 'cat_ac_off'].forEach((k) => {
      const el = $(`catSlotStatus_${k}`);
      if (el) {
        const paired = this.learnedCodes.has(k) || (Array.isArray(st.learnedSlots) && st.learnedSlots.includes(k));
        el.textContent = paired ? 'Paired & Ready' : 'Not paired yet';
        el.style.color = paired ? '#7bf2be' : '';
      }
    });
  }

  // =========================================================================
  // ACCOUNT SYNC & SLEEP LOG HISTORY
  // =========================================================================
  _bindAccountControls() {
    $('tabLogin').addEventListener('click', () => this._setAuthMode('login'));
    $('tabSignup').addEventListener('click', () => this._setAuthMode('signup'));

    $('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = $('inpAuthEmail').value.trim();
      const password = $('inpAuthPass').value;
      const displayName = $('inpAuthName').value.trim();
      const errEl = $('authErrorMsg');
      errEl.style.display = 'none';

      try {
        $('btnAuthSubmit').disabled = true;
        const result =
          this.authMode === 'signup'
            ? await this.api.signup(email, password, displayName)
            : await this.api.login(email, password);
        this.settings = mergeWithDefaults(result.settings);
        this._applySettingsToUI();
        this._renderAccountState(result.user);
        await this._refreshSessions();
        await this._refreshIrCodes();
        this._toast(this.authMode === 'signup' ? 'Account created & synced!' : 'Welcome back, settings synced!');
      } catch (err) {
        errEl.textContent = err.message || 'Sign-in failed. Please try again.';
        errEl.style.display = 'block';
      } finally {
        $('btnAuthSubmit').disabled = false;
      }
    });

    $('btnLogout').addEventListener('click', async () => {
      await this.api.logout();
      this._renderAccountState(null);
      this._toast('Signed out.');
    });

    $('btnCopyHubToken').addEventListener('click', async () => {
      const token = this.api.user?.hubToken;
      if (!token) return;
      try {
        await navigator.clipboard.writeText(token);
        this._toast('Copied Bedroom Hub Pairing Key!');
      } catch {
        this._toast('Select and copy the key from the box above.');
      }
    });

    $('btnRotateHubToken').addEventListener('click', async () => {
      try {
        const next = await this.api.rotateHubToken();
        $('hubTokenDisplay').textContent = next;
        this._toast('Generated a fresh Bedroom Hub Pairing Key.');
      } catch (err) {
        this._toast(err.message || 'Could not rotate key.');
      }
    });
  }

  _setAuthMode(mode) {
    this.authMode = mode;
    $('tabLogin').classList.toggle('active', mode === 'login');
    $('tabSignup').classList.toggle('active', mode === 'signup');
    $('fieldNameWrap').style.display = mode === 'signup' ? 'flex' : 'none';
    $('btnAuthSubmit').textContent = mode === 'signup' ? 'Create Synced Account' : 'Sign In';
    $('authErrorMsg').style.display = 'none';
  }

  _renderAccountState(user) {
    const signedIn = !!user;
    $('authSignedOutBox').style.display = signedIn ? 'none' : 'block';
    $('authSignedInBox').style.display = signedIn ? 'block' : 'none';
    $('accountStatusBadge').textContent = signedIn ? 'Synced' : 'Guest';
    $('accountStatusBadge').className = signedIn ? 'badge teal' : 'badge';
    $('btnTopAccount').textContent = signedIn ? user.displayName || 'Account' : 'Sign In';

    $('sideAccountName').textContent = signedIn ? user.displayName || user.email : 'Guest Mode';
    $('sideAccountSub').textContent = signedIn
      ? `Cloud synced (${user.email})`
      : 'Sign in to sync across iPhone, Mac, Android & Surface Pro.';
    $('sideSyncDot').className = signedIn ? 'status-dot online' : 'status-dot';

    if (signedIn) {
      $('profileName').textContent = user.displayName || 'Sleeper';
      $('profileEmail').textContent = user.email;
      $('hubTokenDisplay').textContent = user.hubToken || '';
    }
    this._updateGreetingAndClock();
  }

  async _refreshSessions() {
    this.sessions = await this.api.getSessions();
    if (this.sessions.length && !this.selectedSessionId) {
      this.selectedSessionId = this.sessions[0].id;
    }
    this._renderSessionList();
    this._renderSelectedSession();
  }

  _renderSessionList() {
    const list = $('sessionList');
    if (!this.sessions.length) {
      list.innerHTML =
        '<div class="muted-note">No saved nights yet. Run a night or Fast Sleep Preview and your morning report will appear here automatically (zero heart-rate numbers stored).</div>';
      return;
    }
    list.innerHTML = '';
    this.sessions.forEach((s) => {
      const sm = s.summary || {};
      const dateStr = new Date(s.startedAt).toLocaleString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
      const item = document.createElement('div');
      item.className = 'session-item' + (s.id === this.selectedSessionId ? ' selected' : '');
      item.innerHTML = `
        <div>
          <div style="font-weight:600;font-size:0.9rem;">${dateStr} ${sm.simulated ? '<span class="badge" style="margin-left:6px;">Preview</span>' : ''}</div>
          <div class="session-meta">Total: ${this._fmtMins(sm.totalSleepMin)} • Deep: ${this._fmtMins(sm.deepSleepMin)} • REM: ${this._fmtMins(sm.remSleepMin ?? 0)} • Fell asleep: ${this._fmtMins(sm.timeToFallAsleepMin)}</div>
        </div>
        <button class="btn btn-sm btn-danger" data-del="${s.id}">Delete</button>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) return;
        this.selectedSessionId = s.id;
        this._renderSessionList();
        this._renderSelectedSession();
      });
      item.querySelector('[data-del]').addEventListener('click', async () => {
        this.sessions = await this.api.deleteSession(s.id);
        this.selectedSessionId = this.sessions[0]?.id || null;
        this._renderSessionList();
        this._renderSelectedSession();
        this._toast('Removed session.');
      });
      list.appendChild(item);
    });
  }

  _renderSelectedSession() {
    const sess = this.sessions.find((s) => s.id === this.selectedSessionId) || this.sessions[0];
    if (!sess) {
      drawHypnogram($('hypnoCanvas'), []);
      $('repTotal').textContent = '--';
      $('repDeep').textContent = '--';
      $('repFallAsleep').textContent = '--';
      $('repBursts').textContent = '--';
      return;
    }
    const sm = sess.summary || {};
    $('reportDateSub').textContent = new Date(sess.startedAt).toLocaleString([], {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    $('reportTagBadge').textContent = sm.simulated ? 'Preview Run' : 'Saved Night';
    $('repTotal').textContent = this._fmtMins(sm.totalSleepMin);
    $('repDeep').textContent = this._fmtMins(sm.deepSleepMin);
    $('repFallAsleep').textContent = this._fmtMins(sm.timeToFallAsleepMin);
    $('repBursts').textContent = String(sm.burstCount ?? 0);
    drawHypnogram($('hypnoCanvas'), sess.timeline || []);
  }

  // =========================================================================
  // SETTINGS <-> UI SYNC & DYNAMIC TIMELINE / PRE-HEAT CALCULATIONS
  // =========================================================================
  _applySettingsToUI() {
    const s = this.settings;
    if ($('inpBedtime')) $('inpBedtime').value = s.bedtime;
    if ($('inpWakeStart')) $('inpWakeStart').value = s.wakeWindowStart;
    if ($('inpWakeEnd')) $('inpWakeEnd').value = s.wakeWindowEnd;
    $('inpLocalHubUrl').value = s.localHubUrl || 'http://localhost:8765';

    this._applyOutputDeviceUI();
    this._selectChoiceCard('onsetModeGrid', 'data-onset', s.onsetSoundMode);
    this._selectChoiceCard('pacerStyleGrid', 'data-pacer', s.syncedPacerStyle || 'vagal_harmonic_tide');
    this._selectChoiceCard('burstModeGrid', 'data-burst', s.burstMode);
    this._selectChoiceCard('heatSourceGrid', 'data-heat', s.heatSource);

    // Ranges
    const setRange = (id, valId, val, fmt) => {
      $(id).value = val;
      $(valId).textContent = fmt(val);
    };
    setRange('rngOnsetVol', 'valOnsetVol', s.onsetVolumePct, (v) => `${v}%`);

    if ($('rngLiveSleepVol')) {
      $('rngLiveSleepVol').value = s.onsetVolumePct;
      if ($('valLiveSleepVol')) $('valLiveSleepVol').textContent = `${s.onsetVolumePct}%`;
    }
    if ($('rngLiveLightBri')) {
      const lb = Number(s.liveLightBriPct ?? s.sunriseMaxPct ?? 70);
      $('rngLiveLightBri').value = String(lb);
      if ($('valLiveLightBri')) $('valLiveLightBri').textContent = lb <= 0 ? 'Off' : `${lb}%`;
    }
    if ($('rngLiveLightWarmth')) {
      const lw = Number(s.liveLightWarmthPct ?? 85);
      $('rngLiveLightWarmth').value = String(lw);
      if ($('valLiveLightWarmth')) {
        $('valLiveLightWarmth').textContent =
          lw <= 20 ? 'Pure Sleep Red' : lw <= 55 ? 'Warm Amber' : lw <= 80 ? 'Soft Morning' : 'Crisp Daylight';
      }
    }
    setRange('rngAllNightFloor', 'valAllNightFloor', s.allNightWhisperFloorPct ?? 55, (v) => `${v}%`);
    setRange('rngPacerDepth', 'valPacerDepth', s.syncedPacerDepthPct ?? 36, (v) => `${v}%`);
    setRange('rngOnsetStartVol', 'valOnsetStartVol', s.onsetStartVolumePct ?? 12, (v) => `${v}%`);
    setRange('rngOnsetPeakVol', 'valOnsetPeakVol', s.onsetPeakVolumePct ?? 75, (v) => `${v}%`);
    setRange('rngMicMaxOnsetDb', 'valMicMaxOnsetDb', s.micMaxOnsetDb ?? 50, (v) => `${v} dB`);
    setRange('rngMicMaxDeepDb', 'valMicMaxDeepDb', s.micMaxDeepDb ?? 45, (v) => `${v} dB`);
    setRange('rngMicCalOffset', 'valMicCalOffset', s.micCalibrationOffsetDb ?? 0, (v) => {
      const n = Number(v) || 0;
      return `${n > 0 ? '+' : ''}${n} dB`;
    });
    this.dbMonitor.setCalibrationOffset(s.micCalibrationOffsetDb ?? 0);
    setRange('rngCalmRescueVol', 'valCalmRescueVol', s.calmRescueVolumePct ?? 38, (v) => `${v}%`);
    setRange('rngBreathIn', 'valBreathIn', s.onsetBreathInSec, (v) => `${Number(v).toFixed(1)} s`);
    setRange('rngBreathOut', 'valBreathOut', s.onsetBreathOutSec, (v) => `${Number(v).toFixed(1)} s`);
    setRange('rngFadeOut', 'valFadeOut', s.onsetFadeOutSec, (v) => `${v} s`);
    setRange('rngFallbackMin', 'valFallbackMin', s.onsetFallbackTimerMin, (v) => `${v} min`);
    setRange('rngBurstVol', 'valBurstVol', s.burstVolumePct, (v) => `${v}%`);
    setRange('rngFixedRateHz', 'valFixedRateHz', s.fixedRateHz ?? 0.93, (v) => `${Number(v).toFixed(2)} Hz`);
    setRange('rngActiveWin', 'valActiveWin', s.activeWindowHours, (v) => `${Number(v).toFixed(1)} hrs`);
    setRange('rngKeepAlive', 'valKeepAlive', s.keepAliveLevel, (v) => `Level ${v}`);
    setRange('rngStableMin', 'valStableMin', s.stableMinutesRequired, (v) => `${v} min`);
    setRange('rngHrJump', 'valHrJump', s.hrJumpStopBpm, (v) => `Level ${v}`);
    setRange('rngCooldown', 'valCooldown', s.cooldownSec, (v) => `${v} s`);

    setRange('rngSunsetMin', 'valSunsetMin', s.sunsetDurationMin, (v) => `${v} min`);
    setRange('rngSunsetStartBri', 'valSunsetStartBri', s.sunsetStartBriPct ?? 45, (v) => `${v}%`);
    setRange('rngSunsetWarmth', 'valSunsetWarmth', s.sunsetStartWarmthK ?? 1800, (v) =>
      Number(v) <= 1600 ? `${v}K Pure Red` : Number(v) <= 2000 ? `${v}K Deep Red-Amber` : `${v}K Warm Sunset`
    );
    setRange('rngSunriseMin', 'valSunriseMin', s.sunriseDurationMin, (v) => `${v} min`);
    setRange('rngSunriseMax', 'valSunriseMax', Math.min(100, s.sunriseMaxPct || 100), (v) => `${v}%`);
    setRange('rngHeatLead', 'valHeatLead', s.heatLeadTimeMin, (v) => `${v} min early`);
    setRange('rngAcBoostOff', 'valAcBoostOff', s.heatAcBoostShutoffMin, (v) => `${v} min`);
    setRange('rngHeatAutoOff', 'valHeatAutoOff', s.heatAutoOffAfterWakeMin, (v) => `${v} min after`);
    setRange('rngColdGuardHrs', 'valColdGuardHrs', s.acColdGuardAfterHours, (v) => `${Number(v).toFixed(1)} hrs`);
    setRange('rngPadPreMin', 'valPadPreMin', s.bedPadPreCoolBeforeMin, (v) => `${v} min`);
    setRange('rngPadOffMin', 'valPadOffMin', s.bedPadAutoOffBeforeWakeMin, (v) => `${v} min early`);
    setRange('rngDownstairsLead', 'valDownstairsLead', s.downstairsHeatLeadTimeMin ?? 30, (v) => `${v} min early`);
    setRange('rngDownstairsOff', 'valDownstairsOff', s.downstairsHeatAutoOffAfterWakeMin ?? 60, (v) => `${v} min after`);
    setRange(
      'rngPandoraDelay',
      'valPandoraDelay',
      s.pandoraDelayAfterWakeMin ?? 5,
      (v) => (Number(v) === 0 ? 'Immediate' : `${v} min`)
    );

    // Switches & Selects
    $('chkAutoAdaptEnabled').checked = s.autoAdaptEnabled !== false;
    if ($('chkWeekendSleepIn')) $('chkWeekendSleepIn').checked = s.weekendSleepInEnabled !== false;
    if ($('inpWeekendWake')) {
      $('inpWeekendWake').value = s.weekendWakeStart || '09:30';
    }
    $('chkAllNightAudio').checked = s.allNightAudioEnabled !== false;
    $('chkSyncedPacer').checked = s.syncedPacerEnabled !== false;
    $('chkPacerKeepDeep').checked = s.syncedPacerKeepSteadyInDeep !== false;
    $('chkOnsetRamp').checked = !!s.onsetRampEnabled;
    $('chkMicDbGuard').checked = !!s.micDbGuardEnabled;
    $('chkCalmRescueEnabled').checked = !!s.calmRescueEnabled;
    $('chkAdaptivePace').checked = !!s.onsetAdaptivePace;
    $('chkDeepPink').checked = !!s.deepPinkEnabled;
    $('chkLightEnabled').checked = !!s.lightEnabled;
    $('chkSunsetByBedtime').checked = s.sunsetFinishByBedtime !== false;
    $('chkZeroBlue').checked = !!s.sunsetEndZeroBlueRed;
    $('chkSunsetAutoOff').checked = !!s.sunsetAutoOffOnSleep;
    $('chkSmartWake').checked = !!s.smartLightSleepWake;
    $('chkDawnChorus').checked = s.dawnChorusEnabled !== false;
    $('chkWakeChime').checked = !!s.wakeChimeEnabled;
    $('chkHeatEnabled').checked = !!s.heatEnabled;
    $('chkAcEnabled').checked = !!s.acEnabled;
    $('selAcSeasonMode').value = s.acSeasonMode || 'winter_heat_hold';
    $('chkAcCoolOnSleep').checked = !!s.acCoolOnSleep;
    $('chkAcDisplayOff').checked = !!s.acDisplayLightOff;
    $('chkColdGuard').checked = !!s.acColdGuardEnabled;
    $('chkColdGuardRestless').checked = !!s.acColdGuardOnRestless;
    $('selColdGuardAction').value = s.acColdGuardAction || 'step_up';
    $('chkBedPadEnabled').checked = !!s.bedPadEnabled;
    $('chkBedPadPreCool').checked = !!s.bedPadPreCoolEnabled;
    $('selBedPadLevel').value = s.bedPadDeepLevel || 'medium';
    $('chkCatPadEnabled').checked = s.catPadEnabled !== false;
    $('chkCatPadBedtime').checked = s.catPadAutoOnAtBedtime !== false;
    $('chkCatPadWakeOff').checked = s.catPadAutoOffAtWake !== false;
    $('chkDownstairsHeat').checked = s.downstairsHeatEnabled !== false;
    $('chkRokuTvEnabled').checked = s.rokuTvEnabled !== false;
    $('chkRokuTvNight').checked = s.rokuTvNightModeAtBedtime !== false;
    $('chkRokuTvAutoOff').checked = s.rokuTvAutoOffOnSleep !== false;
    $('chkRokuTvMorningRestore').checked = s.rokuTvMorningRestore !== false;
    $('inpRokuTvIp').value = s.rokuTvIp || '';
    $('inpRokuNightMacro').value = s.rokuTvNightMacro || DEFAULT_SETTINGS.rokuTvNightMacro;
    $('inpRokuNormalMacro').value = s.rokuTvNormalMacro || DEFAULT_SETTINGS.rokuTvNormalMacro;
    $('chkPandoraEnabled').checked = s.pandoraEnabled !== false;
    $('inpPandoraUrl').value = s.pandoraStationUrl || '';
    if ($('inpQuickPandoraUrl')) $('inpQuickPandoraUrl').value = s.pandoraStationUrl || '';
    $('chkPandoraOnMoving').checked = s.pandoraTriggerOnMoving !== false;
    $('chkPandoraOnBandOff').checked = s.pandoraTriggerOnBandOff !== false;

    // Mobile Cloud Music Remote & Daily Master All-Off Schedules
    this._renderPcVolumeUI(s.pcSpeakerVolumePct ?? 55, this.pcMuted);
    $('chkMasterAllOffEnabled').checked = s.masterAllOffEnabled !== false;
    $('inpMasterAllOffTime').value = s.masterAllOffTime || '07:20';
    $('selMasterAllOffDays').value = s.masterAllOffDays || 'all';
    const mt = s.masterAllOffTargets || {};
    $('chkAllOffHeat').checked = mt.heat !== false;
    $('chkAllOffAc').checked = mt.ac !== false;
    $('chkAllOffDownstairs').checked = mt.downstairs !== false;
    $('chkAllOffBedPad').checked = mt.bedPad !== false;
    $('chkAllOffCatPad').checked = mt.catPad !== false;
    $('chkAllOffLight').checked = mt.light !== false;
    $('chkAllOffTv').checked = mt.tv !== false;
    $('chkAllOffMusic').checked = mt.music !== false;

    this.audio.setOutputDevice(s.audioOutputDevice);
    this._renderPacerOverlayPills();
    this._renderLightStudioUI();
    this._renderRemotesStatusBadges();
    this._renderWeeklyScheduleGrid();
    this._renderTonightWakeAlarm();
    this._renderPreHeatBanner();
    this._renderNightTimeline();
    this._renderDeviceSchedules();
    this._renderMasterAllOffBanner();
    this._renderAdaptiveCoachUI();
    this._updateQuickLabels();
    document.querySelectorAll('input[type="range"]').forEach((el) => this._syncRangeFill(el));
  }

  _applyOutputDeviceUI() {
    const dev = this.settings.audioOutputDevice === 'headphones' ? 'headphones' : 'bose_speaker';
    this._selectChoiceCard('outputDeviceGrid', 'data-output', dev);
    $('badgeAudioOutput').textContent = dev === 'headphones' ? 'Headphones Mode' : 'Bose Speaker Mode';
  }

  _updateQuickLabels() {
    const heatLabel =
      this.settings.heatSource === 'both_boost'
        ? 'Fireplace + AC boost'
        : this.settings.heatSource === 'ac_heat_only'
          ? 'Wall AC heat on'
          : 'Fireplace heat on';
    if ($('quickHeatSub')) $('quickHeatSub').textContent = heatLabel;
    if ($('quickPadSub')) {
      $('quickPadSub').textContent = this.settings.bedPadEnabled
        ? `Night level: ${this.settings.bedPadDeepLevel}`
        : 'Ready when added';
    }
  }

  _syncWeeklyGroup(group) {
    const ws = this.settings.weeklySchedule || {};
    if (group === 'workdays') {
      const src = ws.mon || { bedtime: '22:30', wakeTime: '06:20' };
      ['mon', 'tue', 'wed', 'thu', 'fri'].forEach((k) => {
        ws[k] = { bedtime: src.bedtime, wakeTime: src.wakeTime };
      });
      this.settings.bedtime = src.bedtime;
      this.settings.wakeWindowStart = src.wakeTime;
      this._toast(`Copied Monday's schedule (${this._fmtHM(this._parseHM(src.bedtime))} bed, ${this._fmtHM(this._parseHM(src.wakeTime))} wake) to all Mon-Fri workdays.`);
    } else {
      const src = ws.sat || { bedtime: '22:30', wakeTime: '09:30' };
      ['sat', 'sun'].forEach((k) => {
        ws[k] = { bedtime: src.bedtime, wakeTime: src.wakeTime };
      });
      this.settings.weekendWakeStart = src.wakeTime;
      this.settings.weekendSleepInEnabled = true;
      this._toast(`Copied Saturday's schedule (${this._fmtHM(this._parseHM(src.bedtime))} bed, ${this._fmtHM(this._parseHM(src.wakeTime))} wake) to Sat & Sun.`);
    }
    this.settings.weeklySchedule = ws;
    this.sleepEngine.updateSettings(this.settings);
    this._renderWeeklyScheduleGrid();
    this._renderTonightWakeAlarm();
    this._renderNightTimeline();
    this._renderPreHeatBanner();
    this._renderMasterAllOffBanner();
    this._scheduleSave();
  }

  _renderWeeklyScheduleGrid() {
    const containers = [$('weeklyScheduleGrid'), $('weeklyScheduleGridTab')].filter(Boolean);
    if (!containers.length) return;
    const s = this.settings;
    if (!s.weeklySchedule || typeof s.weeklySchedule !== 'object') {
      s.weeklySchedule = mergeWithDefaults(s).weeklySchedule;
    }
    const tonightKey = this.sleepEngine.getActiveWakeDayKey(s);
    const previewKey = this._previewDayKey || tonightKey;
    const sunsetDur = Math.max(15, Number(s.sunsetDurationMin || 120));
    const sunriseDur = Math.max(10, Number(s.sunriseDurationMin || 20));
    const heatLead = Math.max(3, Number(s.heatLeadTimeMin || 10));

    containers.forEach((grid) => {
      grid.innerHTML = '';
      WEEKLY_DAY_META.forEach((dm) => {
        const dayCfg = this.sleepEngine.getDayScheduleForKey(dm.key, s);
        const windStart = (dayCfg.bedMin - sunsetDur + 1440) % 1440;
        const dawnStart = (dayCfg.wakeMin - sunriseDur + 1440) % 1440;
        const heatStart = (dayCfg.wakeMin - heatLead + 1440) % 1440;
        const isTonight = dm.key === tonightKey;
        const isPreview = dm.key === previewKey;

        const row = document.createElement('div');
        row.className = 'weekly-day-row' + (isTonight ? ' is-tonight' : '') + (isPreview ? ' is-previewed' : '');
        row.innerHTML = `
          <div class="weekly-day-title" title="Click to preview this day's adapted timeline">
            <div>
              <div class="weekly-day-wake">${dm.wakeShort}</div>
              <div class="weekly-day-night">${dm.nightShort}</div>
            </div>
            ${isTonight ? '<span class="weekly-tonight-tag">TONIGHT</span>' : ''}
          </div>
          <div class="weekly-day-inputs">
            <label class="weekly-time-field">
              <span>Bedtime</span>
              <input type="time" data-day-bed="${dm.key}" value="${dayCfg.bedtime}" aria-label="${dm.label} bedtime" />
            </label>
            <label class="weekly-time-field">
              <span>Wake Up</span>
              <input type="time" data-day-wake="${dm.key}" value="${dayCfg.wakeTime}" aria-label="${dm.label} wake time" />
            </label>
          </div>
          <div class="weekly-day-adapted">
            <strong>${this._fmtHM(windStart)}</strong> wind-down &amp; audio swell &rarr; <strong>${this._fmtHM(dayCfg.bedMin)}</strong> 1% red &bull; <strong>${this._fmtHM(dawnStart)}</strong> dawn &bull; <strong>${this._fmtHM(heatStart)}</strong> heat
          </div>
        `;

        row.querySelector('.weekly-day-title').addEventListener('click', () => {
          this._previewDayKey = dm.key;
          this._renderWeeklyScheduleGrid();
          this._renderNightTimeline();
        });

        const bedInp = row.querySelector(`[data-day-bed="${dm.key}"]`);
        const wakeInp = row.querySelector(`[data-day-wake="${dm.key}"]`);
        const onTimeChange = () => {
          const nextBed = bedInp.value || '22:30';
          const nextWake = wakeInp.value || (dm.isWeekend ? '09:30' : '06:20');
          s.weeklySchedule[dm.key] = { bedtime: nextBed, wakeTime: nextWake };
          if (dm.key === 'mon') {
            s.bedtime = nextBed;
            s.wakeWindowStart = nextWake;
          } else if (dm.key === 'sat' || dm.key === 'sun') {
            s.weekendWakeStart = nextWake;
          }
          this._previewDayKey = dm.key;
          this.sleepEngine.updateSettings(s);
          this._renderWeeklyScheduleGrid();
          this._renderTonightWakeAlarm();
          this._renderNightTimeline();
          this._renderPreHeatBanner();
          this._renderMasterAllOffBanner();
          this._scheduleSave();
        };
        bedInp.addEventListener('change', onTimeChange);
        wakeInp.addEventListener('change', onTimeChange);
        grid.appendChild(row);
      });
    });
  }

  _setTonightWakeOverride(hhmm) {
    const activeKey = this.sleepEngine.getActiveWakeDayKey(this.settings);
    const wakeDateStr = this.sleepEngine.getActiveWakeDateStr(this.settings);
    const baseSched = this.sleepEngine.getDayScheduleForKey(activeKey, this.settings, { applyOverride: false });
    this._lastLocalSettingEditMs = Date.now();

    if (!hhmm || hhmm === baseSched.wakeTime) {
      this.settings.tonightWakeOverride = null;
      this.sleepEngine.updateSettings(this.settings);
      this._renderTonightWakeAlarm();
      this._renderPreHeatBanner();
      this._renderNightTimeline();
      this._renderMasterAllOffBanner();
      this._scheduleSave();
      this._toast(`Using your normal scheduled wake time (${this._fmtHM(baseSched.wakeMin)}).`);
      return;
    }

    const parts = String(hhmm).match(/^(\d{1,2}):(\d{2})$/);
    if (!parts) return;
    const norm = `${String(Number(parts[1]) % 24).padStart(2, '0')}:${parts[2]}`;
    this.settings.tonightWakeOverride = { wakeTime: norm, forDate: wakeDateStr };
    this.sleepEngine.updateSettings(this.settings);
    this._renderTonightWakeAlarm();
    this._renderPreHeatBanner();
    this._renderNightTimeline();
    this._renderMasterAllOffBanner();
    this._scheduleSave();
    this._toast(`Tonight's wake-up set to ${this._fmtHM(this._parseHM(norm))} (returns to normal schedule next night).`);
  }

  _nudgeTonightWake(deltaMin) {
    const activeKey = this.sleepEngine.getActiveWakeDayKey(this.settings);
    const eff = this.sleepEngine.getDayScheduleForKey(activeKey, this.settings, { applyOverride: true });
    const nextMin = ((eff.wakeMin + deltaMin) % 1440 + 1440) % 1440;
    const hh = String(Math.floor(nextMin / 60)).padStart(2, '0');
    const mm = String(nextMin % 60).padStart(2, '0');
    this._setTonightWakeOverride(`${hh}:${mm}`);
  }

  _renderTonightWakeAlarm() {
    const inp = $('inpTonightWake');
    const bar = $('tonightAlarmBar');
    const badge = $('badgeTonightWakeMode');
    const sub = $('tonightWakeSummary');
    const resetBtn = $('btnResetTonightWake');
    if (!inp || !bar) return;

    const s = this.settings;
    const activeKey = this.sleepEngine.getActiveWakeDayKey(s);
    const meta = WEEKLY_DAY_META.find((d) => d.key === activeKey) || WEEKLY_DAY_META[0];
    const eff = this.sleepEngine.getDayScheduleForKey(activeKey, s, { applyOverride: true });
    const heatLead = Math.max(3, Number(s.heatLeadTimeMin || 20));
    const sunriseDur = Math.max(10, Number(s.sunriseDurationMin || 15));
    const wakeLead = Math.max(1, Number(s.wakeSoundLeadMin || 2));
    const heatStart = (eff.wakeMin - heatLead + 1440) % 1440;
    const dawnStart = (eff.wakeMin - sunriseDur + 1440) % 1440;
    const soundStart = (eff.wakeMin - wakeLead + 1440) % 1440;
    const allOffMin = this._getEffectiveHeatOffClockMin(activeKey, eff.wakeMin);

    if (document.activeElement !== inp) {
      inp.value = eff.wakeTime;
    }
    bar.classList.toggle('is-override', !!eff.isOverride);
    if (badge) {
      badge.className = eff.isOverride ? 'badge gold' : 'badge teal';
      badge.textContent = eff.isOverride
        ? `Tonight Only (${meta.wakeShort})`
        : `Scheduled (${meta.wakeShort})`;
    }
    if (resetBtn) {
      resetBtn.style.display = eff.isOverride ? 'inline-flex' : 'none';
      resetBtn.title = `Reset back to scheduled ${this._fmtHM(this._parseHM(eff.scheduledWakeTime))}`;
    }
    if (sub) {
      const resetNote = eff.isOverride
        ? ` • Normal ${meta.wakeShort}: ${this._fmtHM(this._parseHM(eff.scheduledWakeTime))}`
        : '';
      sub.innerHTML = `Fireplace <strong>${this._fmtHM(heatStart)}</strong> &bull; 100% Sunrise <strong>${this._fmtHM(dawnStart)}</strong> &bull; Wake Sound <strong>${this._fmtHM(soundStart)}</strong> &bull; All-Off <strong>${this._fmtHM(allOffMin)}</strong>${resetNote}`;
    }
  }

  _getEffectiveHeatOffClockMin(dayKey, wakeMin) {
    const s = this.settings || {};
    const baseOffAfter = Math.max(10, Number(s.heatAutoOffAfterWakeMin ?? 60));
    let offMin = (wakeMin + baseOffAfter) % 1440;
    if (s.masterAllOffEnabled !== false) {
      let masterMin = this._parseHM(s.masterAllOffTime || '07:20', '07:20');
      if (masterMin >= 180 && masterMin < 720) {
        let shift = wakeMin - this._parseHM(s.wakeWindowStart || '06:20', '06:20');
        if (shift > 720) shift -= 1440;
        if (shift < -720) shift += 1440;
        if (shift !== 0) masterMin = ((masterMin + shift) % 1440 + 1440) % 1440;
      }
      const delta = (masterMin - wakeMin + 1440) % 1440;
      if (delta >= 15 && delta <= 180) {
        offMin = masterMin;
      }
    }
    return offMin;
  }

  _renderPreHeatBanner() {
    const s = this.settings;
    const banner = $('preheatBanner');
    if (!banner) return;
    if (!s.heatEnabled) {
      banner.innerHTML = 'Pre-wake heating is currently turned <strong>off</strong>. Flip the switch above whenever you want your room warmed up before wake time.';
      return;
    }
    const activeKey = this.sleepEngine.getActiveWakeDayKey(s);
    const activeMeta = WEEKLY_DAY_META.find((d) => d.key === activeKey) || WEEKLY_DAY_META[0];
    const dayCfg = this.sleepEngine.getDayScheduleForKey(activeKey, s, { applyOverride: true });
    const wakeStart = dayCfg.wakeMin;
    const heatStart = (wakeStart - s.heatLeadTimeMin + 1440) % 1440;
    const heatOffMin = this._getEffectiveHeatOffClockMin(activeKey, wakeStart);
    const srcText =
      s.heatSource === 'both_boost'
        ? `<strong>Fireplace Heat + Wall AC Boost</strong> (AC shuts off after ${s.heatAcBoostShutoffMin} min)`
        : s.heatSource === 'ac_heat_only'
          ? '<strong>Wall AC Heat</strong>'
          : '<strong>Fireplace Heat</strong> (flames stay on)';
    banner.innerHTML = `Upcoming wake for <strong>${activeMeta.label}</strong> is <strong>${this._fmtHM(wakeStart)}</strong>: Solace shuts off AC cooling, starts ${srcText} at <strong>${this._fmtHM(heatStart)}</strong> (${s.heatLeadTimeMin} min early), and keeps your room warm until <strong>${this._fmtHM(heatOffMin)}</strong>.`;
    this._updateQuickLabels();
  }

  _renderNightTimeline(activePhase = null) {
    const s = this.settings;
    const tonightKey = this.sleepEngine.getActiveWakeDayKey(s);
    const shownKey = this._previewDayKey || tonightKey;
    const tonightMeta = WEEKLY_DAY_META.find((d) => d.key === tonightKey) || WEEKLY_DAY_META[0];
    const shownMeta = WEEKLY_DAY_META.find((d) => d.key === shownKey) || tonightMeta;
    const dayCfg = this.sleepEngine.getDayScheduleForKey(shownKey, s, { applyOverride: shownKey === tonightKey });
    const tonightCfg = this.sleepEngine.getDayScheduleForKey(tonightKey, s, { applyOverride: true });

    const bedMin = dayCfg.bedMin;
    const sunsetDur = Math.max(15, Number(s.sunsetDurationMin || 120));
    const sunsetStartMin = (bedMin - sunsetDur + 1440) % 1440;
    const wakeMin = dayCfg.wakeMin;
    const heatLead = Math.max(3, Number(s.heatLeadTimeMin || 10));
    const heatMin = (wakeMin - heatLead + 1440) % 1440;
    const sunriseDur = Math.max(10, Number(s.sunriseDurationMin || 20));
    const sunriseStartMin = (wakeMin - sunriseDur + 1440) % 1440;
    const pandoraDelay = Number(s.pandoraDelayAfterWakeMin ?? 5);
    const bedtimeVol = Math.max(5, Math.min(100, Number(s.onsetVolumePct ?? 24)));
    const windFloorVol = Math.max(4, Math.min(bedtimeVol, Math.round(bedtimeVol * 0.42)));

    if ($('activeDayScheduleBadge')) {
      $('activeDayScheduleBadge').textContent = `Tonight: ${tonightMeta.label} • Wake ${this._fmtHM(tonightCfg.wakeMin)}`;
    }

    if (this.sleepEngine.running && this.sleepEngine.phase === PHASES.ARMED_STANDBY && $('orbSub')) {
      $('orbSub').textContent = `Waits quietly until ${this._fmtHM((tonightCfg.bedMin - sunsetDur + 1440) % 1440)} wind-down`;
    }

    if ($('weekendModeNote')) {
      const previewTag = shownKey !== tonightKey
        ? ` (Previewing <strong>${shownMeta.label}</strong> below; active tonight is <strong>${tonightMeta.label}</strong> waking at <strong>${this._fmtHM(tonightCfg.wakeMin)}</strong>.)`
        : '';
      $('weekendModeNote').innerHTML = `<strong>${shownMeta.label}:</strong> ${sunsetDur}-min sunset fade &amp; slow audio swell (<strong>${this._fmtHM(sunsetStartMin)}</strong> to <strong>${this._fmtHM(bedMin)}</strong>, ${windFloorVol}% &rarr; ${bedtimeVol}%) &bull; Fireplace warm-up (<strong>${this._fmtHM(heatMin)}</strong> to <strong>${this._fmtHM(this._getEffectiveHeatOffClockMin(shownKey, wakeMin))}</strong>) &bull; Dawn sunrise (<strong>${this._fmtHM(sunriseStartMin)}</strong>) &bull; Wake-up (<strong>${this._fmtHM(wakeMin)}</strong>).${previewTag}`;
    }

    const steps = [
      {
        time: `${this._fmtHM(sunsetStartMin)} to ${this._fmtHM(bedMin)}`,
        name: `${Math.round(sunsetDur / 60 * 10) / 10}h Sunset & Audio Swell`,
        note: `Light dims to 1% red • audio swells ${windFloorVol}% to ${bedtimeVol}%`,
        active: activePhase === PHASES.ARMED_STANDBY || activePhase === PHASES.FALLING_ASLEEP,
      },
      {
        time: 'On Sleep',
        name: s.allNightAudioEnabled !== false ? '100% Dark + REM Whisper' : '100% Dark & Silent',
        note: s.allNightAudioEnabled !== false
          ? 'Light 0%, TV off, <34 dB velvet horizon'
          : (s.rokuTvEnabled && s.rokuTvAutoOffOnSleep ? 'Light 0%, TV off, audio fades off' : 'Light 0%, audio fades off'),
        active: activePhase === PHASES.ASLEEP_LIGHT,
      },
      {
        time: 'Deep & REM',
        name: 'Deep Velvet / REM Shield',
        note: s.allNightAudioEnabled !== false
          ? 'Beatless deep horizon -> <195 Hz REM whisper'
          : (s.deepPinkEnabled ? `50 ms paired ${(s.fixedRateHz ?? 0.93).toFixed(2)} Hz pulses` : 'Quiet sleep tracking'),
        active: activePhase === PHASES.DEEP_SLEEP || activePhase === PHASES.REM_SLEEP,
      },
      {
        time: `${this._fmtHM(sunriseStartMin)} / ${this._fmtHM(heatMin)}`,
        name: 'Slow Dawn & Warm Room',
        note: `${s.sunriseDurationMin}m purple-orange dawn to ${Math.min(100, s.sunriseMaxPct || 100)}% 5000K + ${s.heatLeadTimeMin}m pre-heat`,
        active: activePhase === PHASES.WAKE_PREHEAT || activePhase === PHASES.SUNRISE_WAKE,
      },
      {
        time: `${this._fmtHM(wakeMin)} to ${this._fmtHM(this._getEffectiveHeatOffClockMin(shownKey, wakeMin))}`,
        name: s.pandoraEnabled
          ? `${Math.min(100, s.sunriseMaxPct || 100)}% Morning Sun & Warm Room`
          : `${Math.min(100, s.sunriseMaxPct || 100)}% Natural Morning Sun`,
        note: s.pandoraEnabled
          ? `Fireplace stays warm until ${this._fmtHM(this._getEffectiveHeatOffClockMin(shownKey, wakeMin))} All-Off • Pandora +${pandoraDelay}m after armband off`
          : `Fireplace stays warm until ${this._fmtHM(this._getEffectiveHeatOffClockMin(shownKey, wakeMin))} All-Off • speaker reverts to normal volume`,
        active: false,
      },
    ];

    const strip = $('timelineStrip');
    strip.innerHTML = '';
    steps.forEach((st) => {
      const el = document.createElement('div');
      el.className = 'step-chip' + (st.active ? ' active' : '');
      el.innerHTML = `
        <div class="step-chip-time">${st.time}</div>
        <div class="step-chip-name">${st.name}</div>
        <div class="step-chip-note">${st.note}</div>
      `;
      strip.appendChild(el);
    });
  }

  _syncRangeFill(el) {
    if (!el || el.type !== 'range') return;
    const min = Number(el.min || 0);
    const max = Number(el.max || 100);
    const val = Number(el.value || 0);
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    el.style.setProperty('--pct', `${pct.toFixed(1)}%`);
  }

  _bindRange(inputId, valId, key, formatter, extraFn = null) {
    $(inputId).addEventListener('input', (e) => {
      const val = Number(e.target.value);
      this._lastLocalSettingEditMs = Date.now();
      this.settings[key] = val;
      $(valId).textContent = formatter(val);
      this._syncRangeFill(e.target);
      this.sleepEngine.updateSettings(this.settings);
      if (extraFn) extraFn(val);
      this._scheduleSave();
    });
  }

  _bindSwitch(inputId, key, extraFn = null) {
    $(inputId).addEventListener('change', (e) => {
      this._lastLocalSettingEditMs = Date.now();
      this.settings[key] = !!e.target.checked;
      this.sleepEngine.updateSettings(this.settings);
      if (extraFn) extraFn(this.settings[key]);
      this._scheduleSave();
    });
  }

  _selectChoiceCard(gridId, attr, value) {
    document.querySelectorAll(`#${gridId} .choice-card`).forEach((c) => {
      c.classList.toggle('selected', c.getAttribute(attr) === value);
    });
  }

  _scheduleSave() {
    this._lastLocalSettingEditMs = Date.now();
    clearTimeout(this.saveDebounce);
    this.saveDebounce = setTimeout(async () => {
      this.saveDebounce = null;
      this._isSavingSettings = true;
      try {
        await this.api.saveSettings(this.settings);
      } catch {} finally {
        this._isSavingSettings = false;
      }
    }, 350);
  }

  // =========================================================================
  // OLED PITCH-BLACK SCREEN, WAKE LOCK & INSTALLABLE APP PROMPT
  // =========================================================================
  _minutesUntilMorningHeatOff() {
    const fallbackMin = Math.max(15, Math.min(90, Number(this.settings?.heatAutoOffAfterWakeMin || 60)));
    if (this.settings?.masterAllOffEnabled !== false) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      let masterMin = this._parseHM(this.settings?.masterAllOffTime || '07:20', '07:20');
      if (masterMin >= 180 && masterMin < 720) {
        const shiftMin = this.sleepEngine.getWeekendShiftMinutes(this.settings, now);
        if (shiftMin !== 0) masterMin = ((masterMin + shiftMin) % 1440 + 1440) % 1440;
      }
      const diff = (masterMin - nowMin + 1440) % 1440;
      if (diff >= 3 && diff <= 150) {
        return diff + 2;
      }
    }
    return fallbackMin;
  }

  _exitOledMode() {
    clearTimeout(this._autoOledTimer);
    this._autoOledTimer = null;
    clearTimeout(this._oledBlackTimer);
    const overlay = $('oledOverlay');
    if (overlay) {
      overlay.classList.remove('active', 'deep-black');
    }
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    if (!this.sleepEngine?.running) {
      this._releaseWakeLock();
    }
  }

  _bindOledAndPwa() {
    const overlay = $('oledOverlay');
    const exit = () => this._exitOledMode();
    overlay.addEventListener('click', exit);
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') exit();
    });
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && overlay.classList.contains('active')) {
        clearTimeout(this._oledBlackTimer);
        overlay.classList.remove('active', 'deep-black');
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (this.sleepEngine?.running || overlay.classList.contains('active'))) {
        this._requestWakeLock();
      }
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      $('btnInstallApp').style.display = 'inline-flex';
    });

    $('btnInstallApp').addEventListener('click', async () => {
      if (!this.deferredInstallPrompt) return;
      this.deferredInstallPrompt.prompt();
      await this.deferredInstallPrompt.userChoice;
      this.deferredInstallPrompt = null;
      $('btnInstallApp').style.display = 'none';
    });
  }

  _enterOledMode() {
    this._updateGreetingAndClock();
    const overlay = $('oledOverlay');
    overlay.classList.remove('deep-black');
    overlay.classList.add('active');
    clearTimeout(this._oledBlackTimer);
    // Fade clock & hint completely to 100% pure #000000 zero-light black after 4 seconds while keeping PC wide awake!
    this._oledBlackTimer = setTimeout(() => {
      if (overlay.classList.contains('active')) {
        overlay.classList.add('deep-black');
      }
    }, 4000);
    // Enter true edge-to-edge fullscreen black screen WITHOUT calling Windows display power-off (prevents Surface Pro sleep/freakout!)
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    this._requestWakeLock();
  }

  async _requestWakeLock() {
    // Keep PC / Surface Pro / phone awake while sleep session or pitch-black dark screen is active (prevents Windows Modern Standby & audio stutter!)
    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
      }
    } catch {}
  }

  _releaseWakeLock() {
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }

  // =========================================================================
  // HELPERS
  // =========================================================================
  _parseHM(str, fallback = '06:15') {
    const m = String(str || fallback).match(/^(\d{1,2}):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
  }

  _fmtHM(totalMin) {
    const m = ((totalMin % 1440) + 1440) % 1440;
    const h24 = Math.floor(m / 60);
    const min = m % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(min).padStart(2, '0')} ${suffix}`;
  }

  _fmtMins(mins) {
    if (mins === null || mins === undefined) return '--';
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const r = mins % 60;
    return `${h}h ${r}m`;
  }

  _toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }
}

const app = new SolaceApp();
app.init();
