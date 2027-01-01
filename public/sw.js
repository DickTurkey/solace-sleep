/**
 * sw.js - Keeps one whole copy of the app, so a night starts without internet, and shows the alarm popup.
 *
 * Updates: a new version is taken over only when every file has arrived and is exactly the file it should be.
 * Until then the old one stays, complete. The page says when the switch may happen (never during a night),
 * and when the new version does not start, the one before comes back by itself.
 *
 * RELEASE and FILES are written by scripts/release.mjs. Do not edit them by hand.
 */
const RELEASE = '2027010103';
const FILES = {
  '/': '',
  '/css/app.css': 'b5c9636f72f45e26dc80c29462470f1592bb26ded35042fc3bb60ccefe91abdd',
  '/manifest.json': '33b0f3de4bde8341fd0e5d57601a4aa0b0dcac892f445d81eec0b60dcf84404d',
  '/icons/icon.svg': 'ec77a429a37c8fc1b6a26fd2ac47fc3ddb94e5cfc8a92863502bbbad897d43ca',
  '/audio/solace-bedtime-calm.m4a': '417904569e0df82437c89e154769dbe7266a29d5d13ed16ea5fe4bf03d4e3743',
  '/js/audio-engine.js': 'bce1190220ecd8171f57d7bc81fcb2ef08a69701fb35f6ef0595db474c3dd000',
  '/js/learning.js': '7781ce0c589cd347c2377334f9efb1f61c8b594fb55605922aa123a535dcea57',
  '/js/link.js': '0d532241e6fcf1bdff9f171219e4c4393db2a549300b5cd71f51d53a9807699c',
  '/js/main.js': '722171fa1e74c9d32a6a38161dc231ca6b495ead6d5f6d9c82c5bc8c90f56f74',
  '/js/night-engine.js': '37857b3f9879385abb45cfd08002e76a053fe6e5e9963040f90e9ddc857c256e',
  '/js/night-plan.js': 'fdd9d9900c170e47d3010ede81964916ed9fe8ed1e864ca96b7f5cae61bad135',
  '/js/night-runner.js': 'c74e157b0dcac888d60e274dc6370d4af3c683d4f343e61bc8c5d3d62bc2bf4d',
  '/js/night-sound.js': 'b87e7049c08f87557672a8daec96cfef347bed0ec7a8dbedd035d0ed3399a01b',
  '/js/results.js': '0891456acf070176d0fa78c594f9caf0c23f9a6f0f37649cdf4f2eeff3222282',
  '/js/room.js': '1cac558bc611d728af13e94c6a45be333c43f10a1303293e9b8cd67377425896',
  '/js/science.js': '1c5a228c7c4d66112a90749c936d152f5f88554c863842f6ff6dfaf49d14edbc',
  '/js/settings.js': '918dae9ba697a00ee23453b364f22341827b15100ccc2c23d97f62fea075762e',
  '/js/shopping.js': 'd3573b7ab7382f4c97d73dd7b2dc8b3c977a9ee9d257bbacad494f971a1cb0f6',
  '/js/sleep-detector.js': '4ae0676ef0278bb6776f5ab1135efd7db9723eebcfbda239a55c3ab3d6d2da12',
  '/js/start-check.js': '7b00a50c46dbb66b57820cb124a0b0ae2a7634a9846be65123faafc1cfabde84',
  '/js/ui.js': '183b5d5b073d9da6df1109070dc0b55d3adf63c4cfdac789446c4ac898a80791',
  '/js/updates.js': '280b48afd2ec491bfd4d5b9a54645e58203d8286cd680bac5529c7aa74c25080',
  '/js/views/home.js': 'd65a448a0667be7dfaa0e75250d956e61e9c63b0a8979d3838e7db6a83d86fa1',
  '/js/views/nights.js': '7cff0f0b4037345f48e98562682172a9d11c10ff5ed16ad973b70e0965b053ec',
  '/js/views/settings.js': '68ab8b27a638e5b375861caab49fc35db32fc3fa712e020b4f389c25ba23cdb6',
  '/js/views/setup.js': 'd24006ce02e147a2f16651507ba9ce65e8046308520638730ab1a05b00768d47',
  '/js/views/tonight.js': 'cd1b0cf574cd41a43f518e49ae3e018c4c28a8c3543ef97f6309cf2e4743f901',
  '/js/zone.js': '9941c8e794b8474376a63490c5725c3d9a0c889c27724de637b04d98bb4ddfc3',
};

