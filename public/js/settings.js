/**
 * settings.js - Every setting, its starting value, and how a change is merged in.
 *
 * Used by the page and by the website's server, so there is one list instead of two.
 * The bedroom program reads these names too. Do not rename: weeklySchedule, bedtime, wakeWindowStart,
 * weekendWakeStart, masterAllOff*, deviceSchedules, heatSource, sunset*, sunrise*, rokuTv*, pandoraStationUrl,
 * catPadPlugIp, catPuckIp, acSeasonMode, acDisplayLightOff.
 *
 * A new release never changes a choice somebody made. New settings only get a starting value.
 * A new account starts with an empty room. What is in it is added in the guided setup (`has`), and each part
 * there also turns its own switch on (lightEnabled, acEnabled, ...). The night only goes by those switches.
 */

export const LATEST_HUB_BUILD = 2027010101;
export const SETTINGS_REV = 202612291;

export const WEEK = [
  { key: 'mon', night: 'Sunday night', wake: 'Monday', weekend: false },
  { key: 'tue', night: 'Monday night', wake: 'Tuesday', weekend: false },
  { key: 'wed', night: 'Tuesday night', wake: 'Wednesday', weekend: false },
  { key: 'thu', night: 'Wednesday night', wake: 'Thursday', weekend: false },
  { key: 'fri', night: 'Thursday night', wake: 'Friday', weekend: false },
  { key: 'sat', night: 'Friday night', wake: 'Saturday', weekend: true },
  { key: 'sun', night: 'Saturday night', wake: 'Sunday', weekend: true },
];

/** What can be in a room. */
const NOTHING = { sensor: '', lamp: false, corner: false, puck: false, ac: false, heater: '', downstairs: false, tv: '', plug: false, cats: false, pandora: false };
const EVERYTHING = { sensor: 'armband', lamp: true, corner: true, puck: true, ac: true, heater: 'fireplace', downstairs: true, tv: 'roku', plug: true, cats: true, pandora: true };

const everyDay = (enabled, onTime, offTime) => ({ enabled, onTime, offTime, days: 'all' });

