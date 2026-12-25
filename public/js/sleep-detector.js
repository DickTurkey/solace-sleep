/**
 * sleep-detector.js - Is he asleep right now? From heart rate only.
 *
 * The armband is an optical heart rate sensor. It has no motion sensor, so nothing in here
 * claims to see movement. What it can see:
 *   - heart rate, about once a second
 *   - sometimes the exact gap between beats, which gives beat-to-beat variation
 *   - whether the band is on the skin
 * A sudden rise in heart rate is what a body does when it turns over or wakes up, so
 * "stirs" are counted from those rises and are called that, not movement.
 *
 * Falling asleep is judged strictly on purpose. Saying "asleep" turns the TV and the lamp off,
 * so a slow answer is fine and a wrong one is not.
 *
 * Tested on 31 nights that were also scored in a sleep lab (PhysioNet Sleep-Accel, Walch 2019): it found
 * falling asleep in all of them, and half were within 5 minutes. Being awake again in the night can NOT be
 * read from the pulse: a dream looks just the same. So this never claims it. See notes in results.js.
 */

const EPOCH_MS = 30000;

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a, m = mean(a)) => Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function isRealPulse(r) {
  return !!r && r.present !== false && typeof r.hr === 'number' && Number.isFinite(r.hr) && r.hr >= 30 && r.hr <= 220;
}

export class SleepDetector {
  constructor(saved = null) {
    this.lastT = null;
    this.contact = false;
    this.lastContactT = null;
    this.window = []; // last 3 minutes of {t, hr}
    this.awakeSamples = [];
    this.awakeHr = null;
    this.awakeRmssdSamples = [];
    this.awakeRmssd = null;
    this.firstPulseT = null;

    this.asleep = false;
    this.asleepSince = null;
    this.confidence = 0;
    this.quietSec = 0;
    this.dropSec = 0;
    this.floorSec = 0;

    this.lowHr = null; // lowest 5-minute average while asleep
    this.recentMeans = []; // epoch means, newest last
    this.epoch = null;
    this.epochs = []; // finished 30-second blocks for the whole night
    this.countedJumpT = null;

    this.calmSec = 0; // how long the pulse has been even, without a fresh rise
    this.lastStirT = null;
    this.stirs = 0;
    if (saved) this.restore(saved);
  }

  /** Feed one reading. Gaps are never filled in: a missing minute stays missing. */
  add(reading) {
    const t = reading.t;
    if (this.lastT !== null && t <= this.lastT) return;
    const gapSec = this.lastT === null ? 1 : (t - this.lastT) / 1000;
    const dt = Math.min(gapSec, 5); // time we can vouch for
    this.lastT = t;

    this._closeEpochsUpTo(t);
    if (!isRealPulse(reading)) {
      this.contact = false;
      return;
    }
    if (!this.contact && this.lastContactT !== null && t - this.lastContactT > 60000) {
      // Band was off for a while: old values say nothing about now.
      this.window = [];
    }
    this.contact = true;
    this.lastContactT = t;
    if (this.firstPulseT === null) this.firstPulseT = t;

    const hr = reading.hr;
    const rmssd = typeof reading.rmssd === 'number' && reading.rmssd > 0 && reading.rmssd < 400 ? reading.rmssd : null;
    this.window.push({ t, hr });
    while (this.window.length && t - this.window[0].t > 180000) this.window.shift();
    this._addToEpoch(t, hr, rmssd, dt);

    const w60 = this._values(60000);
    const w12 = this.window.filter((x) => t - x.t <= 12000);
    this.mean60 = mean(w60);
    this.sd60 = w60.length >= 6 ? sd(w60, this.mean60) : null;
    this.rise12 = w12.length >= 2 ? hr - w12[0].hr : 0;

    if (this.asleep) this._watchSleep(t, dt);
    else this._watchForSleep(t, hr, rmssd, dt);
  }

  _values(ms) {
    return this.window.filter((x) => this.lastT - x.t <= ms).map((x) => x.hr);
  }

