/**
 * worker.js - The website's server: sign-in, settings, nights, the line to the bedroom PC, and the popup
 * on the phone. The first account is the owner. Others only come in with an invite from the owner, and every
 * account sees nothing but its own. Everything runs on Cloudflare's free plan.
 *
 * What it never keeps: heart rate. The bedroom PC does not send it and anything named like it is
 * thrown away here as well.
 */

import { complete, withChange, LATEST_HUB_BUILD, SETTINGS_REV } from '../public/js/settings.js';
import { buildZipArchive, generateQrSvg } from './files.js';
import { gatePage } from './gate.js';
import { BEFORE_SETUP, OLD_STARTS } from './before.js';
import { RELEASE } from './release.js';
import { alarmMessage, isPushAddress, newKeys, send } from './push.js';

const SESSION_COOKIE = 'solace_session';
const SESSION_DAYS = 90;
const OWNER_SITE = 'https://solacesleep.us';
const WINDOWS_FILE = 'https://github.com/DickTurkey/solace-sleep/releases/latest/download/SolaceSleepSetup.exe';

// ---------- answers ----------

const PRIVATE_HEADERS = {
  'x-robots-tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex, notranslate',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
// The page may talk to this site and to the bedroom program on the same computer. Nothing else.
const PAGE_RULES =
  "default-src 'self'; connect-src 'self' http://localhost:8765 http://127.0.0.1:8765; img-src 'self' data:; " +
  "style-src 'self' 'unsafe-inline'; script-src 'self' blob:; media-src 'self' blob: data:; worker-src 'self' blob:; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function withPrivateHeaders(res, extra = {}) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries({ ...PRIVATE_HEADERS, ...extra })) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...PRIVATE_HEADERS, ...extra },
  });
}
function withCookies(res, ...cookies) {
  for (const c of cookies) if (c) res.headers.append('set-cookie', c);
  return res;
}
const text = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store', ...PRIVATE_HEADERS, ...extra } });

function logEvent(event, detail = {}) {
  console.log(JSON.stringify({ service: 'solace-sleep', event, ts: new Date().toISOString(), ...detail }));
}

function parseOr(raw, fallback) {
  try {
    return JSON.parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}
async function readBody(req, limit = 65536) {
  const raw = await req.text();
  if (raw.length > limit) throw new TooBig();
  const body = parseOr(raw, null);
  return body && typeof body === 'object' ? body : {};
}
class TooBig extends Error {}

// ---------- heart rate stays in the bedroom ----------

const PULSE_NAMES = ['hr', 'lowestHr', 'hrBaseline', 'rmssd', 'avgCalmnessMs', 'heartRate', 'samples', 'uiEvents', 'epochs', 'rr'];
function withoutPulse(o) {
  const out = { ...(o && typeof o === 'object' ? o : {}) };
  for (const k of PULSE_NAMES) delete out[k];
  return out;
}
const timelineWithoutPulse = (list) => (Array.isArray(list) ? list.slice(-600).map(withoutPulse) : []);

// ---------- sign-in ----------

function randomHex(bytes = 24) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = new Uint8Array(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function parseCookies(req) {
  const raw = req.headers.get('cookie') || '';
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

function buildSessionCookie(token, req, maxAgeSec = SESSION_DAYS * 86400) {
  const isHttps = new URL(req.url).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

async function getAuthenticatedUser(req, env) {
  if (!env.DB) return null;

  // 1. Check Bearer hub token (used by Surface Pro / Mac Bedroom Hub)
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const user = await env.DB.prepare(
        'SELECT id, email, display_name, hub_token, created_at FROM users WHERE hub_token = ?'
      )
        .bind(token)
        .first();
      if (user) return { ...user, via: 'hub_token' };
    }
  }

  // 2. Check HttpOnly session cookie (used by iOS, Mac, Android, PC browsers/PWA)
  const cookies = parseCookies(req);
  const sessToken = cookies[SESSION_COOKIE];
  if (!sessToken) return null;

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.hub_token, u.created_at, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  )
    .bind(sessToken)
    .first();

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    hub_token: row.hub_token,
    created_at: row.created_at,
    via: 'session',
  };
}

// A short PIN needs brakes. Every try is counted before it is looked at, so many at once do not slip through.
// 1. One address: 8 tries, then a quarter of an hour of waiting.
// 2. One account, from devices that were never signed in: 20 tries a day, from all addresses together.
//    A device that was signed in before is not held up by strangers who guess.
const TRIES = 8;
const WAIT_MS = 15 * 60000;
const STRANGER_TRIES = 20;
const DAY_MS = 86400000;
const KNOWN_COOKIE = 'solace_known';

