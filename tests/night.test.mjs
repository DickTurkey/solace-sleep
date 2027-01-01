import test from 'node:test';
import assert from 'node:assert/strict';
import { Night, SETTINGS, at } from './helpers.mjs';
import { NightEngine } from '../public/js/night-engine.js';
import { buildPlan, planForNow, timesForDate, shiftWords, wakeNeedsYes } from '../public/js/night-plan.js';
import { realZone, wall, momentOf, aheadMin } from '../public/js/zone.js';
import { complete, SETTINGS_REV } from '../public/js/settings.js';

const near = (a, b, sec = 10) => assert.ok(Math.abs(a - b) <= sec * 1000, `${new Date(a)} is not close to ${new Date(b)}`);
const LIGHT = ['sunset_start', 'light_barely_visible_red', 'light_off', 'sunrise_start', 'light_set'];

test('a normal weeknight runs every step at the right time', () => {
  const n = new Night('2026-12-28T17:30:00').begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-28T20:59:00');
  assert.deepEqual(n.room, [], 'nothing in the room may change before the wind-down');
  assert.equal(n.sound.length, 0);
  n.wakeFrom = at('2026-12-29T06:26:00');
  n.until('2026-12-29T08:00:00');
  near(n.first('sunset_start').t, at('2026-12-28T21:00:00'));
  near(n.first('light_barely_visible_red').t, at('2026-12-28T22:30:00'));
  const off = n.first('light_off').t;
  assert.ok(off > at('2026-12-28T23:00:00') && off < at('2026-12-28T23:40:00'), `asleep at ${new Date(off)}`);
  near(n.first('tv_power_off').t, off);
  near(n.first('preheat_start').t, at('2026-12-29T06:00:00'));
  near(n.first('sunrise_start').t, at('2026-12-29T06:05:00'));
  near(n.alarms[0].t, at('2026-12-29T06:18:00'));
  near(n.first('light_set').t, at('2026-12-29T06:20:00'));
  near(n.first('master_all_off').t, at('2026-12-29T07:20:00'));
  assert.equal(n.alarms.filter((a) => a.ring).length, 1);
  assert.ok(n.finished, 'the night closes by itself');
  assert.equal(n.engine.running, false);
});

test('changing the lamp by hand leaves sound, heat, sunrise and alarm alone', () => {
  const n = new Night('2026-12-28T20:00:00').begin();
  n.sleepFrom = at('2026-12-28T23:00:00');
  n.until('2026-12-28T21:40:00');
  n.engine.hold('light', {});
  const from = n.t;
  n.until('2026-12-28T22:55:00');
  assert.equal(n.cmds(from).filter((c) => LIGHT.includes(c)).length, 0, 'his lamp stays his');
  assert.ok(n.sound.some((s) => s.t > from), 'sound still follows');
  n.until('2026-12-29T06:25:00');
  assert.ok(n.first('light_off', from), 'dark once asleep');
  assert.ok(n.first('sunrise_start', from));
  assert.ok(n.first('preheat_start', from));
  assert.ok(n.alarms.some((a) => a.ring));
});

test('back to schedule puts the lamp where it belongs at that minute', () => {
  const n = new Night('2026-12-28T20:00:00').begin();
  n.until('2026-12-28T21:30:00');
  n.engine.hold('light', {});
  n.until('2026-12-28T21:45:00');
  n.engine.backToSchedule();
  const back = n.last('sunset_start');
  near(back.t, n.t);
  assert.ok(Math.abs(back.p.initialProgress - 0.5) < 0.02, `progress ${back.p.initialProgress}`);
  assert.deepEqual(n.engine.view().holds, {});
  // after bedtime it is the red lamp, in the sunrise the sunrise, after waking full light
  n.until('2026-12-28T22:40:00'); n.engine.hold('light', {}); n.engine.backToSchedule('light');
  near(n.last('light_barely_visible_red').t, n.t);
});

test('back to schedule during the sunrise joins it part way', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T06:10:00');
  n.engine.hold('light', {});
  n.until('2026-12-29T06:15:00');
  n.engine.backToSchedule('light');
  const s = n.last('sunrise_start');
  near(s.t, n.t);
  assert.ok(s.p.durationMin > 4.8 && s.p.durationMin < 5.2);
  assert.ok(s.p.startPct > 30 && s.p.startPct < 50, `level ${s.p.startPct}`);
});

test('volume and sound changed by hand come back to the original ones', () => {
  const n = new Night('2026-12-28T20:00:00').begin();
  n.until('2026-12-28T22:00:00');
  const planned = n.sound.at(-1).levelPct;
  n.engine.hold('volume', { pct: 60 });
  n.engine.hold('sound', { mode: 'steady_rain' });
  assert.equal(n.sound.at(-1).levelPct, 60);
  assert.equal(n.sound.at(-1).mode, 'steady_rain');
  n.until('2026-12-28T22:10:00');
  assert.equal(n.sound.at(-1).levelPct, 60);
  n.engine.backToSchedule();
  assert.equal(n.sound.at(-1).mode, 'pink_masking');
  assert.ok(n.sound.at(-1).levelPct >= planned && n.sound.at(-1).levelPct <= 24);
  assert.equal(n.engine.settings.onsetVolumePct, 24, 'his usual level is not overwritten');
});

