/**
 * api.js - Cloud Account Sync (Cloudflare Worker + D1) + Local Bedroom Hub Bridge.
 *
 * Strictly enforces ZERO heart-rate storage across browser localStorage and Cloud Sync.
 */

export const WEEKLY_DAY_META = [
  { key: 'mon', wakeDayIdx: 1, nightShort: 'Sun Night', wakeShort: 'Mon Wake', label: 'Sun Night -> Mon', isWeekend: false },
  { key: 'tue', wakeDayIdx: 2, nightShort: 'Mon Night', wakeShort: 'Tue Wake', label: 'Mon Night -> Tue', isWeekend: false },
  { key: 'wed', wakeDayIdx: 3, nightShort: 'Tue Night', wakeShort: 'Wed Wake', label: 'Tue Night -> Wed', isWeekend: false },
  { key: 'thu', wakeDayIdx: 4, nightShort: 'Wed Night', wakeShort: 'Thu Wake', label: 'Wed Night -> Thu', isWeekend: false },
  { key: 'fri', wakeDayIdx: 5, nightShort: 'Thu Night', wakeShort: 'Fri Wake', label: 'Thu Night -> Fri', isWeekend: false },
  { key: 'sat', wakeDayIdx: 6, nightShort: 'Fri Night', wakeShort: 'Sat Wake', label: 'Fri Night -> Sat', isWeekend: true },
  { key: 'sun', wakeDayIdx: 0, nightShort: 'Sat Night', wakeShort: 'Sun Wake', label: 'Sat Night -> Sun', isWeekend: true },
];

export const DEFAULT_WEEKLY_SCHEDULE = {
  mon: { bedtime: '22:30', wakeTime: '06:20' },
  tue: { bedtime: '22:30', wakeTime: '06:20' },
  wed: { bedtime: '22:30', wakeTime: '06:20' },
  thu: { bedtime: '22:30', wakeTime: '06:20' },
  fri: { bedtime: '22:30', wakeTime: '06:20' },
  sat: { bedtime: '22:30', wakeTime: '09:30' },
  sun: { bedtime: '22:30', wakeTime: '09:30' },
};

