/**
 * learning.js - Finds out what works for him. Plain arithmetic, no AI.
 *
 * Nights differ so much from each other that "last night was good with rain" says nothing.
 * So this runs a fair test: two choices, in random order, one difference. It keeps quiet until both
 * have 14 good nights, holds back on purpose (small samples exaggerate), and never says more than "likely".
 * After that it plays the better one more often, and keeps the other on at least one night in five
 * so it can still find out that it was wrong.
 */

const has = (v) => typeof v === 'number' && Number.isFinite(v);
export const NIGHTS_NEEDED = 14;

/**
 * What can be compared. REM is not in here: his armband can not measure it (see results.js), so for REM the app
 * follows the studies, and these tests look at what can be measured and at how he feels.
 * `up`: more is better. `real` and `noise`: how much a change usually does, and how much nights differ by themselves.
 */
const FEEL = { bad: 0, ok: 1, good: 2 };
const MEASURES = {
  toSleepMin: { up: false, real: 5, noise: 14, of: (s) => s.toSleepMin, say: (d) => `about ${Math.max(1, Math.round(d))} minutes faster asleep` },
  turnsPerHour: { up: false, real: 0.4, noise: 1, of: (s) => s.turnsPerHour, say: (d) => `about ${Math.max(0.1, d).toFixed(1)} fewer turns an hour` },
  feel: { up: true, real: 0.25, noise: 0.7, of: (s) => FEEL[s.feel], say: () => 'you feel better in the morning' },
  sleepMin: { up: true, real: 15, noise: 60, of: (s) => s.sleepMin, say: (d) => `about ${Math.round(d)} minutes more sleep` },
};
/** The one thing each test is decided on, picked before there is any result. */
const DECIDES = { sounds: 'toSleepMin', silence: 'turnsPerHour', light: 'feel', heat: 'feel' };
export const decidedOn = (kind) => ({ toSleepMin: 'how fast you fall asleep', turnsPerHour: 'how much you toss and turn', feel: 'how you feel in the morning' })[DECIDES[kind] || 'toSleepMin'];

export const SILENCE_TEST = {
  kind: 'silence',
  title: 'Quiet once you are asleep, or soft sound all night?',
  a: { name: 'Quiet once asleep', change: { allNightAudioEnabled: false } },
  b: { name: 'Soft sound all night', change: { allNightAudioEnabled: true } },
};
/** One for light and one for heat. What he does by hand in the evening does not touch these. */
export const LIGHT_TEST = {
  kind: 'light',
  title: 'Sunrise 15 minutes before you wake, or only the last 5?',
  a: { name: 'Sunrise, 15 minutes', change: { sunriseEnabled: true, sunriseDurationMin: 15 } },
  b: { name: 'Sunrise, last 5 minutes', change: { sunriseEnabled: true, sunriseDurationMin: 5 } },
};
export const HEAT_TEST = {
  kind: 'heat',
  title: 'Heat 20 minutes before you wake, or only the last 3?',
  a: { name: 'Heat 20 minutes before', change: { heatEnabled: true, heatLeadTimeMin: 20 } },
  b: { name: 'Heat 3 minutes before', change: { heatEnabled: true, heatLeadTimeMin: 3 } },
};
export const soundsTest = (first, second, nameOf) => ({
  kind: 'sounds',
  title: `${nameOf(first)} or ${nameOf(second)}?`,
  a: { name: nameOf(first), change: { onsetSoundMode: first } },
  b: { name: nameOf(second), change: { onsetSoundMode: second } },
});

export function startTest(plan, now = Date.now(), seed = Math.floor(Math.random() * 1e9)) {
  return { ...plan, id: `test_${now.toString(36)}`, startedAt: now, seed };
}

/** Same input, same answer, so a reload never changes tonight's draw. */
function draw(...parts) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const isWeekend = (key) => [0, 6].includes(new Date(`${key}T12:00:00`).getDay());

/** Which of the two is on tonight. Blocks of four, two of each, weekends counted apart. */
export function choiceFor(test, key, sessions) {
  if (!test) return null;
  const mine = sessions.filter((s) => s.test?.id === test.id && s.key !== key);
  const verdict = judge(test, sessions);
  if (verdict.ready) return draw(test.seed, 'later', key) < Math.min(0.8, Math.max(0.2, verdict.chanceB)) ? 'b' : 'a';
  const weekend = isWeekend(key);
  const nth = new Set(mine.filter((s) => isWeekend(s.key) === weekend).map((s) => s.key)).size;
  const block = Math.floor(nth / 4);
  const order = ['a', 'a', 'b', 'b']
    .map((arm, i) => ({ arm, r: draw(test.seed, weekend, block, i) }))
    .sort((x, y) => x.r - y.r)
    .map((x) => x.arm);
  return order[nth % 4];
}