test('light on in the middle of the night goes off again once he sleeps, without a press', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T03:00:00');
  n.awakeSpells.push([n.t, n.t + 12 * 60000]);
  n.until(n.t + 2 * 60000);
  n.engine.hold('light', {});
  const from = n.t;
  n.until('2026-12-29T03:12:00');
  assert.equal(n.cmds(from).filter((c) => LIGHT.includes(c)).length, 0);
  n.until('2026-12-29T04:00:00');
  assert.ok(n.first('light_off', from), 'dark again');
  assert.equal(n.engine.view().holds.light, undefined);
});

test('quiet once asleep: the pulse never brings sound back, his own press does, and then it goes quiet again', () => {
  const n = new Night('2026-12-28T22:00:00', { ...SETTINGS, allNightAudioEnabled: false }).begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T03:00:00');
  assert.equal(n.sound.at(-1).on, false, 'silent once asleep');
  let count = n.sound.length;
  n.awakeSpells.push([n.t, n.t + 15 * 60000]);
  n.until('2026-12-29T03:40:00');
  assert.equal(n.sound.slice(count).filter((x) => x.on).length, 0, 'a dream looks just like this');
  n.awakeSpells.push([n.t, n.t + 15 * 60000]);
  n.until('2026-12-29T03:42:00');
  n.engine.hold('sound', { mode: 'steady_rain' });
  assert.equal(n.sound.at(-1).on, true, 'he picked a sound, so he hears it');
  assert.equal(n.sound.at(-1).mode, 'steady_rain');
  assert.equal(n.engine.view().state, 'awake');
  n.until('2026-12-29T03:54:00');
  assert.equal(n.sound.at(-1).on, true, 'still awake');
  n.until('2026-12-29T04:40:00');
  assert.equal(n.sound.at(-1).on, false, 'silent again');
  assert.deepEqual(n.engine.view().holds, {});
  assert.equal(n.engine.view().state, 'asleep');
});

test('back to schedule in the night after picking a sound: dark and quiet at once', () => {
  const n = new Night('2026-12-28T22:00:00', { ...SETTINGS, allNightAudioEnabled: false }).begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T03:00:00');
  n.engine.hold('volume', { pct: 30 });
  n.engine.hold('light', {});
  assert.equal(n.sound.at(-1).levelPct, 30);
  n.engine.backToSchedule();
  assert.equal(n.sound.at(-1).on, false);
  near(n.last('light_off').t, n.t);
});

test('no armband signal after a press in the night: the lamp goes off after an hour, the TV is left alone', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T02:00:00');
  n.engine.hold('light', {}); n.engine.hold('tv', {});
  n.band = null;
  const from = n.t;
  n.until('2026-12-29T02:58:00');
  assert.equal(n.first('light_off', from), undefined);
  n.until('2026-12-29T03:02:00');
  assert.ok(n.first('light_off', from));
  assert.equal(n.first('tv_power_off', from), undefined);
});

test('stirring in the night does not touch heat or AC unless he asked for that', () => {
  for (const [on, want] of [[false, 0], [true, 1]]) {
    const n = new Night('2026-12-28T22:00:00', { ...SETTINGS, acColdGuardOnRestless: on, acSeasonMode: 'winter_heat_hold' }).begin();
    n.sleepFrom = at('2026-12-28T22:40:00');
    n.until('2026-12-29T03:00:00');
    for (const m of [0, 4, 8]) n.awakeSpells.push([n.t + m * 60000, n.t + m * 60000 + 25000]);
    n.until('2026-12-29T04:00:00');
    assert.equal(n.cmds(at('2026-12-29T01:30:00')).filter((c) => c === 'cold_rescue_heat').length > 0 ? 1 : 0, want);
  }
});

test('stopping the alarm stops only the sound, and tomorrow still rings', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T06:19:00');
  const id = n.engine.view().alarmId;
  assert.ok(id);
  assert.equal(n.engine.stopAlarm({ id: 'night_old' }), false, 'an old popup does nothing');
  assert.equal(n.engine.stopAlarm({ id }), true);
  assert.equal(n.alarms.at(-1).ring, false);
  const from = n.t;
  n.until('2026-12-29T07:40:00');
  assert.ok(n.first('light_set', from), 'full light still comes');
  assert.ok(n.first('master_all_off', from), 'everything off still comes');
  assert.equal(n.alarms.filter((a) => a.ring).length, 1, 'does not start again');
  const next = new Night('2026-12-29T21:30:00').begin();
  next.until('2026-12-30T06:19:00');
  assert.equal(next.alarms.filter((a) => a.ring).length, 1);
});

