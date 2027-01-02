/** The real website server on this computer, with a throwaway database, muted, and on the pretend bedroom's clock. */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../src/worker.js';
import { BEFORE_SETUP, OLD_STARTS } from '../../src/before.js';
import { complete } from '../../public/js/settings.js';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
});
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', m4a: 'audio/mp4' };
const PRETEND = `(() => {
  // No sound from a test, ever.
  const real = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      to.context._mute ||= (() => { const g = to.context.createGain(); g.gain.value = 0; real.call(g, to); const a = to.context.createAnalyser(); real.call(a, g); window.__ears = a; return a; })();
      window.__played = (window.__played || 0) + 1;
      return real.call(this, to.context._mute, ...rest);
    }
    return real.call(this, to, ...rest);
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { this.muted = true; return play.call(this); };
  // The bedroom's clock.
  const D = Date, now = D.now.bind(D);
  let c = JSON.parse(localStorage.getItem('pretend') || '{"base":0,"real":0,"speed":1}');
  const ask = () => { try { const x = new XMLHttpRequest(); x.open('GET', 'http://localhost:8765/pretend', false); x.send(); c = JSON.parse(x.responseText).clock; localStorage.setItem('pretend', JSON.stringify(c)); } catch {} };
  ask();
  window.__clock = ask;
  const fake = () => c.base * 1000 + (now() - c.real * 1000) * c.speed;
  window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(fake()); } static now() { return Math.round(fake()); } };
  setInterval(() => fetch('http://localhost:8765/pretend').then((r) => r.json()).then((x) => (c = x.clock)).catch(() => {}), 1000);
})();`;
// Which version of the website is served. A test can change it while the pages are open: /pretend-version?dir=...
let dir = fileURLToPath(new URL('../../public', import.meta.url));
const env = {
  DB: { prepare: (sql) => stmt(sql), batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } },
  PUSH_FETCH: async () => new Response(null, { status: 201 }),
  ASSETS: {
    fetch: async (req) => {
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p === '/pretend.js') return new Response(PRETEND, { headers: { 'content-type': TYPES.js } });
      if (p === '/') p = '/index.html';
      if (p === '/download') p = '/download.html';
      const f = `${dir}${p}`;
      if (!existsSync(f) || statSync(f).isDirectory()) return new Response('Not found', { status: 404 });
      let body = readFileSync(f);
      if (p === '/index.html') body = String(body).replace('<link rel="stylesheet"', '<script src="/pretend.js"></script>\n  <link rel="stylesheet"');
      return new Response(body, { headers: { 'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream' } });
    },
  },
};
const ctx = { waitUntil: (p) => p?.catch?.(() => {}) };
const call = (path, init, as = '') => worker.fetch(new Request(`http://localhost:8799${path}`, { ...init, headers: { 'content-type': 'application/json', cookie: as, 'cf-connecting-ip': '1.1.1.1' } }), env, ctx);
const made = await call('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'owner@example.test', password: 'test-only-pin' }) });
const cookie = made.headers.get('set-cookie').split(';')[0];
// The owner's account is from before the guided setup, like the real one.
db.prepare('UPDATE user_settings SET settings_json = ?').run(JSON.stringify(complete({ ...OLD_STARTS, ...BEFORE_SETUP })));
const seed = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : [];
for (const n of seed) await call('/api/sessions', { method: 'POST', body: JSON.stringify(n) }, cookie);

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (req.url.startsWith('/pretend-version')) {
    dir = new URL(req.url, 'http://x').searchParams.get('dir');
    return res.writeHead(200).end(dir);
  }
  if (req.url === '/enter') return res.writeHead(302, { 'set-cookie': `${cookie}; Path=/`, location: '/' }).end();
  const asked = new Request(`http://localhost:8799${req.url}`, { method: req.method, headers: { ...req.headers, 'cf-connecting-ip': '1.1.1.1' }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  if (process.env.SEEN_ZONE) Object.defineProperty(asked, 'cf', { value: { timezone: process.env.SEEN_ZONE } }); // where the website sees this device
  const r = await worker.fetch(asked, env, ctx).catch((e) => new Response(String(e.stack), { status: 500 }));
  if (req.url.startsWith('/api/')) {
    const { clock: c } = await fetch('http://localhost:8765/pretend').then((x) => x.json()).catch(() => ({ clock: { base: Date.now() / 1000, real: Date.now() / 1000, speed: 1 } }));
    res.setHeader('date', new Date((c.base + (Date.now() / 1000 - c.real) * c.speed) * 1000).toUTCString());
  }
  res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...(r.headers.getSetCookie().length ? { 'set-cookie': r.headers.getSetCookie() } : {}) });
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8799, '127.0.0.1', () => console.log('pretend site on 8799'));