/** Counts one up and says how many there are since the counting began. */
async function countUp(env, key, forMs) {
  await ready(env);
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO site_state (key, value, at) VALUES (?1, '1', ?2) ON CONFLICT(key) DO UPDATE SET
       value = CASE WHEN at < ?3 THEN '1' ELSE CAST(CAST(value AS INTEGER) + 1 AS TEXT) END, at = CASE WHEN at < ?3 THEN ?2 ELSE at END
     RETURNING value`
  )
    .bind(key, now, now - forMs)
    .first();
  return Number(row?.value || 0);
}
const fingerprint = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
async function isKnownDevice(request, env, userId) {
  const token = parseCookies(request)[KNOWN_COOKIE];
  return !!token && (await getState(env, `known:${await fingerprint(token)}`))?.value?.user === userId;
}
async function knownCookie(request, env, userId) {
  if (await isKnownDevice(request, env, userId)) return null;
  const token = randomHex(32);
  await setState(env, `known:${await fingerprint(token)}`, { user: userId });
  return buildSessionCookie(token, request, 400 * 86400).replace(SESSION_COOKIE, KNOWN_COOKIE);
}

// ---------- small things that need remembering ----------

let tablesReady = null;
const SAFE_COPY = 'before_setup'; // the version before that made before_20261225, which stays
const COPIED = ['users', 'user_settings', 'ir_codes', 'sleep_sessions'];
/** New tables are made on first use, because publishing the site does not run database scripts. */
function ready(env) {
  tablesReady ??= (async () => {
    // Before this version touches anything: a copy of everything the version before had. Made once, never written again.
    await env.DB.batch(COPIED.map((t) => env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${SAFE_COPY}_${t} AS SELECT * FROM ${t}`)));
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS site_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL,
          auth TEXT NOT NULL, label TEXT, site TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`
      ),
    ]);
    // Write down every starting value a person has been living with, so a later version can start others differently.
    const key = `settled:${SETTINGS_REV}`;
    if (await env.DB.prepare('SELECT 1 AS one FROM site_state WHERE key = ?').bind(key).first()) return;
    const { results } = await env.DB.prepare('SELECT u.id AS user_id, s.settings_json FROM users u LEFT JOIN user_settings s ON s.user_id = u.id').all();
    for (const row of results || []) {
      const had = parseOr(row.settings_json, {});
      const now = JSON.stringify(complete(had.has ? had : { ...OLD_STARTS, ...had, ...BEFORE_SETUP }));
      if (row.settings_json) await env.DB.prepare('UPDATE user_settings SET settings_json = ? WHERE user_id = ? AND settings_json = ?').bind(now, row.user_id, row.settings_json).run();
      else await env.DB.prepare('INSERT OR IGNORE INTO user_settings (user_id, settings_json) VALUES (?, ?)').bind(row.user_id, now).run();
    }
    await env.DB.prepare('INSERT OR IGNORE INTO site_state (key, value, at) VALUES (?, ?, ?)').bind(key, '{}', Date.now()).run();
  })().catch((e) => {
    tablesReady = null;
    throw e;
  });
  return tablesReady;
}
async function getState(env, key) {
  await ready(env);
  const row = await env.DB.prepare('SELECT value, at FROM site_state WHERE key = ?').bind(key).first();
  return row ? { value: parseOr(row.value, {}), at: Number(row.at) } : null;
}
async function setState(env, key, value) {
  await ready(env);
  await env.DB.prepare('INSERT INTO site_state (key, value, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at')
    .bind(key, JSON.stringify(value), Date.now())
    .run();
}
/** True for the first one who asks, false for everybody after. */
async function firstTime(env, key) {
  await ready(env);
  const res = await env.DB.prepare('INSERT OR IGNORE INTO site_state (key, value, at) VALUES (?, ?, ?)').bind(key, '{}', Date.now()).run();
  return Number(res?.meta?.changes || 0) > 0;
}

// ---------- the popup on his phone ----------

async function pushKeys(env) {
  const have = await getState(env, 'push_keys');
  if (have) return have.value;
  const made = await newKeys();
  await env.DB.prepare('INSERT OR IGNORE INTO site_state (key, value, at) VALUES (?, ?, ?)').bind('push_keys', JSON.stringify(made), Date.now()).run();
  return (await getState(env, 'push_keys')).value;
}

/** `message` is made per phone, because a tap has to open the address that phone uses. */
async function pushToAll(env, userId, message, opts = {}) {
  await ready(env);
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth, site FROM push_subs WHERE user_id = ?').bind(userId).all();
  if (!results?.length) return { phones: 0, sent: 0 };
  const keys = await pushKeys(env);
  const answers = await Promise.all(
    results.map(async (sub) => {
      const how = await send(sub, message(sub.site), keys, { contact: OWNER_SITE, fetcher: env.PUSH_FETCH || fetch, ...opts }).catch(() => 'failed');
      if (how === 'gone') await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(sub.endpoint).run();
      return how;
    })
  );
  return { phones: results.length, sent: answers.filter((a) => a === 'sent').length };
}

const rungHere = new Set();
/** One popup per alarm, however many times it is reported (by the page and by the bedroom PC). */
async function ring(env, userId, alarmId) {
  const id = String(alarmId || '').slice(0, 120);
  const mine = `${userId}:${id}`; // two people may well have the same wake time
  if (!id || rungHere.has(mine)) return { already: true };
  rungHere.add(mine);
  try {
    if (!(await firstTime(env, `alarm:${mine}`))) return { already: true };
    const out = await pushToAll(env, userId, (site) => alarmMessage(site, id), { topic: 'alarm', ttlSec: 1200 });
    await env.DB.prepare("DELETE FROM site_state WHERE (key LIKE 'alarm:%' OR key LIKE 'login:%' OR key LIKE 'guesses:%') AND at < ?").bind(Date.now() - 3 * 86400000).run();
    return out;
  } catch (e) {
    rungHere.delete(mine);
    throw e;
  }
}

// ---------- what the bedroom PC is told ----------

function parseClockMin(hhmm, fallbackMin) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallbackMin;
  return (Number(m[1]) * 60 + Number(m[2])) % 1440;
}

function addDaysToYmd(ymd, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return ymd;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Builds from before Dec 24, 2026 do not know "wake time for one night only",
 * so they get tonight's time in the weekly table.
 */
function settingsForHub(settings, hubBuild) {
  const once = settings.tonightWakeOverride;
  if (!once || hubBuild >= 2026122500) return settings;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: settings.timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const today = `${get('year')}-${get('month')}-${get('day')}`;
  const keyOf = (ymd) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${ymd}T12:00:00Z`).getUTCDay()];
  const nowMin = Number(get('hour')) * 60 + Number(get('minute'));
  const wakeToday = once.forDate === today ? once.wakeTime : settings.weeklySchedule[keyOf(today)].wakeTime;
  const morning = nowMin >= parseClockMin(wakeToday, 380) + 120 ? addDaysToYmd(today, 1) : today;
  if (once.forDate !== morning) return settings;
  const day = keyOf(morning);
  return { ...settings, weeklySchedule: { ...settings.weeklySchedule, [day]: { ...settings.weeklySchedule[day], wakeTime: once.wakeTime } } };
}