export const DEFAULT_SETTINGS = {
  settingsRev: 202612202,
  bedtime: '22:30',
  wakeWindowStart: '06:20',
  wakeWindowEnd: '06:35',
  weekendSleepInEnabled: true,
  weekendWakeStart: '09:30',
  weekendExtraHours: 3.1667,
  tonightWakeOverride: null, // { wakeTime: 'HH:MM', forDate: 'YYYY-MM-DD' } one-night alarm override
  weeklySchedule: { ...DEFAULT_WEEKLY_SCHEDULE },
  timeZone: 'America/Denver',
  smartLightSleepWake: true,
  autoDailySunAndHeat: false,

  // Falling Asleep & All-Night Biometric REM-Safe Audio (Sandler 2016; Ngo 2013; Ermis 2010; Basner 2026; Osorio-Forero 2025)
  audioOutputDevice: 'bose_speaker', // 'bose_speaker' | 'headphones'
  onsetSoundMode: 'studio_hypnotic_master', // 'pink_masking' | 'biometric_rem_hum' | 'studio_hypnotic_master' | 'cello_harmonic_drone' | 'stereo_sleep_tones' | 'steady_rain' | 'brown_masking' | 'studio_file_master' | 'custom_track' | 'off'
  onsetVolumePct: 24,
  allNightAudioEnabled: true,
  allNightWhisperFloorPct: 55,
  syncedPacerEnabled: true,
  syncedPacerStyle: 'vagal_harmonic_tide', // 'vagal_harmonic_tide' | 'velvet_ocean_swell' | 'singing_bowl_halo'
  syncedPacerDepthPct: 36,
  syncedPacerKeepSteadyInDeep: true,
  onsetRampEnabled: false,
  onsetStartVolumePct: 12,
  onsetPeakVolumePct: 75,
  micDbGuardEnabled: false,
  micMaxOnsetDb: 50,
  micMaxDeepDb: 45,
  micCalibrationOffsetDb: 5,
  onsetBreathInSec: 4.0,
  onsetBreathOutSec: 6.0,
  onsetAdaptivePace: true,
  onsetFadeOutSec: 45,
  onsetFallbackTimerMin: 35,

  // Deep Sleep Pink Noise Bursts (Stage 2 - Ngo et al. 2013 Neuron / 2015 J Neurosci PMC4412888)
  deepPinkEnabled: false,
  burstMode: 'fixed', // 'fixed' | 'breath'
  fixedRateHz: 0.93, // Exact 1.075 s 2-click ISI + 2.5 s refractory rest (Ngo 2015)
  burstVolumePct: 18,
  burstDurationMs: 50,
  keepAliveLevel: 6,
  btLatencyMs: 200,
  stableMinutesRequired: 8,
  activeWindowHours: 3.5, // Exact first 210 min (3.5h) SWS window - zero second-half REM overlap
  maxBreathRate: 15.5,
  hrJumpStopBpm: 8,
  movementCutoffPct: 18,
  cooldownSec: 25,
  calmRescueEnabled: true,
  calmRescueSpikeThreshold: 14,
  calmRescueVolumePct: 24,

  // Bedside LIFX Lighting (Pre-10:30 PM Wind-Down -> 1% ~630nm Red BY 10:30 -> Off on Sleep; Ultra-Slow 100% Dawn BY Wake Time)
  lightEnabled: true,
  sunsetDurationMin: 90,
  sunsetStartWarmthK: 2600,
  sunsetStartBriPct: 45,
  sunsetEndZeroBlueRed: true,
  sunsetFinishByBedtime: false,
  sunsetAutoOffOnSleep: true,
  sunriseEnabled: true,
  sunriseDurationMin: 15,
  sunriseStartPct: 1,
  sunriseMaxPct: 100,
  sunriseEndWarmthK: 5000, // Crisp natural morning sunlight (strong 480nm melanopic peak without harsh 6500K glare)
  liveLightBriPct: 85,
  liveLightWarmthPct: 85,
  liveLightHue: 28,
  liveLightSatPct: 0,
  liveLightKelvin: 5000,
  liveLightColorMode: 'white',
  liveLightTarget: 'both', // 'both' | 'lifx' | 'corner'
  cornerLampSync: true,
  dawnChorusEnabled: true,
  dawnChorusMaxVolPct: 68,
  wakeChimeEnabled: true,
  wakeChimeVolumePct: 55,
  wakeSoundLeadMin: 2,
  morningVolumeBoostPct: 20,

  // Pre-Wake Room Heating (Fireplace + Wall AC Heat Boost - Light 10-Min Morning Warm-Up)
  heatEnabled: true,
  heatLeadTimeMin: 20,
  heatSource: 'fireplace_only', // 'fireplace_only' | 'ac_heat_only' | 'both_boost'
  heatAutoOffAfterWakeMin: 60,
  heatAcBoostShutoffMin: 10,

  // Wall-Mounted AC Nighttime Cooling / Winter Cracked-Window Heat Hold
  acEnabled: true,
  acSeasonMode: 'summer_cool', // 'summer_cool' | 'winter_heat_hold'
  acCoolOnSleep: false,
  acDisplayLightOff: true,
  acColdGuardEnabled: true,
  acColdGuardAction: 'step_up', // 'step_up' | 'turn_off'
  acColdGuardAfterHours: 4.5,
  acColdGuardOnRestless: true,
  acColdGuardTimerFallback: false,

  // Future Water-Cooled Bed Pad (HydroSnooze or any IR water mattress cooler)
  bedPadEnabled: false,
  bedPadModel: 'HydroSnooze (Closed-Loop Water Pad)',
  bedPadPreCoolEnabled: true,
  bedPadPreCoolBeforeMin: 30,
  bedPadDeepLevel: 'high', // 'low' | 'medium' | 'high'
  bedPadAutoOffBeforeWakeMin: 20,

  // Cat Heated Bed (TP-Link Kasa Wi-Fi Smart Plug in Cat's Room)
  catPadEnabled: true,
  catPadAutoOnAtBedtime: true,
  catPadAutoOffAtWake: true,
  catPadPlugIp: '',

  // Downstairs Morning Coffee Pre-Heat (2nd BestCon Wireless Puck Downstairs)
  downstairsHeatEnabled: true,
  downstairsHeatLeadTimeMin: 10,
  downstairsHeatAutoOffAfterWakeMin: 20,

  // Bedtime Roku TV (No-Blue Picture Mode, Auto-Off on Sleep & Awake-and-Moving Morning Restore)
  rokuTvEnabled: true,
  rokuTvIp: '',
  rokuTvNightModeAtBedtime: false,
  rokuTvAutoOffOnSleep: true,
  rokuTvMorningRestore: false,
  rokuTvOnlyRestoreIfUsed: true,
  rokuTvNightMacro: 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Down,Select,Wait1,Down,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Select,Wait1,Down,Select,Wait1,Info',
  rokuTvNormalMacro: 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Down,Down,Down,Select,Wait1,Info',
  rokuTvStepDelayMs: 650,

  // Morning Up-and-Moving Pandora Auto-Play & Mobile Cloud Remote (5-Min Post-Wake Delay on Bose Speaker)
  pandoraEnabled: true,
  pandoraStationUrl: '',
  pandoraTriggerOnMoving: true,
  pandoraTriggerOnBandOff: true,
  pandoraDelayAfterWakeMin: 5,
  pcSpeakerVolumePct: 55,

  // Smart Self-Learning Adaptive Sleep Optimizer (Zero Heart-Rate Storage - Outcome Learning Only)
  autoAdaptEnabled: true,
  adaptiveLearner: {
    nightsAnalyzed: 0,
    soundScores: {},
    hzScores: {},
    historyNotes: [],
    lastUndoSnapshot: null,
  },

  // Master Daily All-Off Shutoff (24/7 PC Central Hub Clock Scheduler - default 7:20 AM)
  masterAllOffEnabled: true,
  masterAllOffTime: '07:20',
  masterAllOffDays: 'all', // 'all' | 'weekdays' | 'weekends'
  masterAllOffTargets: {
    heat: true,
    ac: true,
    downstairs: true,
    bedPad: true,
    catPad: true,
    light: true,
    tv: true,
    music: true,
  },

  // Individual 24/7 Device Schedules (all OFF by default - nothing runs unless Begin Tonight's Sleep is clicked)
  deviceSchedules: {
    light: { enabled: false, onTime: '22:30', offTime: '07:00', days: 'all' },
    heat: { enabled: false, onTime: '06:10', offTime: '06:30', days: 'all' },
    ac: { enabled: false, onTime: '23:00', offTime: '07:00', days: 'all' },
    downstairs: { enabled: false, onTime: '06:10', offTime: '06:35', days: 'all' },
    catPad: { enabled: false, onTime: '22:30', offTime: '07:00', days: 'all' },
    bedPad: { enabled: false, onTime: '22:00', offTime: '06:00', days: 'all' },
    tv: { enabled: false, onTime: '22:30', offTime: '07:00', days: 'all' },
    pandora: { enabled: false, onTime: '06:45', offTime: '07:00', days: 'all' },
  },

  // VIP Cat Spa Sanctuary (Dedicated Cat Room Climate Puck, Heated Bed, Cat Music & Decoy Treat Schedule)
  catMusicMode: 'purr_nursing_harp', // 'purr_nursing_harp' | 'pure_mother_purr' | 'hearth_window_birds'
  catMusicVolumePct: 28,
  catMusicAutoBedtime: true,
  catPuckIp: '',
  catClimateTarget: 'cozy_73', // 'cozy_73' | 'summer_74'
  catDecoySnackEnabled: true,
  catDecoySnackTime: '03:00',
  catBreakfastTime: '09:20',
  catTreatsLogged: 0,

  // Local Bedroom Hub URL (instant LAN control when on Surface Pro / Mac)
  localHubUrl: 'http://localhost:8765',
};

