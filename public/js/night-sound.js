/**
 * night-sound.js - Plays what the night asks for: the sleep sound, the calming sound and the wake sound.
 */
import { SolaceAudioEngine } from './audio-engine.js';

/** `proof`: what real studies say about this kind of sound. See science.js for the sources. */
export const PROOF = {
  music: 'Best studied: slow, wordless music at bedtime',
  none: 'No solid evidence, a matter of taste',
  against: 'Fine at bedtime. All night it costs REM',
  own: 'Slow and wordless works best. No songs you know',
};
export const SOUNDS = [
  { id: 'studio_hypnotic_master', name: 'Slow chords', what: 'Wordless and always a little different', proof: 'music' },
  { id: 'studio_file_master', name: 'Studio recording', what: 'The recorded bedtime piece, on repeat', proof: 'music' },
  { id: 'cello_harmonic_drone', name: 'Cello', what: 'Long, low notes', proof: 'none' },
  { id: 'steady_rain', name: 'Rain', what: 'Steady, without thunder', proof: 'none' },
  { id: 'airplane_cabin', name: 'Airplane cabin', what: 'The even roar inside a plane at night', proof: 'none' },
  { id: 'biometric_rem_hum', name: 'Warm hum', what: 'Deep and even', proof: 'none' },
  { id: 'brown_masking', name: 'Brown noise', what: 'Deep noise that covers other sounds', proof: 'none' },
  { id: 'pink_masking', name: 'Pink noise', what: 'Even noise that covers other sounds', proof: 'against' },
  { id: 'stereo_sleep_tones', name: 'Drifting tones', what: 'A soft pad with slow waves in it', proof: 'none' },
  { id: 'custom_track', name: 'Your own track', what: 'A file you pick on the bedroom PC', proof: 'own' },
  { id: 'off', name: 'No sound', what: 'Silence', proof: null },
];
/** The sound for the hours of sleep, for "Sound all night". */
export const DEEP_SOUNDS = [
  ['steady_rain', 'Rain'],
  ['airplane_cabin', 'Airplane cabin'],
  ['pink_masking', 'Pink noise'],
  ['same', 'The same as at bedtime'],
];
/** From one sound to the other takes twice this long. Both play in the middle. */
export const CHANGE_SEC = 30;
export const soundName = (id) => SOUNDS.find((s) => s.id === id)?.name || (id ? 'Another sound' : 'No sound');

export class NightSound {
  constructor(settings) {
    this.settings = settings; // a function, so it is always the newest
    this.engine = new SolaceAudioEngine();
    this.want = null;
    this.ringing = false;
    this.calmOn = false;
    this.trying = null; // sound being tried in Settings
  }

  /** False when the browser waits for a tap before it plays anything. */
  get allowed() {
    return !this.engine.ctx || this.engine.ctx.state === 'running';
  }

  async unlock() {
    await Promise.race([this.engine.ensureContext({ freshIfStale: true }), new Promise((r) => setTimeout(r, 1800))]).catch(() => {});
    return this.engine.ctx?.state === 'running';
  }

  /** One thing at a time, in order, so a fast series of changes can not leave two sounds playing. */
  _line(fn) {
    this._queue = (this._queue || Promise.resolve()).then(fn).catch((e) => console.warn('Sound:', e?.message || e));
    return this._queue;
  }

  // ---------- the sleep sound ----------

  sleepSound(want) {
    this.want = want;
    this._line(() => this._follow(want));
  }

  /** Called every few seconds in a night: when there should be a sound and none is playing, start it again. */
  check() {
    const e = this.engine;
    const gone = this.want?.on && !this.trying && !e.bed && !(e.isOnsetPlaying && !e._onsetFadingOut);
    if (!gone) return void (this._gone = 0);
    this._gone = (this._gone || 0) + 1;
    if (this._gone < 4) return; // it may just be starting
    this._gone = 0;
    this._line(() => this._follow(this.want));
  }

