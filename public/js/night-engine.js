/**
 * night-engine.js - Runs one night, from "Begin sleep" to "everything off".
 *
 * How it stays on schedule:
 *   1. The schedule is worked out from the clock (night-plan.js). It is never "used up" by a change.
 *   2. Anything changed by hand is laid on top as a "hold" for that one thing only.
 *      Changing the lamp holds the lamp. Sound, heat and the alarm carry on.
 *   3. Taking the hold away puts that thing exactly where the schedule has it at this minute.
 *   4. A forgotten hold ends by itself: when he is asleep, and at the latest at sunrise.
 *      The alarm can not be lost to a hold.
 *
 * The whole state is plain data, saved every minute, so a reload or a crash carries on
 * where it was. The engine never touches the page, the network or the sound itself; it only
 * says what should happen. That is also what makes a full night testable in a second.
 */

import {
  buildPlan,
  bedPick,
  planForNow,
  partOfNight,
  scheduledLight,
  bedtimeVolume,
  nightFloor,
  formatTime,
  planSteps,
} from './night-plan.js';
import { realZone, deviceZone, aheadMin, placeOf } from './zone.js';
import { SleepDetector } from './sleep-detector.js';
import { room } from './room.js';

const MIN = 60000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

export const HOLD_LABELS = {
  light: 'Lights',
  sound: 'Sound',
  volume: 'Volume',
  heat: 'Heat',
  tv: 'TV',
};

/** The same names inside a sentence. */
export const holdName = (k) => (k === 'tv' ? 'TV' : HOLD_LABELS[k].toLowerCase());

/**
 * When the pulse looks like lying awake: this far above his calmest sleep, for this long. Tried on 31 nights from a sleep
 * lab: about 3 such moments a night, 1 in 4 of them really awake (the others mostly dreams), and it found 18 of 34 real
 * wake-ups of 3 minutes or more. So it may only do things that do not matter when they are wrong.
 */
const AWAKE = { above: 10, forMin: 2, stayMin: 10 };

const nothing = () => {};

export class NightEngine {
  /**
   * @param {object} io
   * @param {() => number} io.now       clock, replaceable for previews and tests
   * @param {(command: string, payload: object) => void} io.room   something in the bedroom should change
   * @param {(want: object) => void} io.sound  what the sleep sound should be now
   * @param {(alarm: object) => void} io.alarm the wake sound starts or stops
   * @param {(view: object) => void} io.change anything worth redrawing
   * @param {(entry: object) => void} io.log   one line for the night's diary
   * @param {(saved: object) => void} io.save  store this so the night can be picked up again
   * @param {(night: object) => void} io.finish the night is over
   */
  constructor(io = {}) {
    this.io = {
      now: io.now || (() => Date.now()),
      room: io.room || nothing,
      sound: io.sound || nothing,
      alarm: io.alarm || nothing,
      change: io.change || nothing,
      log: io.log || nothing,
      save: io.save || nothing,
      finish: io.finish || nothing,
    };
    this.settings = null;
    this.night = null;
    this.detector = null;
    this.lastSoundKey = '';
    this.lastSavedAt = 0;
  }

  get running() {
    return !!this.night;
  }

  // ---------- start, resume, stop ----------

  start(settings, { early = false, preview = false } = {}) {
    if (this.night) this.stop({ save: false });
    const now = this.io.now();
    this.zone = '';
    this._take(settings);
    const plan = planForNow(this.settings, now);
    if (early && now < plan.winddownAt) {
      const length = plan.bedAt - plan.winddownAt;
      plan.winddownAt = now;
      plan.bedAt = Math.min(plan.bedAt, now + length);
    }
    this.detector = new SleepDetector();
    this.night = {
      v: 1,
      id: `night_${plan.key}_${now.toString(36)}`,
      key: plan.key,
      startedAt: now,
      bedPick: bedPick(this.settings, plan.key),
      early: early ? { winddownAt: plan.winddownAt, bedAt: plan.bedAt } : null,
      preview,
      zone: this.zone,
      plan,
      done: {},
      holds: {},
      asleepAt: null, // moment we were sure
      lampGivenUp: false,
      lightKey: null,
      level: null,
      upFrom: null, // he did something himself in the night, so he is awake
      heatPulses: 0,
      lastPulseAt: null,
      alarm: null,
      upSince: null,
      upAt: null,
      bandOffSince: null,
      soundLog: [],
      diary: [],
    };
    const part = partOfNight(plan, now);
    if (part === 'before') this._say(`Ready. Nothing changes until ${this._time(plan.winddownAt)}.`);
    else if (part === 'winddown') this._say(`Wind-down started. Bedtime is ${this._time(plan.bedAt)}.`);
    else if (part === 'night') this._say(`Past bedtime, so straight to ${this.settings.lightEnabled !== false ? '1% red and ' : ''}your sleep sound. Waking you at ${this._time(plan.wakeAt)}.`);
    else this._say(`Picked up during the sunrise. Waking you at ${this._time(plan.wakeAt)}.`);
    this.tick();
    this._save(true);
    return this.night.id;
  }