// The PC reports every 2 seconds. Writing each one would eat half of the free plan, so only changes are written.
const lastBeat = new Map();
const JITTER = ['schedulerLocalTime', 'hrAgeSec', 'packetSeq', 'movement', 'br', 'nextScheduledSummary'];
async function keepStatus(env, userId, status) {
  const steady = { ...status };
  for (const k of JITTER) delete steady[k];
  const key = JSON.stringify(steady);
  const now = Date.now();
  const last = lastBeat.get(userId);
  if (last && last.key === key && now - last.at < 20000) return;
  await env.DB.prepare(
    `INSERT INTO hub_status (user_id, status_json, last_seen_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET status_json = excluded.status_json, last_seen_at = datetime('now')`
  )
    .bind(userId, JSON.stringify(status))
    .run();
  lastBeat.set(userId, { key, at: now });
}

async function readSettings(env, userId) {
  const row = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?').bind(userId).first();
  return { settings: complete(row?.settings_json), updatedAt: row?.updated_at || null };
}
/** The first account that was made. */
async function ownerId(env) {
  return (await env.DB.prepare('SELECT id FROM users ORDER BY created_at, rowid LIMIT 1').first())?.id || null;
}
const publicUser = async (env, u) => ({ id: u.id, email: u.email, displayName: u.display_name, hubToken: u.hub_token, owner: u.id === (await ownerId(env)) });

// ---------- pages and files ----------

async function pages(request, env, url) {
  const { pathname } = url;
  // Open to all, nothing private in them: browsers fetch the app card and its icon without the sign-in.
  if (pathname.startsWith('/icons/') || pathname === '/manifest.json') return withPrivateHeaders(await env.ASSETS.fetch(request));
  const user = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
  if (!user) {
    if (/\.\w{2,5}$/.test(pathname) && !pathname.endsWith('.html')) return text('Private', 401);
    let kind = 'signin';
    try {
      if (!(await ownerId(env))) kind = 'first';
    } catch {}
    if (kind === 'signin' && pathname === '/join') kind = 'join';
    return new Response(gatePage(kind), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-solace-gate': '1', ...PRIVATE_HEADERS },
    });
  }
  if (pathname === '/signin' || pathname === '/join') return withPrivateHeaders(Response.redirect(new URL('/', url).toString(), 302));
  if (pathname === '/downloads' || pathname === '/downloads/') return withPrivateHeaders(Response.redirect(new URL('/download', url).toString(), 302));
  const res = await env.ASSETS.fetch(request);
  if (/\.(js|css|json|py|txt)$/.test(pathname)) return withPrivateHeaders(res, { 'cache-control': 'private, no-cache' });
  if (/\.\w{2,5}$/.test(pathname) && !pathname.endsWith('.html')) return withPrivateHeaders(res);
  return withPrivateHeaders(res, { 'cache-control': 'private, no-store', 'content-security-policy': PAGE_RULES });
}