  async _follow(want) {
    if (want !== this.want) return; // something newer is waiting
    const e = this.engine;
    const s = this.settings();
    if (!want.on) {
      e.stopSyncedPacer(Math.min(6, want.fadeSec));
      if (e.isOnsetPlaying) e.fadeOutOnset(want.fadeSec);
      e.stopBed(want.fadeSec);
      return;
    }
    e.setNightGuard(true);
    if (want.deep) {
      // The deep-sleep sound comes up first. Only when it is there does the other one go, so it is never silent in between.
      e.setOnsetVolume(want.levelPct, 12);
      await e.startBed(want.deep, want.levelPct, e.isOnsetPlaying ? CHANGE_SEC : 4);
      if (e.isOnsetPlaying) e.fadeOutOnset(CHANGE_SEC, CHANGE_SEC);
      if (e.pacerRunning) e.stopSyncedPacer(20);
      return e.startKeepAlive(true);
    }
    const night = want.asleep && !want.up;
    const same = e.onsetModeRunning === want.mode && !e._onsetFadingOut;
    if (!same) {
      await e.startOnsetSound(want.mode, {
        volumePct: want.levelPct,
        bioStage: night ? 'nrem_light' : 'onset',
        overnightHorizon: night,
        outputDevice: s.audioOutputDevice,
        fadeInSec: e.bed ? CHANGE_SEC : want.resync ? 2 : 6,
      });
      e.stopBed(CHANGE_SEC, CHANGE_SEC);
    } else {
      e.stopBed(CHANGE_SEC);
      e.setOnsetVolume(want.levelPct, want.resync ? 1 : night ? 12 : 3);
      if (night) e.settleForNight();
      else if (want.up) e.warmUpAgain();
    }
    const layer = s.syncedPacerEnabled && !night && want.mode !== 'custom_track';
    if (layer && !e.pacerRunning) {
      await e.startSyncedPacer({ style: s.syncedPacerStyle, depthPct: s.syncedPacerDepthPct, stage: 'onset', outputDevice: s.audioOutputDevice });
    } else if (!layer && e.pacerRunning) {
      e.stopSyncedPacer(20);
    }
    await e.startKeepAlive(true);
  }

  // ---------- the wake sound ----------

  ring(on) {
    if (this.ringing === on) return this._queue;
    this.ringing = on;
    return this._line(async () => {
      const e = this.engine;
      const s = this.settings();
      if (!on) {
        e.stopWakeChime(1.2);
        e.stopDawnChorus(1.2);
        return;
      }
      e.stopCalmRescue(1);
      await e.ensureContext();
      if (s.dawnChorusEnabled !== false) await e.startDawnChorus({ maxVolPct: s.dawnChorusMaxVolPct, instant: true });
      if (s.wakeChimeEnabled !== false) await e.playGentleWakeChime(s.wakeChimeVolumePct, { fadeInSec: 6, durationSec: 22 * 60 });
    });
  }

  // ---------- calm me ----------

  calm(on, changed = () => {}) {
    this.calmOn = on;
    return this._line(async () => {
      if (!on) return this.engine.stopCalmRescue(6);
      const s = this.settings();
      await this.engine.startCalmRescue({
        volumePct: s.calmRescueVolumePct,
        durationSec: 300,
        onEnded: () => {
          this.calmOn = false;
          changed();
        },
      });
    });
  }

  // ---------- trying sounds during the day ----------

  /** Plays one sound for half a minute. The same one again stops it. */
  try(id, changed = () => {}) {
    const again = this.trying === id;
    clearTimeout(this._tryEnd);
    this.trying = again ? null : id;
    this._line(async () => {
      const e = this.engine;
      const s = this.settings();
      e.stopOnsetSound(0.5);
      e.stopSyncedPacer(0.3);
      e.stopWakeChime(0.5);
      e.stopDawnChorus(0.5);
      e.stopCalmRescue(0.5);
      if (again) return;
      await e.ensureContext();
      if (id === 'wake') {
        if (s.dawnChorusEnabled !== false) await e.startDawnChorus({ maxVolPct: s.dawnChorusMaxVolPct, instant: true });
        if (s.wakeChimeEnabled !== false) await e.playGentleWakeChime(s.wakeChimeVolumePct, { fadeInSec: 6 });
      } else if (id === 'calm') {
        await e.startCalmRescue({ volumePct: s.calmRescueVolumePct, durationSec: 30, preview: true });
      } else {
        await e.startOnsetSound(id, { volumePct: s.onsetVolumePct, outputDevice: s.audioOutputDevice });
        if (s.syncedPacerEnabled && id !== 'custom_track') await e.startSyncedPacer({ style: s.syncedPacerStyle, depthPct: s.syncedPacerDepthPct });
      }
    });
    if (!again) this._tryEnd = setTimeout(() => this.trying === id && this.try(id, changed), 30000);
    changed();
  }

  stopAll() {
    this.want = null;
    this.ringing = false;
    this.calmOn = false;
    this.trying = null;
    clearTimeout(this._tryEnd);
    return this._line(() => {
      this.engine.setNightGuard(false);
      this.engine.stopAll();
    });
  }
}