const COPY = `solace-r-${RELEASE}`;
const NOTES = 'solace-notes';
const TRIES = 3;

/** A small note that survives a restart of the browser: which copy is in use and whether it has proved itself. */
async function note(change) {
  const c = await caches.open(NOTES);
  const now = await (await c.match('/note'))?.json().catch(() => null) || {};
  if (!change) return now;
  const next = { ...now, ...change };
  await c.put('/note', new Response(JSON.stringify(next)));
  return next;
}
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** One file, exactly as released, or an error. The page itself may be touched up by the network, so there only its mark counts. */
async function fetchExact(path, sum) {
  const res = await fetch(`${path}?r=${RELEASE}`, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (res.status !== 200 || res.redirected || res.headers.get('x-solace-gate')) throw new Error(`${path}: not available`);
  const body = await res.arrayBuffer();
  const ok = path === '/' ? new TextDecoder().decode(body).includes(`content="${RELEASE}"`) : hex(await crypto.subtle.digest('SHA-256', body)) === sum;
  if (!ok) throw new Error(`${path}: not the file of ${RELEASE}`);
  const headers = new Headers(res.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(body, { status: 200, headers });
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const all = await Promise.all(Object.entries(FILES).map(async ([path, sum]) => [path, await fetchExact(path, sum)]));
    const c = await caches.open(COPY);
    for (const [path, res] of all) await c.put(path, res);
    // The very first copy on this device: nothing is running on an older one.
    if (!(await note()).use) await self.skipWaiting();
  })().catch(async (err) => {
    await caches.delete(COPY);
    throw err;
  }));
});

/** From now on the browser opens this copy. The one before stays, in case this one does not start. */
async function takeOver() {
  const n = await note();
  if (n.use === COPY) return true;
  if (n.wentBack?.from === COPY) return false; // it was tried and did not start
  await note({ use: COPY, before: n.use && n.proved === n.use ? n.use : n.before || null, tries: 0, wentBack: null });
  return true;
}

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    await takeOver();
    const { use, before } = await note();
    for (const k of await caches.keys()) if (![use, before, NOTES].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function goBack(why) {
  const n = await note();
  if (!n.before || !(await caches.has(n.before))) return false;
  await note({ use: n.before, before: null, proved: n.before, wentBack: { from: n.use, why: String(why || '').slice(0, 200), at: Date.now() } });
  return true;
}

self.addEventListener('message', (e) => {
  const say = (x) => e.ports[0]?.postMessage(x);
  if (e.data === 'switch') e.waitUntil(self.skipWaiting());
  if (e.data === 'take') e.waitUntil(takeOver().then((taken) => say({ taken })));
  if (e.data?.started) e.waitUntil(note().then((n) => (n.use === `solace-r-${e.data.started}` && n.proved !== n.use ? note({ proved: n.use, tries: 0 }) : null)));
  if (e.data?.broken) e.waitUntil(goBack(e.data.broken).then((went) => say({ went })));
  if (e.data === 'which') e.waitUntil(note().then((n) => say({ release: RELEASE, ...n })));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !(url.pathname in FILES || url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/'))) return;
  e.respondWith((async () => {
    let n = await note();
    if (e.request.mode === 'navigate' && n.use && n.proved !== n.use) {
      // Not proved yet. Opened a few times without ever getting going: back to the one before.
      if ((n.tries || 0) >= TRIES && (await goBack('did not start'))) n = await note();
      else await note({ tries: (n.tries || 0) + 1 });
    }
    const kept = await caches.match(url.pathname, { cacheName: n.use || COPY });
    return kept || fetch(e.request, { cache: 'no-store' });
  })());
});

// ---------- the alarm popup ----------

self.addEventListener('push', (e) => {
  let n = {};
  try {
    n = e.data.json().notification || {};
  } catch {}
  e.waitUntil(self.registration.showNotification(n.title || 'Solace', {
    body: n.body || '', tag: n.tag || 'solace', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    renotify: true, requireInteraction: n.tag === 'alarm', data: { url: n.navigate || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', location.origin);
  const alarm = url.searchParams.get('alarm');
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname === '/');
    if (!open) return self.clients.openWindow(url.pathname + url.search);
    await open.focus().catch(() => {});
    if (alarm) open.postMessage({ alarm });
  })());
});
