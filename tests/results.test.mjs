/** The morning report and the learning, on made-up nights where the right answer is known. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nightReport, sleepSuccess, usualNight, usualStages } from '../public/js/results.js';
import { SILENCE_TEST, LIGHT_TEST, HEAT_TEST, startTest, choiceFor, judge, verdictText, leftOut, settingsForNight } from '../public/js/learning.js';
import { remPlan } from '../public/js/science.js';

const MIN = 60000;
const T0 = Date.UTC(2026, 11, 10, 5, 30); // lights out
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = (s) => s * (rnd() + rnd() + rnd() - 1.5) * 1.63;

/** 8 hours in bed: 20 minutes to fall asleep, a turn every 48 minutes, up at 8 h. */
function madeUpNight({ holes = null } = {}) {
  const rows = [];
  for (let i = 0; i < 480 * 2; i++) {
    const min = i / 2;
    if (holes && min >= holes[0] && min < holes[1]) continue;
    const hr = (min < 20 ? 66 : 54) + noise(1.5);
    const row = { t: T0 + i * 30000, hr, lo: hr - 2, hi: hr + 2, on: true, r1: 0.6, sdnn: 50, lfhf: 1.4 };
    if (i % 96 === 90) row.big = 1;
    if (i % 31 === 0) row.stir = 1;
    rows.push(row);
  }
  const night = {
    id: 'n', key: '2026-12-10', startedAt: T0 - 60 * MIN, endedAt: T0 + 540 * MIN, upAt: T0 + 480 * MIN,
    plan: { winddownAt: T0 - 90 * MIN, bedAt: T0, wakeAt: T0 + 475 * MIN }, alarm: null, diary: [], epochs: [],
    soundLog: [{ t: T0 - 60 * MIN, mode: 'steady_rain' }, { t: T0 + 475 * MIN, mode: 'off' }],
    detector: { asleepSince: T0 + 20 * MIN, stirs: 40 },
  };
  return { night, rows };
}

test('the report holds what was proven: asleep, how fast, turns. No REM, deep or awake number, and no pulse', () => {
  const { night, rows } = madeUpNight();
  const { summary: s, timeline } = nightReport(night, rows);
  assert.equal(s.toSleepMin, 20);
  assert.equal(s.sleepMin, 460);
  assert.equal(s.turns, 10, 'only the big jumps');
  assert.equal(s.turnsPerHour, 1.3);
  assert.equal(s.sound, 'steady_rain');
  for (const k of ['remMin', 'deepMin', 'awakeMin', 'how']) assert.equal(s[k], undefined, k);
  assert.deepEqual([...new Set(timeline.map((b) => b.s))].sort(), ['asleep', 'turn']);
  assert.equal(timeline.filter((b) => b.s === 'turn').length, 10);
  assert.equal(timeline[0].t, night.detector.asleepSince);
  assert.doesNotMatch(JSON.stringify({ s, timeline }), /"(hr|lo|hi|sdnn|r1|lfhf|rmssd)"/, 'no heart rate leaves the report');
});

test('nothing is made up when the armband was off', () => {
  const part = madeUpNight({ holes: [150, 330] });
  const { summary: s, timeline } = nightReport(part.night, part.rows);
  assert.ok(s.seenPct < 80);
  const gap = timeline.filter((x) => x.s === 'gap');
  assert.equal(gap.length, 1);
  assert.equal((gap[0].until - gap[0].t) / MIN, 180);
  const short = nightReport(...Object.values(madeUpNight({ holes: [150, 151.5] })));
  assert.equal(short.timeline.filter((x) => x.s === 'gap').length, 0, 'a minute without signal is not worth showing');
  const none = madeUpNight();
  none.night.detector.asleepSince = null;
  const empty = nightReport(none.night, []).summary;
  assert.equal(empty.sleepMin, undefined);
  assert.equal(sleepSuccess(empty), null);
});

test('without the bedroom program there is no count of turns', () => {
  const { night, rows } = madeUpNight();
  const { summary: s } = nightReport({ ...night, epochs: rows }, null);
  assert.equal(s.sleepMin, 460);
  assert.equal(s.turns, undefined);
});

test('what most people get is a wide range, and only for a full night', () => {
  assert.deepEqual(usualStages(450), { rem: [70, 145], deep: [25, 95] });
  assert.equal(usualStages(300), null);
  assert.equal(usualStages(undefined), null);
});

test('success is a sum of measured things, and better nights score higher', () => {
  const good = { sleepMin: 455, toSleepMin: 14, turnsPerHour: 1.5 };
  const bad = { sleepMin: 330, toSleepMin: 50, turnsPerHour: 3.5 };
  const usual = { turnsPerHour: 2 };
  assert.ok(sleepSuccess(good, usual).total >= 90);
  assert.ok(sleepSuccess(bad, usual).total <= 45);
  assert.equal(sleepSuccess(good).parts.length, 2, 'no comparison without a usual night');
  assert.equal(usualNight([good, good].map((s, i) => ({ v: 2, key: `k${i}`, ...s }))).sleepMin, null, 'two nights are not a habit');
});

// ---------- learning ----------

const day = (i) => new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString().slice(0, 10);
/** `effect`: extra turns an hour on nights with choice b. */
function live(theTest, nights, effect) {
  const sessions = [];
  for (let i = 0; i < nights; i++) {
    const key = day(i);
    const { test: t } = settingsForNight({ soundTest: theTest }, key, sessions);
    const b = t.arm === 'b' ? 1 : 0;
    sessions.push({ key, test: t, sleepMin: 430 + noise(40), toSleepMin: 18 + noise(8), turnsPerHour: 2.4 + b * effect + noise(0.8), feel: ['bad', 'ok', 'good'][Math.min(2, Math.floor(rnd() * 3))], seenPct: 98, inBedMin: 470 });
  }
  return sessions;
}