  /** Can this saved night still be carried on? */
  static canResume(saved, nowMs = Date.now()) {
    const n = saved?.night;
    return !!(n && n.v === 1 && !n.preview && n.plan && nowMs < n.plan.finishAt && nowMs >= n.startedAt - 60000);
  }

  resume(saved, settings) {
    if (!NightEngine.canResume(saved, this.io.now())) return false;
    this.zone = saved.night.zone || '';
    this._take(settings);
    this.night = JSON.parse(JSON.stringify(saved.night));
    this.detector = new SleepDetector(saved.detector);
    // The room may have changed while the page was gone, so say everything again.
    this.night.lightKey = null;
    this.lastSoundKey = '';
    this._newTimes(this.io.now()); // the times may have been changed from the phone meanwhile
    const gapMin = Math.round((this.io.now() - (saved.savedAt || this.io.now())) / MIN);
    this._say(gapMin >= 2 ? `Carried on with the night after ${gapMin} minutes without the page.` : 'Carried on with the night.');
    const a = this.night.alarm;
    if (a && !a.stoppedAt) {
      if (this.io.now() < this.night.plan.wakeSoundMaxAt) this.io.alarm({ ring: true, id: a.id, resumed: true });
      else this._endAlarm('time');
    }
    this.tick();
    this._save(true);
    return true;
  }

  stop({ save = true, reason = 'button' } = {}) {
    const n = this.night;
    if (!n) return null;
    if (n.alarm && !n.alarm.stoppedAt) this._endAlarm('stop');
    if (n.lastPulseAt && !n.done[`pulseOff${n.heatPulses}`]) this._room('cold_rescue_heat_off', {});
    const now = this.io.now();
    this._say(reason === 'finished' ? 'Night finished.' : 'Night stopped.');
    const record = {
      id: n.id,
      key: n.key,
      startedAt: n.startedAt,
      endedAt: now,
      preview: n.preview,
      plan: n.plan,
      asleepAt: n.asleepAt,
      upAt: n.upAt,
      alarm: n.alarm,
      heatPulses: n.heatPulses,
      soundLog: n.soundLog,
      diary: n.diary,
      epochs: this.detector.epochs,
      detector: {
        awakeHr: this.detector.awakeHr,
        asleepSince: this.detector.asleepSince,
        lowHr: this.detector.lowHr,
        stirs: this.detector.stirs,
      },
    };
    this.night = null;
    this.detector = null;
    this.lastSoundKey = '';
    this.io.sound({ on: false, fadeSec: 3 });
    this.io.save(null);
    this.io.change(this.view());
    if (save) this.io.finish(record);
    return record;
  }

  // ---------- the clock ----------

  /** Call every few seconds. Safe to call late, twice, or after a long pause. */
  tick() {
    const n = this.night;
    if (!n) return;
    const now = this.io.now();
    // The plan has to say what the wake time in the settings says, at every moment. Whatever moved it: put right before anything rings.
    if (!n.preview && buildPlan(this.settings, n.key).wakeAt !== n.plan.wakeAt) {
      this._say(`The plan of this night had the wake-up at ${this._time(n.plan.wakeAt)}. Put right.`);
      this._newTimes(now);
    }
    // Written down every night, so a morning that went wrong can be explained afterwards.
    const ahead = aheadMin(this.zone, now);
    if (!n.preview && ahead !== n.ahead) {
      const first = n.ahead === undefined;
      n.ahead = ahead;
      const by = Math.abs(ahead);
      const off = `${by % 60 ? `${by} minutes` : `${by / 60} ${by === 60 ? 'hour' : 'hours'}`} ${ahead > 0 ? 'ahead' : 'behind'}`;
      if (ahead) this._say(`This computer ${first ? 'is on' : 'changed to'} ${placeOf(deviceZone())} time, ${off}. The night goes by ${placeOf(this.zone)} time.`);
      else this._say(first ? `Times are ${placeOf(this.zone)} time. This computer shows the same.` : `This computer is back on ${placeOf(this.zone)} time.`);
    }
    const { plan, done } = n;
    const s = this.settings;
    const part = partOfNight(plan, now);

    if (part === 'over') {
      this.stop({ reason: 'finished' });
      return;
    }
    if (part === 'before') {
      this.io.change(this.view());
      this._save();
      return;
    }

    this._endOldHolds(part, now);

    this._once('quietAc', s.acEnabled && s.acDisplayLightOff, () => this._room('ac_quiet_arm', { displayOff: true, force: false }));

    if (now >= plan.bedAt && part === 'night') {
      this._once('bedtime', true, () => {
        this._room('bedtime_quiet_lock', {});
        if (!n.asleepAt) this._say(s.lightEnabled !== false ? 'Bedtime. Lamp at 1% red until you are asleep.' : 'Bedtime.');
      });
      this._once('catPadOn', s.catPadEnabled && s.catPadAutoOnAtBedtime, () =>
        this._room('cat_pad_on', { plugIp: s.catPadPlugIp || '' })
      );
      this._once('acNight', s.acEnabled && s.acCoolAtBed && !n.holds.heat && now < plan.heatOnAt - 30 * MIN, () => this._nightAc());
      this._once('bedPadCool', s.bedPadEnabled && s.bedPadPreCoolEnabled && !n.asleepAt, () =>
        this._room('bed_pad_precool', { level: 'high' })
      );
      this._once('tvNight', s.rokuTvEnabled && s.rokuTvNightModeAtBedtime && !n.asleepAt, () =>
        this._room('tv_night_mode_on', { ip: s.rokuTvIp || '', macro: s.rokuTvNightMacro, delayMs: num(s.rokuTvStepDelayMs, 650) })
      );
      // Band never worn tonight: the lamp should not burn all night waiting for a pulse.
      if (!n.asleepAt && !n.lampGivenUp && this.detector.firstPulseT === null && now - Math.max(plan.bedAt, n.startedAt) >= 90 * MIN) {
        n.lampGivenUp = true;
        this._say(`No ${room(s).sensorName} tonight, so the red lamp went off by itself.`);
      }
    }

    this._followSleep(part, now);
    this._morning(part, now);
    this._syncLight();
    this._syncSound(part, now);
    this.io.change(this.view());
    this._save();
  }