test('ring again in ten minutes', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.until('2026-12-29T06:19:00');
  n.engine.stopAlarm({ againInMin: 10 });
  n.until('2026-12-29T06:30:00');
  assert.equal(n.alarms.filter((a) => a.ring).length, 2);
});

test('a lost armband signal before waking does not cost him the alarm', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T06:08:00');
  n.band = false;
  n.until('2026-12-29T06:19:00');
  assert.ok(n.engine.view().ringing);
});

test('a later wake time for one night moves everything, also "everything off"', () => {
  const s = { ...SETTINGS, tonightWakeOverride: { wakeTime: '08:45', forDate: '2026-12-29' } };
  const p = buildPlan(s, '2026-12-29');
  near(p.allOffAt, at('2026-12-29T09:45:00'), 0);
  const n = new Night('2026-12-28T22:00:00', s).begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T08:30:00');
  assert.equal(n.first('master_all_off'), undefined);
  assert.equal(n.alarms.length, 0);
  n.until('2026-12-29T08:44:00');
  assert.equal(n.alarms.filter((a) => a.ring).length, 1);
});

test('wake time moved during the night', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T06:06:00');
  assert.ok(n.first('sunrise_start') && n.first('preheat_start'));
  n.engine.updateSettings({ ...SETTINGS, tonightWakeOverride: { wakeTime: '08:00', forDate: '2026-12-29' } });
  assert.equal(n.room.at(-1).c === 'light_off' || n.cmds(n.t - 1000).includes('light_off'), true, 'dark again');
  assert.ok(n.cmds(n.t - 1000).includes('preheat_off'));
  n.until('2026-12-29T07:59:00');
  assert.equal(n.alarms.filter((a) => a.ring).length, 1);
  near(n.alarms[0].t, at('2026-12-29T07:58:00'));
});

test('a reload in the night carries on, and never rings or heats twice', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T02:00:00');
  n.engine.hold('volume', { pct: 40 });
  const saved = n.saved; const blocks = n.engine.detector.epochs.length;
  n.t += 6 * 60000;
  n.engine = n.make();
  assert.equal(n.engine.resume(saved, SETTINGS), true);
  assert.equal(n.engine.view().state, 'awake', 'he had just changed something');
  assert.equal(n.engine.view().holds.volume.pct, 40);
  assert.ok(n.engine.detector.epochs.length >= blocks - 3);
  assert.equal(n.last('light_off').t, n.t, 'says the room state again');
  n.until('2026-12-29T06:19:00');
  const again = n.saved; n.engine = n.make(); n.engine.resume(again, SETTINGS);
  n.until('2026-12-29T07:45:00');
  assert.equal(n.cmds().filter((c) => c === 'preheat_start').length, 1);
  assert.equal(new Set(n.alarms.filter((a) => a.ring).map((a) => a.id)).size, 1);
});

test('page asleep across the alarm time: it rings as soon as it is back', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.until('2026-12-29T05:00:00');
  n.t = at('2026-12-29T06:24:00');
  n.engine.tick();
  assert.ok(n.engine.view().ringing);
  assert.equal(n.last('light_set').t, n.t);
});

test('an old saved night is not picked up the next evening', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.until('2026-12-29T01:00:00');
  assert.equal(NightEngine.canResume(n.saved, at('2026-12-29T19:00:00')), false);
});

test('begin after bedtime jumps to the right place; early start begins right away', () => {
  const late = new Night('2026-12-29T01:50:00').begin();
  assert.deepEqual(late.cmds().filter((c) => LIGHT.includes(c)), ['light_barely_visible_red']);
  assert.equal(late.sound[0].on, true);
  const early = new Night('2026-12-28T19:00:00').begin({ early: true });
  assert.equal(early.first('sunset_start').t, early.t);
  early.until('2026-12-28T20:31:00');
  assert.ok(early.first('light_barely_visible_red'));
});

test('no armband: the red lamp gives up after 90 minutes and TV is left alone', () => {
  const n = new Night('2026-12-28T22:00:00').begin(); n.band = null;
  n.until('2026-12-29T00:05:00');
  assert.ok(n.first('light_off'));
  assert.equal(n.first('tv_power_off'), undefined);
});

test('watching TV awake never counts as asleep', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const n = new Night('2026-12-28T21:00:00', SETTINGS, seed).begin();
    n.until('2026-12-29T01:00:00');
    assert.equal(n.first('tv_power_off'), undefined, `seed ${seed}`);
  }
});

