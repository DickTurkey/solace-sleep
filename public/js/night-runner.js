/**
 * night-runner.js - Runs the night on this device: connects the plan (night-engine.js) to the room,
 * the sound and the armband, tells the bedroom program every step, and writes the morning report.
 * Only the device in the bedroom runs a night. Phones look at it and steer it through the bedroom program.
 */

import { NightEngine } from './night-engine.js';
import { planForNow } from './night-plan.js';
import { nightReport } from './results.js';
import { settingsForNight } from './learning.js';

const SAVED = 'solace_night_running';
const VOLUME = 'solace_night_volume';
const load = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const store = (k, v) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

export class NightRunner {
  /**
   * @param {object} o
   * @param o.link     the line to the room and the website
   * @param o.sound    NightSound
   * @param o.changed  redraw
   * @param o.dark     (on) => black screen
   * @param o.finished (summary) => the night is over and saved
   * @param o.pulse    called every two seconds, also in a window that is not in front
   */
  constructor({ link, sound, changed = () => {}, dark = () => {}, finished = () => {}, pulse = () => {} }) {
    Object.assign(this, { link, sound, changed, dark, finished, pulse });
    this.view = null;
    this.seq = null; // newest event we have handled
    this.lastSample = null;
    this.test = null;
    this.soundChanged = false;
    this.toldAt = 0;
    this.engine = new NightEngine({
      room: (command, payload) => this._room(command, payload),
      sound: (want) => this.sound.sleepSound(want),
      alarm: (a) => this._alarm(a),
      change: (view) => {
        const before = this.view;
        this.view = view.running ? view : null;
        this.changed();
        if (!before || before.state !== view.state || before.ringing !== view.ringing || JSON.stringify(before.holds) !== JSON.stringify(view.holds)) this._tell();
      },
      save: (s) => store(SAVED, s && { ...s, test: this.test, soundChanged: this.soundChanged, soundsOnly: this.soundsOnly }),
      finish: (night) => this._finish(night),
    });
    this._clock();
  }

  get running() {
    return this.engine.running;
  }