  /** One reading from the armband. */
  reading(r) {
    const n = this.night;
    if (!n) return;
    const now = this.io.now();
    // Hours before the wind-down say nothing about falling asleep.
    if (now < n.plan.winddownAt) return;
    this.detector.add({ ...r, t: r.t ?? now });

    // Taking the band off is a clear "I am up", but only when the link is alive and the skin is gone.
    if (r.present === false && r.linkAlive !== false) n.bandOffSince ??= now;
    else n.bandOffSince = null;
  }

  _once(id, allowed, fn) {
    const n = this.night;
    if (!allowed || n.done[id]) return false;
    n.done[id] = this.io.now();
    fn();
    return true;
  }

  // ---------- asleep, awake in the night ----------

  /** He touched a screen in the night, so he is awake for certain. The sound to fall asleep with comes back. */
  awakeForSure() {
    const n = this.night;
    if (!n?.asleepAt || this.settings.allNightAudioEnabled === false) return false;
    const now = this.io.now();
    if (partOfNight(n.plan, now) !== 'night' || (n.upFrom !== null && now - n.upFrom < MIN)) return false;
    n.upFrom = now;
    this.detector.calmSec = 0;
    this._syncSound('night', now);
    this.io.change(this.view());
    this._save(true);
    return true;
  }

  /**
   * A pulse that stays well above his sleeping pulse may be him lying awake, or a dream. Nothing can tell them apart
   * for certain, so all it does is change the sound, slowly and at the same low level. A wrong guess wakes nobody.
   */
  _guessAwake(now) {
    const n = this.night;
    const d = this.detector;
    const high = d.contact && d.lowHr !== null && d.mean60 - d.lowHr >= AWAKE.above;
    if (high) n.highSince ??= now;
    else n.highSince = null;
    if (!n.maybeUp && high && now - n.highSince >= AWAKE.forMin * MIN && now - n.asleepAt >= 20 * MIN) n.maybeUp = now;
    if (n.maybeUp && !high && now - n.maybeUp >= AWAKE.stayMin * MIN && d.calmSec >= 300) n.maybeUp = null;
  }

