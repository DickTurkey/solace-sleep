/**
 * Does the alarm ring when a real Windows has turned its screen off? The real page in Edge, the real bedroom program,
 * a pretend bedroom, and Windows' own screen time of one minute. Nothing touches the mouse.
 *   node tests/windows_screen.mjs page      opened the way the program opens it
 *   node tests/windows_screen.mjs plain     an ordinary window, without the switches that keep a hidden page going
 *   node tests/windows_screen.mjs alone     the window is closed in the dark, the program has to ring by itself
 *   node tests/windows_screen.mjs held      as it is today: the screen has to stay on the whole time
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
const how = process.argv[2] || 'page', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const own = [];
const start = (cmd, args) => { const p = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] }); own.push(p); return p; };
const pretend = (b) => fetch('http://127.0.0.1:8765/pretend', b ? { method: 'POST', body: JSON.stringify(b) } : {}).then((r) => r.json());
const until = async (what, sec, ok) => { for (let i = 0; i < sec; i++) { try { const x = await ok(); if (x) return x; } catch {} await wait(1000); } throw new Error(`not in ${sec} seconds: ${what}`); };
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok   ' : 'WRONG'} ${what}`); if (!ok) bad++; };

try {
  // The test account wakes by the time in Denver. The screen stays on until the night runs, as with somebody at the PC.
  execFileSync('tzutil', ['/s', 'Mountain Standard Time']);
  execFileSync('powercfg', ['/change', 'monitor-timeout-ac', '0']);
  const touch = () => execFileSync('python', ['-c', 'import ctypes, time\nfor i in range(6): ctypes.windll.user32.mouse_event(1, 9 if i % 2 else -9, 0, 0, 0); time.sleep(.2)']);
  touch();
  start('python', ['tests/pretend/room.py']); start('node', ['tests/pretend/site.mjs']);
  await until('servers', 40, async () => (await pretend()) && (await fetch('http://127.0.0.1:8799/')).ok);
  await pretend({ to: '2026-12-29T22:44', speed: 1, band: true, sleep: '2026-12-29T23:00', wake: '2026-12-30T06:30', dark: how !== 'held' });
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const going = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  const browser = start(edge, ['--app=http://localhost:8799/enter', '--autoplay-policy=no-user-gesture-required', ...(how === 'plain' ? [] : going),
    `--user-data-dir=${mkdtempSync(`${tmpdir()}/edge-`)}`, '--remote-debugging-port=9333', '--no-first-run', '--no-default-browser-check']);
  const tab = await until('the window', 60, async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page' && t.url.includes('8799')));
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let n = 0; const open = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); open.get(d.id)?.(d.result); };
  const js = (code) => new Promise((r) => { open.set(++n, (x) => r(x?.result?.value)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true } })); });
  const press = (re) => until(String(re), 40, () => js(`const b = [...document.querySelectorAll('dialog button, button')].reverse().find((x) => ${re}.test(x.textContent)); b?.click(); return !!b`));
  // Without the switches Windows can count the window as hidden from the start here, and a hidden page draws no buttons.
  if (how === 'plain') await until('the page', 60, () => js('if (!window.solace?.link?.here) return false; await window.solace.runner.start({}); return window.solace.runner.running'));
  else { await press(/^Begin sleep/); await press(/^Start/); }
  await until('the night', 40, async () => (await pretend()).night?.running);
  await js(`const now = performance.now.bind(performance); let last = now(); window.__gap = 0; window.__loud = []; setInterval(() => { const t = now(); window.__gap = Math.max(window.__gap, t - last); last = t;
    const a = window.__ears, d = a && new Float32Array(a.fftSize); if (a) { a.getFloatTimeDomainData(d); window.__loud.push([new Date().toTimeString().slice(0, 8), +Math.sqrt(d.reduce((x, y) => x + y * y, 0) / d.length).toFixed(4), a.context.state]); } }, 1000)`);
  await wait(20000); touch(); await wait(4000);
  const night = (await pretend()).night;
  console.log(`rings by plan: wakes at ${new Date(night.wakeAt).toString().slice(0, 33)}, screen ${(await pretend()).screen.off ? 'off' : 'on'}`);
  execFileSync('powercfg', ['/change', 'monitor-timeout-ac', '1']);
  await pretend({ to: '2026-12-30T06:04:30', speed: 1 });
  const seen = new Map(); let oldest = 0; // the bedroom keeps only its last 60 notes
  let dark = 0, lit = 0, rang = '', closed = false, darkAtRing = null, hidden = false;
  for (;;) {
    await wait(2000);
    const x = await pretend(), at = x.now.slice(11);
    for (const e of x.log) if (e.at > '06:04' && !/^lamp/.test(e.what)) seen.set(`${e.at} ${e.what}`, e);
    if (!closed && dark > 5) oldest = Math.max(oldest, x.screen.pageAge);
    if (x.screen.off) dark++; else if (dark) lit++;
    if (!closed && how !== 'alone') hidden ||= await js('return document.hidden');
    if (how === 'alone' && !closed && dark > 20) { closed = true; try { execFileSync('taskkill', ['/F', '/T', '/IM', 'msedge.exe'], { stdio: 'ignore' }); } catch {} console.log(`window closed at ${at}`); }
    if (!rang && (x.night?.ringing || x.screen.pcRings)) { rang = at; darkAtRing = x.screen.off; console.log(`rings at ${at}, screen ${x.screen.off ? 'off' : 'on'}, by ${x.screen.pcRings ? 'the program' : 'the page'}`); await wait(8000); if (!closed) console.log('heard in the page:', JSON.stringify(await js('return window.__loud.slice(-12)'))); }
    if (at > '06:21:30') {
      const log = [...seen.values()]; console.log([...seen.keys()].join('\n'));
      if (how === 'held') check(!dark, 'the screen stayed on all the time');
      else { check(dark > 60, `the screen was off for ${dark * 2} seconds`); check(darkAtRing === true, 'it was off when the alarm rang'); }
      check(rang >= '06:18:00' && rang <= '06:18:20', `the alarm rang at ${rang || 'no time'}`);
      check(log.some((e) => e.what.includes('sunrise_start') && e.at >= '06:04:58' && e.at <= '06:05:20'), 'the sunrise started on time');
      check(log.some((e) => e.what.includes('light_set') && e.at >= '06:19:55' && e.at <= '06:20:20'), 'full light on time');
      if (!closed) {
        const [gap, loud] = await js(`const r = window.__loud.filter((x) => x[0] >= '06:18:20' && x[0] < '06:19:20'); return [Math.round(window.__gap), r.filter((x) => x[1] > 0.0005 && x[2] === 'running').length / Math.max(1, r.length)]`);
        console.log(`longest pause of ordinary timers ${gap} ms, page hidden while dark: ${hidden}`);
        check(oldest < 15, `the page kept asking the program, at most ${oldest} seconds apart`); check(loud > 0.5, `sound in ${Math.round(loud * 100)}% of the looks in the first minute of the alarm`);
      }
      break;
    }
  }
} catch (e) { console.log('WRONG', e.stack); bad++; }
for (const p of own) p.kill();
console.log(bad ? `${bad} wrong` : 'all right'); process.exit(bad ? 1 : 0);