export const DEFAULT_SETTINGS = {
  settingsRev: SETTINGS_REV,
  remPlanSeen: false, // the card with the night for most REM was answered
  setupDone: false,
  setupStep: '',
  setupWant: [], // what somebody said they have, before it is set up

  has: NOTHING, // sensor: 'armband' | 'radar', heater: 'fireplace' (I and II) | 'switch' (on and off) | 'flip' (one button), tv: 'roku' | 'remote'
  names: { heater: 'Heater', downstairs: 'Heat in another room', plug: 'Plug for the night' },
  acTemps: { cool: null, hold: null, warm: null }, // only for the labels: the remote's own code decides

  // Times
  bedtime: '22:30',
  wakeWindowStart: '06:30',
  wakeWindowEnd: '06:45',
  weekendSleepInEnabled: true,
  weekendWakeStart: '08:00',
  weekendExtraHours: 1.5,
  tonightBedOverride: null, // { bedtime: 'HH:MM', forDate: 'YYYY-MM-DD', at: when it was picked }, one night only, forDate is the morning after
  tonightWakeOverride: null, // { wakeTime: 'HH:MM', forDate: 'YYYY-MM-DD' }, one night only
  weeklySchedule: Object.fromEntries(WEEK.map((d) => [d.key, { bedtime: '22:30', wakeTime: d.weekend ? '08:00' : '06:30' }])),
  timeZone: '',
  autoDailySunAndHeat: false,

  // Sleep sound
  audioOutputDevice: 'bose_speaker', // or 'headphones'
  onsetSoundMode: 'studio_hypnotic_master',
  onsetVolumePct: 24,
  allNightAudioEnabled: false, // false: fades to silence once he is asleep, because sound all night can cost REM
  deepSoundMode: 'steady_rain', // plays while he sleeps when allNightAudioEnabled is on: one of DEEP_MODES
  allNightWhisperFloorPct: 55,
  onsetFadeOutSec: 480,
  syncedPacerEnabled: true,
  syncedPacerStyle: 'vagal_harmonic_tide',
  syncedPacerDepthPct: 36,
  calmRescueEnabled: true,
  calmRescueVolumePct: 24,

  // Wake sound
  dawnChorusEnabled: true,
  dawnChorusMaxVolPct: 68,
  wakeChimeEnabled: true,
  wakeChimeVolumePct: 55,
  wakeSoundLeadMin: 2,
  morningVolumeBoostPct: 20,

  // Lamps
  lightEnabled: false,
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
  sunriseEndWarmthK: 5000,
  liveLightTarget: 'both',
  cornerLampSync: true,

  // Heat before waking
  heatEnabled: false,
  heatLeadTimeMin: 20,
  heatSource: 'fireplace_only', // 'ac_heat_only' | 'both_boost'
  heatStrength: 2, // the I or II button on the fireplace remote, used once both are paired
  heatAutoOffAfterWakeMin: 60,
  heatAcBoostShutoffMin: 10,

  // Wall unit
  acEnabled: false,
  acSeasonMode: 'summer_cool', // 'winter_heat_hold'
  acCoolAtBed: false, // the AC starts by itself at bedtime, and goes off in the morning
  acCoolOnSleep: false, // or once asleep
  acDisplayLightOff: true,
  acColdGuardEnabled: true,
  acColdGuardAction: 'step_up',
  acColdGuardOnRestless: false, // his pulse also jumps in REM, so this could change the room right then

  // Bed pad: he has none, kept for the bedroom program
  bedPadEnabled: false,
  bedPadPreCoolEnabled: true,
  bedPadDeepLevel: 'high',
  bedPadAutoOffBeforeWakeMin: 20,

  // Downstairs
  downstairsHeatEnabled: false,
  downstairsHeatLeadTimeMin: 10,
  downstairsHeatAutoOffAfterWakeMin: 20,

  // TV
  rokuTvEnabled: false,
  rokuTvIp: '',
  rokuTvNightModeAtBedtime: false,
  rokuTvAutoOffOnSleep: true,
  rokuTvMorningRestore: false,
  rokuTvOnlyRestoreIfUsed: true,
  rokuTvNightMacro:
    'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Down,Select,Wait1,Down,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Select,Wait1,Down,Select,Wait1,Info',
  rokuTvNormalMacro: 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Down,Down,Down,Select,Wait1,Info',
  rokuTvStepDelayMs: 650,

  // Morning music
  pandoraEnabled: false,
  pandoraStationUrl: '',
  pandoraTriggerOnMoving: true,
  pandoraTriggerOnBandOff: true,
  pandoraDelayAfterWakeMin: 5,
  pcSpeakerVolumePct: 55,

  // Everything off in the morning
  masterAllOffEnabled: false,
  masterAllOffTime: '09:00',
  masterAllOffDays: 'all',
  masterAllOffTargets: { heat: true, ac: true, downstairs: true, bedPad: true, catPad: true, light: true, tv: true, music: true },

  // Daily times per device, all off at the start
  deviceSchedules: {
    light: everyDay(false, '22:30', '07:00'),
    heat: everyDay(false, '06:10', '06:30'),
    ac: everyDay(false, '23:00', '07:00'),
    downstairs: everyDay(false, '06:10', '06:35'),
    catPad: everyDay(false, '22:30', '07:00'),
    bedPad: everyDay(false, '22:00', '06:00'),
    tv: everyDay(false, '22:30', '07:00'),
    pandora: everyDay(false, '06:45', '07:00'),
  },

  // Cat room
  catPadEnabled: false,
  catPadAutoOnAtBedtime: true,
  catPadAutoOffAtWake: true,
  catPadPlugIp: '',
  nightPlugName: '', // to find that plug again when it has a new address
  catPuckIp: '',
  catMusicMode: 'purr_nursing_harp',
  catMusicVolumePct: 28,

  // Home: his own scenes, next to the built-in ones
  scenes: [],

  // Learning: see learning.js. Nothing is changed by itself outside a test he started.
  soundTest: null,

  localHubUrl: 'http://localhost:8765',
};

const CLOCK = /^\d{1,2}:\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const NESTED = ['masterAllOffTargets', 'deviceSchedules', 'weeklySchedule', 'has', 'names', 'acTemps'];

const LIMITS = {
  onsetVolumePct: [1, 100], allNightWhisperFloorPct: [25, 85], onsetFadeOutSec: [5, 1200], syncedPacerDepthPct: [10, 75],
  calmRescueVolumePct: [5, 60], wakeChimeVolumePct: [10, 100], dawnChorusMaxVolPct: [10, 100], wakeSoundLeadMin: [0, 20],
  morningVolumeBoostPct: [0, 35], sunsetDurationMin: [15, 240], sunsetStartBriPct: [5, 100], sunriseDurationMin: [5, 60],
  sunriseStartPct: [1, 30], sunriseMaxPct: [20, 100], heatLeadTimeMin: [3, 90], downstairsHeatLeadTimeMin: [3, 90],
  heatAutoOffAfterWakeMin: [10, 180], weekendExtraHours: [0.5, 6], pcSpeakerVolumePct: [0, 100], catMusicVolumePct: [1, 100],
};
export const DEEP_MODES = ['steady_rain', 'airplane_cabin', 'pink_masking', 'same'];
const OLD_SOUNDS = { cat_purr: 'biometric_rem_hum', hypnotic_drift: 'cello_harmonic_drone', breathing_ocean: 'steady_rain' };