  _followSleep(part, now) {
    const n = this.night;
    const s = this.settings;
    const d = this.detector;
    if (part !== 'night' && part !== 'winddown') return;

    if (d.asleep && !n.asleepAt && part === 'night') {
      n.asleepAt = now;
      const out = [s.lightEnabled !== false && 'Lamp', s.rokuTvEnabled && s.rokuTvAutoOffOnSleep && 'TV'].filter(Boolean).join(' and ');
      this._say(`Asleep. ${out ? `${out} off, sound` : 'Sound'} down to its night level.`);
      this._drop('light');
      this._drop('tv');
      if (s.rokuTvEnabled && s.rokuTvAutoOffOnSleep) {
        this._room('tv_power_off', { ip: s.rokuTvIp || '', usedNightMode: !!n.done.tvNight });
      }
      this._once('acNight', !n.holds.heat && s.acEnabled && s.acCoolOnSleep, () => this._nightAc());
      this._once('bedPadNight', s.bedPadEnabled, () => this._room('bed_pad_night_level', { level: s.bedPadDeepLevel }));
    }
    if (!n.asleepAt || part !== 'night') return;
    this._guessAwake(now);

    // He was up and is calm again: dark and quiet, without him asking. The pulse alone never turns anything on,
    // because a dream looks the same as being awake.
    if (n.upFrom === null) {
      // The TV may have been put on with its own remote. Looked at twice an hour at most, and only in calm sleep.
      if (s.rokuTvEnabled && s.rokuTvAutoOffOnSleep && !n.holds.tv && d.contact && d.calmSec >= 900 && now - (n.tvLookedAt ?? n.asleepAt) >= 30 * MIN) {
        n.tvLookedAt = now;
        this._room('tv_power_off', { ip: s.rokuTvIp || '', usedNightMode: false });
      }
      return this._coldHelp(now);
    }
    const up = now - n.upFrom;
    const calm = d.contact && up >= 10 * MIN && d.calmSec >= 600;
    if (calm || up >= 60 * MIN) {
      const lamp = !!n.holds.light;
      this._say(calm ? `Asleep again${lamp ? ', so the lamp is off again' : ''}.` : `An hour since you changed something${lamp ? ', so the lamp is off again' : ''}.`);
      n.upFrom = null;
      this._drop('light');
      for (const k of ['sound', 'volume']) if (n.holds[k]?.at >= n.asleepAt && !this._offForGood(k)) this._drop(k);
      // The TV only goes off when he really sleeps, never by the clock.
      if (calm) {
        this._drop('tv');
        n.tvLookedAt = 0;
      }
    }
    this._coldHelp(now);
  }

  /**
   * A short heat pulse when he keeps stirring late in the night and nothing points to being warm.
   * There is no thermometer, so this is careful: at most twice, four minutes, never in the first
   * three hours, never near the morning heat, and never when his pulse suggests he is warm.
   */
  _coldHelp(now) {
    const n = this.night;
    const s = this.settings;
    const d = this.detector;
    if (n.lastPulseAt && !n.done[`pulseOff${n.heatPulses}`] && now - n.lastPulseAt >= 4 * MIN) {
      n.done[`pulseOff${n.heatPulses}`] = now;
      if (s.acSeasonMode === 'winter_heat_hold') this._room('cold_rescue_heat_off', {});
    }
    if (!s.acColdGuardEnabled || !s.acColdGuardOnRestless || n.holds.heat) return;
    if (d.lastStirT !== null && d.lastStirT !== n.countedStir) {
      n.countedStir = d.lastStirT;
      n.stirTimes = [...(n.stirTimes || []), d.lastStirT].filter((t) => now - t <= 20 * MIN);
    }
    const stirs = (n.stirTimes || []).filter((t) => now - t <= 20 * MIN).length;
    const warm = d.lowHr !== null && d.mean60 !== undefined && d.mean60 - d.lowHr >= 6;
    if (
      stirs >= 2 &&
      !warm &&
      n.heatPulses < 2 &&
      now - n.asleepAt >= 180 * MIN &&
      (n.lastPulseAt === null || now - n.lastPulseAt >= 60 * MIN) &&
      n.plan.heatOnAt - now >= 10 * MIN
    ) {
      n.heatPulses++;
      n.lastPulseAt = now;
      n.stirTimes = [];
      if (s.acSeasonMode === 'winter_heat_hold') {
        this._room('cold_rescue_heat', { pulseMin: 4, autoOffMin: 4, source: 'fireplace_only', allowAcHeatFallback: false });
        this._say('You kept stirring, maybe from the cold: four minutes of heat.');
      } else if (s.acColdGuardAction !== 'turn_off') {
        this._room('ac_step_up', { displayOff: s.acDisplayLightOff !== false });
        this._say('You kept stirring, maybe from the cold: AC one step warmer.');
      }
    }
  }

  _nightAc() {
    const s = this.settings;
    this._room(s.acSeasonMode === 'winter_heat_hold' ? 'ac_winter_hold' : 'ac_sleep_cool', { displayOff: s.acDisplayLightOff !== false });
  }

  // ---------- morning ----------

