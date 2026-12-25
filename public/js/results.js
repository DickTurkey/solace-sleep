/**
 * results.js - The morning report: what the armband can really tell about the night, and nothing else.
 *
 * Everything here was tried on nights that were also scored in a sleep lab, with the same code:
 *   falling asleep      found on 31 of 31 nights, half of them within 5 minutes
 *   big pulse jumps     68% were a real move of the arm (18% by luck, 14 nights), so good enough for his own trend
 *   small pulse jumps   29% real: not counted
 *   REM and deep        minutes off by 25, no better than the same guess for everyone. Not shown.
 *                       The gap between beats did not help either (18 recordings, minutes unrelated to the truth).
 *   awake in between    34% right. Not shown.
 * Data: PhysioNet Sleep-Accel (Walch 2019) and MIT-BIH Polysomnographic (Ichimaru 1999). Never in this repo.
 * No heart rate leaves this file: only times, minutes and counts.
 */
import { median } from './sleep-detector.js';

const MIN = 60000;
const BLOCK = 30000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const has = (v) => typeof v === 'number' && Number.isFinite(v);

function sleepWindow(night) {
  const from = night.detector?.asleepSince ?? null;
  if (!from) return null;
  const ends = [night.endedAt];
  if (night.upAt) ends.push(night.upAt);
  if (night.alarm?.stoppedAt && night.alarm.stoppedBy !== 'time') ends.push(night.alarm.stoppedAt);
  if (ends.length === 1) ends.push(night.plan.wakeAt);
  const to = Math.min(...ends);
  return to - from >= 20 * MIN ? { from, to } : null;
}

/** One entry per half minute from falling asleep to getting up. Holes stay holes. */
function lineUp(rows, { from, to }) {
  const n = Math.floor((to - from) / BLOCK);
  const out = new Array(n).fill(null);
  for (const r of rows) {
    const i = Math.floor((r.t - from) / BLOCK);
    if (i >= 0 && i < n && r.on !== false && has(r.hr)) out[i] = { ...(out[i] || {}), ...r };
  }
  return out;
}

/**
 * @param night the finished night from the night runner
 * @param rows  half-minute rows from the bedroom program, or null
 */
export function nightReport(night, rows = null, extra = {}) {
  const summary = {
    v: 2,
    key: night.key,
    startedAt: night.startedAt,
    winddownAt: night.plan.winddownAt,
    bedAt: night.plan.bedAt,
    wakeAt: night.plan.wakeAt,
    endedAt: night.endedAt,
    asleepAt: null,
    upAt: null,
    alarm: night.alarm ? { at: night.alarm.startedAt, stoppedAt: night.alarm.stoppedAt, by: night.alarm.stoppedBy || null } : null,
    sound: mainSound(night),
    diary: (night.diary || []).slice(-80),
    ...extra,
  };
  const win = sleepWindow(night);
  if (!win) return { summary, timeline: [] };

  const useRows = Array.isArray(rows) && rows.some((r) => r.t >= win.from && r.t < win.to);
  const slots = lineUp(useRows ? rows : night.epochs || [], win);
  const seen = slots.filter(Boolean).length / slots.length;
  const lightsOut = Math.max(night.plan.bedAt, night.startedAt);
  const sleepMin = Math.round((win.to - win.from) / MIN);
  Object.assign(summary, {
    asleepAt: win.from,
    upAt: win.to,
    toSleepMin: Math.max(0, Math.round((win.from - lightsOut) / MIN)),
    inBedMin: Math.round((win.to - Math.min(win.from, lightsOut)) / MIN),
    sleepMin,
    seenPct: Math.round(seen * 100),
  });

  // Only the bedroom program sees every second, so only its count was good enough.
  if (useRows && extra.sensor !== 'radar' && seen >= 0.5 && sleepMin * seen >= 60) {
    summary.turns = slots.reduce((a, s) => a + (Number(s?.big) || 0), 0);
    summary.turnsPerHour = Number((summary.turns / ((sleepMin / 60) * seen)).toFixed(1));
  }

  // Asleep with holes where the band was off, holes of up to two minutes left out, and a mark for every turn.
  const timeline = [];
  slots.forEach((s, i) => {
    const k = s || (i > 0 && slots.slice(i, i + 5).some(Boolean) && timeline.at(-1)?.s === 'asleep') ? 'asleep' : 'gap';
    const t = win.from + i * BLOCK;
    if (timeline.at(-1)?.s === k) timeline.at(-1).until = t + BLOCK;
    else timeline.push({ t, until: t + BLOCK, s: k });
  });
  if (has(summary.turns)) slots.forEach((s, i) => { if (s?.big) timeline.push({ t: win.from + i * BLOCK, until: win.from + (i + 1) * BLOCK, s: 'turn' }); });
  return { summary, timeline };
}

/** What most people get in this much sleep: the middle 80% of 26 full nights in the sleep lab. Not a reading of him. */
export function usualStages(sleepMin) {
  if (!has(sleepMin) || sleepMin < 330) return null;
  const of = (lo, hi) => [lo, hi].map((x) => Math.round((sleepMin * x) / 5) * 5);
  return { rem: of(0.16, 0.32), deep: of(0.06, 0.21) };
}

/** The sound that played longest between bedtime and waking. */
function mainSound(night) {
  const log = night.soundLog || [];
  const total = {};
  log.forEach((e, i) => {
    const until = log[i + 1]?.t ?? night.endedAt;
    const from = Math.max(e.t, night.plan.winddownAt);
    if (until > from && e.mode !== 'off') total[e.mode] = (total[e.mode] || 0) + until - from;
  });
  return Object.entries(total).sort((a, b) => b[1] - a[1])[0]?.[0] || 'off';
}

/** One number for "how well did I sleep". A plain sum of things that were measured. */
export function sleepSuccess(s, usual = {}) {
  if (!has(s?.sleepMin)) return null;
  const parts = [];
  const add = (name, of, part, say) => parts.push({ name, of, got: Math.round(clamp(part, 0, 1) * of), say });
  add('Time asleep', 60, (s.sleepMin - 240) / 210, 'full marks from 7 h 30');
  add('Falling asleep', 20, (60 - s.toSleepMin) / 40, 'full marks within 20 minutes');
  if (has(s.turnsPerHour) && has(usual.turnsPerHour) && usual.turnsPerHour > 0) {
    add('Lying still', 20, 1.5 - s.turnsPerHour / usual.turnsPerHour / 1.5, 'compared with your own usual night');
  }
  const of = parts.reduce((a, p) => a + p.of, 0);
  return { total: Math.round((parts.reduce((a, p) => a + p.got, 0) / of) * 100), parts };
}

/** His own usual night, from the last month. Null until there are five nights to go by. */
export function usualNight(summaries, exceptKey = null) {
  const list = summaries.filter((s) => s.v === 2 && has(s.sleepMin) && s.key !== exceptKey).slice(0, 30);
  const of = (k) => {
    const v = list.map((s) => s[k]).filter(has);
    return v.length >= 5 ? median(v) : null;
  };
  return { nights: list.length, sleepMin: of('sleepMin'), turnsPerHour: of('turnsPerHour'), toSleepMin: of('toSleepMin') };
}

export const hm = (min) => {
  const m = Math.max(0, Math.round(min));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