test('weekend wake time and the clock change', () => {
  near(planForNow(SETTINGS, at('2027-01-01T20:00:00')).wakeAt, at('2027-01-02T09:30:00'), 0);
  near(buildPlan(SETTINGS, '2027-03-15').wakeAt, at('2027-03-15T06:20:00'), 0);
  const dst = buildPlan({ ...SETTINGS, weeklySchedule: { sun: { bedtime: '22:30', wakeTime: '06:20' } } }, '2027-03-14');
  assert.equal(new Date(dst.wakeAt).getHours(), 6);
  assert.equal((dst.wakeAt - dst.bedAt) / 3600000 < 7, true, 'the short night is an hour shorter');
});

test('the second day works the same as the first', () => {
  const n = new Night('2026-12-28T21:30:00').begin();
  n.sleepFrom = at('2026-12-28T22:50:00'); n.wakeFrom = at('2026-12-29T06:25:00');
  n.until('2026-12-29T21:30:00');
  assert.equal(n.engine.running, false);
  n.room = []; n.alarms = []; n.wakeFrom = null; n.sleepFrom = at('2026-12-29T22:50:00');
  n.begin(); n.until('2026-12-30T06:21:00');
  for (const c of ['sunset_start', 'light_barely_visible_red', 'light_off', 'tv_power_off', 'preheat_start', 'sunrise_start', 'light_set']) assert.ok(n.first(c), c);
  assert.equal(n.alarms.filter((a) => a.ring).length, 1);
});

test('an AC that starts at bedtime: once, by hand wins, back to schedule, and off in the morning', () => {
  const mine = { ...SETTINGS, acCoolAtBed: true, acSeasonMode: 'summer_cool', heatEnabled: false, masterAllOffEnabled: false, acColdGuardEnabled: false };
  const n = new Night('2026-12-28T21:00:00', mine).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  const count = (c) => n.room.filter((x) => x.c === c).length;
  n.until('2026-12-28T22:29:00');
  assert.equal(count('ac_sleep_cool'), 0);
  n.until('2026-12-28T23:40:00');
  assert.equal(count('ac_sleep_cool'), 1);
  near(n.last('ac_sleep_cool').t, at('2026-12-28T22:30:00'));
  n.engine.hold('heat', { device: 'ac', on: false });
  n.until('2026-12-29T01:00:00');
  assert.equal(count('ac_sleep_cool'), 1, 'by hand stays by hand');
  n.engine.backToSchedule();
  assert.equal(count('ac_sleep_cool'), 2);
  n.until('2026-12-29T06:19:00');
  assert.equal(count('ac_off'), 0);
  n.until('2026-12-29T06:30:00');
  assert.equal(count('ac_off'), 1);
});

test('with heat before waking the AC goes off for it, and accounts that start the AC by hand stay that way', () => {
  const n = new Night('2026-12-28T22:00:00', { ...SETTINGS, acCoolAtBed: true, masterAllOffEnabled: false }).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-29T06:45:00');
  assert.equal(n.room.filter((x) => x.c === 'ac_winter_hold').length, 1);
  assert.equal(n.room.filter((x) => x.c === 'ac_off').length, 1);
  near(n.last('ac_off').t, at('2026-12-29T06:00:00'));
  const byHand = new Night('2026-12-28T22:00:00').begin();
  byHand.sleepFrom = at('2026-12-28T22:50:00');
  byHand.until('2026-12-29T05:50:00');
  assert.equal(byHand.room.filter((x) => /^ac_(sleep_cool|winter_hold|off)$/.test(x.c)).length, 0);
});

const bedAt = (bedtime, more = {}) => ({ ...SETTINGS, ...more, tonightBedOverride: { bedtime, forDate: '2026-12-29' } });

test('a bedtime for one night moves the evening, and nothing else', () => {
  const usual = buildPlan(SETTINGS, '2026-12-29');
  const p = buildPlan(bedAt('23:45'), '2026-12-29');
  near(p.bedAt, at('2026-12-28T23:45:00'), 0);
  near(p.winddownAt, at('2026-12-28T22:15:00'), 0);
  for (const k of ['wakeAt', 'sunriseAt', 'heatOnAt', 'wakeSoundAt', 'allOffAt', 'finishAt']) assert.equal(p[k], usual[k], k);
  assert.equal(p.isBedOverride, true);
  near(buildPlan(bedAt('00:30'), '2026-12-29').bedAt, at('2026-12-29T00:30:00'), 0);
  // the nights around it stay as they are
  near(buildPlan(bedAt('23:45'), '2026-12-28').bedAt, at('2026-12-27T22:30:00'), 0);
  near(buildPlan(bedAt('23:45'), '2026-12-30').bedAt, at('2026-12-29T22:30:00'), 0);
  // AM instead of PM is not taken
  near(buildPlan(bedAt('10:30'), '2026-12-29').bedAt, usual.bedAt, 0);
});