  _morning(part, now) {
    const n = this.night;
    const s = this.settings;
    const p = n.plan;
    const within = (from, until) => now >= from && now < until;

    this._once('bedPadOff', s.bedPadEnabled && within(p.bedPadOffAt, p.wakeAt + 15 * MIN), () =>
      this._room('bed_pad_off', {})
    );
    this._once('heatOn', s.heatEnabled !== false && within(p.heatOnAt, p.wakeAt + 5 * MIN), () => {
      this._drop('heat');
      const source = s.heatSource || 'fireplace_only';
      if (s.acEnabled && source === 'fireplace_only') this._room('ac_off', {});
      this._room('preheat_start', {
        source,
        leadTimeMin: Math.round((p.wakeAt - p.heatOnAt) / MIN),
        autoOffMin: clamp(Math.round((p.heatOffAt - now) / MIN) + 5, 10, 150),
      });
      this._say('Heat on, so the room is warm when you get up.');
    });
    this._once(
      'acBoostOff',
      n.done.heatOn && s.heatSource === 'both_boost' && now - n.done.heatOn >= Math.max(3, num(s.heatAcBoostShutoffMin, 10)) * MIN,
      () => this._room('ac_heat_boost_off', {})
    );
    this._once('downstairsOn', s.downstairsHeatEnabled !== false && within(p.downstairsOnAt, p.wakeAt + 5 * MIN), () =>
      this._room('downstairs_heat_on', {})
    );
    if (part === 'sunrise' || part === 'morning') {
      this._once('sunrise', true, () => this._say(`Sunrise started. Full light at ${this._time(p.wakeAt)}.`));
    }

    // The alarm. Nothing done by hand during the night can take it away.
    const wantsSound = s.wakeChimeEnabled !== false || s.dawnChorusEnabled !== false;
    if (wantsSound && !n.done.wakeSound && within(p.wakeSoundAt, p.wakeSoundMaxAt)) {
      n.done.wakeSound = now;
      this._ring();
    }
    if (n.alarm?.again && now >= n.alarm.again && now < p.finishAt) {
      n.alarm.again = null;
      this._ring();
    }
    if (n.alarm && !n.alarm.stoppedAt && now - n.alarm.startedAt >= 22 * MIN) this._endAlarm('time');

    // With heat before waking the AC went off for that. Without it, whatever started the AC also ends it.
    this._once('acOff', n.done.acNight && !n.done.heatOn && !n.holds.heat && within(p.wakeAt, p.finishAt), () => this._room('ac_off', {}));
    this._once('catPadOff', n.done.catPadOn && s.catPadAutoOffAtWake !== false && now >= p.catPadOffAt, () =>
      this._room('cat_pad_off', { plugIp: s.catPadPlugIp || '' })
    );
    this._once('downstairsOff', n.done.downstairsOn && now >= p.downstairsOffAt, () => this._room('downstairs_heat_off', {}));
    this._once('heatOff', n.done.heatOn && now >= p.heatOffAt, () => {
      this._room('preheat_off', { source: s.heatSource || 'fireplace_only' });
      this._drop('heat');
    });
    this._once('allOff', !!p.allOffAt && now >= p.allOffAt, () => {
      n.holds = {};
      this._room('master_all_off', { targets: s.masterAllOffTargets || {}, from: 'night' });
      this._say('Everything off.');
    });

    if (now < p.wakeAt) return;
    // Up and about: band off, or a pulse that is clearly out of bed.
    const d = this.detector;
    const upPulse = d.contact && d.lowHr !== null && d.mean60 - d.lowHr >= 12;
    if (upPulse) n.upSince ??= now;
    else n.upSince = null;
    // A radar can lose a sleeping person for a while. So it waits longer, and never stops the wake sound.
    const radar = s.has?.sensor === 'radar';
    const bandOff = n.bandOffSince !== null && now - n.bandOffSince >= (radar ? 180000 : 20000);
    if (!n.upAt && (bandOff || (n.upSince && now - n.upSince >= 60000))) {
      n.upAt = now;
      this._say(bandOff ? (radar ? 'You are out of bed, good morning.' : 'Band off, good morning.') : 'You are up, good morning.');
      if (bandOff && !radar && n.alarm && !n.alarm.stoppedAt && now - n.alarm.startedAt >= 60000) this._endAlarm('band');
      if (s.rokuTvEnabled && s.rokuTvMorningRestore && (!s.rokuTvOnlyRestoreIfUsed || n.done.tvNight)) {
        this._room('tv_morning_restore', {
          ip: s.rokuTvIp || '',
          macro: s.rokuTvNormalMacro,
          delayMs: num(s.rokuTvStepDelayMs, 650),
          wakeWaitSec: 6,
        });
      }
      const by = bandOff ? s.pandoraTriggerOnBandOff !== false : s.pandoraTriggerOnMoving !== false;
      if (s.pandoraEnabled && by) n.musicAt = now + Math.max(0, num(s.pandoraDelayAfterWakeMin, 5)) * MIN;
    }
    this._once('music', n.musicAt && now >= n.musicAt && (!p.allOffAt || now < p.allOffAt - MIN), () => {
      if (n.alarm && !n.alarm.stoppedAt) this._endAlarm('music');
      this._room('pandora_play', { stationUrl: s.pandoraStationUrl || '', volumePct: num(s.pcSpeakerVolumePct, 55) });
      this._say('Your morning music is on.');
    });
  }

  _ring() {
    const n = this.night;
    const now = this.io.now();
    n.alarm = { id: `${n.id}_${now.toString(36)}`, startedAt: now, stoppedAt: null, again: null };
    this.io.alarm({ ring: true, id: n.alarm.id, wakeAt: n.plan.wakeAt });
    this._say('Wake sound on.');
    this._save(true);
  }

