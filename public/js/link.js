/**
 * link.js - The line to everything outside this page: the website (settings, nights, popups)
 * and the bedroom PC, directly when the page runs on that PC, through the website from anywhere else.
 */

import { complete, withChange, NESTED } from './settings.js';

const KEEP = { settings: 'solace_settings', nights: 'solace_nights_v2', unsent: 'solace_unsent', changes: 'solace_changes' };
const WHO = 'solace_user';
const PC = ['http://127.0.0.1:8765', 'http://localhost:8765'];
const read = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? d;
  } catch {
    return d;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
function forgetAll() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('solace_')) localStorage.removeItem(k);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const isPhone = /iPhone|iPad|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const isApple = /iPhone|iPad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Minutes this device's clock is fast (or slow, below zero), told by the website. */
export const deviceClock = { fastMin: 0 };

async function getJson(url, { timeout = 8000, ...opts } = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...opts,
    headers: opts.body ? { 'content-type': 'application/json' } : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const told = url.startsWith('/') && Date.parse(res.headers.get('date'));
  if (told) deviceClock.fastMin = Math.round((Date.now() - told) / 60000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}
const post = (url, body, opts = {}) => getJson(url, { method: 'POST', body: JSON.stringify(body), ...opts });

export class Link {
  /** @param {(what: 'settings'|'room'|'nights') => void} onChange */
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.user = null;
    this.settings = complete(read(KEEP.settings, {}));
    this.settingsAt = null;
    this.nights = read(KEEP.nights, []);
    this.room = { way: 'none', online: false, status: null, at: 0 };
    this.otherPc = false; // the program on this computer belongs to another account
    this.pc = null; // address of the bedroom program, when this page runs on that PC
    this.pcTriedAt = 0;
    this.signedOut = false;
  }

  get online() {
    return this.room.online;
  }
  get here() {
    return this.room.way === 'here';
  }
  get name() {
    return this.user?.displayName || this.user?.email || '';
  }
  get status() {
    return this.room.status || {};
  }

  // ---------- start ----------

  async open() {
    try {
      const me = await getJson('/api/auth/me');
      this.user = me.user;
      this.seenZone = me.seenZone || ''; // the time zone the website sees this device in
      this.signedOut = !me.user;
      this._sameBrowser(me.user);
      if (me.settings) this._takeSettings(me.settings, me.settingsUpdatedAt);
    } catch {
      // No internet. The bedroom PC still works from its own copy.
    }
    await this.sendWaiting();
  }

  /** Somebody else signed in on this browser: nothing of the person before may stay, or be sent to the new account. */
  _sameBrowser(user) {
    if (!user) return;
    const before = read(WHO, null);
    if (before && before !== user.id) {
      forgetAll();
      this.settings = complete({});
      this.nights = [];
    }
    write(WHO, user.id);
  }

  async signOut() {
    await post('/api/auth/logout', {}).catch(() => {});
    forgetAll();
    location.replace('/signin');
  }

  // ---------- settings: only what changed travels ----------

  _takeSettings(raw, at) {
    this.settings = withChange(raw, read(KEEP.changes, {}));
    this.settingsAt = at || this.settingsAt;
    write(KEEP.settings, this.settings);
    this.onChange('settings');
  }

  async change(patch) {
    this.settings = withChange(this.settings, patch);
    write(KEEP.settings, this.settings);
    this.onChange('settings');
    this._settingsToPc();
    write(KEEP.changes, merge(read(KEEP.changes, {}), patch));
    clearTimeout(this._later);
    this._later = setTimeout(() => this._sendChanges(), 350);
  }

  async _sendChanges() {
    if (this._sending) return;
    const patch = read(KEEP.changes, {});
    if (!Object.keys(patch).length) return;
    this._sending = true;
    try {
      const res = await getJson('/api/settings', { method: 'PUT', body: JSON.stringify({ change: patch }) });
      const now = read(KEEP.changes, {});
      const same = JSON.stringify(now) === JSON.stringify(patch);
      if (same) localStorage.removeItem(KEEP.changes);
      this._takeSettings(res.settings, res.updatedAt);
      if (!same) setTimeout(() => this._sendChanges(), 50);
    } catch {
      // Kept, and sent when the line is back.
    } finally {
      this._sending = false;
    }
  }

  _settingsToPc() {
    if (this.pc) post(`${this.pc}/settings`, { settings: this.settings }, { timeout: 4000, credentials: 'omit' }).catch(() => {});
  }

  // ---------- the bedroom PC ----------

  /** Asks how the room is. The page on the PC asks the program itself, everything else asks the website. */
  async look() {
    if (!isPhone && (this.pc || Date.now() - this.pcTriedAt > 15000)) {
      this.pcTriedAt = Date.now();
      for (const base of this.pc ? [this.pc] : PC) {
        try {
          const status = await getJson(`${base}/status`, { timeout: this.pc ? 2500 : 1200, credentials: 'omit' });
          if (await this._notMine(status)) {
            this.otherPc = true;
            break;
          }
          this.otherPc = false;
          const first = this.pc !== base;
          this.pc = base;
          this.missed = 0;
          this.room = { way: 'here', online: true, status, at: Date.now() };
          if (first) this._firstMeeting(status);
          this._freshSettings(status.settingsUpdatedAt);
          this.onChange('room');
          return this.room;
        } catch {}
      }
      // One late answer is not a lost line.
      this.missed = (this.missed || 0) + 1;
      if (this.pc && this.missed < 4) return this.room;
      this.pc = null;
    }
    try {
      const r = await getJson('/api/hub/status');
      this.room = { way: r.online ? 'away' : 'none', online: r.online, status: r.status, at: Date.now(), seenAt: r.lastSeenAt, answers: r.recentCommands || [] };
      this._freshSettings(r.settingsUpdatedAt);
    } catch (e) {
      if (e.status === 401) this.signedOut = true;
      this.room = { ...this.room, way: 'none', online: false };
    }
    this.onChange('room');
    return this.room;
  }

  /** Settings of one person must never end up in the bedroom of another. Older programs do not say whose they are. */
  async _notMine(status) {
    if (!status.pairedWith || !this.user?.hubToken) return false;
    this._myMark ??= await markOf(this.user.hubToken);
    return status.pairedWith !== this._myMark;
  }

  /** Only after a clear yes: this computer now runs the nights of the person who is signed in. */
  async takeThisPc() {
    for (const base of PC) {
      try {
        const r = await post(`${base}/pair`, { cloudUrl: location.origin, hubToken: this.user.hubToken, switch: true }, { credentials: 'omit' });
        this.pcTriedAt = 0;
        await this.look();
        return r;
      } catch {}
    }
    return { ok: false, message: 'The program on this computer did not answer.' };
  }

  _firstMeeting(status) {
    this._settingsToPc();
    if (!status.cloudPaired && this.user?.hubToken) {
      post(`${this.pc}/pair`, { cloudUrl: location.origin, hubToken: this.user.hubToken }, { credentials: 'omit' }).catch(() => {});
    }
  }

  async _freshSettings(at) {
    if (!at || !this.settingsAt || at <= this.settingsAt || this._getting) return;
    this._getting = true;
    try {
      const r = await getJson('/api/settings');
      this._takeSettings(r.settings, r.updatedAt);
      this._settingsToPc();
    } catch {
      this.settingsAt = at; // ask again at the next change
    } finally {
      this._getting = false;
    }
  }

  /**
   * Does something in the bedroom. Always answers {ok, message}, and ok only when the PC said so.
   * `quick` does not wait for the PC's answer (sliders).
   */
  async command(type, payload = {}, { quick = false, timeout = 15000 } = {}) {
    if (this.pc) {
      try {
        const res = await post(`${this.pc}/command`, { commandType: type, payload }, { timeout, credentials: 'omit' });
        return { ...res, ok: res.ok !== false };
      } catch (e) {
        return { ok: false, message: e.name === 'TimeoutError' ? 'The bedroom PC took too long.' : 'The bedroom PC did not answer.' };
      }
    }
    if (!this.room.online) return { ok: false, message: 'The bedroom PC is not connected.' };
    let sent;
    try {
      sent = await post('/api/hub/command', { commandType: type, payload });
    } catch (e) {
      return { ok: false, message: e.message || 'No internet.' };
    }
    if (quick) return { ok: true, sent: true };
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      await wait(900);
      await this.look();
      const mine = this.room.answers?.find((c) => c.id === sent.id);
      if (mine?.status === 'completed' || mine?.status === 'failed') return { ...(mine.result || {}), ok: mine.status === 'completed' && mine.result?.ok !== false };
    }
    return { ok: false, message: 'The bedroom PC did not answer.' };
  }

  async nightRows() {
    if (!this.pc) return null;
    try {
      return (await getJson(`${this.pc}/night-rows`, { timeout: 8000, credentials: 'omit' })).epochs || null;
    } catch {
      return null;
    }
  }

  // ---------- nights ----------

  async loadNights() {
    try {
      const { sessions } = await getJson('/api/sessions?limit=400', { timeout: 15000 });
      this.nights = sessions;
      write(KEEP.nights, sessions.slice(0, 90));
      this.onChange('nights');
    } catch {}
    return this.nights;
  }

  async saveNight(night) {
    const { timeline, ...row } = night;
    this.nights = [row, ...this.nights.filter((n) => n.id !== night.id)].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
    write(KEEP.nights, this.nights.slice(0, 90));
    this.onChange('nights');
    write(KEEP.unsent, [...read(KEEP.unsent, []).filter((n) => n.id !== night.id), night]);
    await this.sendWaiting();
  }

  /** Nights and settings that were saved without internet. */
  async sendWaiting() {
    this._sendChanges();
    for (const night of read(KEEP.unsent, [])) {
      try {
        await post('/api/sessions', night, { timeout: 15000 });
        write(KEEP.unsent, read(KEEP.unsent, []).filter((n) => JSON.stringify(n) !== JSON.stringify(night)));
      } catch {
        return;
      }
    }
  }

  nightDetail(id) {
    return getJson(`/api/sessions/${encodeURIComponent(id)}`);
  }

  async deleteNight(id) {
    await getJson(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.nights = this.nights.filter((n) => n.id !== id);
    write(KEEP.nights, this.nights.slice(0, 90));
    this.onChange('nights');
  }

  // ---------- people ----------

  invites(method = 'GET') {
    return getJson('/api/invites', { method });
  }

  async deleteAccount(pin) {
    try {
      await getJson('/api/account', { method: 'DELETE', body: JSON.stringify({ pin }) });
    } catch (e) {
      return { ok: false, message: e.message };
    }
    forgetAll();
    location.replace('/signin');
    return { ok: true };
  }

  // ---------- popups on this phone ----------

  /** 'on' | 'off' | 'blocked' | 'homescreen' (iPhone: only from the home screen) | 'no' */
  async popups() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return isApple && !navigator.standalone ? 'homescreen' : 'no';
    if (Notification.permission === 'denied') return 'blocked';
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }

  async popupsOn() {
    if ((await Notification.requestPermission()) !== 'granted') return this.popups();
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await getJson('/api/push');
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const old = await reg.pushManager.getSubscription();
    if (old && !sameKey(old.options?.applicationServerKey, key)) await old.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await post('/api/push', { subscription: sub.toJSON(), label: isApple ? 'iPhone' : isPhone ? 'Phone' : 'Computer' });
    return 'on';
  }

  async popupsOff() {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) {
      await getJson('/api/push', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
      await sub.unsubscribe();
    }
    return 'off';
  }

  testPopup() {
    return post('/api/push/test', {});
  }

  /** The page rings: tell the phones. The PC tells them too, the website sends it once. */
  alarmRings(id) {
    return post('/api/alarm', { id }).catch(() => {});
  }
}

async function markOf(token) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}
function sameKey(a, b) {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}
/** Puts a new change on top of the ones that still wait to be sent. `deep`: the bedtime and the wake time of one day are two changes. */
function merge(a, b, deep = false) {
  const out = { ...a };
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  for (const [k, v] of Object.entries(b)) out[k] = isObject(v) && isObject(out[k]) && (deep || NESTED.includes(k)) ? merge(out[k], v, true) : v;
  return out;
}
