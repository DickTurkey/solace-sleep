/**
 * night-plan.js - What tonight looks like, and what the room should be doing at any minute of it.
 *
 * Everything in here is a pure function: same settings and same time in, same answer out.
 * The night runner asks "what should the light be doing right now?" and gets the full answer,
 * which is what makes "Back to schedule" possible from any point in the night.
 *
 * All times are real clock times (ms), built from calendar dates in the time zone of the settings, so nights with a
 * daylight saving change still wake at the right time, and so does a PC that is set to another time zone.
 */

import { room } from './room.js';
import { realZone, wall, momentOf } from './zone.js';

export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MIN = 60000;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, fallback) => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? fallback : n;
};

export function parseClock(str, fallback = null) {
  const m = String(str ?? '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return fallback;
  return h * 60 + min;
}

export function formatClock(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m % 60).padStart(2, '0')} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

export function formatTime(ms, zone = '') {
  const w = wall(ms, zone);
  return formatClock(w.h * 60 + w.min);
}

const partsOf = (key) => String(key).split('-').map(Number);

/** The calendar date, some days on. Counted in UTC, where every day has 24 hours. */
function dateKey({ y, m, d }, daysOn = 0) {
  return new Date(Date.UTC(y, m - 1, d + daysOn)).toISOString().slice(0, 10);
}

function atMinutes(key, minutes, dayOffset, zone) {
  const [y, m, d] = partsOf(key);
  return momentOf(y, m, d + dayOffset, minutes, zone);
}

/** Bed one to sixteen hours before waking. Anything else is a slip, like AM instead of PM. */
export function fitsTogether(bedMin, wakeMin) {
  const gap = (wakeMin - bedMin + 2880) % 1440;
  return gap >= 60 && gap <= 960;
}

/** Minutes later (or earlier, below zero) than the usual time, the short way around midnight. */
export const shiftOf = (usualMin, min) => ((min - usualMin + 2160) % 1440) - 720;

/** "2 hours earlier than usual" */
export function shiftWords(usualMin, min) {
  const shift = shiftOf(usualMin, min);
  if (!shift) return 'as usual';
  return `${hoursWords(shift)} ${shift < 0 ? 'earlier' : 'later'} than usual`;
}

/** 469 is "7 hours 49 minutes" */
export function hoursWords(min) {
  const n = Math.abs(Math.round(min));
  const part = (v, word) => (v ? `${v} ${word}${v === 1 ? '' : 's'}` : '');
  return [part(Math.floor(n / 60), 'hour'), part(n % 60, 'minute')].filter(Boolean).join(' ') || '0 minutes';
}

export const farOff = (usualMin, min) => Math.abs(shiftOf(usualMin, min)) > 60;

/**
 * A slip on the clock must never wake anybody. More than an hour from the usual wake time is asked about,
 * and after a yes only small steps further go without asking again.
 */
export function wakeNeedsYes(usualMin, beforeMin, min) {
  if (!farOff(usualMin, min)) return false;
  const saidYes = farOff(usualMin, beforeMin) && shiftOf(usualMin, beforeMin) * shiftOf(usualMin, min) > 0;
  return !(saidYes && Math.abs(shiftOf(beforeMin, min)) <= 15);
}

/** Which bedtime he picked for this one night, or null. Picking the same time again counts as a new pick. */
export function bedPick(settings, key) {
  const once = settings?.tonightBedOverride;
  return once && once.forDate === key && parseClock(once.bedtime) !== null ? `${once.bedtime} ${once.at || 0}` : null;
}

/** Bedtime and wake time for the night that ends on this calendar date. */
export function timesForDate(settings, key) {
  const s = settings || {};
  const dayKey = DAY_KEYS[new Date(`${key}T12:00:00Z`).getUTCDay()];
  const weekend = dayKey === 'sat' || dayKey === 'sun';
  const row = (s.weeklySchedule && s.weeklySchedule[dayKey]) || {};
  const usualWake =
    weekend && s.weekendSleepInEnabled !== false ? s.weekendWakeStart || '09:30' : s.wakeWindowStart || '06:20';
  const plannedBedMin = parseClock(row.bedtime, parseClock(s.bedtime, 22 * 60 + 30));
  const plannedWakeMin = parseClock(row.wakeTime, parseClock(usualWake, 6 * 60 + 20));
  const ov = s.tonightWakeOverride;
  const overrideMin = ov && ov.forDate === key ? parseClock(ov.wakeTime) : null;
  const wakeMin = overrideMin ?? plannedWakeMin;
  const once = bedPick(s, key) ? parseClock(s.tonightBedOverride.bedtime) : null;
  const bedMin = once !== null && fitsTogether(once, wakeMin) ? once : plannedBedMin;
  return {
    dayKey,
    bedMin,
    plannedBedMin,
    isBedOverride: bedMin !== plannedBedMin,
    plannedWakeMin,
    wakeMin,
    isOverride: overrideMin !== null && overrideMin !== plannedWakeMin,
  };
}

