/**
 * Solace Sleep — Cloudflare Worker API + Account & Bedroom Hub Sync
 *
 * Runs completely on Cloudflare Workers + D1 + Static Assets.
 * - Multi-device account control (iOS, Mac, Android, Windows PC)
 * - Synced sleep settings, audio preferences, sunrise/sunset curves,
 *   pre-wake heat lead timing (fireplace + wall AC heat), and bed cooling pad schedules
 * - Secure bridge between the Surface Pro / Mac Bedroom Hub and all client devices
 */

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
  // Schedule & Wake Window
  bedtime: '22:30',
  wakeWindowStart: '06:20',
  wakeWindowEnd: '06:35',
  weekendSleepInEnabled: true,
  weekendWakeStart: '09:30',
  weekendExtraHours: 3.1667,
  tonightWakeOverride: null,
  weeklySchedule: { ...DEFAULT_WEEKLY_SCHEDULE },
  timeZone: 'America/Denver',
  smartLightSleepWake: true,
  autoDailySunAndHeat: false,

  // Falling Asleep Audio
  audioOutputDevice: 'bose_speaker', // 'bose_speaker' | 'headphones'
  onsetSoundMode: 'studio_hypnotic_master',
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

  // Deep Sleep Pink Noise Bursts (Stage 3 - Ngo et al. 2013 Neuron / 2015 J Neurosci PMC4412888)
  deepPinkEnabled: false,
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
  calmRescueEnabled: true,
  calmRescueSpikeThreshold: 14,
  calmRescueVolumePct: 24,

  // LIFX Bedroom Lighting (8:00 PM Mid-Dim Natural Sunset -> Lowest 1% ~630nm Red @ 10:30 PM -> Off on Sleep; Ultra-Slow 100% Dawn BY Wake Time)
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
  sunriseEndWarmthK: 5000,
  liveLightBriPct: 85,
  liveLightWarmthPct: 85,
  liveLightHue: 28,
  liveLightSatPct: 0,
  liveLightKelvin: 5000,
  liveLightColorMode: 'white',
  liveLightTarget: 'both',
  cornerLampSync: true,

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
  bedPadDeepLevel: 'high',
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

  // Bedtime Roku TV (No-Blue Picture Mode, Auto-Off on Sleep & Morning Restore)
  rokuTvEnabled: true,
  rokuTvIp: '',
  rokuTvNightModeAtBedtime: false,
  rokuTvAutoOffOnSleep: true,
  rokuTvMorningRestore: false,
  rokuTvOnlyRestoreIfUsed: true,
  rokuTvNightMacro: 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Down,Select,Wait1,Down,Select,Wait1,Down,Select,Wait1,Back,Wait1,Down,Select,Wait1,Down,Select,Wait1,Info',
  rokuTvNormalMacro: 'Info,Wait1,Down,Select,Wait1,Select,Wait1,Down,Down,Down,Down,Select,Wait1,Info',
  rokuTvStepDelayMs: 650,

  // Morning Up-and-Moving Pandora Auto-Play & Mobile Cloud Remote (5-Min Post-Wake Delay on Bose Speaker!)
  pandoraEnabled: true,
  pandoraStationUrl: '',
  pandoraTriggerOnMoving: true,
  pandoraTriggerOnBandOff: true,
  pandoraDelayAfterWakeMin: 5,
  pcSpeakerVolumePct: 55,

  // Smart Self-Learning Adaptive Sleep Optimizer (Zero Heart-Rate Storage — Outcome Learning Only!)
  autoAdaptEnabled: true,
  adaptiveLearner: {
    nightsAnalyzed: 0,
    soundScores: {},
    hzScores: {},
    historyNotes: [],
    lastUndoSnapshot: null,
  },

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

  // Wake Chime Backup (+20% boosted McFarlane 105 BPM ~500 Hz, 108s anti-inertia melody)
  wakeChimeEnabled: true,
  wakeChimeVolumePct: 55,
  wakeSoundLeadMin: 2,
  dawnChorusEnabled: true,
  dawnChorusMaxVolPct: 68,
  morningVolumeBoostPct: 20,

  // VIP Cat Spa Sanctuary (Dedicated Cat Room Climate Puck, Heated Bed, Cat Music & Decoy Treat Schedule)
  catMusicMode: 'purr_nursing_harp',
  catMusicVolumePct: 28,
  catMusicAutoBedtime: true,
  catPuckIp: '',
  catClimateTarget: 'cozy_73',
  catDecoySnackEnabled: true,
  catDecoySnackTime: '03:00',
  catBreakfastTime: '09:20',
  catTreatsLogged: 0,

  // Local Bedroom Hub connection (for instant direct LAN access when home)
  localHubUrl: 'http://localhost:8765',
};

const SESSION_COOKIE = 'solace_session';
const SESSION_DAYS = 90;
const STEALTH_ROBOTS_TAG = 'noindex, nofollow, noarchive, nosnippet, noimageindex, notranslate';

