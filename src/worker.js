/**
 * Solace Sleep — Cloudflare Worker API + Account & Bedroom Hub Sync
 *
 * Runs completely on Cloudflare Workers + D1 + Static Assets.
 * - Multi-device account control (iOS, Mac, Android, Windows PC)
 * - Synced sleep settings, audio preferences, sunrise/sunset curves,
 *   pre-wake heat lead timing (fireplace + wall AC heat), and bed cooling pad schedules
 * - Secure bridge between the Surface Pro / Mac Bedroom Hub and all client devices
 */

export const DEFAULT_SETTINGS = {
  // Schedule & Wake Window
  bedtime: '22:30',
  wakeWindowStart: '06:15',
  wakeWindowEnd: '06:45',
  smartLightSleepWake: true,

  // Falling Asleep Audio (Stage 1 — auto-fades OFF when asleep)
  audioOutputDevice: 'bose_speaker', // 'bose_speaker' | 'headphones'
  onsetSoundMode: 'studio_hypnotic_master', // 'studio_hypnotic_master' | 'hypnotic_drift' | 'breathing_ocean' | 'stereo_sleep_tones' | 'pink_masking' | 'brown_masking' | 'custom_track' | 'off'
  onsetVolumePct: 40,
  onsetBreathInSec: 4.0,
  onsetBreathOutSec: 6.0,
  onsetAdaptivePace: true,
  onsetFadeOutSec: 45,
  onsetFallbackTimerMin: 35,

  // Deep Sleep Pink Noise Bursts (Stage 3 — Ngo et al. 2013 Neuron / 2015 J Neurosci PMC4412888)
  deepPinkEnabled: true,
  burstMode: 'fixed', // 'fixed' | 'breath'
  fixedRateHz: 0.93,
  burstVolumePct: 18,
  burstDurationMs: 50,
  keepAliveLevel: 6,
  btLatencyMs: 200,
  stableMinutesRequired: 8,
  activeWindowHours: 3.5,
  maxBreathRate: 15.5,
  hrJumpStopBpm: 8,
  movementCutoffPct: 18,
  cooldownSec: 25,

  // LIFX Bedroom Lighting (Zero-Blue Sunset & Dynamic Sunrise)
  lightEnabled: true,
  sunsetDurationMin: 25,
  sunsetStartWarmthK: 2600,
  sunsetEndZeroBlueRed: true,
  sunsetAutoOffOnSleep: true,
  sunriseEnabled: true,
  sunriseDurationMin: 30,
  sunriseStartPct: 1,
  sunriseMaxPct: 85,
  sunriseEndWarmthK: 6000,

  // Pre-Wake Room Heating (Fireplace + Wall AC Heat Boost!)
  heatEnabled: true,
  heatLeadTimeMin: 30,
  heatSource: 'fireplace_only', // 'fireplace_only' | 'ac_heat_only' | 'both_boost'
  heatAutoOffAfterWakeMin: 30,
  heatAcBoostShutoffMin: 15,

  // Wall-Mounted AC Nighttime Cooling / Winter Cracked-Window Heat Hold
  acEnabled: true,
  acSeasonMode: 'winter_heat_hold', // 'summer_cool' | 'winter_heat_hold'
  acCoolOnSleep: true,
  acDisplayLightOff: true,
  acColdGuardEnabled: true,
  acColdGuardAction: 'step_up', // 'step_up' | 'turn_off'
  acColdGuardAfterHours: 4.5,
  acColdGuardOnRestless: true,

  // Future Water-Cooled Bed Pad (HydroSnooze or any IR water mattress cooler)
  bedPadEnabled: false,
  bedPadModel: 'HydroSnooze (Closed-Loop Water Pad)',
  bedPadPreCoolEnabled: true,
  bedPadPreCoolBeforeMin: 20,
  bedPadDeepLevel: 'medium',
  bedPadAutoOffBeforeWakeMin: 45,

  // Cat Heated Bed (TP-Link Kasa Wi-Fi Smart Plug in Cat's Room)
  catPadEnabled: true,
  catPadAutoOnAtBedtime: true,
  catPadAutoOffAtWake: true,
  catPadPlugIp: '',

  // Downstairs Morning Coffee Pre-Heat (2nd BestCon Wireless Puck Downstairs)
  downstairsHeatEnabled: true,
  downstairsHeatLeadTimeMin: 30,
  downstairsHeatAutoOffAfterWakeMin: 60,

  // Bedtime Roku TV (No-Blue Picture Mode, Auto-Off on Sleep & Morning Restore)
  rokuTvEnabled: true,
  rokuTvIp: '',
  rokuTvNightModeAtBedtime: true,
  rokuTvAutoOffOnSleep: true,
  rokuTvMorningRestore: true,
  rokuTvOnlyRestoreIfUsed: true,
  rokuTvNightMacro: 'Info,Down,Select,Down,Right,Back',
  rokuTvNormalMacro: 'Info,Down,Select,Down,Left,Back',
  rokuTvStepDelayMs: 600,

  // Morning Up-and-Moving Pandora Auto-Play & Mobile Cloud Remote (Bluetooth Bose Speaker)
  pandoraEnabled: true,
  pandoraStationUrl: '',
  pandoraTriggerOnMoving: true,
  pandoraTriggerOnBandOff: true,
  pcSpeakerVolumePct: 55,

  // Master Daily All-Off Shutoff (24/7 PC Central Hub Clock Scheduler — default 7:20 AM!)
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

  // Individual 24/7 Device Schedules (PC Hub executes by local clock)
  deviceSchedules: {
    light: { enabled: false, onTime: '22:30', offTime: '07:20', days: 'all' },
    heat: { enabled: false, onTime: '05:45', offTime: '07:20', days: 'all' },
    ac: { enabled: false, onTime: '23:00', offTime: '07:20', days: 'all' },
    downstairs: { enabled: true, onTime: '05:45', offTime: '07:20', days: 'all' },
    catPad: { enabled: true, onTime: '22:30', offTime: '07:20', days: 'all' },
    bedPad: { enabled: false, onTime: '22:10', offTime: '07:20', days: 'all' },
    tv: { enabled: false, onTime: '22:30', offTime: '07:20', days: 'all' },
    pandora: { enabled: false, onTime: '06:45', offTime: '07:20', days: 'all' },
  },

  // Wake Chime Backup
  wakeChimeEnabled: true,
  wakeChimeVolumePct: 32,

  // Local Bedroom Hub connection (for instant direct LAN access when home)
  localHubUrl: 'http://localhost:8765',
};