test('the draw is fair, random and does not change on a reload', () => {
  const t = startTest(SILENCE_TEST, 1, 42);
  const s = live(t, 56, 0).filter((x) => x);
  const arms = s.slice(0, 28).map((x) => x.test.arm);
  const b = arms.filter((x) => x === 'b').length;
  assert.ok(b >= 12 && b <= 16, `${b} of 28`);
  assert.equal(choiceFor(t, s[9].key, s.slice(0, 9)), s[9].test.arm);
  assert.equal(choiceFor(t, s[9].key, s.slice(0, 10)), s[9].test.arm, 'its own record does not move it');
  assert.deepEqual(settingsForNight({ soundTest: null, onsetVolumePct: 24 }, day(1), []).test, null);
});

test('says nothing early, finds a real difference, and is not fooled by luck', () => {
  const early = startTest(SILENCE_TEST, 1, 5);
  assert.match(verdictText(early, judge(early, live(early, 20, 1))), /Still collecting/);
  let found = 0;
  let wrong = 0;
  let falseLikely = 0;
  for (let k = 0; k < 60; k++) {
    seed = 1000 + k * 77;
    const t = startTest(SILENCE_TEST, 1, k);
    const v = judge(t, live(t, 60, 0.8)); // sound all night makes him turn more
    if (v.winner === 'a') found++;
    if (v.winner === 'b') wrong++;
    const same = judge(t, live(t, 60, 0));
    if (same.sure === 'likely') falseLikely++;
  }
  assert.ok(found >= 45, `found ${found} of 60`);
  assert.equal(wrong, 0);
  assert.ok(falseLikely <= 6, `false alarms ${falseLikely} of 60`);
});

test('better at one thing is no win when he pays for it with another', () => {
  const night = (arm, i, more) => ({ key: day(i), test: { id: 'x', arm }, seenPct: 98, inBedMin: 470, sleepMin: 430, toSleepMin: 20, turnsPerHour: 2, feel: 'ok', ...more });
  const nights = (b) => Array.from({ length: 80 }, (_, i) => night(i % 2 ? 'b' : 'a', i, i % 2 ? b : {}));
  const t = { kind: 'sounds', a: { name: 'Rain' }, b: { name: 'Fan' }, id: 'x', seed: 1 };
  const win = judge(t, nights({ toSleepMin: 10 }));
  assert.equal(win.winner, 'b');
  assert.match(verdictText(t, win), /"Fan" is likely better for you: about \d+ minutes faster asleep/);
  for (const price of [{ sleepMin: 380 }, { turnsPerHour: 3.5 }, { feel: 'bad' }]) {
    const v = judge(t, nights({ toSleepMin: 10, ...price }));
    assert.equal(v.winner, null, JSON.stringify(price));
    assert.match(verdictText(t, v), /call it even/);
  }
});

test('light and heat are decided on how he feels, so only nights he answered count', () => {
  const s = Array.from({ length: 60 }, (_, i) => ({ key: day(i), test: { id: 'x', arm: i % 2 ? 'b' : 'a' }, seenPct: 98, inBedMin: 470, sleepMin: 430, toSleepMin: 20, ...(i < 20 ? { feel: 'ok' } : {}) }));
  const t = { ...LIGHT_TEST, id: 'x', seed: 1 };
  const v = judge(t, s);
  assert.equal(v.ready, false);
  assert.equal(v.nightsA + v.nightsB, 20);
  assert.match(verdictText(t, v), /tapped how you feel/);
});

test('one thing at a time: light and heat tests change nothing else, and a sound changed by hand does not spoil them', () => {
  assert.deepEqual(Object.keys(HEAT_TEST.a.change).sort(), Object.keys(HEAT_TEST.b.change).sort());
  assert.deepEqual(Object.keys(LIGHT_TEST.a.change).sort(), Object.keys(LIGHT_TEST.b.change).sort());
  const s = { sleepMin: 430, seenPct: 98, inBedMin: 470, soundChanged: true };
  assert.equal(leftOut(s, 'heat'), null);
  assert.match(leftOut(s, 'silence'), /by hand/);
});

test('the night for most REM lists only what is not set yet, and never touches his times', () => {
  const old = { allNightAudioEnabled: true, acColdGuardOnRestless: true, sunriseEnabled: true, sunriseDurationMin: 30 };
  const { todo, change } = remPlan(old);
  assert.equal(todo.length, 2);
  assert.deepEqual(Object.keys(change).sort(), ['acColdGuardOnRestless', 'sunriseDurationMin'], 'and it never turns his sound all night off');
  assert.equal(remPlan({ ...old, ...change }).todo.length, 0);
});

test('afterwards the better one plays more often, but never always', () => {
  seed = 11;
  const t = startTest(SILENCE_TEST, 1, 9);
  const s = live(t, 200, 1);
  const last = s.slice(100).map((x) => x.test.arm);
  const other = last.filter((x) => x === 'b').length;
  assert.ok(other >= 8 && other <= 35, `${other} of 100`);
});

test('nights that say more about something else are left out', () => {
  const ok = { sleepMin: 420, seenPct: 95, inBedMin: 470 };
  assert.equal(leftOut(ok), null);
  assert.equal(leftOut({ ...ok, tags: { alcohol: 2 } }), 'alcohol');
  assert.equal(leftOut({ ...ok, inBedMin: 250 }), 'less than 5 hours in bed');
  assert.ok(leftOut({ ...ok, seenPct: 60 }));
  assert.ok(leftOut({}));
});