  _endAlarm(by) {
    const n = this.night;
    if (!n?.alarm || n.alarm.stoppedAt) return false;
    n.alarm.stoppedAt = this.io.now();
    n.alarm.stoppedBy = by;
    this.io.alarm({ ring: false, id: n.alarm.id, by });
    this._save(true);
    return true;
  }

  /** Stops the wake sound and nothing else. An old popup can not stop another day's alarm. */
  stopAlarm({ id = null, againInMin = 0, by = 'button' } = {}) {
    const n = this.night;
    if (!n?.alarm || n.alarm.stoppedAt) return false;
    if (id && id !== n.alarm.id) return false;
    this._endAlarm(by);
    if (againInMin > 0) {
      n.alarm.again = this.io.now() + againInMin * MIN;
      this._say(`Wake sound off. It rings again at ${this._time(n.alarm.again)}.`);
    } else {
      this._say('Wake sound off. Lights, heat and the rest keep going.');
    }
    this.io.change(this.view());
    this._save(true);
    return true;
  }

  // ---------- light and sound follow the schedule ----------

  _syncLight(force = false) {
    const n = this.night;
    if (!n || n.holds.light) return;
    const now = this.io.now();
    const want = scheduledLight(this.settings, n.plan, now, { asleep: !!n.asleepAt, lampGivenUp: n.lampGivenUp });
    if (!want) return;
    const p = n.plan;
    const key =
      want.kind === 'sunset' ? `sunset:${p.winddownAt}:${p.bedAt}`
      : want.kind === 'sunrise' ? `sunrise:${p.wakeAt}:${want.payload.maxPct}`
      : want.kind === 'day' ? `day:${want.payload.brightnessPct}`
      : want.kind;
    if (!force && key === n.lightKey) return;
    n.lightKey = key;
    this._room(want.command, want.payload);
  }

  /** He is up and picked a sound or a level himself, so he wants to hear it. */
  _wantsSound() {
    const n = this.night;
    return n.upFrom !== null && ['sound', 'volume'].some((k) => n.holds[k]?.at >= n.asleepAt);
  }

  /** Awake in the night for certain, and he wants to hear it. */
  _upNow() {
    return !!this.night.asleepAt && (this._wantsSound() || (this.night.upFrom !== null && this.settings.allNightAudioEnabled !== false));
  }

  /** Sound level right now: rises to bedtime, eases down as he settles, low while asleep. */
  _levelNow(part, now) {
    const n = this.night;
    const s = this.settings;
    const top = n.holds.volume ? n.holds.volume.pct : bedtimeVolume(s, n.plan, now);
    if (part === 'winddown') return top;
    const floor = Math.max(1, top * nightFloor(s));
    if (n.asleepAt) return part === 'night' && this._upNow() ? top : floor;
    if (n.holds.volume) return top; // he picked this level while awake: leave it until he sleeps
    const byTime = Math.min(0.65, ((now - n.plan.bedAt) / (35 * MIN)) * 0.65);
    const byPulse = this.detector.confidence / 100;
    const target = top - Math.max(byTime, byPulse) * (top - floor);
    // Before sleep the level only ever goes down.
    return n.level !== null && n.levelTop === top ? Math.min(n.level, target) : target;
  }

  /**
   * "Sound all night": from the wind-down until the wake sound there is always one of the two sounds.
   * Asleep, or no armband tonight: the deep-sleep sound. Awake again: the fall-asleep sound.
   */
  _allNight(part, now) {
    const n = this.night;
    if (this.settings.allNightAudioEnabled === false) return false;
    if (part === 'sunrise') return !n.done.wakeSound && !n.alarm && !n.quietMorning;
    return part === 'winddown' || part === 'night';
  }
  _deepNow(part) {
    const n = this.night;
    const deep = this.settings.deepSoundMode;
    if (!deep || deep === 'same' || part === 'winddown' || n.holds.sound?.mode) return null;
    if (!n.asleepAt) return n.lampGivenUp ? deep : null;
    return part === 'night' && (n.upFrom !== null || n.maybeUp) ? null : deep;
  }

  _syncSound(part, now, force = false) {
    const n = this.night;
    const s = this.settings;
    const mode = n.holds.sound ? n.holds.sound.mode : s.onsetSoundMode;
    const awake = part === 'night' && this._upNow();
    const allNight = this._allNight(part, now);
    const asleepQuiet = n.asleepAt && !allNight && !awake;
    const on = !!mode && mode !== 'off' && (part === 'winddown' || part === 'night' || allNight) && !asleepQuiet;
    const deep = on && allNight ? this._deepNow(part) : null;
    let want;
    if (!on) {
      want = { on: false, fadeSec: part === 'sunrise' || part === 'morning' ? 18 : n.asleepAt && mode !== 'off' ? num(s.onsetFadeOutSec, 45) : 3 };
    } else {
      n.level = this._levelNow(part, now);
      n.levelTop = n.holds.volume ? n.holds.volume.pct : bedtimeVolume(s, n.plan, now);
      want = {
        on: true,
        mode,
        levelPct: Math.max(1, Math.round(n.level)),
        asleep: !!n.asleepAt,
        up: awake,
        ...(deep ? { deep } : {}),
      };
    }
    const key = JSON.stringify([want.on, want.mode, want.levelPct, want.asleep, want.up, want.deep]);
    if (!force && key === this.lastSoundKey) return;
    this.lastSoundKey = key;
    const last = n.soundLog[n.soundLog.length - 1];
    n.playing = want.on ? want.deep || want.mode : 'off';
    const playing = want.on ? want.mode : 'off'; // the report is about the sound he fell asleep with
    if (!last || last.mode !== playing) n.soundLog.push({ t: now, mode: playing });
    this.io.sound({ ...want, resync: force });
  }