  _addToEpoch(t, hr, rmssd, dt) {
    if (!this.epoch) this.epoch = { start: Math.floor(t / EPOCH_MS) * EPOCH_MS, hrs: [], rm: [], sec: 0 };
    this.epoch.hrs.push(hr);
    if (rmssd !== null) this.epoch.rm.push(rmssd);
    this.epoch.sec += dt;
  }

  _closeEpochsUpTo(t) {
    if (!this.epoch || t < this.epoch.start + EPOCH_MS) return;
    const e = this.epoch;
    this.epoch = null;
    if (e.hrs.length < 3) return;
    const m = mean(e.hrs);
    const done = {
      t: e.start,
      hr: Number(m.toFixed(2)),
      sd: Number(sd(e.hrs, m).toFixed(2)),
      hi: Math.max(...e.hrs),
      lo: Math.min(...e.hrs),
      rm: e.rm.length ? Math.round(mean(e.rm)) : null,
      cov: Number(Math.min(1, e.sec / 30).toFixed(2)),
    };
    const prev = this.epochs[this.epochs.length - 1];
    done.jump = prev && e.start - prev.t <= 90000 ? Number((m - prev.hr).toFixed(2)) : 0;
    this.epochs.push(done);
    this.recentMeans.push(m);
    if (this.recentMeans.length > 18) this.recentMeans.shift();
    if (this.asleep) {
      const last5 = this.epochs.slice(-10).filter((x) => e.start - x.t <= 300000);
      if (last5.length >= 8) {
        const avg = mean(last5.map((x) => x.hr));
        if (this.lowHr === null || avg < this.lowHr) this.lowHr = avg;
      }
    }
  }

  /** Newest finished block, but only once, so one jump is not counted twice. */
  _freshJump() {
    const e = this.epochs[this.epochs.length - 1];
    if (!e || e.t === this.countedJumpT || this.lastT - e.t > 62000) return 0;
    this.countedJumpT = e.t;
    return e.jump;
  }

  /** Largest climb and overall drift across the last n blocks. */
  _steadyAcross(n) {
    const a = this.recentMeans.slice(-n);
    if (a.length < n) return { ready: false, climb: 99, drift: 99 };
    let low = a[0];
    let climb = 0;
    for (const v of a) {
      if (v < low) low = v;
      else climb = Math.max(climb, v - low);
    }
    return { ready: true, climb, drift: a[a.length - 1] - a[0] };
  }

