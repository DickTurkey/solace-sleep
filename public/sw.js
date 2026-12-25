/**
 * sw.js - Keeps one whole copy of the app, so a night starts without internet, and shows the alarm popup.
 *
 * Updates: a new version is taken over only when every file has arrived and is exactly the file it should be.
 * Until then the old one stays, complete. The page says when the switch may happen (never during a night),
 * and when the new version does not start, the one before comes back by itself.
 *
 * RELEASE and FILES are written by scripts/release.mjs. Do not edit them by hand.
 */
const RELEASE = '2026122501';
const FILES = {
  '/': '',
  '/css/app.css': '4fc6d02ffb7279ea9c456a964a4a5f1264edbade6ecbafdfc459403e29e65810',
  '/manifest.json': '33b0f3de4bde8341fd0e5d57601a4aa0b0dcac892f445d81eec0b60dcf84404d',
  '/icons/icon.svg': 'ec77a429a37c8fc1b6a26fd2ac47fc3ddb94e5cfc8a92863502bbbad897d43ca',
  '/audio/solace-bedtime-calm.m4a': '417904569e0df82437c89e154769dbe7266a29d5d13ed16ea5fe4bf03d4e3743',
  '/js/audio-engine.js': '128d8a78f419ea5a063d1a110964c8180562121cf7c93e063f67b3e105e72b15',
  '/js/learning.js': '7781ce0c589cd347c2377334f9efb1f61c8b594fb55605922aa123a535dcea57',
  '/js/link.js': '01a658140bd44f0d8c96fabd1671ce13cd07259febaa2b46a5a28f9524fdae57',
  '/js/main.js': 'da3a4d6ee96c88f3b0c491c1c46a6574ba34c2191bbc175f8fef56c752355f5f',
  '/js/night-engine.js': 'fe35d9d289b85f43d257e7804314af97dc4bb35fd680aa5aa30f25df271d4988',
  '/js/night-plan.js': '0b1ee0246d345938862f7f30dce5a59a3a174b1af025b2004c8c5cb484ba410f',
  '/js/night-runner.js': 'd30a04525fff9f58c51936e6d3f0fd5cfdd3ac5716430468a2a4a1995e1c0e3a',
  '/js/night-sound.js': '45e43784e276d9b4de81fee230aedfa77fc8b83b59fe180f0a89a3e44dcc9454',
  '/js/results.js': 'd31787b8b7cff18f2d4ad02efba00570de534fa2244eeb61884020e75758496c',
  '/js/science.js': '78ec9c822786adc5f77e71bda2335dba5a721a7fbffa6aee62ff5ef8ec375af0',
  '/js/settings.js': '14c6a43579b7a56695193e81baa87e36641efaa493d6bfcabffae0d321892d4d',
  '/js/sleep-detector.js': '4ae0676ef0278bb6776f5ab1135efd7db9723eebcfbda239a55c3ab3d6d2da12',
  '/js/start-check.js': '7b00a50c46dbb66b57820cb124a0b0ae2a7634a9846be65123faafc1cfabde84',
  '/js/ui.js': '9a58d0d75812fc5628006d2c5ed7f6e6467a5f290768cfdd4703df042b69d77b',
  '/js/updates.js': 'cc519b4efe6dfce74a03e88ebec135c934c3b44e3896e058faed7cd943f2b479',
  '/js/views/home.js': '34954abb99dbe1d41b284a476ac79a317dbac597b4b4a611d1561d879952ae40',
  '/js/views/nights.js': 'b5592da27f942e70a218e1d7064b70aa9af5af1aba287eefb62a26fc1350cc11',
  '/js/views/settings.js': '00b44f8fc963e66cf2bf61141b0b24e71c3acf67c1fb739c289e638cdaa9a92a',
  '/js/views/tonight.js': '87e1b8aca57167fdaae4b5272c8847407be41ad91c6d15657a8bf9f02bdc5223',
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

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const n = await note();
    if (n.use !== COPY) await note({ use: COPY, before: n.use && n.proved === n.use ? n.use : n.before || null, tries: 0, wentBack: null });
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