  /** A clock in a worker: browsers slow down normal timers in a window that is not in front. */
  _clock() {
    const tick = () => {
      this.pulse();
      this.tick();
    };
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 2000)'], { type: 'text/javascript' }));
      this.worker = new Worker(url);
      this.worker.onmessage = tick;
      this.worker.onerror = () => setInterval(tick, 2000);
    } catch {
      setInterval(tick, 2000);
    }
  }

  // ---------- start, carry on, end ----------

  /** Only one window may run the night, or everything would happen twice. */
  _claim() {
    if (this.mine) return Promise.resolve(true);
    if (!navigator.locks) return Promise.resolve((this.mine = true));
    return new Promise((done) => {
      navigator.locks
        .request('solace-night', { ifAvailable: true }, (lock) => {
          this.mine = !!lock;
          done(this.mine);
          return lock ? new Promise((free) => (this._free = free)) : undefined;
        })
        .catch(() => done((this.mine = true)));
    });
  }
  _release() {
    this._free?.();
    this._free = null;
    this.mine = false;
  }

  /** `soundsOnly`: on a phone, when the bedroom PC is not there. Then nothing in the room is touched. */
  async start({ early = false, acLedOff = false, soundsOnly = false } = {}) {
    if (this.running) return { ok: true };
    if (!(await this._claim())) return { ok: false, message: 'The night is already open in another window on this PC.' };
    this.soundsOnly = soundsOnly;
    await this.sound.stopAll();
    await this.sound.unlock();
    const key = planForNow(this.link.settings, Date.now()).key;
    const tonight = settingsForNight(this.link.settings, key, this._tests());
    this.test = tonight.test;
    this.soundChanged = false;
    if (acLedOff && !soundsOnly) await this.link.command('set_ac_led_state', { silenced: true }).catch(() => {});
    const { pcVolumePct } = this.link.status;
    store(VOLUME, typeof pcVolumePct === 'number' ? { usual: pcVolumePct } : null);
    this.engine.start(tonight.settings, { early });
    this._keepAwake(true);
    this._tell();
    return { ok: true };
  }

  /** After a reload, a crash or a restart of the PC. */
  async carryOn() {
    const saved = load(SAVED);
    if (!saved) return false;
    if (!NightEngine.canResume(saved, Date.now())) {
      // The window was closed for the rest of the night. Save what there is instead of losing it.
      if (saved.night?.plan && !saved.night.preview && !saved.soundsOnly) await this._rescue(saved);
      store(SAVED, null);
      return false;
    }
    if (!(await this._claim())) return false;
    this.test = saved.test || null;
    this.soundChanged = !!saved.soundChanged;
    this.soundsOnly = !!saved.soundsOnly;
    this._takeOver(saved.night);
    this.engine.resume(saved, this._tonight());
    this._keepAwake(true);
    this._tell();
    if (Date.now() > saved.night.plan.bedAt && Date.now() < saved.night.plan.sunriseAt) this.dark(true);
    return true;
  }

  async _rescue(saved) {
    const n = saved.night;
    const rows = await this.link.nightRows();
    this.test = saved.test || null;
    this.soundChanged = !!saved.soundChanged;
    await this._save({
      ...n,
      endedAt: Math.min(n.plan.finishAt, rows?.length ? rows[rows.length - 1].t : saved.savedAt || n.plan.wakeAt),
      epochs: saved.detector?.epochs || [],
      detector: { asleepSince: saved.detector?.asleepSince ?? null, stirs: saved.detector?.stirs ?? 0 },
    });
  }

  end() {
    this.engine.stop();
  }

  _tests() {
    return this.link.nights.map((n) => n.summary).filter((s) => s?.v === 2);
  }
  /** Tonight's settings: his own, with the one difference of a running sound test. */
  _tonight() {
    const s = this.link.settings;
    return this.test && s.soundTest?.id === this.test.id ? { ...s, ...s.soundTest[this.test.arm].change } : s;
  }
  settingsChanged() {
    if (this.running) this.engine.updateSettings(this._tonight());
  }

  // ---------- every two seconds ----------

  tick() {
    if (!this.running) return;
    // The night must never go by other bed and wake times than the ones on the screen, however that came about.
    const times = (s) => JSON.stringify([s.weeklySchedule, s.tonightWakeOverride, s.tonightBedOverride, s.wakeWindowStart, s.weekendWakeStart, s.bedtime, s.masterAllOffTime]);
    if (times(this.engine.settings) !== times(this._tonight())) this.engine.updateSettings(this._tonight());
    this.engine.tick();
    this.sound.engine.keepContextAwake();
    this.sound.check();
    if (Date.now() - this.toldAt > 10000) this._tell();
    if (this.view?.ringing && !this.sound.allowed && !this.pcRings && Date.now() - this.rangAt > 6000) {
      // The browser refuses to play. The bedroom program can.
      this.pcRings = true;
      this.link.command('wake_sound', { on: true });
    }
  }

  /** News from the bedroom program. */
  heard(status) {
    this._events(status.uiEvents || (status.lastUiEvent ? [status.lastUiEvent] : []));
    if (this.running) this._pulse(status);
  }

  _pulse(st) {
    if (Array.isArray(st.samples)) {
      for (const x of st.samples) {
        if (this.lastSample !== null && x.n <= this.lastSample && x.n > this.lastSample - 1000) continue;
        this.lastSample = x.n;
        this.engine.reading({ t: x.t, hr: x.on ? x.hr : null, present: x.on, rmssd: st.rmssd ?? null, linkAlive: true });
      }
      if (st.hrAgeSec === null || st.hrAgeSec > 12) this.engine.reading({ hr: null, present: false, linkAlive: false });
      return;
    }
    // A bedroom program from before this release sends only its newest value.
    if (st.packetSeq === this.lastSample) return;
    this.lastSample = st.packetSeq;
    this.engine.reading({ hr: st.armbandPresent ? st.hr : null, present: !!st.armbandPresent, rmssd: st.rmssd ?? null, linkAlive: !!st.armbandConnected });
  }

  _events(list) {
    const newest = Math.max(0, ...list.map((e) => e.seq));
    if (this.seq === null) return void (this.seq = newest); // what happened before this page is over
    if (newest < this.seq) this.seq = 0; // the program started again and counts from the beginning
    for (const e of [...list].sort((a, b) => a.seq - b.seq)) {
      if (e.seq <= this.seq) continue;
      this.seq = e.seq;
      this._event(e.action, e.payload || {});
    }
  }

  _event(action, p) {
    if (action === 'changed_by_hand') this.byHand(p.what, p);
    else if (action === 'pc_start_sleep') this.start();
    else if (action === 'pc_night') this.steer(p);
    else if (action === 'stop_sleep_audio') this._otherMusic(/start/i.test(p.reason || ''));
  }

  /** Music on: the sleep sound makes room. Music off again: it comes back. */
  _otherMusic(started) {
    if (!this.running) return void (started && this.sound.stopAll());
    if (this.view?.state === 'morning') return;
    if (started) {
      this.engine.hold('sound', { mode: 'off', music: true });
      this.soundChanged = true;
    } else if (this.engine.night?.holds.sound?.music) this.engine.backToSchedule('sound');
  }

  // ---------- his hand ----------

  /** Something was changed by hand. Only that leaves the schedule. */
  byHand(what, detail = {}) {
    if (!this.running) return;
    if (what === 'all') {
      const t = detail.targets || this.link.settings.masterAllOffTargets;
      if (t.light !== false) this.engine.hold('light');
      if (t.tv !== false) this.engine.hold('tv');
      if (t.heat !== false) this.engine.hold('heat', { device: 'fireplace', on: false });
      if (t.music !== false) {
        this.engine.hold('sound', { mode: 'off' });
        this.soundChanged = true;
      }
      return;
    }
    if (what === 'sound') this.soundChanged = true;
    this.engine.hold(what, detail);
  }

  /** The buttons on Tonight, from this screen or from the phone. */
  steer({ op, ...p }) {
    if (op === 'stop_alarm') {
      if (this.pcRings || this.link.status.pcAlarm) this.link.command('wake_sound', { on: false });
      this.pcRings = false;
      return this.engine.stopAlarm({ id: p.id || null, againInMin: Number(p.againInMin) || 0, by: p.by || 'button' });
    }
    if (op === 'back_to_schedule') {
      this.engine.backToSchedule(p.what || null);
      if (!p.what || p.what === 'volume') this._usualVolume();
      return true;
    }
    if (op === 'volume') return this.byHand('volume', { pct: Number(p.pct) });
    if (op === 'sound') return this.byHand('sound', { mode: p.mode });
    if (op === 'by_hand') return this.byHand(p.what, p);
    if (op === 'path') return this._path();
    if (op === 'calm') {
      this.sound.calm(!!p.on, () => (this.changed(), this._tell()));
      this._tell();
      return true;
    }
    if (op === 'awake') return void this.engine.awakeForSure() || true;
    if (op === 'dark') return this.dark(p.on !== false);
    if (op === 'stop') return this.end();
    return false;
  }

  /** Light to walk by: soft red for ten minutes, then the schedule again by itself. */
  _path() {
    this.byHand('light');
    this.link.command('light_hsbk', { hue: 0, saturation: 100, brightnessPct: 12, kelvin: 1500, target: 'both', power: true });
    clearTimeout(this._pathEnd);
    this._pathEnd = setTimeout(() => this.running && this.engine.backToSchedule('light'), 10 * 60000);
    return true;
  }

  // ---------- the room ----------

  _room(command, payload) {
    if (this.soundsOnly) return Promise.resolve({ ok: false });
    if (command === 'bedtime_quiet_lock') {
      this._keepAwake(true);
      setTimeout(() => this.running && this.dark(true), 20000);
      return this._send('windows_quiet_on', {});
    }
    return this._send(command, payload);
  }

  /** The schedule's own steps. One more try when the PC did not answer; the heater looks after itself. */
  async _send(command, payload) {
    const res = await this.link.command(command, { ...payload, auto: true });
    if (!res.ok && !/^(preheat|cold_rescue|send_ir)/.test(command)) {
      setTimeout(() => this.running && this.link.command(command, { ...payload, auto: true }), 5000);
    }
    return res;
  }

  roomIsBack() {
    if (this.running) this.engine.roomIsBack();
  }

  /** Everything the bedroom program needs to take over when this window is gone. */
  async _tell() {
    const n = this.engine.night;
    if (!n || this.soundsOnly) return;
    if (this.telling) return void (this.tellAgain = true);
    this.telling = true;
    this.tellAgain = false;
    this.toldAt = Date.now();
    try {
      const view = { ...this.view, calm: this.sound.calmOn, soundAllowed: this.sound.allowed, test: this.test ? true : undefined };
      const res = await this.link.command('night_state', { id: n.id, plan: n.plan, done: n.done, view });
      if (res.own) this._takeOver(this.engine.night, res.own);
    } finally {
      this.telling = false;
      if (this.tellAgain) this._tell();
    }
  }

  /** What the bedroom program did while this window was away is done, not to be done again. */
  _takeOver(night, own = this.link.status.night?.own) {
    if (!night || !own) return;
    for (const [step, at] of Object.entries(own)) night.done[step] ??= Number(at) || Date.now();
    if (!own.wakeSound || night.alarm) return;
    // The PC rang by itself. If it still does, this page goes on ringing, so its stop button is there.
    const over = !this.link.status.pcAlarm;
    night.alarm = { id: `${night.id}_pc`, startedAt: Number(own.wakeSound), stoppedAt: over ? Date.now() : null, again: null, ...(over ? { stoppedBy: 'button' } : {}) };
    if (!over && this.running) this._alarm({ ring: true, id: night.alarm.id });
  }

  // ---------- the wake sound ----------

  async _alarm({ ring, id }) {
    const s = this.link.settings;
    if (!ring) {
      this.pcRings = false;
      this.sound.ring(false);
      setTimeout(() => this._usualVolume(), 2500);
      return;
    }
    this.rangAt = Date.now();
    this.dark(false);
    this.link.alarmRings(id);
    const kept = load(VOLUME);
    if (kept && !kept.raised && !this.soundsOnly) {
      const loud = Math.min(Math.max(85, kept.usual), kept.usual + Number(s.morningVolumeBoostPct || 0));
      store(VOLUME, { ...kept, raised: true });
      await this.link.command('volume_set', { volumePct: loud, auto: true });
      if (this.link.status.pcMuted) await this.link.command('volume_mute_toggle', { auto: true });
    }
    this.sound.ring(true);
  }

  /** Puts the PC's own volume back where it was at the start of the night. */
  _usualVolume() {
    const kept = load(VOLUME);
    if (!kept || this.soundsOnly || (this.view?.ringing && this.running)) return;
    if (kept.raised || this.link.status.pcVolumePct !== kept.usual) this.link.command('volume_set', { volumePct: kept.usual, auto: true });
    store(VOLUME, { usual: kept.usual });
  }

  // ---------- the morning ----------

  async _finish(night) {
    this.view = null;
    this.pcRings = false;
    this.sound.stopAll();
    this.dark(false);
    this._keepAwake(false);
    this._usualVolume();
    store(VOLUME, null);
    this.changed();
    let summary = null;
    if (!this.soundsOnly) {
      await this.link.command('night_state', { id: night.id, ended: true });
      summary = await this._save(night);
      await this.link.command('windows_quiet_off', { auto: true });
    }
    this._release();
    this.finished(summary);
  }

  async _save(night) {
    // Tried for a few minutes, or stopped before the evening began: not a night.
    const slept = night.detector?.asleepSince;
    if (night.preview || (!slept && night.endedAt < night.plan.bedAt + 60 * 60000)) return null;
    const rows = await this.link.nightRows();
    const s = this._tonight();
    const { summary, timeline } = nightReport(night, rows, {
      allNight: s.allNightAudioEnabled !== false,
      ...(s.has?.sensor === 'radar' ? { sensor: 'radar' } : {}),
      ...(this.test ? { test: this.test } : {}),
      ...(this.soundChanged ? { soundChanged: true } : {}),
    });
    const id = `night_${night.key}`;
    const before = this.link.nights.find((n) => n.id === id)?.summary;
    // Started again after a wrong "end": keep the longer half, and what he filled in.
    if (before?.sleepMin > (summary.sleepMin || 0)) return before;
    const row = {
      id,
      startedAt: new Date(night.startedAt).toISOString(),
      endedAt: new Date(night.endedAt).toISOString(),
      summary: { ...summary, ...(before?.feel ? { feel: before.feel } : {}), ...(before?.tags ? { tags: before.tags } : {}) },
      timeline,
    };
    await this.link.saveNight(row);
    return row.summary;
  }

  // ---------- keep the screen from sleeping ----------

  async _keepAwake(on) {
    this.stayAwake = on;
    if (!on) {
      this.lock?.release().catch(() => {});
      this.lock = null;
      return;
    }
    if (this.link.here && this.link.status.screen?.darkNights) {
      // This PC has shown that it rings with its screen off, and its own program keeps it awake.
      this.lock?.release().catch(() => {});
      this.lock = null;
      return;
    }
    try {
      if (!this.lock || this.lock.released) this.lock = await navigator.wakeLock?.request('screen');
    } catch {}
    if (!this.soundsOnly) this.link.command('turn_screen_off', { delaySec: 1, auto: true }); // for a bedroom program from before 2027
  }
  seenAgain() {
    if (this.stayAwake) this._keepAwake(true);
  }
}
