/**
 * sw.js - Keeps one whole copy of the app, so a night starts without internet, and shows the alarm popup.
 *
 * Updates: a new version is taken over only when every file has arrived and is exactly the file it should be.
 * Until then the old one stays, complete. The page says when the switch may happen (never during a night),
 * and when the new version does not start, the one before comes back by itself.
 *
 * RELEASE and FILES are written by scripts/release.mjs. Do not edit them by hand.
 */
const RELEASE = '2026122703';
const FILES = {
  '/': '',
  '/css/app.css': '8e7cfd6859233324bca1e0b7ef2b2335b4f0291ae145782eb975e9173bf750c0',
  '/manifest.json': '33b0f3de4bde8341fd0e5d57601a4aa0b0dcac892f445d81eec0b60dcf84404d',
  '/icons/icon.svg': 'ec77a429a37c8fc1b6a26fd2ac47fc3ddb94e5cfc8a92863502bbbad897d43ca',
  '/audio/solace-bedtime-calm.m4a': '417904569e0df82437c89e154769dbe7266a29d5d13ed16ea5fe4bf03d4e3743',
  '/js/audio-engine.js': '128d8a78f419ea5a063d1a110964c8180562121cf7c93e063f67b3e105e72b15',
  '/js/learning.js': '7781ce0c589cd347c2377334f9efb1f61c8b594fb55605922aa123a535dcea57',
  '/js/link.js': '41597b01e3ed362f3cfe78a52ed7009b8984cf56b4670db0f6f5165896f541af',
  '/js/main.js': '24edb8dd2863ed282b1eddf3bbd092ea8b25fcd53f77fae8ee326aaa63ecb69f',
  '/js/night-engine.js': '51206ca4488f5b7d39d53719d86f16c20f9238a0e8a608041c281036c1453537',
  '/js/night-plan.js': '2eae2b6b003c98e97f021248f4d01b1d22d1a1035c07e783b75f46a5c780104c',
  '/js/night-runner.js': 'c32f98d07ab365ea79b57b77eb12232eaffc00d246876f6c2acd2f683b7ba2ea',
  '/js/night-sound.js': '45e43784e276d9b4de81fee230aedfa77fc8b83b59fe180f0a89a3e44dcc9454',
  '/js/results.js': '0891456acf070176d0fa78c594f9caf0c23f9a6f0f37649cdf4f2eeff3222282',
  '/js/room.js': '1cac558bc611d728af13e94c6a45be333c43f10a1303293e9b8cd67377425896',
  '/js/science.js': '78ec9c822786adc5f77e71bda2335dba5a721a7fbffa6aee62ff5ef8ec375af0',
  '/js/settings.js': '9462089c2dcaf5e83032a092da7267776fd15dec4c79578a0eaafddeaf26596c',
  '/js/shopping.js': 'd3573b7ab7382f4c97d73dd7b2dc8b3c977a9ee9d257bbacad494f971a1cb0f6',
  '/js/sleep-detector.js': '4ae0676ef0278bb6776f5ab1135efd7db9723eebcfbda239a55c3ab3d6d2da12',
  '/js/start-check.js': '7b00a50c46dbb66b57820cb124a0b0ae2a7634a9846be65123faafc1cfabde84',
  '/js/ui.js': '105e854962424a8cdd96f2a97d014334d56a01f0322505894251234ef9e8937f',
  '/js/updates.js': '785a9a21e72977a8fc9a3b1b87f71d4e06d90a9ccb4de4e09fed8518b4ff6a6e',
  '/js/views/home.js': 'd65a448a0667be7dfaa0e75250d956e61e9c63b0a8979d3838e7db6a83d86fa1',
  '/js/views/nights.js': 'a7b61952050565e43385a40c55f6a587adef86f8f2d7071c1142b2bb5585ced8',
  '/js/views/settings.js': '88b0ac5af8f886d38fa3ff6bde1772a142917cb7aa878da540daeb98f0d3e88f',
  '/js/views/setup.js': 'd24006ce02e147a2f16651507ba9ce65e8046308520638730ab1a05b00768d47',
  '/js/views/tonight.js': '9396dfef1bcd753a9be3fce3ad3b9f893f111980b332aa58b2706f5ae46df179',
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