test('a later bedtime for one night: a whole night follows it', () => {
  const n = new Night('2026-12-28T20:00:00', bedAt('23:30')).begin();
  n.sleepFrom = at('2026-12-28T23:50:00');
  n.until('2026-12-28T21:58:00');
  assert.equal(n.first('sunset_start'), undefined);
  n.until('2026-12-29T06:30:00');
  near(n.first('sunset_start').t, at('2026-12-28T22:00:00'));
  near(n.first('light_barely_visible_red').t, at('2026-12-28T23:30:00'));
  assert.ok(n.first('light_off').t > at('2026-12-28T23:50:00'));
  near(n.first('sunrise_start').t, at('2026-12-29T06:05:00'));
  near(n.alarms[0].t, at('2026-12-29T06:18:00'));
});

test('bedtime changed while waiting: later moves the start, earlier joins part way', () => {
  const n = new Night('2026-12-28T20:30:00').begin();
  n.until('2026-12-28T20:40:00');
  n.engine.updateSettings(bedAt('23:00'));
  n.until('2026-12-28T21:28:00');
  assert.equal(n.first('sunset_start'), undefined);
  n.engine.updateSettings(bedAt('22:15'));
  const s = n.last('sunset_start');
  near(s.t, n.t);
  assert.ok(Math.abs(s.p.initialProgress - 43 / 90) < 0.02, `progress ${s.p.initialProgress}`);
});

test('bedtime moved while the lights are dimming: the lamp follows, and only one bedtime comes', () => {
  const n = new Night('2026-12-28T20:30:00').begin();
  n.until('2026-12-28T21:45:00');
  n.engine.updateSettings(bedAt('23:00')); // starts at 9:30 then, so 15 of 90 minutes are over
  assert.ok(Math.abs(n.last('sunset_start').p.initialProgress - 15 / 90) < 0.02);
  near(n.last('sunset_start').t, n.t);
  n.engine.updateSettings(bedAt('00:15')); // would start at 10:45, but the evening has begun
  let s = n.last('sunset_start');
  assert.equal(s.p.initialProgress, 0);
  assert.equal(s.p.durationMin, 150);
  assert.equal(n.engine.view().state, 'winddown');
  n.engine.updateSettings({ ...bedAt('00:15'), onsetVolumePct: 30 }); // any other setting later on
  near(n.engine.view().bedAt, at('2026-12-29T00:15:00'), 0);
  near(n.engine.view().winddownAt, at('2026-12-28T21:45:00'), 5000);
  n.engine.updateSettings(SETTINGS); // back to the usual one
  s = n.last('sunset_start');
  assert.ok(Math.abs(s.p.initialProgress - 0.5) < 0.02, `progress ${s.p.initialProgress}`);
  n.until('2026-12-28T22:31:00');
  assert.equal(n.room.filter((x) => x.c === 'light_barely_visible_red').length, 1);
  assert.equal(n.room.filter((x) => x.c === 'bedtime_quiet_lock').length, 1);
});

test('staying up after bedtime: the light comes back and dims again', () => {
  const n = new Night('2026-12-28T21:30:00').begin();
  n.until('2026-12-28T22:40:00');
  assert.equal(n.engine.view().state, 'settling');
  n.engine.updateSettings(bedAt('23:40'));
  assert.equal(n.engine.view().state, 'winddown');
  assert.ok(Math.abs(n.last('sunset_start').p.initialProgress - 30 / 90) < 0.02);
  n.sleepFrom = at('2026-12-28T23:50:00');
  n.until('2026-12-29T00:20:00');
  near(n.last('light_barely_visible_red').t, at('2026-12-28T23:40:00'));
  assert.equal(n.engine.view().state, 'asleep');
  assert.equal(n.room.filter((x) => x.c === 'cat_pad_on').length, 1, 'what already ran is not repeated');
});

test('asleep or in the morning another bedtime changes nothing', () => {
  const n = new Night('2026-12-28T22:00:00').begin();
  n.sleepFrom = at('2026-12-28T22:40:00');
  n.until('2026-12-29T01:00:00');
  assert.equal(n.engine.view().state, 'asleep');
  const count = n.room.length;
  n.engine.updateSettings(bedAt('02:30'));
  assert.equal(n.engine.view().state, 'asleep');
  assert.equal(n.room.length, count);
  n.until('2026-12-29T06:19:00');
  assert.ok(n.engine.view().ringing);
});

test('after "Start dimming now" a picked bedtime counts, also the usual one', () => {
  const n = new Night('2026-12-28T20:00:00').begin({ early: true });
  near(n.engine.view().bedAt, at('2026-12-28T21:30:00'), 5000);
  n.until('2026-12-28T20:30:00');
  n.engine.updateSettings(bedAt('22:30'));
  near(n.engine.view().bedAt, at('2026-12-28T22:30:00'), 0);
  assert.equal(n.engine.view().state, 'winddown', 'it keeps dimming');
  // the same time again, after "Start dimming now" had moved it
  const again = new Night('2026-12-28T20:00:00', bedAt('23:30')).begin({ early: true });
  near(again.engine.view().bedAt, at('2026-12-28T21:30:00'), 5000);
  const same = bedAt('23:30'); same.tonightBedOverride.at = 5;
  again.engine.updateSettings(same);
  near(again.engine.view().bedAt, at('2026-12-28T23:30:00'), 0);
});

