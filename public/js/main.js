/**
 * main.js - Puts it together: the four tabs, the line to the bedroom, and the night when it runs here.
 */
import { h, draw, say, ask, sheet, clock, useZone } from './ui.js';
import { Link, isPhone } from './link.js';
import { LATEST_HUB_BUILD } from './settings.js';
import { planForNow } from './night-plan.js';
import { NightSound } from './night-sound.js';
import { NightRunner } from './night-runner.js';
import { Updates } from './updates.js';
import { tonight } from './views/tonight.js';
import { home } from './views/home.js';
import { nights } from './views/nights.js';
import { settings } from './views/settings.js';
import { setup, needsSetup, startSetup } from './views/setup.js';
import { openShopping } from './shopping.js';

const TABS = { tonight: ['Tonight', (app) => (needsSetup(app) ? setup(app) : tonight(app))], home: ['Home', home], nights: ['Nights', nights], settings: ['Settings', settings] };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class App {
  constructor() {
    this.phone = isPhone;
    this.tab = 'tonight';
    this.details = {};
    this.openPart = null;
    this.popups = null;
    this.redraw = this.redraw.bind(this);
    this.updates = new Updates(this);
    this.link = new Link((what) => this._news(what));
    this.sound = new NightSound(() => this.link.settings);
    this.runner = new NightRunner({
      link: this.link,
      sound: this.sound,
      changed: this.redraw,
      dark: (on) => this.dark(on),
      finished: (summary) => {
        if (summary) this.go('nights');
        else say('The night is over.');
      },
      pulse: () => this.pulse(),
    });
  }

  async open() {
    this.redraw();
    this._darkScreen();
    const asked = new URLSearchParams(location.search);
    const alarm = asked.get('alarm');
    if (location.search) history.replaceState(null, '', location.pathname);
    await this.link.open();
    if (this.link.signedOut) return location.replace('/signin'); // the server shows the sign-in page
    await this.link.look();
    this.ready = true;
    if (alarm) this.stopAlarm(alarm);
    if (asked.get('list')) openShopping(this.link.settings.has.sensor);
    await this.runner.carryOn();
    this.link.loadNights();
    this._startWanted();
    this.link.popups().then((p) => {
      this.popups = p;
      this.redraw();
    }).catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      this.redraw();
      this.lookedAt = 0;
      this.pulse();
      this.runner.seenAgain();
      this._touchedAtNight();
      if (Date.now() - (this.nightsAt || 0) > 10 * 60000) this._loadNights();
    });
    for (const what of ['pointerdown', 'keydown']) addEventListener(what, () => this._touchedAtNight(), { passive: true });
    addEventListener('online', () => this.link.sendWaiting());
    navigator.serviceWorker?.addEventListener('message', (e) => e.data?.alarm && this.stopAlarm(e.data.alarm));
    this.redraw();
  }

  /** The try of a dark night, by day: the bedroom program says when to ring. */
  _screenTry(state) {
    if (state !== 'ringing') {
      if (this.tryRings) this.runner.sound.ring(false);
      this.tryRings = false;
      this.tryAsked?.();
      return;
    }
    if (this.tryRings || this.runner.running) return;
    this.tryRings = true;
    this.runner.sound.unlock().then(() => this.runner.sound.ring(true)).then(() => this.link.command('screen_try', { op: 'rings' }));
    sheet('Did this ring while the screen was off?', (close) => {
      this.tryAsked = close;
      const tell = (op) => () => (close(), this.link.command('screen_try', { op }));
      return [
        h('p', null, 'If you heard it, your screen may go off at night from now on.'),
        h('button', { type: 'button', class: 'btn main big', onclick: tell('heard') }, 'Yes, I heard it'),
        h('button', { type: 'button', class: 'btn', onclick: tell('not_heard') }, 'No, or only once I touched the PC'),
      ];
    });
  }

  _loadNights() {
    this.nightsAt = Date.now();
    return this.link.loadNights();
  }

  /** Every two seconds. The PC asks its own program each time, a phone asks the website less often. */
  pulse() {
    if (!this.ready || this.looking) return;
    const every = this.link.here ? 1500 : document.hidden ? (this.runner.running ? 15000 : Infinity) : this.hurryUntil > Date.now() ? 1500 : this.link.online ? 4500 : 8000;
    if (Date.now() - (this.lookedAt || 0) < every) return;
    this.lookedAt = Date.now();
    this.looking = true;
    this.link.look().finally(() => (this.looking = false));
    if (this.night?.running || new Date().getSeconds() < 2) this.redraw(); // the clock
  }

  _news(what) {
    if (what === 'settings') this.runner?.settingsChanged();
    if (what === 'room') {
      const on = this.link.here;
      if (on) this.runner.heard(this.link.status);
      if (on) this._screenTry(this.link.status.screen?.state);
      if (on && this.wasHere === false) this.runner.roomIsBack();
      this.wasHere = on;
      if (this.ready) this._startWanted();
      // A night that ran on the PC is over: its report is on the website a moment later.
      const running = !!this.link.status.night;
      if (this.hadNight && !running && this.link.online && !this.link.here) setTimeout(() => this._loadNights(), 6000);
      if (this.link.online) this.hadNight = running;
    }
    this.redraw();
  }

  /** Begin sleep was pressed on the phone. */
  _startWanted() {
    const w = this.link.here && this.link.status.startWanted;
    if (!w || w.at === this.startedFor || this.runner.running) return;
    this.startedFor = w.at;
    this.runner.start({ early: w.early, acLedOff: w.acLedOff });
  }

  // ---------- what is going on ----------

  /** The night, wherever it runs. Null when there is none. */
  get night() {
    if (this.runner.running) return this.runner.view && { ...this.runner.view, calm: this.sound.calmOn };
    const n = this.link.online && this.link.status.night;
    if (!n) return null;
    const g = this.guess && Date.now() < this.guess.until ? this.guess : {};
    return { state: 'waiting', ...n, ...g, holds: g.holds || n.holds || {} };
  }

  /** From the phone it takes a few seconds until the PC has said it back. Show what he pressed right away. */
  _expect(change) {
    const n = this.night;
    if (!n || this.runner.running) return;
    this.guess = { ...(this.guess?.until > Date.now() ? this.guess : {}), ...change(n), until: Date.now() + 9000 };
    this.hurryUntil = Date.now() + 12000;
    this.redraw();
  }
  get oldPc() {
    return this.link.online && (this.link.status.hubBuild || 0) < LATEST_HUB_BUILD;
  }
  get morning() {
    const n = this.link.nights[0];
    return !!n && n.summary?.v === 2 && !n.summary.feel && Date.now() - new Date(n.endedAt) < 16 * 3600000;
  }

  // ---------- the night ----------

  async beginNight(how) {
    // The PC in the bedroom runs the night. Only a computer without any connection to one tries it alone.
    if (this.link.here || (!this.phone && !this.link.online)) return this.runner.start(how);
    if (this.link.online && this.oldPc) return { ok: false, message: 'Nothing was started. The bedroom PC program needs its update first, or press Begin sleep on the PC.' };
    if (this.link.online) {
      const r = await this.link.command('pc_night', { op: 'start', ...how }, { timeout: 12000 });
      for (let i = 0; r.ok && i < 14; i++) {
        if (this.link.status.night && !this.link.status.night.pageAway) return void say('The night is running on the bedroom PC.');
        await wait(2000);
        await this.link.look();
      }
    }
    const alone = await sheet('Nothing was started', (close) => [
      h('p', null, this.link.online ? 'The bedroom PC is there, but Solace did not open on it. Wake up its screen and try again.' : 'The bedroom PC is not connected, so there is no light, heat or armband.'),
      h('p', null, 'This phone can play the sleep sound and the wake sound by itself. Plug it in and leave this page open.'),
      h('button', { type: 'button', class: 'btn', onclick: () => close(true) }, 'Only sounds, on this phone'),
      h('button', { type: 'button', class: 'btn main', onclick: () => close() }, 'Close'),
    ]);
    if (alone) return this.runner.start({ early: how.early, soundsOnly: true });
  }

  /** A button on Tonight. Goes to the night, wherever it runs. */
  async steer(p, quick = false) {
    if (this.runner.running) {
      const r = this.runner.steer(p);
      this.redraw();
      return r === false ? { ok: false } : { ok: true };
    }
    if (p.op === 'back_to_schedule') this._expect((n) => ({ holds: p.what ? Object.fromEntries(Object.entries(n.holds).filter(([k]) => k !== p.what)) : {} }));
    if (p.op === 'volume' || p.op === 'sound') this._expect((n) => ({ holds: { ...n.holds, [p.op]: p }, ...(p.mode ? { sound: p.mode } : {}) }));
    if (p.op === 'path') this._expect((n) => ({ holds: { ...n.holds, light: {} } }));
    if (p.op === 'calm') this._expect(() => ({ calm: p.on }));
    if (p.op === 'stop_alarm') this._expect(() => ({ ringing: false }));
    if (quick) return this._latest(p.op, () => this.link.command('pc_night', p, { quick: true }));
    const r = await this.link.command('pc_night', p);
    if (!r.ok) this.guess = null;
    this.redraw();
    return r;
  }

  /** Somebody who touches a screen is awake. With "Sound all night" the sound to fall asleep with comes back then. */
  _touchedAtNight() {
    if (this.night?.state !== 'asleep' || this.link.settings.allNightAudioEnabled === false || Date.now() - (this.touchedAt || 0) < 60000) return;
    this.touchedAt = Date.now();
    this.steer({ op: 'awake' });
  }

  /** From the popup. Tries until the PC says it is done. */
  async stopAlarm(id) {
    this.go('tonight');
    if (this.runner.running) return this.steer({ op: 'stop_alarm', id });
    for (let i = 0; i < 6; i++) {
      const r = await this.link.command('pc_night', { op: 'stop_alarm', id }, { timeout: 7000 });
      if (r.ok) return void say(r.old ? 'That wake sound was already over.' : 'The sound is off. Lights and heat keep going.');
      await wait(1500);
      await this.link.look();
    }
    say('I could not reach the bedroom PC. Stop the sound there.', 'bad');
  }

  async soundOn() {
    const ok = await this.sound.unlock();
    if (this.runner.running) this.runner.engine.roomIsBack();
    this.redraw();
    return ok ? { ok } : { ok, message: 'The browser still says no. Click once more.' };
  }

  // ---------- the room ----------

  /** Something changed by hand. `what` is the part of the schedule that should wait for it. */
  async act(type, payload = {}, what = null, detail = {}, timeout = 15000) {
    if (what) this._byHand(what, detail);
    const r = await this.link.command(type, payload, { timeout });
    if (this.link.here) this.link.look();
    return r;
  }
  _byHand(what, detail = {}) {
    if (this.runner.running) return this.runner.byHand(what, detail);
    if (!['waiting', undefined].includes(this.night?.state)) this._expect((n) => ({ holds: { ...n.holds, ...(what === 'all' ? { light: {}, tv: {}, heat: {}, sound: { mode: 'off' } } : { [what]: { ...detail } }) } }));
    if (this.link.here && this.night) this.link.command('pc_night', { op: 'by_hand', what, ...detail }); // the night runs in another window
  }

  heat(on) {
    return on
      ? this.act('preheat_start', { source: 'fireplace_only', autoOffMin: 180 }, 'heat', { device: 'fireplace', on: true }, 30000)
      : this.act('preheat_off', { source: 'fireplace_only', makeSure: !!this.link.status.heatCertain }, 'heat', { device: 'fireplace', on: false }, 30000);
  }

  lamp() {
    const l = this.link.status.light || {};
    return { hue: l.hue ?? 35, sat: l.sat ?? 0, kel: l.kel || 2700, bri: Math.round(l.bri ?? 60) || 60 };
  }
  setLight(change) {
    const l = { ...this.lamp(), ...change };
    if (this.link.status.light) Object.assign(this.link.status.light, l, { on: l.bri > 0 }); // show it at once
    if (Date.now() - (this.lightHeldAt || 0) > 2000) this._byHand('light');
    this.lightHeldAt = Date.now();
    this.redraw();
    return this._latest('light', () =>
      this.link.command('light_hsbk', { hue: l.hue, saturation: l.sat, brightnessPct: l.bri, kelvin: l.kel, target: this.link.settings.liveLightTarget, power: l.bri > 0 }, { quick: true }));
  }

  /** For sliders: one at a time, and of the ones that pile up only the newest. */
  _latest(key, fn) {
    const q = ((this._queues ||= {})[key] ||= {});
    q.next = fn;
    q.busy ||= (async () => {
      let r;
      while (q.next) {
        const go = q.next;
        q.next = null;
        r = await go();
        if (!this.link.here) await wait(500);
      }
      q.busy = null;
      return r;
    })();
    return q.busy;
  }

  async updatePc() {
    if (this.night) return { ok: false, message: 'A night is running. Update in the morning.' };
    if (this.link.status.fireplaceHeatActive) return { ok: false, message: 'The heater is on. Turn it off first.' };
    if (!(await ask('Update the bedroom PC?', 'It downloads the new program and restarts it. That takes about two minutes. Do this during the day.', 'Update'))) return;
    const r = await this.link.command('self_update', {}, { timeout: 30000 });
    if (r.ok) {
      say('Updating. The bedroom PC is gone for about two minutes.');
      this.followUpdate();
    }
    return r;
  }

  /** Says how the update went. A virus scanner that held a file for a moment is no reason to give up: once more by itself. */
  async followUpdate(again = true, step = 3000) {
    let going = false;
    for (let i = 0; i < 160; i++) {
      await new Promise((ok) => setTimeout(ok, step));
      const { hubBuild, update } = this.link.status;
      if (this.link.online && hubBuild >= LATEST_HUB_BUILD) return say('The bedroom PC has the new version.');
      if (update?.state) going = true;
      if ((!going && i < 10) || update?.state || !update?.note || !this.link.online) continue;
      if (again && !this.night && /being used by another process|WinError (5|32)/i.test(update.note)) {
        await this.link.command('self_update', {}, { timeout: 30000 });
        return this.followUpdate(false, step);
      }
      return say(`Not updated, everything runs as before. ${update.note}`);
    }
  }

  // ---------- the screen ----------

  startSetup(step) {
    startSetup(this, step);
  }

  go(tab, part = null) {
    if (tab !== 'tonight' && this.setup?.only) this.setup = null;
    if (this.tab !== tab) scrollTo(0, 0);
    this.tab = tab;
    if (part) {
      this.openPart = part;
      setTimeout(() => document.querySelector('details[open]')?.scrollIntoView({ block: 'start' }), 80);
    }
    if (this.sound.trying && tab !== 'settings') this.sound.try(this.sound.trying, this.redraw);
    this.redraw();
  }

  showNight(id) {
    this.nightId = id;
    this.pointed = null;
    this.redraw();
  }
  async loadDetail(id) {
    if (this.details[id]) return;
    this.details[id] = {};
    try {
      this.details[id] = await this.link.nightDetail(id);
    } catch {
      setTimeout(() => delete this.details[id], 20000);
    }
    this.redraw();
  }

  redraw() {
    if (this._drawing) return;
    this._drawing = requestAnimationFrame(() => {
      this._drawing = null;
      useZone(this.link.settings.timeZone);
      const plan = planForNow(this.link.settings, Date.now());
      const now = Date.now();
      const state = this.night?.state;
      document.body.classList.toggle('night', state ? !['waiting', 'sunrise', 'morning'].includes(state) : now >= plan.winddownAt && now < plan.sunriseAt);
      document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).getPropertyValue('--bg').trim();
      draw(document.getElementById('app'), h('div', { id: 'app' },
        TABS[this.tab][1](this),
        h('nav', { 'aria-label': 'Main' }, Object.entries(TABS).map(([id, [name]]) =>
          h('button', { type: 'button', key: id, 'aria-current': this.tab === id ? 'page' : null, onclick: () => this.go(id) }, name)))));
      window.solaceStarted = true; // see start-check.js
    });
  }

  // ---------- black screen ----------

  _darkScreen() {
    const el = document.getElementById('dark');
    const touch = () => {
      if (el.classList.contains('peek')) return this.dark(false);
      el.firstElementChild.firstChild.data = clock(Date.now());
      el.classList.add('peek');
      clearTimeout(this._peek);
      this._peek = setTimeout(() => el.classList.remove('peek'), 5000);
    };
    el.addEventListener('click', touch);
    addEventListener('keydown', (e) => {
      if (el.hidden) return;
      e.preventDefault();
      touch();
    });
  }
  dark(on) {
    const el = document.getElementById('dark');
    if (el.hidden === !on) return;
    el.hidden = !on;
    el.classList.remove('peek');
    if (on) document.documentElement.requestFullscreen?.().catch(() => {}); // only works right after a click
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
}

const app = (window.solace = new App()); // reachable from the console, for finding faults
app.open().then(() => app.updates.start());