const SESSION_COOKIE = 'solace_session';
const SESSION_DAYS = 30;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function logEvent(event, detail = {}) {
  console.log(JSON.stringify({ service: 'solace-sleep', event, ts: new Date().toISOString(), ...detail }));
}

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

function mergeSettings(rawJson) {
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson || {};
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    merged.masterAllOffTargets = {
      ...DEFAULT_SETTINGS.masterAllOffTargets,
      ...(parsed.masterAllOffTargets || {}),
    };
    const sched = {};
    for (const [k, def] of Object.entries(DEFAULT_SETTINGS.deviceSchedules)) {
      sched[k] = { ...def, ...((parsed.deviceSchedules && parsed.deviceSchedules[k]) || {}) };
    }
    merged.deviceSchedules = sched;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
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

async function readJsonBody(req) {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(entries) {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : enc.encode(String(entry.data));
    const crc = crc32Bytes(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, (unixMode << 16) >>> 0, true);
    cv.setUint32(42, localOffset, true);
    ch.set(nameBytes, 46);

    localChunks.push(lh, data);
    centralChunks.push(ch);
    localOffset += lh.length + data.length;
  }

  let centralSize = 0;
  for (const c of centralChunks) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, localOffset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(localOffset + centralSize + 22);
  let pos = 0;
  for (const chunk of localChunks) { out.set(chunk, pos); pos += chunk.length; }
  for (const chunk of centralChunks) { out.set(chunk, pos); pos += chunk.length; }
  out.set(eocd, pos);
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    // Non-API requests go straight to static PWA assets
    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      // Health check
      if (pathname === '/api/health' && request.method === 'GET') {
        let dbReady = false;
        if (env.DB) {
          try {
            await env.DB.prepare('SELECT 1').first();
            dbReady = true;
          } catch {
            dbReady = false;
          }
        }
        return json({ ok: true, app: 'Solace Sleep', dbReady, serverTime: new Date().toISOString() });
      }

      // One-Click Pre-Paired Bedroom Hub Download (Windows Surface Pro & Mac)
      if (pathname === '/api/download/hub.zip' && request.method === 'GET') {
        const authedUser = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
        const distFiles = [
          { file: 'Install_Windows.bat', crlf: true, executable: false },
          { file: 'Start_Solace_Hub.bat', crlf: true, executable: false },
          { file: 'Start_Solace_Hub.command', crlf: false, executable: true },
          { file: 'requirements.txt', crlf: false, executable: false },
          { file: 'solace_hub.py', crlf: false, executable: true },
          { file: 'README.txt', crlf: true, executable: false },
        ];

        const zipEntries = [];
        for (const item of distFiles) {
          const assetUrl = new URL(`/hub-dist/${item.file}`, request.url);
          const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
          if (!assetRes.ok) {
            return json({ error: `Missing hub bundle file: ${item.file}` }, 500);
          }
          let txt = await assetRes.text();
          txt = txt.replace(/\r\n/g, '\n');
          if (item.crlf) txt = txt.replace(/\n/g, '\r\n');
          zipEntries.push({
            name: `Solace-Bedroom-Hub/${item.file}`,
            data: txt,
            executable: item.executable,
          });
        }

        const hubCfg = {
          port: 8765,
          cloud_url: url.origin,
          hub_token: authedUser?.hub_token || '',
        };
        zipEntries.push({
          name: 'Solace-Bedroom-Hub/hub_config.json',
          data: JSON.stringify(hubCfg, null, 2) + '\n',
          executable: false,
        });

        const zipBytes = buildZipArchive(zipEntries);
        return new Response(zipBytes, {
          status: 200,
          headers: {
            'content-type': 'application/zip',
            'content-disposition': 'attachment; filename="Solace-Bedroom-Hub.zip"',
            'cache-control': 'no-store',
          },
        });
      }

      if (!env.DB) {
        return json({ error: 'Cloud account database is not connected yet.' }, 503);
      }

      // ---- AUTH ENDPOINTS ----
      if (pathname === '/api/auth/me' && request.method === 'GET') {
        const user = await getAuthenticatedUser(request, env);
        if (!user) return json({ user: null });
        const settingsRow = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        return json({
          user: {
            id: user.id,
            email: user.email,
            displayName: user.display_name,
            hubToken: user.hub_token,
          },
          settings: mergeSettings(settingsRow?.settings_json),
          settingsUpdatedAt: settingsRow?.updated_at || null,
        });
      }

      if (pathname === '/api/auth/signup' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const email = String(body?.email || '').trim().toLowerCase();
        const password = String(body?.password || '');
        const displayName = String(body?.displayName || email.split('@')[0] || 'Sleeper').trim().slice(0, 60);

        if (!email || !email.includes('@') || email.length > 160) {
          return json({ error: 'Please enter a valid email address.' }, 400);
        }
        if (password.length < 6 || password.length > 128) {
          return json({ error: 'Please choose a password with at least 6 characters.' }, 400);
        }

        const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
        if (existing) {
          return json({ error: 'An account with that email already exists. Try signing in instead.' }, 409);
        }

        const userId = 'usr_' + randomHex(12);
        const salt = randomHex(16);
        const pwHash = await hashPassword(password, salt);
        const hubToken = 'solace_hub_' + randomHex(20);
        const sessToken = randomHex(32);

        await env.DB.batch([
          env.DB.prepare(
            'INSERT INTO users (id, email, display_name, password_hash, password_salt, hub_token) VALUES (?, ?, ?, ?, ?, ?)'
          ).bind(userId, email, displayName, pwHash, salt, hubToken),
          env.DB.prepare('INSERT INTO user_settings (user_id, settings_json) VALUES (?, ?)').bind(
            userId,
            JSON.stringify(DEFAULT_SETTINGS)
          ),
          env.DB.prepare(
            `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`
          ).bind(sessToken, userId),
        ]);

        logEvent('auth.signup', { userId });
        return json(
          {
            user: { id: userId, email, displayName, hubToken },
            settings: DEFAULT_SETTINGS,
          },
          201,
          { 'set-cookie': buildSessionCookie(sessToken, request) }
        );
      }

      if (pathname === '/api/auth/login' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const email = String(body?.email || '').trim().toLowerCase();
        const password = String(body?.password || '');

        if (!email || !password) {
          return json({ error: 'Please enter both your email and password.' }, 400);
        }

        const user = await env.DB.prepare(
          'SELECT id, email, display_name, password_hash, password_salt, hub_token FROM users WHERE email = ?'
        )
          .bind(email)
          .first();

        if (!user) {
          return json({ error: 'Incorrect email or password.' }, 401);
        }

        const candidateHash = await hashPassword(password, user.password_salt);
        if (!timingSafeEqual(candidateHash, user.password_hash)) {
          return json({ error: 'Incorrect email or password.' }, 401);
        }

        const sessToken = randomHex(32);
        await env.DB.prepare(
          `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`
        )
          .bind(sessToken, user.id)
          .run();

        const settingsRow = await env.DB.prepare('SELECT settings_json FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();

        logEvent('auth.login', { userId: user.id });
        return json(
          {
            user: {
              id: user.id,
              email: user.email,
              displayName: user.display_name,
              hubToken: user.hub_token,
            },
            settings: mergeSettings(settingsRow?.settings_json),
          },
          200,
          { 'set-cookie': buildSessionCookie(sessToken, request) }
        );
      }

      if (pathname === '/api/auth/logout' && request.method === 'POST') {
        const cookies = parseCookies(request);
        if (cookies[SESSION_COOKIE]) {
          await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(cookies[SESSION_COOKIE]).run();
        }
        return json({ ok: true }, 200, { 'set-cookie': buildSessionCookie('', request, 0) });
      }

      // ---- AUTHENTICATED ROUTES ----
      const user = await getAuthenticatedUser(request, env);
      if (!user) {
        return json({ error: 'Please sign in to access your synced sleep profile.' }, 401);
      }

      if (pathname === '/api/auth/rotate-hub-token' && request.method === 'POST') {
        const nextToken = 'solace_hub_' + randomHex(20);
        await env.DB.prepare('UPDATE users SET hub_token = ? WHERE id = ?').bind(nextToken, user.id).run();
        logEvent('auth.rotate_hub_token', { userId: user.id });
        return json({ hubToken: nextToken });
      }

      // ---- SETTINGS SYNC ----
      if (pathname === '/api/settings' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        return json({ settings: mergeSettings(row?.settings_json), updatedAt: row?.updated_at || null });
      }

      if (pathname === '/api/settings' && request.method === 'PUT') {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object') {
          return json({ error: 'Invalid settings payload.' }, 400);
        }
        const existing = await env.DB.prepare('SELECT settings_json FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        const merged = { ...mergeSettings(existing?.settings_json), ...(body.settings || body) };
        const serialized = JSON.stringify(merged);
        if (serialized.length > 32000) {
          return json({ error: 'Settings payload is too large.' }, 413);
        }
        await env.DB.prepare(
          `INSERT INTO user_settings (user_id, settings_json, updated_at)
           VALUES (?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = datetime('now')`
        )
          .bind(user.id, serialized)
          .run();
        return json({ settings: merged, updatedAt: new Date().toISOString() });
      }

      // ---- LEARNED REMOTE BUTTONS (Wall AC, Fireplace, Bed Cooler Pad) ----
      if (pathname === '/api/ir-codes' && request.method === 'GET') {
        const { results } = await env.DB.prepare(
          'SELECT slot_key, label, device_group, code_b64, learned_at FROM ir_codes WHERE user_id = ? ORDER BY device_group, slot_key'
        )
          .bind(user.id)
          .all();
        return json({ codes: results || [] });
      }

      if (pathname === '/api/ir-codes' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const slotKey = String(body?.slotKey || '').trim().slice(0, 64);
        const label = String(body?.label || slotKey).trim().slice(0, 80);
        const deviceGroup = String(body?.deviceGroup || 'other').trim().slice(0, 40);
        const codeB64 = String(body?.codeB64 || '').trim();
        if (!slotKey || !codeB64 || codeB64.length > 4096) {
          return json({ error: 'Missing remote slot or captured code.' }, 400);
        }
        const id = 'ir_' + randomHex(10);
        await env.DB.prepare(
          `INSERT INTO ir_codes (id, user_id, slot_key, label, device_group, code_b64, learned_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(user_id, slot_key) DO UPDATE SET
             label = excluded.label,
             device_group = excluded.device_group,
             code_b64 = excluded.code_b64,
             learned_at = datetime('now')`
        )
          .bind(id, user.id, slotKey, label, deviceGroup, codeB64)
          .run();
        return json({ ok: true, slotKey, label, deviceGroup });
      }

      if (pathname.startsWith('/api/ir-codes/') && request.method === 'DELETE') {
        const slotKey = decodeURIComponent(pathname.slice('/api/ir-codes/'.length));
        await env.DB.prepare('DELETE FROM ir_codes WHERE user_id = ? AND slot_key = ?').bind(user.id, slotKey).run();
        return json({ ok: true });
      }

      // ---- SLEEP SESSIONS & MORNING REPORTS ----
      if (pathname === '/api/sessions' && request.method === 'GET') {
        const { results } = await env.DB.prepare(
          'SELECT id, started_at, ended_at, summary_json, timeline_json, created_at FROM sleep_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 30'
        )
          .bind(user.id)
          .all();
        const sessions = (results || []).map((r) => ({
          id: r.id,
          startedAt: r.started_at,
          endedAt: r.ended_at,
          summary: JSON.parse(r.summary_json || '{}'),
          timeline: JSON.parse(r.timeline_json || '[]'),
          createdAt: r.created_at,
        }));
        return json({ sessions });
      }

      if (pathname === '/api/sessions' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const id = String(body?.id || 'slp_' + randomHex(10)).slice(0, 64);
        const startedAt = String(body?.startedAt || new Date().toISOString());
        const endedAt = body?.endedAt ? String(body.endedAt) : new Date().toISOString();
        const summaryJson = JSON.stringify(body?.summary || {});
        const timelineJson = JSON.stringify((body?.timeline || []).slice(-600));
        await env.DB.prepare(
          `INSERT INTO sleep_sessions (id, user_id, started_at, ended_at, summary_json, timeline_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             ended_at = excluded.ended_at,
             summary_json = excluded.summary_json,
             timeline_json = excluded.timeline_json`
        )
          .bind(id, user.id, startedAt, endedAt, summaryJson, timelineJson)
          .run();
        return json({ ok: true, id }, 201);
      }

      if (pathname.startsWith('/api/sessions/') && request.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
        await env.DB.prepare('DELETE FROM sleep_sessions WHERE user_id = ? AND id = ?').bind(user.id, id).run();
        return json({ ok: true });
      }

      // ---- BEDROOM HUB TELEMETRY & REMOTE COMMAND QUEUE ----
      if (pathname === '/api/hub/status' && request.method === 'GET') {
        const statusRow = await env.DB.prepare('SELECT status_json, last_seen_at FROM hub_status WHERE user_id = ?')
          .bind(user.id)
          .first();
        const settingsRow = await env.DB.prepare('SELECT updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        const { results: recentCmds } = await env.DB.prepare(
          'SELECT id, command_type, status, result_json, created_at, completed_at FROM hub_commands WHERE user_id = ? ORDER BY created_at DESC LIMIT 10'
        )
          .bind(user.id)
          .all();

        let online = false;
        let status = null;
        if (statusRow) {
          status = JSON.parse(statusRow.status_json || '{}');
          const lastMs = Date.parse(statusRow.last_seen_at + 'Z');
          online = !Number.isNaN(lastMs) && Date.now() - lastMs < 45000;
        }
        return json({
          online,
          lastSeenAt: statusRow?.last_seen_at || null,
          settingsUpdatedAt: settingsRow?.updated_at || null,
          status,
          recentCommands: (recentCmds || []).map((c) => ({
            id: c.id,
            commandType: c.command_type,
            status: c.status,
            result: c.result_json ? JSON.parse(c.result_json) : null,
            createdAt: c.created_at,
            completedAt: c.completed_at,
          })),
        });
      }

      if (pathname === '/api/hub/heartbeat' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const statusJson = JSON.stringify(body?.status || {});
        await env.DB.prepare(
          `INSERT INTO hub_status (user_id, status_json, last_seen_at)
           VALUES (?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET status_json = excluded.status_json, last_seen_at = datetime('now')`
        )
          .bind(user.id, statusJson)
          .run();

        // Fetch pending remote commands queued from iPhone / Mac / Android / PC
        const { results: pending } = await env.DB.prepare(
          `SELECT id, command_type, payload_json, created_at
           FROM hub_commands
           WHERE user_id = ? AND status = 'pending' AND created_at > datetime('now', '-10 minutes')
           ORDER BY created_at ASC LIMIT 10`
        )
          .bind(user.id)
          .all();

        const settingsRow = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();

        return json({
          ok: true,
          settings: mergeSettings(settingsRow?.settings_json),
          settingsUpdatedAt: settingsRow?.updated_at || null,
          commands: (pending || []).map((c) => ({
            id: c.id,
            commandType: c.command_type,
            payload: JSON.parse(c.payload_json || '{}'),
            createdAt: c.created_at,
          })),
        });
      }

      if (pathname === '/api/hub/command' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const commandType = String(body?.commandType || '').trim().slice(0, 64);
        if (!commandType) return json({ error: 'Missing command type.' }, 400);
        const id = 'cmd_' + randomHex(10);
        const payloadJson = JSON.stringify(body?.payload || {});
        await env.DB.prepare(
          'INSERT INTO hub_commands (id, user_id, command_type, payload_json) VALUES (?, ?, ?, ?)'
        )
          .bind(id, user.id, commandType, payloadJson)
          .run();
        return json({ ok: true, id, status: 'pending' }, 201);
      }

      if (pathname.startsWith('/api/hub/command/') && pathname.endsWith('/complete') && request.method === 'POST') {
        const id = decodeURIComponent(
          pathname.slice('/api/hub/command/'.length, pathname.length - '/complete'.length)
        );
        const body = await readJsonBody(request);
        const status = body?.ok === false ? 'failed' : 'completed';
        const resultJson = JSON.stringify(body?.result || { ok: status === 'completed' });
        await env.DB.prepare(
          `UPDATE hub_commands SET status = ?, result_json = ?, completed_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        )
          .bind(status, resultJson, id, user.id)
          .run();
        return json({ ok: true });
      }

      return json({ error: 'Endpoint not found.' }, 404);
    } catch (err) {
      logEvent('api.error', { pathname, message: err?.message || String(err) });
      return json({ error: 'Something went wrong on the server. Please try again.' }, 500);
    }
  },
};