async function hubZip(request, env, user, url) {
  const list = [
    ['Install_Windows.bat', true, false], ['Start_Solace_Hub.bat', true, false], ['Start_Solace_Background.vbs', true, false],
    ['Stop_Solace_Hub.vbs', true, false], ['Start_Solace_Hub.command', false, true], ['requirements.txt', false, false],
    ['solace_hub.py', false, true], ['solace_lamps.py', false, false], ['solace_radar.py', false, false], ['README.txt', true, false],
  ];
  const entries = [];
  for (const [file, crlf, executable] of list) {
    const res = await env.ASSETS.fetch(new Request(new URL(`/hub-dist/${file}`, url)));
    if (!res.ok) return json({ error: `Missing file: ${file}` }, 500);
    const body = (await res.text()).replace(/\r\n/g, '\n');
    entries.push({ name: `Solace-Bedroom-Hub/${file}`, data: crlf ? body.replace(/\n/g, '\r\n') : body, executable });
  }
  const config = { port: 8765, cloud_url: url.origin, hub_token: user.hub_token || '' };
  entries.push({ name: 'Solace-Bedroom-Hub/hub_config.json', data: `${JSON.stringify(config, null, 2)}\n`, executable: false });
  return new Response(buildZipArchive(entries), {
    headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="Solace-Bedroom-Hub.zip"', 'cache-control': 'private, no-store', ...PRIVATE_HEADERS },
  });
}

// ---------- the API ----------

async function login(request, env) {
  const body = await readBody(request);
  const name = String(body.username || body.email || '').trim().toLowerCase();
  const pin = String(body.password || body.pin || '').trim();
  if (!name || !pin) return json({ error: 'Please enter both your username and PIN.' }, 400);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  if ((await countUp(env, `login:${ip}`, WAIT_MS)) > TRIES) return json({ error: 'Too many wrong tries. Please wait 15 minutes.' }, 429);
  const user = await env.DB.prepare(
    'SELECT id, email, display_name, password_hash, password_salt, hub_token FROM users WHERE LOWER(email) = ? OR LOWER(display_name) = ?'
  )
    .bind(name, name)
    .first();
  if (user && !(await isKnownDevice(request, env, user.id)) && (await countUp(env, `guesses:${user.id}`, DAY_MS)) > STRANGER_TRIES) {
    return json({ error: 'Too many wrong tries from new devices today. Use a device you were signed in on before, or try again tomorrow.' }, 429);
  }
  const given = await hashPassword(pin, user?.password_salt || '00');
  if (!user || !timingSafeEqual(given, user.password_hash)) return json({ error: 'Incorrect username or PIN.' }, 401);
  const token = randomHex(32);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).bind(token, user.id),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')"),
    env.DB.prepare('DELETE FROM site_state WHERE key IN (?, ?)').bind(`login:${ip}`, `guesses:${user.id}`),
  ]);
  logEvent('auth.login', { userId: user.id });
  const { settings, updatedAt } = await readSettings(env, user.id);
  return withCookies(json({ user: await publicUser(env, user), settings, settingsUpdatedAt: updatedAt }), buildSessionCookie(token, request), await knownCookie(request, env, user.id));
}

// ---------- invites ----------

const INVITE_DAYS = 7;
const inviteKey = async (code) => `invite:${await fingerprint(code)}`;

/** The code is only in the link. What is kept is its fingerprint, so nobody can read an open invite out of the database. */
async function makeInvite(env, origin) {
  const code = randomHex(20);
  await env.DB.prepare("DELETE FROM site_state WHERE key LIKE 'invite:%' AND at < ?").bind(Date.now() - INVITE_DAYS * DAY_MS).run();
  await setState(env, await inviteKey(code), {});
  // After the #, so it never reaches a server log.
  return { link: `${origin}/join#${code}`, days: INVITE_DAYS };
}
async function people(env) {
  const [open, others] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM site_state WHERE key LIKE 'invite:%' AND at >= ?").bind(Date.now() - INVITE_DAYS * DAY_MS).first(),
    env.DB.prepare('SELECT id, display_name, created_at FROM users ORDER BY created_at, rowid').all(),
  ]);
  return { openInvites: Number(open?.n || 0), people: (others.results || []).slice(1).map((u) => ({ name: u.display_name, since: u.created_at })) };
}