  /** The bedroom program was away and is back: tell it again what the room should look like. */
  roomIsBack() {
    if (!this.night || partOfNight(this.night.plan, this.io.now()) === 'before') return;
    this._syncLight(true);
  }

  // ---------- changes by hand ----------

  /**
   * He changed something himself. Only that thing leaves the schedule.
   * light: {}   sound: {mode}   volume: {pct}   heat: {device, on}   tv: {}
   */
  hold(what, detail = {}) {
    const n = this.night;
    if (!n || !(what in HOLD_LABELS)) return false;
    const now = this.io.now();
    const part = partOfNight(n.plan, now);
    if (part === 'before') return false; // the schedule has not started, nothing to hold
    n.holds[what] = { ...detail, at: now };
    if (n.asleepAt && part === 'night') {
      n.upFrom = now;
      this.detector.calmSec = 0;
    }
    if (what === 'light') n.lightKey = null;
    if (what === 'volume' || what === 'sound') {
      if (what === 'volume') n.holds.volume.pct = clamp(Math.round(num(detail.pct, 24)), 1, 100);
      this._syncSound(part, now);
    }
    this.io.change(this.view());
    this._save(true);
    return true;
  }

  /** Back to schedule: for one thing, or for everything when nothing is named. */
  backToSchedule(what = null) {
    const n = this.night;
    if (!n) return [];
    const now = this.io.now();
    const part = partOfNight(n.plan, now);
    const released = (what ? [what] : Object.keys(n.holds)).filter((k) => n.holds[k]);
    const heat = n.holds.heat;
    for (const k of released) delete n.holds[k];
    if (part === 'before') return released;
    if (!what || what === 'light') {
      n.lightKey = null;
      this._syncLight(true);
    }
    if (!what || what === 'volume' || what === 'sound') {
      n.level = null;
      this._syncSound(part, now, true);
    }
    if ((!what || what === 'heat') && heat) {
      const heatTime = this.settings.heatEnabled !== false && now >= n.plan.heatOnAt && now < n.plan.heatOffAt;
      if (heat.device === 'fireplace' && heat.on !== heatTime) {
        const source = this.settings.heatSource || 'fireplace_only';
        if (heatTime) this._room('preheat_start', { source, autoOffMin: clamp(Math.round((n.plan.heatOffAt - now) / MIN) + 5, 10, 150) });
        else this._room('preheat_off', { source: 'fireplace_only' });
      }
      if (heat.device === 'ac' && this.settings.acEnabled && n.done.acNight && part === 'night' && now < n.plan.heatOnAt) this._nightAc();
    }
    if (released.length) {
      this._say(`Back on schedule: ${released.map(holdName).join(', ')}.`);
    }
    this.io.change(this.view());
    this._save(true);
    return released;
  }

  /** Quietly lets go of a hold. Whatever the schedule wants next is applied by the normal sync. */
  _drop(what) {
    const n = this.night;
    if (!n.holds[what]) return;
    delete n.holds[what];
    if (what === 'light') n.lightKey = null;
  }

  /** With "Sound all night" on, "Sound off" means off for the rest of this night. Otherwise it would come back by itself. */
  _offForGood(what) {
    return what === 'sound' && this.night.holds.sound?.mode === 'off' && this.settings.allNightAudioEnabled !== false;
  }

  _endOldHolds(part, now) {
    const n = this.night;
    if (part !== 'sunrise' && part !== 'morning') return;
    // Holds made before the sunrise end at the sunrise. Holds made after it are his morning, so they stay.
    for (const [what, h] of Object.entries(n.holds)) {
      if (h.at < n.plan.sunriseAt) {
        if (this._offForGood(what)) n.quietMorning = true;
        this._drop(what);
      }
    }
  }

  /** Settings changed while the night runs: same night, new times. Finished steps are not repeated. */
  updateSettings(settings) {
    this._take(settings);
    const n = this.night;
    if (!n) return;
    this._newTimes(this.io.now());
    this.tick();
    this._save(true);
  }

