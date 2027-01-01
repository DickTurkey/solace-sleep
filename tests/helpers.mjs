// A pretend night: its own clock, a sleeper whose pulse behaves like a real one, and a list of everything the room was told.
import { NightEngine } from '../public/js/night-engine.js';

export const at = (str) => new Date(str).getTime();

export const SETTINGS = {
  bedtime: '22:30', wakeWindowStart: '06:20', weekendWakeStart: '09:30', weekendSleepInEnabled: true,
  weeklySchedule: Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map((d) => [d, { bedtime: '22:30', wakeTime: d === 'sat' || d === 'sun' ? '09:30' : '06:20' }])),
  sunsetDurationMin: 90, sunriseDurationMin: 15, sunriseMaxPct: 100, lightEnabled: true, sunsetAutoOffOnSleep: true,
  onsetSoundMode: 'pink_masking', onsetVolumePct: 24, allNightWhisperFloorPct: 55, allNightAudioEnabled: true,
  heatEnabled: true, heatLeadTimeMin: 20, heatSource: 'fireplace_only', acEnabled: true, acDisplayLightOff: true,
  acSeasonMode: 'winter_heat_hold', acColdGuardEnabled: true, acColdGuardOnRestless: true,
  downstairsHeatEnabled: true, catPadEnabled: true, catPadAutoOnAtBedtime: true, catPadAutoOffAtWake: true,
  rokuTvEnabled: true, rokuTvAutoOffOnSleep: true, masterAllOffEnabled: true, masterAllOffTime: '07:20',
  wakeChimeEnabled: true, dawnChorusEnabled: true, wakeSoundLeadMin: 2, pandoraEnabled: true, pandoraDelayAfterWakeMin: 5,
};

export function rand(seed = 1) {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}

export class Night {
  constructor(start, settings = SETTINGS, seed = 7) {
    this.t = typeof start === 'number' ? start : at(start);
    this.settings = settings;
    this.room = []; this.sound = []; this.alarms = []; this.log = []; this.saved = null; this.finished = null;
    this.rnd = rand(seed);
    this.sleepFrom = null; this.wakeFrom = null; this.awakeSpells = []; this.band = true;
    this.engine = this.make();
  }
  make() {
    return new NightEngine({
      now: () => this.t,
      room: (c, p) => this.room.push({ t: this.t, c, p }),
      sound: (w) => this.sound.push({ t: this.t, ...w }),
      alarm: (a) => this.alarms.push({ t: this.t, ...a }),
      log: (e) => this.log.push(e),
      save: (s) => { this.saved = s ? JSON.parse(JSON.stringify(s)) : null; },
      finish: (r) => { this.finished = r; },
    });
  }
  begin(opts) { this.engine.start(this.settings, opts); return this; }
  pulse() {
    const n = (k) => (this.rnd() + this.rnd() + this.rnd() - 1.5) * k;
    const awakeNow = this.awakeSpells.some(([a, b]) => this.t >= a && this.t < b);
    const out = this.wakeFrom && this.t >= this.wakeFrom;
    if (out) return Math.round(82 + n(6));
    if (!this.sleepFrom || this.t < this.sleepFrom || awakeNow) return Math.round(68 + n(7));
    const into = (this.t - this.sleepFrom) / 60000;
    const settle = Math.max(0, 1 - into / 12) * 8;
    const cyc = into % 95;
    const rem = cyc > 72;
    return Math.round(53 + settle + (rem ? 5 : 0) + n(rem ? 5 : 1.6));
  }
  /** Run until a clock time, one reading every 2 seconds and one tick every 4. */
  until(when, { step = 2000 } = {}) {
    const end = typeof when === 'number' ? when : at(when);
    let i = 0;
    while (this.t < end) {
      this.t += step;
      if (!this.engine.running) continue;
      if (this.band) this.engine.reading({ t: this.t, hr: this.pulse(), present: true });
      else if (this.band === false) this.engine.reading({ t: this.t, hr: null, present: false });
      if (++i % 2 === 0) this.engine.tick();
    }
    return this;
  }
  cmds(from = 0, to = Infinity) { return this.room.filter((x) => x.t >= from && x.t <= to).map((x) => x.c); }
  first(c, from = 0) { return this.room.find((x) => x.c === c && x.t >= from); }
  last(c) { return [...this.room].reverse().find((x) => x.c === c); }
}