const EASY_PIN = /^(.)\1+$|^(0?123456789?0?|0?12345678|1234567|123456|654321|abcdef|password|qwerty)$/i;

async function signup(request, env) {
  const first = !(await ownerId(env));
  const body = await readBody(request);
  let key = null;
  if (!first) {
    const code = String(body.invite || '').trim();
    if (!code) return json({ error: 'This is a private system. Please sign in.' }, 403);
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if ((await countUp(env, `login:${ip}`, WAIT_MS)) > TRIES) return json({ error: 'Too many tries. Please wait 15 minutes.' }, 429);
    key = await inviteKey(code);
    const open = await env.DB.prepare('SELECT 1 AS one FROM site_state WHERE key = ? AND at >= ?').bind(key, Date.now() - INVITE_DAYS * DAY_MS).first();
    if (!open) return json({ error: 'This invite was used already or is too old. Ask for a new one.' }, 403);
  }
  const email = String(body.email || body.username || '').trim().toLowerCase();
  const displayName = String(body.displayName || email.split('@')[0]).trim().slice(0, 60);
  const pin = String(body.password || body.pin || '').trim();
  if (!email || email.length > 160) return json({ error: 'Please choose a username.' }, 400);
  if (pin.length < 6 || pin.length > 128) return json({ error: 'Please choose a PIN with at least 6 characters.' }, 400);
  if (EASY_PIN.test(pin)) return json({ error: 'That PIN is one of the first anybody would try. Please choose another.' }, 400);
  // Signing in goes by either name, so neither may belong to somebody already.
  const taken = await env.DB.prepare('SELECT 1 AS one FROM users WHERE LOWER(email) IN (?1, ?2) OR LOWER(display_name) IN (?1, ?2)').bind(email, displayName.toLowerCase()).first();
  if (taken) return json({ error: 'That name is taken. Please choose another.' }, 409);
  // An invite works once, also when two people open it at the same moment.
  if (key && !Number((await env.DB.prepare('DELETE FROM site_state WHERE key = ?').bind(key).run())?.meta?.changes || 0)) {
    return json({ error: 'This invite was used already. Ask for a new one.' }, 403);
  }
  const user = { id: `usr_${randomHex(12)}`, email, display_name: displayName, hub_token: `solace_hub_${randomHex(20)}` };
  const salt = randomHex(16);
  const token = randomHex(32);
  const settings = complete({ timeZone: String(body.timeZone || '').slice(0, 60) });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, email, display_name, password_hash, password_salt, hub_token) VALUES (?, ?, ?, ?, ?, ?)').bind(
      user.id, email, displayName, await hashPassword(pin, salt), salt, user.hub_token
    ),
    env.DB.prepare('INSERT INTO user_settings (user_id, settings_json) VALUES (?, ?)').bind(user.id, JSON.stringify(settings)),
    env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).bind(token, user.id),
  ]);
  logEvent('auth.signup', { userId: user.id });
  return withCookies(json({ user: await publicUser(env, user), settings }, 201), buildSessionCookie(token, request), await knownCookie(request, env, user.id));
}

const OWN_TABLES = ['sleep_sessions', 'ir_codes', 'hub_commands', 'hub_status', 'push_subs', 'user_settings', 'sessions'];
/** Takes an account and everything in it away for good. Asks for the PIN again. Not for the owner, or nobody could invite. */
async function deleteAccount(request, env, user) {
  if (user.via !== 'session') return json({ error: 'Please sign in.' }, 401);
  if (user.id === (await ownerId(env))) return json({ error: 'The owner account can not be deleted here.' }, 403);
  if ((await countUp(env, `guesses:${user.id}`, DAY_MS)) > STRANGER_TRIES) return json({ error: 'Too many wrong tries. Please try again tomorrow.' }, 429);
  const row = await env.DB.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?').bind(user.id).first();
  const given = await hashPassword(String((await readBody(request)).pin || '').trim(), row.password_salt);
  if (!timingSafeEqual(given, row.password_hash)) return json({ error: 'That is not your PIN.' }, 401);
  await env.DB.batch([
    ...OWN_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id)),
    env.DB.prepare('DELETE FROM site_state WHERE key IN (?, ?)').bind(`guesses:${user.id}`, `watch:${user.id}`),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  logEvent('auth.deleted', {});
  return withCookies(json({ ok: true }), buildSessionCookie('', request, 0));
}