test('times changed from the phone while the window was closed count when it is back', () => {
  const n = new Night('2026-12-28T20:30:00').begin();
  n.until('2026-12-28T21:10:00');
  const saved = JSON.parse(JSON.stringify(n.saved));
  n.t += 5 * 60000;
  n.engine = n.make();
  n.engine.resume(saved, { ...bedAt('23:00'), tonightWakeOverride: { wakeTime: '07:00', forDate: '2026-12-29' } });
  near(n.engine.view().bedAt, at('2026-12-28T23:00:00'), 0);
  near(n.engine.view().wakeAt, at('2026-12-29T07:00:00'), 0);
  // a night saved by the version before knows nothing of this and simply goes on
  delete saved.night.bedPick;
  n.engine = n.make();
  n.engine.resume(saved, SETTINGS);
  near(n.engine.view().bedAt, at('2026-12-28T22:30:00'), 0);
});

// ---------- the alarm time ----------

test('the alarm time survives an update and a reload in the middle of the night', () => {
  const week = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, { bedtime: '22:30', wakeTime: d === 'sat' || d === 'sun' ? '09:30' : '06:20' }]));
  for (const [once, wake, sound] of [[null, '06:20', '06:18'], [{ wakeTime: '05:45', forDate: '2026-12-30' }, '05:45', '05:43']]) {
    // Settings as a version from before the last few left them.
    const old = { ...SETTINGS, settingsRev: 202612240, bedtime: '22:30', wakeWindowStart: '06:20', weekendWakeStart: '09:30', weeklySchedule: week, tonightWakeOverride: once };
    const n = new Night('2026-12-29T22:44:00', old).begin();
    n.sleepFrom = at('2026-12-29T23:00:00');
    let settings = old;
    for (const when of ['2026-12-29T22:46:00', '2026-12-30T01:30:00', '2026-12-30T04:19:00']) {
      n.until(when);
      const saved = JSON.parse(JSON.stringify(n.saved));
      settings = complete(JSON.parse(JSON.stringify(settings))); // what the server and the page do with them after an update
      assert.equal(settings.settingsRev, SETTINGS_REV);
      assert.deepEqual(settings.weeklySchedule, week);
      assert.deepEqual(settings.tonightWakeOverride ?? null, once);
      n.engine = n.make();
      assert.ok(n.engine.resume(saved, settings));
      near(n.engine.view().wakeAt, at(`2026-12-30T${wake}:00`), 0);
    }
    n.until('2026-12-30T07:00:00');
    assert.equal(n.alarms.filter((a) => a.ring).length, 1, 'one wake sound');
    near(n.alarms.find((a) => a.ring).t, at(`2026-12-30T${sound}:00`));
    // and a time for one night is gone the night after
    assert.equal(timesForDate(settings, '2026-12-31').wakeMin, 6 * 60 + 20);
    near(planForNow(settings, at('2026-12-30T08:00:00')).wakeAt, at('2026-12-31T06:20:00'), 0);
  }
});

/** Runs `what` on a computer that is set to this time zone. */
function computerIn(zone, what) {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try { return what(); } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
}
const utc = (str) => Date.parse(`${str}Z`);
const DENVER = { ...SETTINGS, timeZone: 'America/Denver' };

test('a PC set to another time zone wakes at the time at home, also when it changes in the night', () => {
  const run = (settings, started, later) => {
    const n = computerIn(started, () => new Night(utc('2026-12-30T05:44:00'), settings).begin()); // 10:44 PM in Denver
    n.sleepFrom = utc('2026-12-30T06:00:00');
    computerIn(started, () => n.until(utc('2026-12-30T09:00:00')));
    computerIn(later, () => n.until(utc('2026-12-30T14:30:00')));
    return n;
  };
  for (const [started, later] of [['America/New_York', 'America/Denver'], ['America/New_York', 'America/New_York'], ['America/Denver', 'America/New_York'], ['America/Denver', 'America/Denver'], ['UTC', 'Asia/Tokyo']]) {
    const n = run(DENVER, started, later);
    const what = `${started}, then ${later}`;
    assert.equal(n.alarms.filter((a) => a.ring).length, 1, what);
    near(n.alarms.find((a) => a.ring).t, utc('2026-12-30T13:18:00')); // 6:18 AM in Denver
    near(n.first('sunrise_start').t, utc('2026-12-30T13:05:00'));
    near(n.first('master_all_off').t, utc('2026-12-30T14:20:00'));
    assert.match(n.log[0].text, /Waking you at 6:20 AM/, what);
    if (started !== later) assert.ok(n.log.some((e) => /^This computer (changed to|is back on) /.test(e.text)), `${what}: written down`);
  }
  // No time zone saved yet: the night keeps the one it began in.
  const n = run({ ...SETTINGS, timeZone: '' }, 'America/Denver', 'America/New_York');
  near(n.alarms.find((a) => a.ring).t, utc('2026-12-30T13:18:00'));
});

