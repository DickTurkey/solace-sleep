/**
 * push.js - Popups on his phone, free, straight through Apple's, Google's or Mozilla's own service.
 *
 * Standard web push: the message is encrypted for that one phone (RFC 8291) and signed with a key
 * that only this site has (RFC 8292). The push service can not read it. No outside company is added.
 *
 * On the iPhone this works when Solace is opened from the home screen.
 */

const enc = new TextEncoder();
const b64u = {
  to: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  from: (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

// Only real push services: a made-up address can not make this server call somewhere else.
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function isPushAddress(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

export async function newKeys() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
  return {
    publicKey: b64u.to(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** The encrypted body. `fixed` is only for checking against the example in the standard. */
export async function encrypt(text, p256dh, auth, fixed = null) {
  const theirRaw = b64u.from(p256dh);
  const theirs = await crypto.subtle.importKey('raw', theirRaw, EC, false, []);
  const mine = fixed?.keys || (await crypto.subtle.generateKey(EC, true, ['deriveBits']));
  const mineRaw = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256));
  const secret = await hkdf(b64u.from(auth), shared, join(enc.encode('WebPush: info\0'), theirRaw, mineRaw), 32);
  const salt = fixed?.salt || crypto.getRandomValues(new Uint8Array(16));
  const key = await hkdf(salt, secret, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, secret, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, join(enc.encode(text), Uint8Array.of(2))));
  return join(salt, Uint8Array.of(0, 0, 16, 0), Uint8Array.of(mineRaw.length), mineRaw, sealed);
}

async function signedHeader(endpoint, keys, contact, nowSec) {
  const part = (o) => b64u.to(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: contact })}`;
  const { key_ops, ext, ...jwk } = keys.privateJwk;
  const key = await crypto.subtle.importKey('jwk', jwk, SIGN, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head));
  return `vapid t=${head}.${b64u.to(sig)}, k=${keys.publicKey}`;
}

/** Returns 'sent', 'gone' (that phone is no longer signed up) or 'failed'. */
export async function send(sub, message, keys, { contact, ttlSec = 900, topic = null, fetcher = fetch, now = Date.now() } = {}) {
  if (!isPushAddress(sub.endpoint)) return 'gone';
  const headers = {
    'content-type': 'application/octet-stream',
    'content-encoding': 'aes128gcm',
    ttl: String(ttlSec),
    urgency: 'high',
    authorization: await signedHeader(sub.endpoint, keys, contact, Math.floor(now / 1000)),
  };
  if (topic) headers.topic = topic;
  const body = await encrypt(JSON.stringify(message), sub.p256dh, sub.auth);
  const res = await fetcher(sub.endpoint, { method: 'POST', headers, body });
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'sent' : 'failed';
}

/**
 * The popup for the wake sound. Newer iPhones read this form by themselves ("web_push": 8030),
 * other browsers get it through sw.js. A tap opens the app, and that stops this one alarm.
 */
export function alarmMessage(origin, alarmId) {
  return {
    web_push: 8030,
    notification: {
      title: 'Good morning',
      body: 'Tap to stop the wake sound. Lights and heat keep going.',
      navigate: `${origin}/?alarm=${encodeURIComponent(alarmId)}`,
      tag: 'alarm',
      lang: 'en',
      silent: false,
    },
  };
}