async function heartbeat(request, env, ctx, user) {
  const body = await readBody(request);
  const status = withoutPulse(body.status);
  await keepStatus(env, user.id, status);
  if (status.night?.ringing && status.night.alarmId) {
    ctx?.waitUntil?.(ring(env, user.id, status.night.alarmId).catch((e) => logEvent('push.error', { message: e?.message })));
  }
  // A command waits at most 90 seconds. Later it would be a surprise, not an answer.
  const { results: waiting } = await env.DB.prepare(
    `SELECT id, command_type, payload_json, created_at FROM hub_commands
     WHERE user_id = ? AND status = 'pending' AND created_at > datetime('now', '-90 seconds') ORDER BY created_at ASC, rowid ASC LIMIT 10`
  )
    .bind(user.id)
    .all();
  const commands = [];
  for (const c of waiting || []) {
    // Taken once, so a lost answer never presses a button twice.
    const took = await env.DB.prepare("UPDATE hub_commands SET status = 'dispatched' WHERE id = ? AND status = 'pending'").bind(c.id).run();
    if (Number(took?.meta?.changes || 0) > 0) commands.push({ id: c.id, commandType: c.command_type, payload: parseOr(c.payload_json, {}), createdAt: c.created_at });
  }
  const { settings, updatedAt } = await readSettings(env, user.id);
  // Every 2 seconds only while a phone is looking. Otherwise that alone would use half of the free plan.
  const watched = commands.length > 0 || Date.now() - ((await getState(env, `watch:${user.id}`))?.at || 0) < 90000;
  return json({ ok: true, latestHubBuild: LATEST_HUB_BUILD, nextBeatSec: watched ? 2 : 6, settings: settingsForHub(settings, Number(status.hubBuild || 0)), settingsUpdatedAt: updatedAt, commands });
}

async function hubStatus(env, user) {
  await nowWatching(env, user.id);
  const [row, settingsRow, recent] = await Promise.all([
    env.DB.prepare("SELECT status_json, last_seen_at, (julianday('now') - julianday(last_seen_at)) * 86400 AS age FROM hub_status WHERE user_id = ?").bind(user.id).first(),
    env.DB.prepare('SELECT updated_at FROM user_settings WHERE user_id = ?').bind(user.id).first(),
    env.DB.prepare('SELECT id, command_type, status, result_json, created_at FROM hub_commands WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 10').bind(user.id).all(),
  ]);
  return json({
    online: !!row && Number(row.age) < 45,
    lastSeenAt: row?.last_seen_at || null,
    settingsUpdatedAt: settingsRow?.updated_at || null,
    status: row ? withoutPulse(parseOr(row.status_json, {})) : null,
    recentCommands: (recent.results || []).map((c) => ({ id: c.id, commandType: c.command_type, status: c.status, result: parseOr(c.result_json, null), createdAt: c.created_at })),
  });
}

const watchedAt = new Map();
async function nowWatching(env, userId) {
  if (Date.now() - (watchedAt.get(userId) || 0) < 30000) return;
  watchedAt.set(userId, Date.now());
  await setState(env, `watch:${userId}`, {});
}

// Sliders send many values. Only the newest one still counts.
function sliderFilter(type, payload) {
  if (['volume_set', 'light_hsbk', 'light_set'].includes(type)) return '%';
  if (type === 'pc_night' && payload.op === 'volume') return '%"op":"volume"%';
  return null;
}