test('a night that carries a wrong plan is put right before anything rings', () => {
  const n = new Night(utc('2026-12-30T05:44:00'), DENVER).begin();
  n.sleepFrom = utc('2026-12-30T06:00:00');
  n.until(utc('2026-12-30T08:00:00'));
  // As the version before left it: made on a clock two hours ahead, no time zone in it.
  const saved = JSON.parse(JSON.stringify(n.saved));
  delete saved.night.zone;
  for (const k of Object.keys(saved.night.plan)) if (/At$/.test(k) && saved.night.plan[k]) saved.night.plan[k] -= 2 * 3600000;
  n.engine = n.make();
  assert.ok(n.engine.resume(saved, DENVER));
  assert.equal(n.engine.view().wakeAt, utc('2026-12-30T13:20:00'));
  // And when something moves it while the night runs.
  n.engine.night.plan.wakeAt -= 2 * 3600000;
  n.engine.night.plan.wakeSoundAt -= 2 * 3600000;
  n.until(utc('2026-12-30T08:01:00'));
  assert.equal(n.engine.view().wakeAt, utc('2026-12-30T13:20:00'));
  assert.ok(n.log.some((e) => /4:20 AM. Put right/.test(e.text)));
  n.until(utc('2026-12-30T14:30:00'));
  assert.equal(n.alarms.filter((a) => a.ring).length, 1);
  near(n.alarms.find((a) => a.ring).t, utc('2026-12-30T13:18:00'));
});

test('the clock at home: names, daylight saving and another time zone on the device', () => {
  assert.equal(realZone('America/Denver'), 'America/Denver');
  for (const bad of ['', null, undefined, 'Nowhere/Town', 5]) assert.equal(realZone(bad), '');
  for (const zone of ['America/Denver', 'America/New_York', 'Europe/Berlin', 'Asia/Kolkata', 'Australia/Adelaide']) {
    for (let i = 0; i < 400; i++) {
      const [y, m, d] = [2026, 11, 1 + i];
      const t = momentOf(y, m, d, 6 * 60 + 20, zone);
      const w = wall(t, zone);
      assert.deepEqual([w.h, w.min, w.s], [6, 20, 0], `${zone} ${i}`);
    }
  }
  const night = buildPlan({ ...DENVER, weeklySchedule: { sun: { bedtime: '22:30', wakeTime: '06:20' } } }, '2027-03-14');
  assert.equal((night.wakeAt - night.bedAt) / 60000, 7 * 60 + 50 - 60, 'the short night in March');
  assert.equal(aheadMin('America/Denver', utc('2026-12-30T05:44:00'), 'America/New_York'), 120);
  assert.equal(aheadMin('America/Denver', utc('2026-12-30T05:44:00'), 'America/Phoenix'), 0, 'the same time under another name is no news');
  assert.equal(aheadMin('', utc('2026-12-30T05:44:00'), 'America/New_York'), 0);
});

test('a wake time more than an hour from the usual one is asked about first', () => {
  const m = (text) => Number(text.split(':')[0]) * 60 + Number(text.split(':')[1]);
  const asks = (before, now, usual = '06:20') => wakeNeedsYes(m(usual), m(before), m(now));
  assert.equal(asks('06:20', '04:20'), true, 'two hours too early');
  assert.equal(asks('06:20', '05:20'), false);
  assert.equal(asks('05:20', '05:05'), true, 'eight presses on the minus button do not get to 4:20 unasked');
  assert.equal(asks('05:05', '04:50'), false, 'he said yes, so small steps go on');
  assert.equal(asks('05:05', '03:05'), true);
  assert.equal(asks('05:05', '06:20'), false);
  assert.equal(asks('06:20', '08:30'), true);
  assert.equal(asks('05:05', '07:35'), true, 'a yes to earlier is no yes to later');
  assert.equal(asks('00:30', '23:15', '00:30'), true, 'around midnight');
  assert.equal(shiftWords(m('06:20'), m('04:20')), '2 hours earlier than usual');
  assert.equal(shiftWords(m('06:20'), m('07:35')), '1 hour 15 minutes later than usual');
  assert.equal(shiftWords(m('06:20'), m('06:20')), 'as usual');
});

// ---------- sound all night ----------

const ALL = { ...SETTINGS, onsetSoundMode: 'studio_hypnotic_master', allNightAudioEnabled: true, deepSoundMode: 'steady_rain' };
const silentFrom = (n, from) => n.sound.filter((x) => x.t >= from && !x.on).map((x) => x.t);

