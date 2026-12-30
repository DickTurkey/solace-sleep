/** The website's server, run here against a pretend database. Nothing leaves this computer. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import worker from '../src/worker.js';
import { encrypt, isPushAddress } from '../src/push.js';
import { complete, withChange } from '../public/js/settings.js';

function pretendD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  const counts = { writes: 0 };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => {
      const res = db.prepare(sql).run(...args);
      counts.writes += Number(res.changes);
      return { meta: { changes: Number(res.changes) } };
    },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out; }, counts, raw: db };
}

// One database for the whole file: the server remembers per run that its tables exist.
const DB = pretendD1();
const pushed = [];
const env = {
  DB,
  ASSETS: { fetch: async (r) => new Response(`file ${new URL(r.url).pathname}`, { headers: { 'content-type': 'text/html' } }) },
  PUSH_FETCH: async (url, init) => { pushed.push({ url, init }); return new Response(null, { status: url.includes('gone') ? 410 : 201 }); },
};
let cookie = '';
let hubToken = '';
const later = [];
const ctx = { waitUntil: (p) => later.push(p) };
const settle = async () => { while (later.length) await later.shift(); };
async function ask(method, path, body, { as = 'page', ip = '1.1.1.1' } = {}) {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': ip };
  if (as === 'page') headers.cookie = cookie;
  if (as === 'hub') headers.authorization = `Bearer ${hubToken}`;
  const res = await worker.fetch(new Request(`https://solacesleep.us${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.text() };
}
const PIN = 'test-only-pin';

test('nobody gets in without signing in, and nobody makes an account without an invite', async () => {
  assert.equal((await ask('GET', '/js/main.js')).status, 401);
  assert.match((await ask('GET', '/')).data, /Initialize Private Owner Access/);
  assert.equal((await ask('GET', '/api/sessions')).status, 401);
  const made = await ask('POST', '/api/auth/signup', { email: 'owner@example.test', password: PIN });
  assert.equal(made.status, 201);
  cookie = made.headers.getSetCookie()[0].split(';')[0];
  hubToken = made.data.user.hubToken;
  assert.equal((await ask('POST', '/api/auth/signup', { email: 'other@example.test', password: PIN })).status, 403);
  const page = await ask('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
});

test('guessing the PIN is slowed down, and only for that address', async () => {
  for (let i = 0; i < 8; i++) assert.equal((await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: `wrong${i}` }, { ip: '9.9.9.9' })).status, 401);
  assert.equal((await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: PIN }, { ip: '9.9.9.9' })).status, 429);
  assert.equal((await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: PIN }, { ip: '2.2.2.2' })).status, 200);
});

test('many addresses together can not guess the PIN either, and he still gets in', async () => {
  const known = (await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: PIN }, { ip: '3.3.3.3' })).headers.getSetCookie().find((c) => c.startsWith('solace_known')).split(';')[0];
  const mine = cookie;
  cookie = '';
  const tries = await Promise.all(Array.from({ length: 60 }, (_, i) => ask('POST', '/api/auth/login', { username: 'owner@example.test', password: `guess${i}` }, { ip: `7.7.${i}.1` })));
  assert.equal(tries.filter((r) => r.status === 401).length, 20);
  assert.equal((await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: PIN }, { ip: '7.8.8.8' })).status, 429, 'even with the right PIN, or the wait would be useless');
  cookie = known;
  assert.equal((await ask('POST', '/api/auth/login', { username: 'owner@example.test', password: PIN }, { ip: '7.9.9.9' })).status, 200);
  cookie = mine;
});

test('before anything changes there is a copy of what was there, and every starting value is written down', async () => {
  const old = pretendD1();
  old.raw.exec("INSERT INTO users VALUES ('u1','a@example.test','A','h','s','solace_hub_1',datetime('now')); INSERT INTO user_settings VALUES ('u1','{\"bedtime\":\"22:15\"}','2026-12-20'); INSERT INTO sleep_sessions (id,user_id,started_at,summary_json,timeline_json) VALUES ('n1','u1','2026-12-20','{}','[]');");
  const fresh = await import(`../src/worker.js?second=${Date.now()}`);
  const go = (path) => fresh.default.fetch(new Request(`https://solacesleep.us${path}`), { ...env, DB: old }, ctx);
  assert.equal((await (await go('/api/health')).json()).safeCopy, true);
  assert.equal(old.raw.prepare('SELECT settings_json AS s FROM before_setup_user_settings').get().s, '{"bedtime":"22:15"}');
  assert.equal(old.raw.prepare('SELECT COUNT(*) AS c FROM before_setup_sleep_sessions').get().c, 1);
  const now = JSON.parse(old.raw.prepare('SELECT settings_json AS s FROM user_settings').get().s);
  assert.equal(now.bedtime, '22:15');
  assert.equal(Object.keys(now).length, Object.keys(complete({})).length);
});

test('the PC reports often only while a phone is looking', async () => {
  DB.raw.exec("DELETE FROM site_state WHERE key LIKE 'watch:%'");
  assert.equal((await ask('POST', '/api/hub/heartbeat', { status: {} }, { as: 'hub' })).data.nextBeatSec, 6);
  await ask('GET', '/api/hub/status');
  assert.equal((await ask('POST', '/api/hub/heartbeat', { status: {} }, { as: 'hub' })).data.nextBeatSec, 2);
});

test('two devices changing different settings do not undo each other', async () => {
  await ask('PUT', '/api/settings', { change: { onsetVolumePct: 40 } });
  await ask('PUT', '/api/settings', { change: { weeklySchedule: { mon: { wakeTime: '06:45' } } } });
  await ask('PUT', '/api/settings', { change: { deviceSchedules: { tv: { enabled: true } } } });
  const { settings } = (await ask('GET', '/api/settings')).data;
  assert.equal(settings.onsetVolumePct, 40);
  assert.deepEqual(settings.weeklySchedule.mon, { bedtime: '22:30', wakeTime: '06:45' });
  assert.equal(settings.weeklySchedule.tue.wakeTime, '06:30');
  assert.deepEqual(settings.deviceSchedules.tv, { enabled: true, onTime: '22:30', offTime: '07:00', days: 'all' });
});

test('a new release keeps his choices', () => {
  const his = { settingsRev: 202612202, onsetSoundMode: 'steady_rain', sunriseMaxPct: 70, heatLeadTimeMin: 35, wakeWindowStart: '06:40', onsetFadeOutSec: 45 };
  const out = complete(his);
  assert.equal(out.onsetSoundMode, 'steady_rain');
  assert.equal(out.sunriseMaxPct, 70);
  assert.equal(out.heatLeadTimeMin, 35);
  assert.equal(out.weeklySchedule.mon.wakeTime, '06:40');
  assert.equal(out.onsetFadeOutSec, 480);
  assert.equal(withChange(out, { onsetFadeOutSec: 45 }).onsetFadeOutSec, 45, 'once he picks it, it stays');
  assert.equal(complete({ settingsRev: 202612270, has: {}, deepSoundMode: 'pink_masking' }).deepSoundMode, 'steady_rain', 'rain while asleep, unless something else is picked');
  assert.equal(withChange(out, { deepSoundMode: 'pink_masking' }).deepSoundMode, 'pink_masking', 'and a pick stays');
  assert.equal(complete('not json').bedtime, '22:30');
  assert.equal(complete({ heatLeadTimeMin: 'x' }).heatLeadTimeMin, 20);
});

test('heart rate is never kept, wherever it hides', async () => {
  await ask('POST', '/api/sessions', { id: 'n1', startedAt: '2026-12-24T04:00:00Z', summary: { sleepMin: 430, hr: 52, lowestHr: 47, epochs: [{ hr: 50 }] }, timeline: [{ min: 1, hr: 55, phase: 'x' }] });
  await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503, hr: 61, rmssd: 40, samples: [{ hr: 61 }], pcVolumePct: 40 } }, { as: 'hub' });
  const everything = JSON.stringify(DB.raw.prepare('SELECT * FROM sleep_sessions').all()) + JSON.stringify(DB.raw.prepare('SELECT * FROM hub_status').all());
  assert.doesNotMatch(everything, /"?\\?"(hr|lowestHr|rmssd|samples|epochs)/);
  assert.match(everything, /sleepMin/);
  const list = (await ask('GET', '/api/sessions')).data.sessions;
  assert.equal(list[0].summary.sleepMin, 430);
  // adding how he felt later keeps the rest of the night
  await ask('POST', '/api/sessions', { id: 'n1', startedAt: list[0].startedAt, summary: { ...list[0].summary, feel: 'good' } });
  const one = (await ask('GET', '/api/sessions/n1')).data;
  assert.equal(one.summary.feel, 'good');
  assert.equal(one.timeline.length, 1);
});

test('a phone command reaches the PC once, and an old one is dropped', async () => {
  for (const pct of [10, 20, 30]) await ask('POST', '/api/hub/command', { commandType: 'pc_night', payload: { op: 'volume', pct } });
  await ask('POST', '/api/hub/command', { commandType: 'pc_night', payload: { op: 'stop_alarm', id: 'a' } });
  DB.raw.prepare("INSERT INTO hub_commands (id, user_id, command_type, payload_json, created_at) SELECT 'old', id, 'light_off', '{}', datetime('now','-3 minutes') FROM users").run();
  const first = (await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503 } }, { as: 'hub' })).data;
  assert.deepEqual(first.commands.map((c) => c.payload), [{ op: 'volume', pct: 30 }, { op: 'stop_alarm', id: 'a' }]);
  assert.equal((await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503 } }, { as: 'hub' })).data.commands.length, 0);
  await ask('POST', `/api/hub/command/${first.commands[1].id}/complete`, { ok: false, result: { ok: false, message: 'no answer' } }, { as: 'hub' });
  const seen = (await ask('GET', '/api/hub/status')).data.recentCommands.find((c) => c.id === first.commands[1].id);
  assert.equal(seen.status, 'failed');
  assert.equal(seen.result.message, 'no answer');
});

test('a quiet hour costs few database writes', async () => {
  const status = { hubBuild: 2026122503, light: { on: true, bri: 40 } };
  await ask('POST', '/api/hub/heartbeat', { status }, { as: 'hub' });
  const before = DB.counts.writes;
  for (let i = 0; i < 200; i++) await ask('POST', '/api/hub/heartbeat', { status: { ...status, packetSeq: i, hrAgeSec: i / 10 } }, { as: 'hub' });
  assert.ok(DB.counts.writes - before <= 2, `${DB.counts.writes - before} writes`);
  await ask('POST', '/api/hub/heartbeat', { status: { ...status, light: { on: false } } }, { as: 'hub' });
  assert.equal((await ask('GET', '/api/hub/status')).data.status.light.on, false, 'a change is there at once');
});

test('an older PC program still gets the one-night wake time', async () => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' });
  const day = (n) => f.format(new Date(Date.now() + n * 86400000));
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const forDate = hour >= 12 ? day(1) : hour < 8 ? day(0) : null;
  if (!forDate) return; // between the two mornings
  await ask('PUT', '/api/settings', { change: { tonightWakeOverride: { wakeTime: '10:59', forDate } } });
  const key = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${forDate}T12:00:00Z`).getUTCDay()];
  const old = (await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026121306 } }, { as: 'hub' })).data.settings;
  assert.equal(old.weeklySchedule[key].wakeTime, '10:59');
  const now = (await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503 } }, { as: 'hub' })).data.settings;
  assert.notEqual(now.weeklySchedule[key].wakeTime, '10:59');
  assert.equal(now.tonightWakeOverride.wakeTime, '10:59');
});

test('the wake sound sends one popup to each phone, once', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
  assert.equal((await ask('POST', '/api/push', { subscription: { endpoint: 'https://evil.example/x', keys: { p256dh, auth } } })).status, 400);
  await ask('POST', '/api/push', { subscription: { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh, auth } }, label: 'iPhone' });
  await ask('POST', '/api/push', { subscription: { endpoint: 'https://web.push.apple.com/gone', keys: { p256dh, auth } } });
  pushed.length = 0;
  const night = { ringing: true, alarmId: 'night_1_x' };
  await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503, night } }, { as: 'hub' });
  await settle();
  await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 2026122503, night } }, { as: 'hub' });
  await ask('POST', '/api/alarm', { id: 'night_1_x' });
  await settle();
  assert.equal(pushed.length, 2);
  const one = pushed.find((x) => x.url.endsWith('abc'));
  assert.equal(one.init.headers['content-encoding'], 'aes128gcm');
  const [, token, key] = one.init.headers.authorization.match(/^vapid t=(\S+), k=(\S+)$/);
  const [h, c, sig] = token.split('.');
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://web.push.apple.com');
  const pub = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(sig, 'base64url'), Buffer.from(`${h}.${c}`)));
  assert.equal((await ask('GET', '/api/push')).data.phones.length, 1, 'a phone that is gone is forgotten');
  assert.doesNotMatch(JSON.stringify((await ask('GET', '/api/push')).data), /privateJwk|"d"/);
});

test('a friend comes in with an invite that works once, starts empty, and nobody sees the other', async () => {
  const mine = cookie, myHub = hubToken;
  const invite = await ask('POST', '/api/invites');
  assert.equal(invite.status, 200);
  const code = invite.data.link.split('#')[1];
  assert.equal(invite.data.openInvites, 1);
  assert.doesNotMatch(JSON.stringify(DB.raw.prepare("SELECT * FROM site_state WHERE key LIKE 'invite:%'").all()), new RegExp(code), 'the code itself is not kept');

  cookie = '';
  assert.match((await ask('GET', '/join')).data, /Create my account/);
  const join = (body) => ask('POST', '/api/auth/signup', { username: 'Robin', password: '482915', timeZone: 'America/Chicago', ...body }, { ip: '4.4.4.4' });
  assert.equal((await join({})).status, 403);
  assert.equal((await join({ invite: 'nonsense' })).status, 403);
  assert.equal((await join({ invite: code, username: 'OWNER@example.test' })).status, 409, 'not under a name that is taken');
  assert.equal((await join({ invite: code, password: '123456' })).status, 400);
  assert.equal((await join({ invite: code, password: '111111' })).status, 400);
  const [a, b] = await Promise.all([join({ invite: code }), join({ invite: code, username: 'Robin2' })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 403], 'one invite, one account');
  const made = a.status === 201 ? a : b;
  const s = made.data.settings;
  assert.equal(made.data.user.owner, false);
  assert.equal(s.setupDone, false);
  assert.equal(s.timeZone, 'America/Chicago');
  for (const [k, v] of Object.entries(s.has)) assert.ok(!v, `${k} is not there yet`);
  for (const k of ['lightEnabled', 'heatEnabled', 'acEnabled', 'downstairsHeatEnabled', 'rokuTvEnabled', 'pandoraEnabled', 'catPadEnabled', 'masterAllOffEnabled']) assert.equal(s[k], false, k);

  cookie = made.headers.getSetCookie()[0].split(';')[0];
  hubToken = made.data.user.hubToken;
  assert.equal((await ask('GET', '/api/invites')).status, 403);
  assert.equal((await ask('POST', '/api/invites')).status, 403);
  assert.equal((await ask('POST', '/api/invites', {}, { as: 'hub' })).status, 403);
  await ask('POST', '/api/sessions', { id: 'friend_night', summary: { v: 2 } });
  await ask('POST', '/api/ir-codes', { slotKey: 'ac_off', codeB64: 'FRIEND' });
  await ask('POST', '/api/hub/heartbeat', { status: { hubBuild: 1, place: 'friend' } }, { as: 'hub' });
  assert.equal((await ask('GET', '/api/sessions')).data.sessions.length, 1);

  // The same wake time in two bedrooms: both phones ring. And a phone rings for whoever is signed in on it.
  const p256dh = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  await ask('POST', '/api/push', { subscription: { endpoint: 'https://web.push.apple.com/robin', keys: { p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg' } } });
  pushed.length = 0;
  await ask('POST', '/api/alarm', { id: 'night_1_x' });
  assert.deepEqual(pushed.map((x) => x.url), ['https://web.push.apple.com/robin']);

  const friend = cookie;
  cookie = mine; hubToken = myHub;
  assert.ok(!(await ask('GET', '/api/sessions')).data.sessions.some((n) => n.id === 'friend_night'));
  assert.equal((await ask('GET', '/api/sessions/friend_night')).status, 404);
  assert.doesNotMatch(JSON.stringify((await ask('GET', '/api/ir-codes')).data), /FRIEND/);
  assert.notEqual((await ask('GET', '/api/hub/status')).data.status?.place, 'friend');
  const seen = (await ask('GET', '/api/invites')).data;
  assert.equal(seen.openInvites, 0);
  assert.deepEqual(Object.keys(seen.people[0]), ['name', 'since'], 'names only');
  assert.equal((await ask('GET', '/api/auth/me')).data.user.owner, true);
  assert.equal((await ask('GET', '/api/auth/me')).data.seenZone, '', 'no guess where the website does not know');

  // Leaving takes everything along, and only what is theirs.
  assert.equal((await ask('DELETE', '/api/account', { pin: PIN })).status, 403, 'the owner stays');
  const nights = DB.raw.prepare('SELECT COUNT(*) AS n FROM sleep_sessions').get().n;
  cookie = friend;
  assert.equal((await ask('DELETE', '/api/account', { pin: '000000' })).status, 401);
  assert.equal((await ask('DELETE', '/api/account', { pin: '482915' })).status, 200);
  assert.equal((await ask('GET', '/api/sessions')).status, 401);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM sleep_sessions').get().n, nights - 1);
  cookie = mine;
  assert.equal((await ask('GET', '/api/auth/me')).data.user.owner, true);
});

test('his account from before keeps every value it was living with', async () => {
  const old = pretendD1();
  const had = { settingsRev: 202612260, bedtime: '22:15', wakeWindowStart: '06:20', weekendWakeStart: '09:30', acEnabled: false, heatStrength: 1, scenes: [{ id: 'a', name: 'A' }] };
  old.raw.exec("INSERT INTO users VALUES ('u1','a@example.test','A','h','s','solace_hub_1',datetime('now')), ('u2','b@example.test','B','h','s','solace_hub_2',datetime('now'))");
  old.raw.prepare("INSERT INTO user_settings VALUES ('u1', ?, '2026-12-20')").run(JSON.stringify(had));
  const fresh = await import(`../src/worker.js?third=${Date.now()}`);
  await fresh.default.fetch(new Request('https://solacesleep.us/api/health'), { ...env, DB: old }, ctx);
  const now = JSON.parse(old.raw.prepare("SELECT settings_json AS s FROM user_settings WHERE user_id = 'u1'").get().s);
  assert.equal(now.setupDone, true);
  assert.equal(now.has.tv, 'roku');
  assert.equal(now.names.heater, 'Fireplace heat');
  assert.deepEqual(now.acTemps, { cool: 60, hold: 60, warm: 68 });
  assert.equal(now.acEnabled, false, 'his own choice');
  assert.equal(now.heatStrength, 1);
  assert.equal(now.masterAllOffTime, '07:20');
  for (const k of ['lightEnabled', 'heatEnabled', 'downstairsHeatEnabled', 'rokuTvEnabled', 'pandoraEnabled', 'catPadEnabled', 'masterAllOffEnabled']) assert.equal(now[k], true, k);
  assert.deepEqual(now.weeklySchedule.mon, { bedtime: '22:15', wakeTime: '06:20' });
  assert.equal(now.weeklySchedule.sun.wakeTime, '09:30');
  assert.equal(JSON.parse(old.raw.prepare("SELECT settings_json AS s FROM user_settings WHERE user_id = 'u2'").get().s).setupDone, true);
});

test('the encryption matches the example in the standard (RFC 8291)', async () => {
  const jwkFrom = (pub, d) => {
    const raw = Buffer.from(pub, 'base64url');
    return { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url'), ...(d ? { d } : {}) };
  };
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const keys = {
    publicKey: await crypto.subtle.importKey('jwk', jwkFrom(pub), EC, true, []),
    privateKey: await crypto.subtle.importKey('jwk', jwkFrom(pub, 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), EC, true, ['deriveBits']),
  };
  const body = await encrypt(
    'When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg',
    { keys, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') }
  );
  assert.equal(
    Buffer.from(body).toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  );
  assert.ok(isPushAddress('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(!isPushAddress('http://web.push.apple.com/x'));
  assert.ok(!isPushAddress('https://web.push.apple.com.evil.example/x'));
});

test('a released copy matches its own fingerprints, otherwise phones would refuse it', async (t) => {
  const { RELEASE } = await import('../src/release.js');
  if (!RELEASE) return t.skip('not released yet');
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, ['scripts/release.mjs', '--check'], { cwd: new URL('..', import.meta.url).pathname.replace(/%20/g, ' ') });
});

test('the download for a Mac holds the same program as Windows gets, with every part it needs', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  for (const f of ['solace_hub.py', 'solace_lamps.py', 'solace_radar.py', 'requirements.txt']) {
    assert.ok(read(`public/hub-dist/${f}`) === read(`hub/${f}`), `${f} in public/hub-dist is an older one: copy it from hub/`);
    assert.ok(read('src/worker.js').includes(`['${f}'`), `${f} is not in the download`);
  }
  const number = (text, name) => new RegExp(`${name} = (\\d+)`).exec(text)[1];
  assert.equal(number(read('public/js/settings.js'), 'LATEST_HUB_BUILD'), number(read('hub/solace_hub.py'), 'HUB_BUILD'), 'the app offers the version that was built');
});

test('a bedtime for one night is kept, and nonsense is not', async () => {
  const good = { bedtime: '23:45', forDate: '2026-12-29', at: 1798500000000 };
  await ask('PUT', '/api/settings', { change: { tonightBedOverride: good } });
  const kept = (await ask('GET', '/api/settings')).data.settings;
  assert.deepEqual(kept.tonightBedOverride, good);
  await ask('PUT', '/api/settings', { change: { tonightBedOverride: { bedtime: '99:00', forDate: 'soon' } } });
  const after = (await ask('GET', '/api/settings')).data.settings;
  assert.equal(after.tonightBedOverride, null);
  assert.deepEqual(after.weeklySchedule, kept.weeklySchedule);
});