async function api(request, env, ctx, url) {
  const { pathname } = url;
  const route = `${request.method} ${pathname}`;

  if (route === 'GET /api/health') {
    let dbReady = false;
    let safeCopy = false;
    try {
      dbReady = !!(await env.DB.prepare('SELECT 1 AS one').first());
      await ready(env);
      safeCopy = true; // made in one go, or not at all
    } catch {}
    return json({ ok: true, release: RELEASE, dbReady, safeCopy, serverTime: new Date().toISOString() });
  }
  if (!env.DB) return json({ error: 'The database is not connected.' }, 503);
  await ready(env);
  if (route === 'POST /api/auth/login') return login(request, env);
  if (route === 'POST /api/auth/signup') return signup(request, env);

  const user = await getAuthenticatedUser(request, env);
  if (route === 'GET /api/auth/me') {
    if (!user) return json({ user: null });
    const { settings, updatedAt } = await readSettings(env, user.id);
    return withCookies(json({ user: await publicUser(env, user), settings, settingsUpdatedAt: updatedAt, seenZone: String(request.cf?.timezone || '').slice(0, 60) }), user.via === 'session' && (await knownCookie(request, env, user.id)));
  }
  if (route === 'POST /api/auth/logout') {
    const token = parseCookies(request)[SESSION_COOKIE];
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return json({ ok: true }, 200, { 'set-cookie': buildSessionCookie('', request, 0) });
  }
  if (!user) return json({ error: 'Please sign in.' }, 401);

  switch (route) {
    case 'GET /api/qr.svg':
      return new Response(generateQrSvg(url.origin), { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'private, no-store', ...PRIVATE_HEADERS } });
    case 'GET /api/download/windows-exe': {
      const res = await fetch(WINDOWS_FILE, { redirect: 'follow', headers: { 'user-agent': 'solace-sleep' } });
      if (!res.ok || !res.body) return json({ error: 'The installer is still being built. Please try again in a minute.' }, 503);
      const headers = { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="SolaceSleepSetup.exe"', 'cache-control': 'private, no-store', ...PRIVATE_HEADERS };
      const length = res.headers.get('content-length');
      if (length) headers['content-length'] = length;
      return new Response(res.body, { headers });
    }
    case 'GET /api/download/hub.zip':
      return hubZip(request, env, user, url);
    case 'POST /api/auth/rotate-hub-token': {
      const next = `solace_hub_${randomHex(20)}`;
      await env.DB.prepare('UPDATE users SET hub_token = ? WHERE id = ?').bind(next, user.id).run();
      return json({ hubToken: next });
    }

    // ----- people: only the owner invites, and sees names, never anything of theirs -----
    case 'GET /api/invites':
    case 'POST /api/invites':
    case 'DELETE /api/invites': {
      if (user.via !== 'session' || user.id !== (await ownerId(env))) return json({ error: 'Only the owner can invite.' }, 403);
      if (request.method === 'DELETE') await env.DB.prepare("DELETE FROM site_state WHERE key LIKE 'invite:%'").run();
      return json({ ...(request.method === 'POST' ? await makeInvite(env, url.origin) : {}), ...(await people(env)) });
    }
    case 'DELETE /api/account':
      return deleteAccount(request, env, user);

    // ----- settings: only what changed is sent, and only that is touched -----
    case 'GET /api/settings':
      return json(await readSettings(env, user.id));
    case 'PUT /api/settings': {
      const body = await readBody(request);
      const now = await env.DB.prepare('SELECT settings_json FROM user_settings WHERE user_id = ?').bind(user.id).first();
      const settings = withChange(now?.settings_json, body.change || body.settings || body);
      const out = JSON.stringify(settings);
      if (out.length > 48000) throw new TooBig();
      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`
      )
        .bind(user.id, out, updatedAt)
        .run();
      return json({ settings, updatedAt });
    }

    // ----- learned remote buttons -----
    case 'GET /api/ir-codes': {
      const { results } = await env.DB.prepare('SELECT slot_key, label, device_group, code_b64, learned_at FROM ir_codes WHERE user_id = ? ORDER BY device_group, slot_key').bind(user.id).all();
      return json({ codes: results || [] });
    }
    case 'POST /api/ir-codes': {
      const b = await readBody(request);
      const slotKey = String(b.slotKey || '').trim().slice(0, 64);
      const label = String(b.label || slotKey).trim().slice(0, 80);
      const deviceGroup = String(b.deviceGroup || 'other').trim().slice(0, 40);
      const code = String(b.codeB64 || '').trim();
      if (!slotKey || !code || code.length > 4096) return json({ error: 'Missing button or code.' }, 400);
      await env.DB.prepare(
        `INSERT INTO ir_codes (id, user_id, slot_key, label, device_group, code_b64, learned_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id, slot_key) DO UPDATE SET label = excluded.label, device_group = excluded.device_group, code_b64 = excluded.code_b64, learned_at = datetime('now')`
      )
        .bind(`ir_${randomHex(10)}`, user.id, slotKey, label, deviceGroup, code)
        .run();
      return json({ ok: true, slotKey, label, deviceGroup });
    }

    // ----- nights -----
    case 'GET /api/sessions': {
      const limit = Math.max(1, Math.min(800, Number(url.searchParams.get('limit')) || 200));
      const { results } = await env.DB.prepare('SELECT id, started_at, ended_at, summary_json FROM sleep_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT ?').bind(user.id, limit).all();
      return json({
        sessions: (results || []).map((r) => ({ id: r.id, startedAt: r.started_at, endedAt: r.ended_at, summary: withoutPulse(parseOr(r.summary_json, {})) })),
      });
    }
    case 'POST /api/sessions': {
      const b = await readBody(request, 400000);
      const id = String(b.id || `slp_${randomHex(10)}`).slice(0, 80);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO sleep_sessions (id, user_id, started_at, ended_at, summary_json, timeline_json) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET ended_at = excluded.ended_at, summary_json = excluded.summary_json,
           timeline_json = CASE WHEN excluded.timeline_json = '[]' THEN sleep_sessions.timeline_json ELSE excluded.timeline_json END
         WHERE sleep_sessions.user_id = excluded.user_id`
      )
        .bind(id, user.id, String(b.startedAt || now), String(b.endedAt || now), JSON.stringify(withoutPulse(b.summary)), JSON.stringify(timelineWithoutPulse(b.timeline)))
        .run();
      return json({ ok: true, id }, 201);
    }

    // ----- popups -----
    case 'GET /api/push':
      await ready(env);
      return json({
        publicKey: (await pushKeys(env)).publicKey,
        phones: (await env.DB.prepare('SELECT endpoint, label, created_at FROM push_subs WHERE user_id = ?').bind(user.id).all()).results || [],
      });
    case 'POST /api/push': {
      const b = await readBody(request);
      const { endpoint, keys } = b.subscription || {};
      if (!isPushAddress(endpoint) || !keys?.p256dh || !keys?.auth) return json({ error: 'This browser can not get popups.' }, 400);
      await ready(env);
      await env.DB.prepare(
        `INSERT INTO push_subs (endpoint, user_id, p256dh, auth, label, site) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, site = excluded.site`
      )
        .bind(endpoint, user.id, String(keys.p256dh), String(keys.auth), String(b.label || '').slice(0, 40), url.origin)
        .run();
      return json({ ok: true }, 201);
    }
    case 'DELETE /api/push': {
      const b = await readBody(request);
      await ready(env);
      await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(String(b.endpoint || ''), user.id).run();
      return json({ ok: true });
    }
    case 'POST /api/push/test':
      return json(
        await pushToAll(env, user.id, (site) => ({
          web_push: 8030,
          notification: { title: 'Solace', body: 'This is how the wake sound popup looks. Tapping it stops only the sound.', navigate: `${site}/`, tag: 'test', silent: false },
        }))
      );
    case 'POST /api/alarm': {
      const b = await readBody(request);
      return json({ ok: true, ...(await ring(env, user.id, b.id)) });
    }

    // ----- the bedroom PC -----
    case 'GET /api/hub/status':
      return hubStatus(env, user);
    case 'POST /api/hub/heartbeat':
      return heartbeat(request, env, ctx, user);
    case 'POST /api/hub/command': {
      const b = await readBody(request);
      const type = String(b.commandType || '').trim().slice(0, 64);
      if (!type) return json({ error: 'Missing command.' }, 400);
      const payload = b.payload || {};
      await nowWatching(env, user.id);
      const like = sliderFilter(type, payload);
      if (like) {
        await env.DB.prepare("UPDATE hub_commands SET status = 'superseded' WHERE user_id = ? AND command_type = ? AND status = 'pending' AND payload_json LIKE ?").bind(user.id, type, like).run();
      }
      const id = `cmd_${randomHex(10)}`;
      await env.DB.prepare('INSERT INTO hub_commands (id, user_id, command_type, payload_json) VALUES (?, ?, ?, ?)').bind(id, user.id, type, JSON.stringify(payload)).run();
      ctx?.waitUntil?.(env.DB.prepare("DELETE FROM hub_commands WHERE created_at < datetime('now', '-2 days')").run().catch(() => {}));
      return json({ ok: true, id, status: 'pending' }, 201);
    }
    default:
  }

  const one = pathname.match(/^\/api\/(sessions|ir-codes|hub\/command)\/([^/]+)(\/complete)?$/);
  if (one) {
    const id = decodeURIComponent(one[2]);
    if (one[1] === 'sessions' && request.method === 'GET') {
      const r = await env.DB.prepare('SELECT id, started_at, ended_at, summary_json, timeline_json FROM sleep_sessions WHERE user_id = ? AND id = ?').bind(user.id, id).first();
      if (!r) return json({ error: 'Not found.' }, 404);
      return json({ id: r.id, startedAt: r.started_at, endedAt: r.ended_at, summary: withoutPulse(parseOr(r.summary_json, {})), timeline: timelineWithoutPulse(parseOr(r.timeline_json, [])) });
    }
    if (one[1] === 'sessions' && request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM sleep_sessions WHERE user_id = ? AND id = ?').bind(user.id, id).run();
      return json({ ok: true });
    }
    if (one[1] === 'ir-codes' && request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM ir_codes WHERE user_id = ? AND slot_key = ?').bind(user.id, id).run();
      return json({ ok: true });
    }
    if (one[1] === 'hub/command' && one[3] && request.method === 'POST') {
      const b = await readBody(request);
      const status = b.ok === false ? 'failed' : 'completed';
      await env.DB.prepare("UPDATE hub_commands SET status = ?, result_json = ?, completed_at = datetime('now') WHERE id = ? AND user_id = ?")
        .bind(status, JSON.stringify(b.result || { ok: b.ok !== false }).slice(0, 20000), id, user.id)
        .run();
      return json({ ok: true });
    }
  }
  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/robots.txt') return text('User-agent: *\nDisallow: /\n', 200, { 'cache-control': 'public, max-age=86400' });
    try {
      return url.pathname.startsWith('/api/') ? await api(request, env, ctx, url) : await pages(request, env, url);
    } catch (e) {
      if (e instanceof TooBig) return json({ error: 'That is too much at once.' }, 413);
      logEvent('error', { path: url.pathname, message: e?.message || String(e) });
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },
};