/**
 * The full list of moments for the night that ends on `key`.
 * "Everything off" follows the wake time, also when the wake time was changed for one night,
 * so a late wake-up is never cut short.
 */
export function buildPlan(settings, key) {
  const s = settings || {};
  const zone = realZone(s.timeZone);
  const t = timesForDate(s, key);
  const wakeAt = atMinutes(key, t.wakeMin, 0, zone);
  // A bedtime later on the clock than the wake time belongs to the evening before.
  const bedAt = atMinutes(key, t.bedMin, t.bedMin > t.wakeMin ? -1 : 0, zone);

  const sunsetMin = clamp(num(s.sunsetDurationMin, 90), 15, 240);
  const sunriseMin = clamp(num(s.sunriseDurationMin, 15), 5, 60);
  const wakeSoundLeadMin = clamp(num(s.wakeSoundLeadMin, 2), 0, 20);
  const heatLeadMin = clamp(num(s.heatLeadTimeMin, 20), 3, 90);
  const downstairsLeadMin = clamp(num(s.downstairsHeatLeadTimeMin, 10), 3, 90);

  let allOffAt = null;
  if (s.masterAllOffEnabled !== false) {
    const offMin = parseClock(s.masterAllOffTime, 7 * 60 + 20);
    const usualWakeMin = parseClock(s.wakeWindowStart, 6 * 60 + 20);
    let after = (offMin - usualWakeMin + 1440) % 1440;
    if (after < 10 || after > 360) after = 60;
    allOffAt = wakeAt + after * MIN;
  }
  const heatAfterMin = Math.max(10, num(s.heatAutoOffAfterWakeMin, 60));
  const heatOffAt = allOffAt ? Math.max(allOffAt, wakeAt + 10 * MIN) : wakeAt + heatAfterMin * MIN;
  const downstairsOffAt = wakeAt + Math.max(5, num(s.downstairsHeatAutoOffAfterWakeMin, 20)) * MIN;

  return {
    key,
    dayKey: t.dayKey,
    isOverride: t.isOverride,
    isBedOverride: t.isBedOverride,
    winddownAt: bedAt - sunsetMin * MIN,
    bedAt,
    bedPadOffAt: wakeAt - Math.max(5, num(s.bedPadAutoOffBeforeWakeMin, 20)) * MIN,
    heatOnAt: wakeAt - heatLeadMin * MIN,
    downstairsOnAt: wakeAt - downstairsLeadMin * MIN,
    sunriseAt: wakeAt - sunriseMin * MIN,
    wakeSoundAt: wakeAt - wakeSoundLeadMin * MIN,
    wakeAt,
    wakeSoundMaxAt: wakeAt + 20 * MIN,
    catPadOffAt: wakeAt + 15 * MIN,
    downstairsOffAt,
    heatOffAt,
    allOffAt,
    finishAt: Math.max(heatOffAt, downstairsOffAt, wakeAt + 25 * MIN, allOffAt ?? wakeAt + 90 * MIN) + 5 * MIN,
  };
}

/** The night we are in, or the next one coming up. Past the wake time it is always the next night. */
export function planForNow(settings, nowMs = Date.now()) {
  const today = wall(nowMs, realZone(settings?.timeZone));
  for (let i = 0; i < 3; i++) {
    const plan = buildPlan(settings, dateKey(today, i));
    if (plan.wakeAt > nowMs) return plan;
  }
  return buildPlan(settings, dateKey(today, 1));
}

/** 'before' | 'winddown' | 'night' | 'sunrise' | 'morning' | 'over' */
export function partOfNight(plan, nowMs) {
  if (nowMs < plan.winddownAt) return 'before';
  if (nowMs < plan.bedAt) return 'winddown';
  if (nowMs < plan.sunriseAt) return 'night';
  if (nowMs < plan.wakeAt) return 'sunrise';
  if (nowMs < plan.finishAt) return 'morning';
  return 'over';
}

/** 0 at the start of the wind-down, 1 at bedtime. */
export function winddownProgress(plan, nowMs) {
  return clamp((nowMs - plan.winddownAt) / Math.max(1, plan.bedAt - plan.winddownAt), 0, 1);
}

/** Sound level the schedule wants before he is asleep: rises gently to the bedtime level, never above it. */
export function bedtimeVolume(settings, plan, nowMs) {
  const bed = clamp(num(settings?.onsetVolumePct, 24), 1, 100);
  if (nowMs >= plan.bedAt) return bed;
  const floor = Math.max(1, Math.round(bed * 0.42));
  return Math.round(floor + winddownProgress(plan, nowMs) * (bed - floor));
}