const LS_SETTINGS = 'solace_settings_v2';
const LS_SESSIONS = 'solace_sessions_v2';
const LS_IR_CODES = 'solace_ir_codes_v2';

export function sanitizeSessionRecord(session) {
  if (!session || typeof session !== 'object') return session;
  const cleanSummary = { ...(session.summary || {}) };
  delete cleanSummary.lowestHr;
  delete cleanSummary.hr;
  delete cleanSummary.hrBaseline;
  delete cleanSummary.rmssd;
  delete cleanSummary.avgCalmnessMs;
  delete cleanSummary.heartRate;

  const cleanTimeline = Array.isArray(session.timeline)
    ? session.timeline.map((pt) => {
        const c = { ...(pt || {}) };
        delete c.hr;
        delete c.rmssd;
        delete c.heartRate;
        return c;
      })
    : [];

  return {
    ...session,
    summary: cleanSummary,
    timeline: cleanTimeline,
  };
}

export function mergeWithDefaults(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  // Upgrade legacy / unvalidated track IDs to 100% peer-reviewed clinical equivalents
  if (merged.onsetSoundMode === 'cat_purr') {
    merged.onsetSoundMode = 'biometric_rem_hum';
  } else if (merged.onsetSoundMode === 'hypnotic_drift') {
    merged.onsetSoundMode = 'cello_harmonic_drone';
  } else if (merged.onsetSoundMode === 'breathing_ocean') {
    merged.onsetSoundMode = 'steady_rain';
    if (raw && raw.syncedPacerEnabled === undefined) merged.syncedPacerEnabled = true;
  }
  if (merged.syncedPacerStyle === 'cardiac_pendulum') {
    merged.syncedPacerStyle = 'singing_bowl_halo';
  }
  const numOr = (v, fb) => { const n = Number(v); return Number.isFinite(n) ? n : fb; };
  merged.weekendExtraHours = Math.min(6, Math.max(0.5, numOr(merged.weekendExtraHours, 3)));
  merged.allNightWhisperFloorPct = Math.min(80, Math.max(25, numOr(merged.allNightWhisperFloorPct, 55)));
  merged.syncedPacerDepthPct = Math.min(75, Math.max(10, numOr(merged.syncedPacerDepthPct, 36)));
  merged.sunriseMaxPct = Math.min(100, Math.max(20, numOr(merged.sunriseMaxPct, 100)));
  merged.masterAllOffTargets = {
    ...DEFAULT_SETTINGS.masterAllOffTargets,
    ...((raw && raw.masterAllOffTargets) || {}),
  };
  const sched = {};
  for (const [k, def] of Object.entries(DEFAULT_SETTINGS.deviceSchedules)) {
    sched[k] = { ...def, ...((raw && raw.deviceSchedules && raw.deviceSchedules[k]) || {}) };
  }
  merged.deviceSchedules = sched;

  const rawOv = merged.tonightWakeOverride;
  if (
    rawOv &&
    typeof rawOv === 'object' &&
    /^\d{1,2}:\d{2}$/.test(String(rawOv.wakeTime || '')) &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(rawOv.forDate || ''))
  ) {
    merged.tonightWakeOverride = { wakeTime: String(rawOv.wakeTime), forDate: String(rawOv.forDate) };
  } else {
    merged.tonightWakeOverride = null;
  }
  const baseBed = /^\d{1,2}:\d{2}$/.test(String(merged.bedtime || '')) ? merged.bedtime : '22:30';
  const baseWeekdayWake = /^\d{1,2}:\d{2}$/.test(String(merged.wakeWindowStart || '')) ? merged.wakeWindowStart : '06:20';
  const baseWeekendWake =
    merged.weekendSleepInEnabled !== false && /^\d{1,2}:\d{2}$/.test(String(merged.weekendWakeStart || ''))
      ? merged.weekendWakeStart
      : baseWeekdayWake;
  const rawWeekly = (raw && raw.weeklySchedule && typeof raw.weeklySchedule === 'object') ? raw.weeklySchedule : null;
  const weekly = {};
  for (const dm of WEEKLY_DAY_META) {
    const fallbackWake = dm.isWeekend ? baseWeekendWake : baseWeekdayWake;
    const item = (rawWeekly && rawWeekly[dm.key]) || {};
    weekly[dm.key] = {
      bedtime: /^\d{1,2}:\d{2}$/.test(String(item.bedtime || '')) ? String(item.bedtime) : baseBed,
      wakeTime: /^\d{1,2}:\d{2}$/.test(String(item.wakeTime || '')) ? String(item.wakeTime) : fallbackWake,
    };
  }
  merged.weeklySchedule = weekly;
  // One-time upgrade migration to Release 202612132 (scientific audio defaults, Bose ceiling, biometric cold rescue, Mon 6:20 AM)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612132) {
    merged.onsetSoundMode = raw.onsetSoundMode === 'custom_track' ? 'custom_track' : 'studio_hypnotic_master';
    merged.allNightAudioEnabled = true;
    merged.syncedPacerEnabled = true;
    merged.syncedPacerStyle = 'vagal_harmonic_tide';
    merged.deepPinkEnabled = false;
    merged.calmRescueEnabled = true;
    merged.calmRescueVolumePct = Math.min(Number(merged.calmRescueVolumePct ?? 24), Number(merged.onsetVolumePct ?? 24));
    merged.acColdGuardEnabled = true;
    merged.acColdGuardOnRestless = true;
    merged.acColdGuardAction = 'step_up';
    merged.acColdGuardTimerFallback = false;
    merged.wakeWindowStart = '06:20';
    merged.wakeWindowEnd = '06:35';
    ['mon', 'tue', 'wed', 'thu', 'fri'].forEach((dk) => {
      merged.weeklySchedule[dk] = {
        ...merged.weeklySchedule[dk],
        wakeTime: '06:20',
      };
    });
    merged.settingsRev = 202612132;
  }
  // One-time upgrade migration to Release 202612151 (6:05-6:20 AM 1%->85% sunrise, 6:00-7:20 AM fireplace stay-on, 7:20 AM Master All-Off)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612151) {
    merged.sunriseDurationMin = 15;
    merged.sunriseStartPct = 1;
    merged.sunriseMaxPct = 85;
    merged.heatLeadTimeMin = 20;
    merged.heatAutoOffAfterWakeMin = 60;
    merged.masterAllOffEnabled = true;
    merged.masterAllOffTime = '07:20';
    merged.masterAllOffTargets = {
      ...DEFAULT_SETTINGS.masterAllOffTargets,
      ...(merged.masterAllOffTargets || {}),
      heat: true,
    };
    merged.settingsRev = 202612151;
  }
  // One-time upgrade migration to Release 202612152 (raise wake-up sunrise peak from 85% to 92%)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612152) {
    merged.sunriseMaxPct = 92;
    merged.settingsRev = 202612152;
  }
  // One-time upgrade migration to Release 202612161 (raise wake-up sunrise peak to full 100%)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612161) {
    merged.sunriseMaxPct = 100;
    merged.settingsRev = 202612161;
  }
  // One-time upgrade migration to Release 202612181 (lock wake-up sunrise peak to 100% & weekend wake to 9:30 AM)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612181) {
    merged.sunriseMaxPct = 100;
    merged.weekendWakeStart = '09:30';
    merged.weekendExtraHours = 3.1667;
    ['sat', 'sun'].forEach((dk) => {
      merged.weeklySchedule[dk] = {
        ...merged.weeklySchedule[dk],
        wakeTime: '09:30',
      };
    });
    merged.settingsRev = 202612181;
  }
  // One-time upgrade migration to Release 202612201 (add Tonight's Wake-Up Alarm override & pre-set Sun Dec 20 to 10:59 AM)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612201) {
    merged.tonightWakeOverride = { wakeTime: '10:59', forDate: '2026-12-20' };
    merged.settingsRev = 202612201;
  }
  // One-time upgrade migration to Release 202612202 (set sunset wind-down to 90 min -> starts at 9:00 PM for 10:30 PM bedtime)
  if (raw && Object.keys(raw).length > 0 && Number(raw.settingsRev || 0) < 202612202) {
    merged.sunsetDurationMin = 90;
    merged.settingsRev = 202612202;
  }
  const rawLearn = (raw && raw.adaptiveLearner) || {};
  merged.adaptiveLearner = {
    nightsAnalyzed: Number(rawLearn.nightsAnalyzed) || 0,
    soundScores: { ...(rawLearn.soundScores || {}) },
    hzScores: { ...(rawLearn.hzScores || {}) },
    historyNotes: Array.isArray(rawLearn.historyNotes) ? [...rawLearn.historyNotes] : [],
    lastUndoSnapshot: rawLearn.lastUndoSnapshot ? { ...rawLearn.lastUndoSnapshot } : null,
  };
  return merged;
}