function withStealthHeaders(resp) {
  const headers = new Headers(resp.headers);
  headers.set('x-robots-tag', STEALTH_ROBOTS_TAG);
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-robots-tag': STEALTH_ROBOTS_TAG,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      ...extraHeaders,
    },
  });
}

function stripBiometricsFromSummary(raw) {
  const s = { ...(raw || {}) };
  delete s.lowestHr;
  delete s.hr;
  delete s.hrBaseline;
  delete s.rmssd;
  delete s.avgCalmnessMs;
  delete s.heartRate;
  return s;
}

function stripBiometricsFromTimeline(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-600).map((pt) => {
    const clean = { ...(pt || {}) };
    delete clean.hr;
    delete clean.rmssd;
    delete clean.heartRate;
    return clean;
  });
}

function stripBiometricsFromHubStatus(raw) {
  const st = { ...(raw || {}) };
  delete st.hr;
  delete st.rmssd;
  delete st.heartRate;
  return st;
}

function renderPrivateGateHtml(ownerExists) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
  <meta name="theme-color" content="#060913" />
  <title>Private Access</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: radial-gradient(circle at 50% 0%, #111833 0%, #060913 68%);
      color: #eef1ff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 20px;
    }
    .vault {
      width: 100%; max-width: 380px; background: rgba(15, 21, 40, 0.88);
      border: 1px solid rgba(157, 141, 241, 0.24); border-radius: 22px;
      padding: 30px 26px; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(18px);
    }
    .lock {
      width: 44px; height: 44px; border-radius: 14px; margin: 0 auto 14px;
      background: rgba(157, 141, 241, 0.16); border: 1px solid rgba(157, 141, 241, 0.32);
      display: flex; align-items: center; justify-content: center; color: #c7bcff;
    }
    h1 { font-size: 1.2rem; font-weight: 600; text-align: center; margin: 0 0 6px; }
    p { font-size: 0.84rem; color: #9aa4c7; text-align: center; margin: 0 0 20px; line-height: 1.45; }
    label { display: block; font-size: 0.78rem; color: #b5bee0; margin: 12px 0 5px; }
    input {
      width: 100%; padding: 11px 13px; border-radius: 11px; border: 1px solid rgba(255,255,255,0.13);
      background: rgba(6, 9, 19, 0.75); color: #fff; font-size: 0.94rem; outline: none;
    }
    input:focus { border-color: #9d8df1; }
    button {
      width: 100%; margin-top: 18px; padding: 12px; border-radius: 12px; border: none;
      background: linear-gradient(135deg, #9d8df1, #64c4b8); color: #070b18;
      font-weight: 700; font-size: 0.94rem; cursor: pointer;
    }
    .err { color: #ffb4b4; font-size: 0.81rem; margin-top: 11px; text-align: center; display: none; }
  </style>
</head>
<body>
  <main class="vault">
    <div class="lock">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
    </div>
    <h1>${ownerExists ? 'Private Access' : 'Initialize Private Owner Access'}</h1>
    <p>${ownerExists ? 'Sign in with your username and PIN.' : 'Create your single-owner login once. Public access and search indexing are permanently disabled.'}</p>
    <form id="f">
      ${ownerExists ? '' : '<label for="n">Owner Name</label><input id="n" type="text" placeholder="Name" autocomplete="name" />'}
      <label for="e">${ownerExists ? 'Username' : 'Username or Email'}</label>
      <input id="e" type="text" placeholder="Username" autocomplete="username" autocapitalize="none" required />
      <label for="p">PIN</label>
      <input id="p" type="password" inputmode="numeric" placeholder="PIN" autocomplete="current-password" required />
      <div class="err" id="err"></div>
      <button type="submit" id="b">${ownerExists ? 'Unlock' : 'Lock to My Account'}</button>
    </form>
  </main>
  <script>
    const ownerExists = ${ownerExists ? 'true' : 'false'};
    document.getElementById('f').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = document.getElementById('err');
      const btn = document.getElementById('b');
      err.style.display = 'none';
      btn.disabled = true;
      try {
        const res = await fetch(ownerExists ? '/api/auth/login' : '/api/auth/signup', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            username: document.getElementById('e').value.trim(),
            email: document.getElementById('e').value.trim(),
            password: document.getElementById('p').value.trim(),
            displayName: document.getElementById('n')?.value?.trim() || document.getElementById('e').value.trim() || 'Devin',
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'Access denied');
        location.reload();
      } catch (e) {
        err.textContent = e.message || 'Access denied';
        err.style.display = 'block';
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-robots-tag': STEALTH_ROBOTS_TAG,
      'referrer-policy': 'no-referrer',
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

function shiftClockHHMM(hhmm, deltaMin) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return hhmm;
  const total = (((Number(m[1]) * 60 + Number(m[2]) + Math.round(deltaMin)) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isMorningHHMM(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return false;
  const h = Number(m[1]);
  return h >= 3 && h < 12;
}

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

function buildHubEffectiveSettings(settings, hubStatus) {
  if (!settings) return settings;
  // Resolve active wake day & local calendar date (honoring one-night tonightWakeOverride!)
  let activeWakeKey = null;
  let activeWakeDateStr = null;
  try {
    const tz = String(settings.timeZone || 'America/Denver');
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const wday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const yr = parts.find((p) => p.type === 'year')?.value || '2026';
    const mo = parts.find((p) => p.type === 'month')?.value || '01';
    const da = parts.find((p) => p.type === 'day')?.value || '01';
    const todayDateStr = `${yr}-${mo}-${da}`;
    const hr = (Number(parts.find((p) => p.type === 'hour')?.value || 0) || 0) % 24;
    const mn = Number(parts.find((p) => p.type === 'minute')?.value || 0) || 0;
    const nowMin = hr * 60 + mn;
    const dayOrder = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const keyOrder = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const dIdx = Math.max(0, dayOrder.indexOf(wday));
    const todayKey = keyOrder[dIdx];
    const ov = settings.tonightWakeOverride;
    const todayOvWake =
      ov && typeof ov === 'object' && ov.forDate === todayDateStr && /^\d{1,2}:\d{2}$/.test(String(ov.wakeTime || ''))
        ? String(ov.wakeTime)
        : null;
    const todayWakeStr =
      todayOvWake ||
      settings.weeklySchedule?.[todayKey]?.wakeTime ||
      (dIdx === 0 || dIdx === 6 ? (settings.weekendWakeStart || '09:30') : (settings.wakeWindowStart || '06:20'));
    const todayWakeMin = parseClockMin(todayWakeStr, 380);
    // Stay on today's morning cycle until 2 hours AFTER today's effective wake so late-morning Master All-Off always fires!
    const useUpcomingNight = nowMin >= todayWakeMin + 120;
    activeWakeKey = keyOrder[useUpcomingNight ? (dIdx + 1) % 7 : dIdx];
    activeWakeDateStr = useUpcomingNight ? addDaysToYmd(todayDateStr, 1) : todayDateStr;
  } catch {}

  const activeOv =
    activeWakeDateStr &&
    settings.tonightWakeOverride &&
    typeof settings.tonightWakeOverride === 'object' &&
    settings.tonightWakeOverride.forDate === activeWakeDateStr &&
    /^\d{1,2}:\d{2}$/.test(String(settings.tonightWakeOverride.wakeTime || ''))
      ? String(settings.tonightWakeOverride.wakeTime)
      : null;

  // Newer PC Hubs (hubBuild >= 2026121102) compute Master All-Off shift directly from weeklySchedule[dayKey].wakeTime
  if (Number(hubStatus?.hubBuild || 0) >= 2026121102) {
    if (activeOv && activeWakeKey && settings.weeklySchedule && settings.weeklySchedule[activeWakeKey]) {
      return {
        ...settings,
        weeklySchedule: {
          ...settings.weeklySchedule,
          [activeWakeKey]: {
            ...settings.weeklySchedule[activeWakeKey],
            wakeTime: activeOv,
          },
        },
      };
    }
    return settings;
  }

  if (activeWakeKey && settings.weeklySchedule && settings.weeklySchedule[activeWakeKey]) {
    const dayCfg = settings.weeklySchedule[activeWakeKey];
    const effBed = dayCfg.bedtime || settings.bedtime || '22:30';
    const effWake = activeOv || dayCfg.wakeTime || settings.wakeWindowStart || '06:20';
    const baseWeekdayWake = parseClockMin(settings.wakeWindowStart || '06:20', 380);
    const effWakeMin = parseClockMin(effWake, baseWeekdayWake);
    let shiftMin = effWakeMin - baseWeekdayWake;
    if (shiftMin > 720) shiftMin -= 1440;
    if (shiftMin < -720) shiftMin += 1440;

    const eff = {
      ...settings,
      bedtime: effBed,
      wakeWindowStart: effWake,
      wakeWindowEnd: shiftClockHHMM(effWake, 15),
      weekendSleepInEnabled: false,
    };
    if (shiftMin !== 0) {
      if (isMorningHHMM(settings.masterAllOffTime || '07:00')) {
        eff.masterAllOffTime = shiftClockHHMM(settings.masterAllOffTime || '07:00', shiftMin);
      }
      if (settings.deviceSchedules && typeof settings.deviceSchedules === 'object') {
        const nextSched = {};
        for (const [k, cfg] of Object.entries(settings.deviceSchedules)) {
          if (!cfg || typeof cfg !== 'object') continue;
          nextSched[k] = {
            ...cfg,
            onTime: cfg.onTime && isMorningHHMM(cfg.onTime) ? shiftClockHHMM(cfg.onTime, shiftMin) : cfg.onTime,
            offTime: cfg.offTime && isMorningHHMM(cfg.offTime) ? shiftClockHHMM(cfg.offTime, shiftMin) : cfg.offTime,
          };
        }
        eff.deviceSchedules = nextSched;
      }
    }
    return eff;
  }

  // Newer PC Hubs (hubBuild >= 2026121102) apply weekend shifts locally via weekendWakeStart / weekendExtraHours;
  // older PC Hubs receive exact cloud-shifted times automatically with zero download!
  if (Number(hubStatus?.hubBuild || 0) >= 2026121102) {
    return settings;
  }
  if (!settings || settings.weekendSleepInEnabled === false) {
    return settings;
  }
  let isWeekendMorning = false;
  try {
    const tz = String(settings.timeZone || 'America/Denver');
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const wday = parts.find((p) => p.type === 'weekday')?.value || '';
    const hr = (Number(parts.find((p) => p.type === 'hour')?.value || 0) || 0) % 24;
    // Upcoming wake morning is Sat or Sun from Friday 12:00 PM through Sunday 11:59 AM
    isWeekendMorning =
      (wday === 'Fri' && hr >= 12) ||
      wday === 'Sat' ||
      (wday === 'Sun' && hr < 12);
  } catch {
    isWeekendMorning = false;
  }
  if (!isWeekendMorning) {
    return settings;
  }
  let shiftMin = 190;
  if (settings.weekendWakeStart && /^\d{1,2}:\d{2}$/.test(String(settings.weekendWakeStart).trim())) {
    const baseWake = parseClockMin(settings.wakeWindowStart || '06:20', 380);
    const wkndWake = parseClockMin(settings.weekendWakeStart, 570);
    shiftMin = ((wkndWake - baseWake) % 1440 + 1440) % 1440;
  } else {
    const extraHrs = Math.min(6, Math.max(0.5, Number(settings.weekendExtraHours ?? 3.1667)));
    shiftMin = Math.round(extraHrs * 60);
  }
  const eff = {
    ...settings,
    wakeWindowStart: shiftClockHHMM(settings.wakeWindowStart || '06:20', shiftMin),
    wakeWindowEnd: shiftClockHHMM(settings.wakeWindowEnd || '06:35', shiftMin),
  };
  if (isMorningHHMM(settings.masterAllOffTime || '07:20')) {
    eff.masterAllOffTime = shiftClockHHMM(settings.masterAllOffTime || '07:20', shiftMin);
  }
  if (settings.deviceSchedules && typeof settings.deviceSchedules === 'object') {
    const nextSched = {};
    for (const [k, cfg] of Object.entries(settings.deviceSchedules)) {
      if (!cfg || typeof cfg !== 'object') continue;
      nextSched[k] = {
        ...cfg,
        onTime: cfg.onTime && isMorningHHMM(cfg.onTime) ? shiftClockHHMM(cfg.onTime, shiftMin) : cfg.onTime,
        offTime: cfg.offTime && isMorningHHMM(cfg.offTime) ? shiftClockHHMM(cfg.offTime, shiftMin) : cfg.offTime,
      };
    }
    eff.deviceSchedules = nextSched;
  }
  return eff;
}

function deepMergeSettingsObjects(baseObj, patchObj) {
  const base = mergeSettings(baseObj);
  const rawPatch = patchObj && typeof patchObj === 'object' ? patchObj : {};
  const isStaleFullOverwrite =
    Number(base.settingsRev || 0) >= 202612202 &&
    (rawPatch.settingsRev === undefined || Number(rawPatch.settingsRev || 0) < 202612202) &&
    'onsetSoundMode' in rawPatch &&
    'syncedPacerEnabled' in rawPatch &&
    'weeklySchedule' in rawPatch;
  const patch = { ...rawPatch };
  if (isStaleFullOverwrite) {
    [
      'onsetSoundMode',
      'allNightAudioEnabled',
      'syncedPacerEnabled',
      'syncedPacerStyle',
      'deepPinkEnabled',
      'calmRescueEnabled',
      'calmRescueVolumePct',
      'acColdGuardEnabled',
      'acColdGuardOnRestless',
      'acColdGuardAction',
      'acColdGuardTimerFallback',
      'wakeWindowStart',
      'wakeWindowEnd',
      'weekendWakeStart',
      'weekendExtraHours',
      'tonightWakeOverride',
      'sunsetDurationMin',
      'sunriseMaxPct',
      'settingsRev',
    ].forEach((k) => delete patch[k]);
  }
  const merged = { ...base, ...patch };
  merged.masterAllOffTargets = {
    ...base.masterAllOffTargets,
    ...(patch.masterAllOffTargets || {}),
  };
  const sched = {};
  for (const [k, def] of Object.entries(base.deviceSchedules)) {
    sched[k] = { ...def, ...((patch.deviceSchedules && patch.deviceSchedules[k]) || {}) };
  }
  merged.deviceSchedules = sched;
  const weekly = {};
  for (const [k, def] of Object.entries(base.weeklySchedule || DEFAULT_WEEKLY_SCHEDULE)) {
    const dayPatch = (patch.weeklySchedule && patch.weeklySchedule[k]) || {};
    if (isStaleFullOverwrite) {
      weekly[k] = { ...def, ...dayPatch, wakeTime: def.wakeTime };
    } else {
      weekly[k] = { ...def, ...dayPatch };
    }
  }
  merged.weeklySchedule = weekly;
  if (patch.adaptiveLearner && typeof patch.adaptiveLearner === 'object') {
    merged.adaptiveLearner = {
      ...(base.adaptiveLearner || {}),
      ...patch.adaptiveLearner,
    };
  }
  return merged;
}

function mergeSettings(rawJson) {
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson || {};
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (merged.syncedPacerStyle === 'cardiac_pendulum') {
      merged.syncedPacerStyle = 'singing_bowl_halo';
    }
    merged.masterAllOffTargets = {
      ...DEFAULT_SETTINGS.masterAllOffTargets,
      ...(parsed.masterAllOffTargets || {}),
    };
    const sched = {};
    for (const [k, def] of Object.entries(DEFAULT_SETTINGS.deviceSchedules)) {
      sched[k] = { ...def, ...((parsed.deviceSchedules && parsed.deviceSchedules[k]) || {}) };
    }
    merged.deviceSchedules = sched;
    const weekly = {};
    for (const [k, def] of Object.entries(DEFAULT_WEEKLY_SCHEDULE)) {
      weekly[k] = { ...def, ...((parsed.weeklySchedule && parsed.weeklySchedule[k]) || {}) };
    }
    merged.weeklySchedule = weekly;
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612132) {
      merged.onsetSoundMode = parsed.onsetSoundMode === 'custom_track' ? 'custom_track' : 'studio_hypnotic_master';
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
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612151) {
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
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612152) {
      merged.sunriseMaxPct = 92;
      merged.settingsRev = 202612152;
    }
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612161) {
      merged.sunriseMaxPct = 100;
      merged.settingsRev = 202612161;
    }
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612181) {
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
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612201) {
      merged.tonightWakeOverride = { wakeTime: '10:59', forDate: '2026-12-20' };
      merged.settingsRev = 202612201;
    }
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612202) {
      merged.sunsetDurationMin = 90;
      merged.settingsRev = 202612202;
    }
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
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function persistMigratedSettingsIfNeeded(env, userId, settingsRow) {
  if (!settingsRow?.settings_json) return { settings: mergeSettings(null), updatedAt: null };
  let parsed = {};
  try {
    parsed = JSON.parse(settingsRow.settings_json || '{}');
  } catch {
    return { settings: mergeSettings(null), updatedAt: null };
  }
  const merged = mergeSettings(parsed);
  if (parsed && Object.keys(parsed).length > 0 && Number(parsed.settingsRev || 0) < 202612202) {
    const serialized = JSON.stringify(merged);
    const nowIso = new Date().toISOString();
    try {
      await env.DB.prepare(
        `UPDATE user_settings SET settings_json = ?, updated_at = ? WHERE user_id = ?`
      )
        .bind(serialized, nowIso, userId)
        .run();
      return { settings: merged, updatedAt: nowIso };
    } catch {}
  }
  return { settings: merged, updatedAt: settingsRow.updated_at || null };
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

function generateQrSvg(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const specs = [
    null,
    { v: 1, size: 21, dataCap: 19, ecLen: 7, align: [] },
    { v: 2, size: 25, dataCap: 34, ecLen: 10, align: [6, 18] },
    { v: 3, size: 29, dataCap: 55, ecLen: 15, align: [6, 22] },
    { v: 4, size: 33, dataCap: 80, ecLen: 20, align: [6, 26] },
    { v: 5, size: 37, dataCap: 108, ecLen: 26, align: [6, 30] },
  ];
  const spec = specs.find((s) => s && bytes.length + 2 <= s.dataCap) || specs[5];
  const { size, dataCap, ecLen, align } = spec;

  // Build Byte-mode data stream
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = dataCap * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }
  let padToggle = 0;
  while (data.length < dataCap) {
    data.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle++;
  }

  // GF(256) Reed-Solomon Error Correction (1 single block for V1-V5 Level L)
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);

  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], exp[i]);
    }
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
  }
  const codewords = data.concat(rem);

  // Matrix construction
  const mat = Array.from({ length: size }, () => new Array(size).fill(0));
  const used = Array.from({ length: size }, () => new Array(size).fill(false));
  const setCell = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mat[r][c] = val ? 1 : 0;
      used[r][c] = true;
    }
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setCell(r0 + dr, c0 + dc, inOuter && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setCell(6, i, i % 2 === 0);
    setCell(i, 6, i % 2 === 0);
  }

  for (const ar of align) {
    for (const ac of align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setCell(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Dark module & reserve format cells
  setCell(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!used[8][i]) used[8][i] = true;
    if (!used[i][8]) used[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    used[8][size - 1 - i] = true;
    if (i < 7) used[size - 1 - i][8] = true;
  }

  // Zig-zag bit placement with Mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (used[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if ((r + c) % 2 === 0) bit ^= 1;
        mat[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Format bits for Level L (01) + Mask 0 (000)
  const fmtData = (0b01 << 3) | 0b000;
  let bch = fmtData << 10;
  for (let i = 14; i >= 10; i--) {
    if ((bch >> i) & 1) bch ^= 0x537 << (i - 10);
  }
  const fmt = ((fmtData << 10) | bch) ^ 0x5412;
  const fBit = (i) => (fmt >> i) & 1;

  const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i++) mat[8][tlCols[i]] = fBit(14 - i);
  const tlRows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i++) mat[tlRows[i]][8] = fBit(6 - i);
  for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = fBit(14 - i);
  for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = fBit(7 - i);

  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mat[r][c]) path += `M${c + 1},${r + 1}h1v1h-1z`;
    }
  }
  const vb = size + 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ${vb + 2} ${vb + 2}" shape-rendering="crispEdges"><rect x="-1" y="-1" width="${vb + 2}" height="${vb + 2}" rx="2.2" fill="#ffffff"/><path fill="#070b18" d="${path}"/></svg>`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Universal Search-Engine & Crawler Disallow
    if (pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', {
        status: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'public, max-age=86400',
          'x-robots-tag': STEALTH_ROBOTS_TAG,
        },
      });
    }

    // 2. Private Single-Owner Vault Gate on ALL Web Pages & Static Assets
    if (!pathname.startsWith('/api/')) {
      // Allow neutral crescent-moon app icons so iOS Add-to-Home-Screen renders the icon cleanly
      if (pathname.startsWith('/icons/')) {
        const iconResp = await env.ASSETS.fetch(request);
        return withStealthHeaders(iconResp);
      }
      const authed = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
      if (!authed) {
        if (/\.(js|css|json|png|svg|ico|m4a|mp3|wav|zip)$/i.test(pathname)) {
          return new Response('Private access required', {
            status: 401,
            headers: { 'cache-control': 'private, no-store', 'x-robots-tag': STEALTH_ROBOTS_TAG },
          });
        }
        let ownerExists = false;
        if (env.DB) {
          try {
            const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM users').first();
            ownerExists = Number(row?.cnt || 0) >= 1;
          } catch {}
        }
        return renderPrivateGateHtml(ownerExists);
      }
      if (pathname === '/downloads' || pathname === '/downloads/') {
        const redir = new URL('/download', request.url);
        return withStealthHeaders(Response.redirect(redir.toString(), 302));
      }
      const assetResp = await env.ASSETS.fetch(request);
      const isHtmlAsset =
        pathname === '/' ||
        pathname === '/download' ||
        pathname === '/download/' ||
        pathname.endsWith('.html') ||
        pathname === '/sw.js';
      if (isHtmlAsset) {
        const hdrs = new Headers(assetResp.headers);
        hdrs.set('cache-control', 'private, no-store');
        return withStealthHeaders(new Response(assetResp.body, { status: assetResp.status, statusText: assetResp.statusText, headers: hdrs }));
      }
      return withStealthHeaders(assetResp);
    }

    try {
      // Health check (minimal non-identifying status)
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
        return json({ ok: true, privateVault: true, zeroHrStorage: true, dbReady, serverTime: new Date().toISOString() });
      }

      // Dynamic Private Domain-Aware QR Code for iPhone / Android Camera Scan
      if (pathname === '/api/qr.svg' && request.method === 'GET') {
        const authedUser = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
        if (!authedUser) {
          return new Response('Private access required', {
            status: 401,
            headers: { 'cache-control': 'private, no-store', 'x-robots-tag': STEALTH_ROBOTS_TAG },
          });
        }
        const svg = generateQrSvg(url.origin);
        return withStealthHeaders(
          new Response(svg, {
            status: 200,
            headers: {
              'content-type': 'image/svg+xml; charset=utf-8',
              'cache-control': 'private, no-store',
            },
          })
        );
      }

      // Native Windows PC Installer (.exe) — streamed privately behind owner login!
      if (pathname === '/api/download/windows-exe' && request.method === 'GET') {
        const authedUser = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
        if (!authedUser) {
          return json({ error: 'Owner sign-in required to download the Windows installer.' }, 401);
        }
        const releaseUrl = 'https://github.com/DickTurkey/solace-sleep/releases/latest/download/SolaceSleepSetup.exe';
        const upstream = await fetch(releaseUrl, {
          redirect: 'follow',
          headers: { 'user-agent': 'SolaceSleep-Worker/2.0' },
        });
        if (!upstream.ok || !upstream.body) {
          return json({ error: 'Windows installer is still building — please refresh in 1 minute.' }, 503);
        }
        const headers = new Headers();
        headers.set('content-type', 'application/octet-stream');
        headers.set('content-disposition', 'attachment; filename="SolaceSleepSetup.exe"');
        headers.set('cache-control', 'private, no-store');
        const len = upstream.headers.get('content-length');
        if (len) headers.set('content-length', len);
        return withStealthHeaders(new Response(upstream.body, { status: 200, headers }));
      }

      // One-Click Pre-Paired Bedroom Hub Download (Mac .zip — Strictly Private to Owner!)
      if (pathname === '/api/download/hub.zip' && request.method === 'GET') {
        const authedUser = env.DB ? await getAuthenticatedUser(request, env).catch(() => null) : null;
        if (!authedUser) {
          return json({ error: 'Owner sign-in required to download your private Bedroom Hub.' }, 401);
        }
        const distFiles = [
          { file: 'Install_Windows.bat', crlf: true, executable: false },
          { file: 'Start_Solace_Hub.bat', crlf: true, executable: false },
          { file: 'Start_Solace_Background.vbs', crlf: true, executable: false },
          { file: 'Stop_Solace_Hub.vbs', crlf: true, executable: false },
          { file: 'Start_Solace_Hub.command', crlf: false, executable: true },
          { file: 'requirements.txt', crlf: false, executable: false },
          { file: 'solace_hub.py', crlf: false, executable: true },
          { file: 'README.txt', crlf: true, executable: false },
        ];

        const zipEntries = [];
        for (const item of distFiles) {
          let txt = null;
          if (item.file === 'solace_hub.py') {
            try {
              const ghRes = await fetch(
                'https://raw.githubusercontent.com/DickTurkey/solace-sleep/main/hub/solace_hub.py',
                { headers: { 'cache-control': 'no-store' } }
              );
              if (ghRes.ok) txt = await ghRes.text();
            } catch {}
          }
          if (txt === null) {
            const assetUrl = new URL(`/hub-dist/${item.file}`, request.url);
            const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
            if (!assetRes.ok) {
              return json({ error: `Missing hub bundle file: ${item.file}` }, 500);
            }
            txt = await assetRes.text();
          }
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
        return withStealthHeaders(
          new Response(zipBytes, {
            status: 200,
            headers: {
              'content-type': 'application/zip',
              'content-disposition': 'attachment; filename="Solace-Bedroom-Hub.zip"',
              'cache-control': 'private, no-store',
            },
          })
        );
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
        const resolved = settingsRow?.settings_json
          ? await persistMigratedSettingsIfNeeded(env, user.id, settingsRow)
          : { settings: mergeSettings(null), updatedAt: null };
        return json({
          user: {
            id: user.id,
            email: user.email,
            displayName: user.display_name,
            hubToken: user.hub_token,
          },
          settings: resolved.settings || mergeSettings(settingsRow?.settings_json),
          settingsUpdatedAt: resolved.updatedAt || settingsRow?.updated_at || null,
        });
      }

      if (pathname === '/api/auth/signup' && request.method === 'POST') {
        // Single-Owner Private Lock: once the 1 owner account exists, block all public signups forever!
        const ownerCountRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM users').first();
        if (Number(ownerCountRow?.cnt || 0) >= 1) {
          return json({ error: 'Private system: owner account is already registered. Please sign in.' }, 403);
        }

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
        const ident = String(body?.username || body?.email || '').trim().toLowerCase();
        const password = String(body?.password || body?.pin || '').trim();

        if (!ident || !password) {
          return json({ error: 'Please enter both your username and PIN.' }, 400);
        }

        const user = await env.DB.prepare(
          'SELECT id, email, display_name, password_hash, password_salt, hub_token FROM users WHERE LOWER(email) = ? OR LOWER(display_name) = ?'
        )
          .bind(ident, ident)
          .first();

        if (!user) {
          return json({ error: 'Incorrect username or PIN.' }, 401);
        }

        const candidateHash = await hashPassword(password, user.password_salt);
        if (!timingSafeEqual(candidateHash, user.password_hash)) {
          return json({ error: 'Incorrect username or PIN.' }, 401);
        }

        const sessToken = randomHex(32);
        await env.DB.prepare(
          `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`
        )
          .bind(sessToken, user.id)
          .run();

        const settingsRow = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        const resolvedLogin = settingsRow?.settings_json
          ? await persistMigratedSettingsIfNeeded(env, user.id, settingsRow)
          : { settings: mergeSettings(null), updatedAt: null };

        logEvent('auth.login', { userId: user.id });
        return json(
          {
            user: {
              id: user.id,
              email: user.email,
              displayName: user.display_name,
              hubToken: user.hub_token,
            },
            settings: resolvedLogin.settings || mergeSettings(settingsRow?.settings_json),
            settingsUpdatedAt: resolvedLogin.updatedAt || settingsRow?.updated_at || null,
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
        const resolved = row?.settings_json
          ? await persistMigratedSettingsIfNeeded(env, user.id, row)
          : { settings: mergeSettings(null), updatedAt: null };
        return json({
          settings: resolved.settings || mergeSettings(row?.settings_json),
          updatedAt: resolved.updatedAt || row?.updated_at || null,
        });
      }

      if (pathname === '/api/settings' && request.method === 'PUT') {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object') {
          return json({ error: 'Invalid settings payload.' }, 400);
        }
        const existing = await env.DB.prepare('SELECT settings_json FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();
        const merged = deepMergeSettingsObjects(existing?.settings_json, body.settings || body);
        const serialized = JSON.stringify(merged);
        if (serialized.length > 32000) {
          return json({ error: 'Settings payload is too large.' }, 413);
        }
        const nowIso = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO user_settings (user_id, settings_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`
        )
          .bind(user.id, serialized, nowIso)
          .run();
        return json({ settings: merged, updatedAt: nowIso });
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

      // ---- SLEEP SESSIONS & MORNING REPORTS (STRICT ZERO HEART-RATE STORAGE!) ----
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
          summary: stripBiometricsFromSummary(JSON.parse(r.summary_json || '{}')),
          timeline: stripBiometricsFromTimeline(JSON.parse(r.timeline_json || '[]')),
          createdAt: r.created_at,
        }));
        return json({ sessions });
      }

      if (pathname === '/api/sessions' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const id = String(body?.id || 'slp_' + randomHex(10)).slice(0, 64);
        const startedAt = String(body?.startedAt || new Date().toISOString());
        const endedAt = body?.endedAt ? String(body.endedAt) : new Date().toISOString();
        const summaryJson = JSON.stringify(stripBiometricsFromSummary(body?.summary || {}));
        const timelineJson = JSON.stringify(stripBiometricsFromTimeline(body?.timeline || []));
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
          status = stripBiometricsFromHubStatus(JSON.parse(statusRow.status_json || '{}'));
          const isoSeen = String(statusRow.last_seen_at || '').replace(' ', 'T');
          const lastMs = Date.parse(isoSeen.endsWith('Z') ? isoSeen : isoSeen + 'Z');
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
        const statusJson = JSON.stringify(stripBiometricsFromHubStatus(body?.status || {}));
        if (statusJson.length > 65536) {
          return json({ error: 'Heartbeat payload is too large.' }, 413);
        }
        await env.DB.prepare(
          `INSERT INTO hub_status (user_id, status_json, last_seen_at)
           VALUES (?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET status_json = excluded.status_json, last_seen_at = datetime('now')`
        )
          .bind(user.id, statusJson)
          .run();

        // Atomically claim pending remote commands so a dropped /complete never re-triggers toggles
        const { results: pending } = await env.DB.prepare(
          `SELECT id, command_type, payload_json, created_at
           FROM hub_commands
           WHERE user_id = ? AND status = 'pending' AND created_at > datetime('now', '-10 minutes')
           ORDER BY created_at ASC LIMIT 10`
        )
          .bind(user.id)
          .all();

        const claimed = [];
        for (const c of pending || []) {
          try {
            const upd = await env.DB.prepare(
              `UPDATE hub_commands SET status = 'dispatched' WHERE id = ? AND user_id = ? AND status = 'pending'`
            )
              .bind(c.id, user.id)
              .run();
            if (!upd?.meta || Number(upd.meta.changes || 0) > 0) {
              claimed.push(c);
            }
          } catch {}
        }

        const settingsRow = await env.DB.prepare('SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?')
          .bind(user.id)
          .first();

        const mergedForHub = buildHubEffectiveSettings(
          mergeSettings(settingsRow?.settings_json),
          body?.status || {}
        );

        return json({
          ok: true,
          latestHubBuild: 2026121306,
          settings: mergedForHub,
          settingsUpdatedAt: settingsRow?.updated_at || null,
          commands: claimed.map((c) => ({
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
        if (payloadJson.length > 65536) {
          return json({ error: 'Command payload is too large.' }, 413);
        }
        if (['volume_set', 'light_hsbk', 'light_set'].includes(commandType)) {
          await env.DB.prepare(
            `UPDATE hub_commands SET status = 'superseded' WHERE user_id = ? AND command_type = ? AND status = 'pending'`
          )
            .bind(user.id, commandType)
            .run()
            .catch(() => {});
        }
        await env.DB.prepare(
          'INSERT INTO hub_commands (id, user_id, command_type, payload_json) VALUES (?, ?, ?, ?)'
        )
          .bind(id, user.id, commandType, payloadJson)
          .run();
        ctx?.waitUntil?.(
          env.DB.prepare(`DELETE FROM hub_commands WHERE created_at < datetime('now', '-2 days')`).run().catch(() => {})
        );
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