/** Settings as they came from storage, made complete and safe to use. */
export function complete(raw) {
  let given = raw;
  if (typeof raw === 'string') {
    try { given = JSON.parse(raw); } catch { given = {}; }
  }
  if (!isObject(given)) given = {};
  const out = { ...DEFAULT_SETTINGS, ...given };

  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const n = Number(out[k]);
    out[k] = Number.isFinite(n) && out[k] !== null && out[k] !== '' ? Math.min(hi, Math.max(lo, n)) : DEFAULT_SETTINGS[k];
  }
  // The old fade of 45 seconds was a fixed value, not a choice he saw.
  if (Number(given.settingsRev || 0) < SETTINGS_REV && Number(given.onsetFadeOutSec) === 45) out.onsetFadeOutSec = DEFAULT_SETTINGS.onsetFadeOutSec;
  out.onsetSoundMode = OLD_SOUNDS[out.onsetSoundMode] || out.onsetSoundMode;
  // For its first half hour the sound for the hours of sleep was pink noise and rain could not be picked.
  if (Number(given.settingsRev || 0) < 202612291) out.deepSoundMode = DEFAULT_SETTINGS.deepSoundMode;
  if (!DEEP_MODES.includes(out.deepSoundMode)) out.deepSoundMode = DEFAULT_SETTINGS.deepSoundMode;
  if (out.syncedPacerStyle === 'cardiac_pendulum') out.syncedPacerStyle = 'singing_bowl_halo';

  // Accounts from before devices could be picked: all of it is there, and there is nothing to set up.
  const older = !isObject(given.has) && Number(given.settingsRev || 0) > 0;
  out.has = { ...(older ? EVERYTHING : NOTHING), ...(isObject(given.has) ? given.has : {}) };
  if (older) out.setupDone = true;
  for (const k of ['names', 'acTemps']) out[k] = { ...DEFAULT_SETTINGS[k], ...(isObject(given[k]) ? given[k] : {}) };
  for (const k of Object.keys(out.names)) out.names[k] = String(out.names[k] || DEFAULT_SETTINGS.names[k]).slice(0, 30);

  out.masterAllOffTargets = { ...DEFAULT_SETTINGS.masterAllOffTargets, ...(isObject(given.masterAllOffTargets) ? given.masterAllOffTargets : {}) };
  out.deviceSchedules = {};
  for (const [k, d] of Object.entries(DEFAULT_SETTINGS.deviceSchedules)) out.deviceSchedules[k] = { ...d, ...(given.deviceSchedules?.[k] || {}) };

  const clock = (v, d) => (CLOCK.test(String(v ?? '')) ? String(v) : d);
  const bed = clock(out.bedtime, '22:30');
  const weekday = clock(out.wakeWindowStart, DEFAULT_SETTINGS.wakeWindowStart);
  const weekend = out.weekendSleepInEnabled !== false ? clock(out.weekendWakeStart, weekday) : weekday;
  out.weeklySchedule = {};
  for (const d of WEEK) {
    const row = given.weeklySchedule?.[d.key] || {};
    out.weeklySchedule[d.key] = { bedtime: clock(row.bedtime, bed), wakeTime: clock(row.wakeTime, d.weekend ? weekend : weekday) };
  }
  const once = out.tonightWakeOverride;
  out.tonightWakeOverride =
    isObject(once) && CLOCK.test(String(once.wakeTime ?? '')) && DATE.test(String(once.forDate ?? ''))
      ? { wakeTime: String(once.wakeTime), forDate: String(once.forDate) }
      : null;
  const bedOnce = out.tonightBedOverride;
  out.tonightBedOverride =
    isObject(bedOnce) && CLOCK.test(String(bedOnce.bedtime ?? '')) && DATE.test(String(bedOnce.forDate ?? ''))
      ? { bedtime: String(bedOnce.bedtime), forDate: String(bedOnce.forDate), at: Number(bedOnce.at) || 0 }
      : null;
  if (!Array.isArray(out.scenes)) out.scenes = [];
  out.settingsRev = SETTINGS_REV;
  return out;
}

/** Puts a change on top. Only what is in the change is touched, so two devices do not undo each other. */
export function withChange(base, change) {
  const from = complete(base);
  const patch = isObject(change) ? { ...change } : {};
  for (const k of NESTED) {
    if (!isObject(patch[k])) { delete patch[k]; continue; }
    const merged = { ...from[k] };
    for (const [name, v] of Object.entries(patch[k])) merged[name] = isObject(v) ? { ...merged[name], ...v } : v;
    patch[k] = merged;
  }
  return complete({ ...from, ...patch });
}