export class SolaceApi {
  constructor() {
    this.user = null;
    this.cloudAvailable = false;
    this.localHubReachable = false;
    this.localHubStatus = null;
    this.activeLocalHubUrl = null;
    this.lastSettingsUpdatedAt = null;
  }

  async _fetchJson(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async init() {
    try {
      const health = await this._fetchJson('/api/health');
      this.cloudAvailable = !!health.dbReady;
    } catch {
      this.cloudAvailable = false;
    }

    if (this.cloudAvailable) {
      try {
        const me = await this._fetchJson('/api/auth/me');
        this.user = me.user || null;
        if (this.user && me.settings) {
          this.lastSettingsUpdatedAt = me.settingsUpdatedAt || null;
          const merged = mergeWithDefaults(me.settings);
          this.saveLocalSettings(merged);
          return { user: this.user, settings: merged };
        }
      } catch {
        this.user = null;
      }
    }

    return { user: null, settings: this.loadLocalSettings() };
  }

  loadLocalSettings() {
    try {
      const raw = localStorage.getItem(LS_SETTINGS);
      return raw ? mergeWithDefaults(JSON.parse(raw)) : mergeWithDefaults({});
    } catch {
      return mergeWithDefaults({});
    }
  }

  saveLocalSettings(settings) {
    try {
      localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
    } catch {}
  }

  async saveSettings(settings) {
    const merged = mergeWithDefaults(settings);
    this.saveLocalSettings(merged);
    if (this.cloudAvailable && this.user) {
      try {
        const res = await this._fetchJson('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ settings: merged }),
        });
        if (res.updatedAt) this.lastSettingsUpdatedAt = res.updatedAt;
      } catch (e) {
        console.warn('Cloud settings sync skipped:', e.message);
      }
    }
    this._pushSettingsToLocalHub(merged).catch(() => {});
    return merged;
  }