/** How far down the night sound goes once he is asleep, as a share of the bedtime level. */
export function nightFloor(settings) {
  return clamp(num(settings?.allNightWhisperFloorPct, 55), 25, 85) / 100;
}

/**
 * What the lights should be doing at this moment if nobody touched them.
 * `night` carries the two things a clock cannot know: is he asleep, and did the band stay off all night.
 * Returns null when the schedule has no opinion (nothing may change by itself then).
 */
export function scheduledLight(settings, plan, nowMs, night = {}) {
  const s = settings || {};
  if (s.lightEnabled === false) return null;
  const part = partOfNight(plan, nowMs);
  const peak = clamp(num(s.sunriseMaxPct, 100), 5, 100);

  if (part === 'before') {
    return null;
  }
  if (part === 'winddown') {
    return {
      kind: 'sunset',
      command: 'sunset_start',
      payload: {
        durationMin: Math.round((plan.bedAt - plan.winddownAt) / MIN),
        startWarmthK: num(s.sunsetStartWarmthK, 2600),
        endZeroBlueRed: s.sunsetEndZeroBlueRed !== false,
        startBriPct: num(s.sunsetStartBriPct, 45),
        initialProgress: Math.min(0.98, winddownProgress(plan, nowMs)),
      },
    };
  }
  if (part === 'night') {
    const dark = night.asleep || night.lampGivenUp;
    if (dark && s.sunsetAutoOffOnSleep !== false) return { kind: 'off', command: 'light_off', payload: {} };
    return { kind: 'red', command: 'light_barely_visible_red', payload: { pct: 1 } };
  }
  if (part === 'sunrise') {
    if (s.sunriseEnabled === false) return { kind: 'off', command: 'light_off', payload: {} };
    const start = clamp(num(s.sunriseStartPct, 1), 1, peak);
    const done = clamp((nowMs - plan.sunriseAt) / Math.max(1, plan.wakeAt - plan.sunriseAt), 0, 1);
    return {
      kind: 'sunrise',
      command: 'sunrise_start',
      payload: {
        // Older versions of the PC program always start their curve at the beginning,
        // so give them the level that belongs to this minute and the time that is left.
        durationMin: Math.max(0.5, Number(((plan.wakeAt - nowMs) / MIN).toFixed(2))),
        startPct: Math.max(start, Math.round(start + (peak - start) * done ** 2.3)),
        maxPct: peak,
        endWarmthK: num(s.sunriseEndWarmthK, 5000),
        fullDurationMin: Number(((plan.wakeAt - plan.sunriseAt) / MIN).toFixed(2)),
        initialProgress: Number(done.toFixed(4)),
        curveStartPct: start,
      },
    };
  }
  if (part === 'morning') {
    if (s.sunriseEnabled === false) return null;
    if (plan.allOffAt && nowMs >= plan.allOffAt) return null;
    return {
      kind: 'day',
      command: 'light_set',
      payload: { brightnessPct: peak, warmthPct: 82, durationMs: 1200, target: 'both' },
    };
  }
  return null;
}

/** The moments worth showing on the timeline, in order. */
export function planSteps(settings, plan) {
  const s = settings || {};
  const steps = [];
  const add = (at, id, title, note) => steps.push({ at, id, title, note });
  if (s.lightEnabled !== false) {
    add(plan.winddownAt, 'winddown', 'Lights start dimming', 'Warm light, slowly down to dark red');
  } else {
    add(plan.winddownAt, 'winddown', 'Sleep sound starts', 'Quiet at first');
  }
  add(plan.bedAt, 'bed', 'Bedtime', plan.isBedOverride ? 'Changed for this night only' : s.lightEnabled !== false ? '1% red until you are asleep' : 'Sleep sound at your level');
  if (s.acEnabled && s.acCoolAtBed) add(plan.bedAt, 'ac', 'AC on', s.acSeasonMode === 'winter_heat_hold' ? 'Keeps the room just warm enough' : 'Cools the room for the night');
  if (s.heatEnabled !== false) add(plan.heatOnAt, 'heat', room(s).heaterOn, 'So the room is warm when you get up');
  if (s.downstairsHeatEnabled !== false) add(plan.downstairsOnAt, 'downstairs', `${room(s).downstairsName} on`, '');
  if (s.lightEnabled !== false && s.sunriseEnabled !== false) add(plan.sunriseAt, 'sunrise', 'Sunrise starts', 'Slowly up to full light');
  if (s.wakeChimeEnabled !== false || s.dawnChorusEnabled !== false) add(plan.wakeSoundAt, 'sound', 'Wake sound', '');
  add(plan.wakeAt, 'wake', 'Wake up', plan.isOverride ? 'Changed for this night only' : '');
  if (plan.allOffAt) add(plan.allOffAt, 'alloff', 'Everything off', '');
  return steps.sort((a, b) => a.at - b.at);
}