  _watchForSleep(t, hr, rmssd, dt) {
    const sinceFirst = (t - this.firstPulseT) / 1000;
    if (sinceFirst < 210 || this.awakeSamples.length < 36) {
      this.awakeSamples.push(hr);
      if (this.awakeSamples.length > 400) this.awakeSamples.shift();
      if (this.awakeSamples.length >= 5) this.awakeHr = median(this.awakeSamples);
    }
    if (rmssd !== null && this.awakeRmssdSamples.length < 20) {
      this.awakeRmssdSamples.push(rmssd);
      if (this.awakeRmssdSamples.length >= 4) this.awakeRmssd = median(this.awakeRmssdSamples);
    }
    if (this.awakeHr === null) return;

    const jump = this._freshJump();
    const bigRise = this.rise12 >= 6.5;
    const smallRise = this.rise12 >= 4.8 || jump >= 3.2;
    if ((bigRise || smallRise || this.quietSec < 75) && hr > this.awakeHr && hr < 122) {
      this.awakeHr = this.awakeHr * 0.9 + hr * 0.1;
    }

    const varied = rmssd !== null && this.awakeRmssd !== null && rmssd >= this.awakeRmssd * 1.28;
    const needDrop = Math.max(5.5, this.awakeHr * 0.085);
    const dropped =
      this.mean60 <= this.awakeHr - needDrop || (varied && this.mean60 <= this.awakeHr - 3.5);
    const nearFloor =
      this.mean60 <= 64 &&
      (this.mean60 <= this.awakeHr - 3.5 ||
        (varied && this.mean60 <= this.awakeHr - 2.5) ||
        (this.awakeHr <= 60 && this.mean60 <= 58 && (this.sd60 ?? 9) <= 1.35 && this.mean60 <= this.awakeHr - 1.5));
    const steady = (this.sd60 ?? 9) <= 3.1;

    if (bigRise) {
      this.quietSec = 0;
      this.dropSec = Math.max(0, this.dropSec - 90);
      this.floorSec = Math.max(0, this.floorSec - 120);
    } else if (smallRise) {
      this.quietSec = Math.max(0, this.quietSec - Math.max(5, dt * 4.5));
      this.dropSec = Math.max(0, this.dropSec - dt * 1.5);
      this.floorSec = Math.max(0, this.floorSec - dt * 1.8);
    } else {
      this.quietSec += dt;
      this.dropSec = dropped && steady ? this.dropSec + dt : Math.max(0, this.dropSec - dt * 0.2);
      this.floorSec = nearFloor && steady ? this.floorSec + dt : Math.max(0, this.floorSec - dt * 0.25);
    }

    const nine = this._steadyAcross(9);
    const eleven = this._steadyAcross(11);
    const byDrop =
      this.dropSec >= 840 && this.quietSec >= 600 && nine.ready && nine.climb <= 2.0 && nine.drift <= 1.0;
    const byFloor =
      this.floorSec >= 1080 && this.quietSec >= 780 && eleven.ready && eleven.climb <= 1.8 && eleven.drift <= 0.8;

    const share = (sec, need, quietNeed, ok) =>
      Math.min(1, sec / need) * 55 + Math.min(1, this.quietSec / quietNeed) * 30 + (ok ? 14 : 0);
    this.confidence = Math.round(
      Math.max(
        share(this.dropSec, 840, 600, nine.ready && nine.climb <= 2.0),
        share(this.floorSec, 1080, 780, eleven.ready && eleven.climb <= 1.8)
      )
    );

    if (byDrop || byFloor) {
      this.asleep = true;
      this.confidence = 100;
      // The proof takes a quarter of an hour, so sleep began before this moment.
      this.asleepSince = t - Math.round(Math.max(byDrop ? this.dropSec : 0, byFloor ? this.floorSec : 0) * 1000);
      this.lowHr = this.mean60;
      this.sleepHr = this.mean60;
      this.calmSec = 0;
    }
  }

  /**
   * Stirs, and how long it has been calm. Calm for ten minutes after he was up means he sleeps again: on the
   * lab nights that was wrong in 3 of 56 real wake-ups. The other way round, "pulse up, so awake", was wrong 13 times out of 14.
   */
  _watchSleep(t, dt) {
    if (this.rise12 >= 7 && (this.lastStirT === null || t - this.lastStirT >= 90000)) {
      this.lastStirT = t;
      this.stirs++;
    }
    if (this.rise12 >= 6.5) this.calmSec = 0;
    else if (this.rise12 >= 4.8) this.calmSec = Math.max(0, this.calmSec - 60);
    else if ((this.sd60 ?? 9) <= 3.6) this.calmSec += dt;
    else this.calmSec = Math.max(0, this.calmSec - dt * 0.5);
  }

  /** Everything needed to carry on after the page was closed or reloaded. */
  /** His usual pulse in the half hour before he fell asleep. Null when there was no such half hour. */
  _lyingAwake() {
    const from = this.asleepSince - 32 * 60000;
    const list = this.epochs.filter((e) => e.t >= from && e.t < this.asleepSince - 2 * 60000).map((e) => e.hr);
    return list.length >= 12 ? median(list) : null;
  }

  snapshot() {
    const { epoch, window, ...rest } = this;
    return JSON.parse(JSON.stringify(rest));
  }

  restore(saved) {
    for (const [k, v] of Object.entries(saved)) if (k in this) this[k] = v;
    this.window = [];
    this.epoch = null;
    this.contact = false;
  }
}