  async pullRemoteSettingsIfChanged(remoteUpdatedAt) {
    if (!this.cloudAvailable || !this.user) return null;
    if (remoteUpdatedAt && this.lastSettingsUpdatedAt && remoteUpdatedAt <= this.lastSettingsUpdatedAt) return null;
    try {
      const res = await this._fetchJson('/api/settings');
      if (res.settings) {
        this.lastSettingsUpdatedAt = res.updatedAt || remoteUpdatedAt || this.lastSettingsUpdatedAt;
        const merged = mergeWithDefaults(res.settings);
        this.saveLocalSettings(merged);
        this._pushSettingsToLocalHub(merged).catch(() => {});
        return merged;
      }
    } catch {}
    return null;
  }

  async signup(email, password, displayName) {
    const data = await this._fetchJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    });
    this.user = data.user;
    const local = this.loadLocalSettings();
    await this.saveSettings(local);
    return { user: this.user, settings: local };
  }

  async login(email, password) {
    const data = await this._fetchJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    this.user = data.user;
    this.lastSettingsUpdatedAt = data.settingsUpdatedAt || null;
    const merged = mergeWithDefaults(data.settings || {});
    this.saveLocalSettings(merged);
    return { user: this.user, settings: merged };
  }

  async logout() {
    try {
      await this._fetchJson('/api/auth/logout', { method: 'POST' });
    } catch {}
    this.user = null;
  }

  async rotateHubToken() {
    const data = await this._fetchJson('/api/auth/rotate-hub-token', { method: 'POST' });
    if (this.user) this.user.hubToken = data.hubToken;
    return data.hubToken;
  }

  // ---- SLEEP SESSIONS (ZERO HEART-RATE RECORDED) ----
  loadLocalSessions() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LS_SESSIONS) || '[]');
      const cleaned = Array.isArray(parsed) ? parsed.map(sanitizeSessionRecord) : [];
      localStorage.setItem(LS_SESSIONS, JSON.stringify(cleaned));
      return cleaned;
    } catch {
      return [];
    }
  }

  async getSessions() {
    if (this.cloudAvailable && this.user) {
      try {
        const data = await this._fetchJson('/api/sessions');
        const list = (data.sessions || []).map(sanitizeSessionRecord);
        localStorage.setItem(LS_SESSIONS, JSON.stringify(list));
        return list;
      } catch {}
    }
    return this.loadLocalSessions();
  }

  async saveSession(session) {
    const cleanSession = sanitizeSessionRecord(session);
    const list = this.loadLocalSessions().filter((s) => s.id !== cleanSession.id);
    list.unshift(cleanSession);
    localStorage.setItem(LS_SESSIONS, JSON.stringify(list.slice(0, 30)));
    if (this.cloudAvailable && this.user) {
      try {
        await this._fetchJson('/api/sessions', {
          method: 'POST',
          body: JSON.stringify(cleanSession),
        });
      } catch (e) {
        console.warn('Cloud session save skipped:', e.message);
      }
    }
    return list;
  }

  async deleteSession(id) {
    const list = this.loadLocalSessions().filter((s) => s.id !== id);
    localStorage.setItem(LS_SESSIONS, JSON.stringify(list));
    if (this.cloudAvailable && this.user) {
      try {
        await this._fetchJson(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {}
    }
    return list;
  }

  // ---- LEARNED REMOTE BUTTONS ----
  async getIrCodes() {
    if (this.cloudAvailable && this.user) {
      try {
        const data = await this._fetchJson('/api/ir-codes');
        localStorage.setItem(LS_IR_CODES, JSON.stringify(data.codes || []));
        return data.codes || [];
      } catch {}
    }
    try {
      return JSON.parse(localStorage.getItem(LS_IR_CODES) || '[]');
    } catch {
      return [];
    }
  }

  // ---- BEDROOM HUB (Direct Local LAN or Cloud Relay) ----
  async checkLocalHub(localHubUrl) {
    const raw = (localHubUrl || '').trim().replace(/\/$/, '');
    const candidates = [];
    if (raw) candidates.push(raw);
    if (!candidates.includes('http://127.0.0.1:8765')) candidates.push('http://127.0.0.1:8765');
    if (!candidates.includes('http://localhost:8765')) candidates.push('http://localhost:8765');

    for (const base of candidates) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1100);
        const res = await fetch(`${base}/status`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          this.localHubReachable = true;
          this.localHubStatus = data;
          this.activeLocalHubUrl = base;
          this._lastLocalProbeFailMs = 0;
          return data;
        }
      } catch {}
    }
    this.localHubReachable = false;
    this.activeLocalHubUrl = null;
    this._lastLocalProbeFailMs = Date.now();
    return null;
  }

  async _pushSettingsToLocalHub(settings) {
    const base = this.activeLocalHubUrl || (settings.localHubUrl || '').replace(/\/$/, '');
    if (!this.localHubReachable || !base) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      await fetch(`${base}/settings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ settings }),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async autoPairLocalHub(localHubUrl) {
    const base = this.activeLocalHubUrl || (localHubUrl || '').replace(/\/$/, '');
    if (!this.localHubReachable || !base || !this.user?.hubToken) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(`${base}/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cloudUrl: window.location.origin,
          hubToken: this.user.hubToken,
        }),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      return !!data.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async getHubStatus(localHubUrl) {
    const local = await this.checkLocalHub(localHubUrl);
    if (local) {
      return {
        online: true,
        mode: 'local',
        status: local,
        settingsUpdatedAt: local.settingsUpdatedAt || null,
        recentCommands: [],
      };
    }
    if (this.cloudAvailable && this.user) {
      try {
        const cloud = await this._fetchJson('/api/hub/status');
        return { ...cloud, mode: 'cloud' };
      } catch {}
    }
    return { online: false, mode: 'none', status: null, settingsUpdatedAt: null, recentCommands: [] };
  }

  async sendHubCommand(commandType, payload = {}, localHubUrl = '') {
    const recentFail = this._lastLocalProbeFailMs && (Date.now() - this._lastLocalProbeFailMs < 20000);
    if (!this.localHubReachable && !recentFail) {
      await this.checkLocalHub(localHubUrl || 'http://127.0.0.1:8765');
    }
    const base = this.activeLocalHubUrl || (localHubUrl || '').replace(/\/$/, '');
    if (this.localHubReachable && base) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(`${base}/command`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ commandType, payload }),
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) return { via: 'local', ...data };
      } catch {
        this.localHubReachable = false;
        this.activeLocalHubUrl = null;
        this._lastLocalProbeFailMs = Date.now();
      } finally {
        clearTimeout(timer);
      }
    }

    if (this.cloudAvailable && this.user) {
      try {
        const data = await this._fetchJson('/api/hub/command', {
          method: 'POST',
          body: JSON.stringify({ commandType, payload }),
        });
        return { via: 'cloud', ...data };
      } catch (e) {
        return { via: 'offline', ok: false, message: e?.message || 'Cloud command failed.' };
      }
    }

    return { via: 'offline', ok: false, message: 'Bedroom Hub not connected yet (running in preview mode).' };
  }
}