/** The settings for tonight, with the test's one difference in them. */
export function settingsForNight(settings, key, sessions) {
  const arm = choiceFor(settings.soundTest, key, sessions);
  if (!arm) return { settings, test: null };
  return { settings: { ...settings, ...settings.soundTest[arm].change }, test: { id: settings.soundTest.id, arm } };
}

/** Decided before looking at the outcome: these nights say more about something else. */
export function leftOut(s, kind = 'sounds') {
  if (!has(s.sleepMin)) return 'no armband reading';
  if (s.seenPct < 80) return 'armband was off for part of the night';
  if (s.inBedMin < 300) return 'less than 5 hours in bed';
  if (Number(s.tags?.alcohol) > 0) return 'alcohol';
  if (s.tags?.ill) return 'ill or away';
  if (s.soundChanged && !['light', 'heat'].includes(kind)) return 'the sound was changed by hand';
  return null;
}

const phi = (z) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const p = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};
/** Real effects are small, so a big difference in few nights is mostly luck. His own nights say how much luck there is. */
function weigh(a, b, { up, real, noise }) {
  if (a.length < NIGHTS_NEEDED || b.length < NIGHTS_NEEDED) return null;
  const mean = (x) => x.reduce((p, q) => p + q, 0) / x.length;
  const sq = (x) => x.reduce((p, q) => p + (q - mean(x)) ** 2, 0);
  const own = Math.sqrt((sq(a) + sq(b)) / (a.length + b.length - 2));
  const spread = Math.max(own, noise * 0.6) ** 2 * (1 / a.length + 1 / b.length);
  const kept = real ** 2 / (real ** 2 + spread);
  const likely = (mean(b) - mean(a)) * kept;
  const p = phi(likely / Math.sqrt(real ** 2 * (1 - kept)));
  return { a: mean(a), b: mean(b), likely, chanceB: up ? p : 1 - p };
}

export function judge(test, sessions) {
  const mine = sessions.filter((s) => s.test?.id === test.id);
  const good = mine.filter((s) => !leftOut(s, test.kind));
  const by = DECIDES[test.kind] || 'toSleepMin';
  const pick = (arm, k) => good.filter((s) => s.test.arm === arm).map(MEASURES[k].of).filter(has);
  const w = Object.fromEntries(Object.entries(MEASURES).map(([k, m]) => [k, weigh(pick('a', k), pick('b', k), m)]));
  const out = { by, nightsA: pick('a', by).length, nightsB: pick('b', by).length, leftOut: mine.length - good.length, ready: false, chanceB: 0.5, winner: null };
  if (!w[by]) return out;
  out.ready = true;
  out.likely = Math.abs(w[by].likely);
  let p = w[by].chanceB;
  // Better at one thing is no win when he clearly pays for it with another.
  out.paid = Object.entries(w).some(([k, x]) => k !== by && x && (x.chanceB - 0.5) * (p - 0.5) < 0 && Math.abs(x.chanceB - 0.5) > 0.4);
  if (out.paid) p = 0.5;
  out.chanceB = p;
  const sure = Math.max(p, 1 - p);
  if (sure >= 0.8) out.winner = p > 0.5 ? 'b' : 'a';
  out.sure = sure >= 0.95 ? 'likely' : sure >= 0.8 ? 'leaning' : 'open';
  return out;
}

export function verdictText(test, v) {
  if (!v.ready) {
    const more = Math.max(0, NIGHTS_NEEDED - v.nightsA) + Math.max(0, NIGHTS_NEEDED - v.nightsB);
    return `Still collecting: ${v.nightsA} and ${v.nightsB} good nights so far. About ${more} more before I say anything.${v.by === 'feel' ? ' A night counts once you tapped how you feel.' : ''}`;
  }
  if (v.paid) return 'One is better at one thing and worse at another. So I call it even.';
  if (!v.winner) return 'No real difference so far. Pick whichever you like.';
  const win = test[v.winner].name;
  const what = MEASURES[v.by].say(v.likely);
  return v.sure === 'likely'
    ? `"${win}" is likely better for you: ${what}. It is now on most nights.`
    : `Leaning towards "${win}": ${what}. Not sure yet, so it is on a bit more often.`;
}

/** A plain list of what was played and how those nights went. Not a fair test, and the page says so. */
export function bySound(sessions) {
  const groups = {};
  for (const s of sessions) if (!leftOut(s)) (groups[s.sound || 'off'] ||= []).push(s);
  const avg = (list, k) => {
    const v = list.map((s) => s[k]).filter(has);
    return v.length ? Math.round(v.reduce((p, q) => p + q, 0) / v.length) : null;
  };
  return Object.entries(groups)
    .map(([sound, list]) => ({ sound, nights: list.length, sleepMin: avg(list, 'sleepMin'), toSleepMin: avg(list, 'toSleepMin'), turns: avg(list, 'turns') }))
    .sort((x, y) => y.nights - x.nights);
}