test('sound all night: never silent from the wind-down to the wake sound, with the deep-sleep sound while he sleeps', () => {
  const n = new Night('2026-12-28T20:50:00', ALL).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-28T22:45:00');
  assert.equal(n.sound.at(-1).deep, undefined, 'falling asleep: his own sound');
  n.until('2026-12-28T23:30:00');
  assert.equal(n.sound.at(-1).deep, 'steady_rain');
  assert.equal(n.engine.view().playing, 'steady_rain');
  n.until('2026-12-29T07:00:00');
  const rang = n.alarms.find((a) => a.ring).t;
  assert.equal(rang, at('2026-12-29T06:18:00'));
  const off = silentFrom(n, at('2026-12-28T21:00:00'));
  assert.equal(off.length, 1, 'goes off once');
  assert.ok(off[0] >= rang && off[0] - rang < 10000, 'and only when the wake sound starts');
});

test('sound all night: a touch in the night brings the bedtime sound back at once, and then it goes deep again', () => {
  const n = new Night('2026-12-28T22:00:00', ALL).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-29T03:00:00');
  const quiet = n.sound.at(-1).levelPct;
  n.awakeSpells.push([n.t, n.t + 10 * 60000]);
  assert.equal(n.engine.awakeForSure(), true);
  assert.equal(n.sound.at(-1).deep, undefined);
  assert.equal(n.sound.at(-1).mode, 'studio_hypnotic_master');
  assert.ok(n.sound.at(-1).levelPct > quiet, 'at the level he fell asleep with');
  assert.equal(n.engine.view().state, 'awake');
  n.until('2026-12-29T04:00:00');
  assert.equal(n.sound.at(-1).deep, 'steady_rain');
  assert.equal(n.sound.at(-1).levelPct, quiet);
  assert.equal(silentFrom(n, at('2026-12-28T22:00:00')).length, 0);
});

test('sound all night: a pulse that only looks awake changes the sound at the same low level, and nothing else', () => {
  const n = new Night('2026-12-28T22:00:00', { ...ALL, acColdGuardOnRestless: false }).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-29T03:00:00');
  const quiet = n.sound.at(-1).levelPct;
  const [from, rooms] = [n.t, n.room.length];
  n.awakeSpells.push([n.t, n.t + 8 * 60000]);
  n.until('2026-12-29T03:07:00');
  assert.equal(n.sound.at(-1).deep, undefined, 'the bedtime sound');
  assert.equal(n.sound.at(-1).levelPct, quiet, 'not louder');
  n.until('2026-12-29T03:50:00');
  assert.equal(n.sound.at(-1).deep, 'steady_rain');
  assert.ok(n.sound.filter((x) => x.t > from).every((x) => x.on && x.levelPct === quiet));
  assert.equal(n.room.slice(rooms).filter((x) => LIGHT.includes(x.c) || /heat/.test(x.c)).length, 0);
});

test('sound all night without the armband, and with only one sound picked', () => {
  const n = new Night('2026-12-28T22:00:00', ALL).begin();
  n.band = null;
  n.until('2026-12-29T03:00:00');
  assert.equal(n.sound.at(-1).deep, 'steady_rain');
  n.until('2026-12-29T06:17:00');
  assert.equal(silentFrom(n, at('2026-12-28T22:00:00')).length, 0);
  const one = new Night('2026-12-28T22:00:00', { ...ALL, deepSoundMode: 'same' }).begin();
  one.sleepFrom = at('2026-12-28T22:50:00');
  one.until('2026-12-29T06:17:00');
  assert.ok(one.sound.every((x) => x.on && !x.deep));
});

test('sound all night: "Sound off" stays off for this night, turning it on in the night works, no wake sound ends it at wake time', () => {
  const n = new Night('2026-12-28T22:00:00', ALL).begin();
  n.sleepFrom = at('2026-12-28T22:50:00');
  n.until('2026-12-29T03:00:00');
  n.engine.hold('sound', { mode: 'off' });
  const from = n.t;
  n.until('2026-12-29T06:17:00');
  assert.equal(n.sound.filter((x) => x.t >= from && x.on).length, 0);

  const late = new Night('2026-12-28T22:00:00', { ...ALL, allNightAudioEnabled: false }).begin();
  late.sleepFrom = at('2026-12-28T22:50:00');
  late.until('2026-12-29T02:00:00');
  assert.equal(late.sound.at(-1).on, false);
  late.engine.updateSettings(ALL);
  assert.equal(late.sound.at(-1).deep, 'steady_rain');

  const still = new Night('2026-12-28T22:00:00', { ...ALL, wakeChimeEnabled: false, dawnChorusEnabled: false }).begin();
  still.sleepFrom = at('2026-12-28T22:50:00');
  still.until('2026-12-29T06:19:50');
  assert.equal(still.sound.at(-1).on, true);
  still.until('2026-12-29T06:21:00');
  assert.equal(still.sound.at(-1).on, false);
});