  /** A night keeps the time zone it began in, unless he picks another one himself. The computer may change its mind, the night does not. */
  _take(settings) {
    this.zone = realZone(settings.timeZone) || this.zone || deviceZone();
    this.settings = { ...settings, timeZone: this.zone };
    if (this.night) this.night.zone = this.zone;
  }
  _time(ms) {
    return formatTime(ms, this.zone);
  }

  _newTimes(now) {
    const n = this.night;
    const before = n.plan;
    const plan = buildPlan(this.settings, n.key);
    const pick = bedPick(this.settings, n.key);
    const picked = pick !== (n.bedPick ?? null);
    n.bedPick = pick;
    if (picked || (!n.early && plan.bedAt !== before.bedAt)) n.early = this._newEvening(before, plan, now);
    if (n.early) Object.assign(plan, n.early);
    n.plan = plan;
    if (plan.bedAt !== before.bedAt) {
      this._say(`Bedtime is now ${this._time(plan.bedAt)}.`);
      if (plan.bedAt > now) {
        delete n.done.bedtime;
        n.lampGivenUp = false;
      }
    }
    if (plan.wakeAt !== before.wakeAt) {
      this._say(`Wake time is now ${this._time(plan.wakeAt)}.`);
      if (n.alarm && !n.alarm.stoppedAt && plan.wakeSoundAt > now) this._endAlarm('moved');
      // Moved later after a step already ran: that step belongs to the new time again.
      if (plan.wakeSoundAt > now) delete n.done.wakeSound;
      if (plan.sunriseAt > now) delete n.done.sunrise;
      if (plan.heatOnAt > now && n.done.heatOn) {
        this._room('preheat_off', { source: this.settings.heatSource || 'fireplace_only' });
        delete n.done.heatOn;
        delete n.done.heatOff;
      }
      if (plan.downstairsOnAt > now && n.done.downstairsOn) {
        this._room('downstairs_heat_off', {});
        delete n.done.downstairsOn;
        delete n.done.downstairsOff;
      }
    }
  }

  /**
   * Another bedtime while the night runs. Light and sound go to where they belong for the new time.
   * An evening that has begun stays begun: when the new time is far off, the dimming starts over from now.
   * Once he sleeps, or in the morning, the evening is over and stays as it was.
   */
  _newEvening(before, plan, now) {
    if (this.night.asleepAt || now >= before.sunriseAt) return { winddownAt: before.winddownAt, bedAt: before.bedAt };
    if (now < before.winddownAt || now >= plan.winddownAt) return null;
    return { winddownAt: now, bedAt: plan.bedAt };
  }

  // ---------- out to the page ----------

  view() {
    const n = this.night;
    if (!n) return { running: false };
    const now = this.io.now();
    const part = partOfNight(n.plan, now);
    const d = this.detector;
    const next = planSteps(this.settings, n.plan).find((x) => x.at > now) || null;
    let state = 'waiting';
    if (part === 'winddown') state = 'winddown';
    else if (part === 'night') state = !n.asleepAt ? 'settling' : n.upFrom !== null ? 'awake' : 'asleep';
    else if (part === 'sunrise') state = 'sunrise';
    else if (part === 'morning') state = 'morning';
    return {
      running: true,
      id: n.id,
      key: n.key,
      preview: n.preview,
      part,
      state,
      startedAt: n.startedAt,
      asleepAt: n.asleepAt,
      confidence: n.asleepAt ? 100 : d.confidence,
      holds: Object.fromEntries(Object.entries(n.holds).map(([k, h]) => [k, { ...h }])),
      ringing: !!(n.alarm && !n.alarm.stoppedAt),
      alarmId: n.alarm && !n.alarm.stoppedAt ? n.alarm.id : null,
      ringsAgainAt: n.alarm?.again || null,
      wakeAt: n.plan.wakeAt,
      bedAt: n.plan.bedAt,
      bedPick: n.bedPick,
      winddownAt: n.plan.winddownAt,
      allOffAt: n.plan.allOffAt,
      finishAt: n.plan.finishAt,
      sound: n.holds.sound ? n.holds.sound.mode : this.settings.onsetSoundMode,
      playing: n.playing || null,
      levelPct: n.level === null ? null : Math.round(n.level),
      next: next ? { at: next.at, title: next.title } : null,
      bandOn: d.contact,
    };
  }

  _room(command, payload) {
    this.io.room(command, { ...payload, auto: true });
  }

  _say(text) {
    const entry = { t: this.io.now(), text };
    this.night.diary.push(entry);
    if (this.night.diary.length > 120) this.night.diary.shift();
    this.io.log(entry);
  }

  _save(force = false) {
    const now = this.io.now();
    if (!force && now - this.lastSavedAt < MIN) return;
    this.lastSavedAt = now;
    if (!this.night || this.night.preview) return;
    this.io.save({ savedAt: now, night: this.night, detector: this.detector.snapshot() });
  }
}
