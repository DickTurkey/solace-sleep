/** Tonight: start the night, see what it is doing, change something, go back to the schedule, stop the wake sound. */
import { h, button, slider, sheet, ask, clock, clockOf, say, choose, timeField, useZone } from '../ui.js';
import { planForNow, timesForDate, fitsTogether, parseClock, bedPick, buildPlan, shiftWords, hoursWords, farOff, wakeNeedsYes } from '../night-plan.js';
import { aheadMin, deviceZone, placeOf, realZone, wall } from '../zone.js';
import { deviceClock } from '../link.js';
import { HOLD_LABELS, holdName } from '../night-engine.js';
import { SOUNDS, DEEP_SOUNDS, soundName } from '../night-sound.js';
import { remPlan } from '../science.js';
import { room } from '../room.js';
import { lampsOn } from './home.js';

const STATE = {
  waiting: 'Ready for tonight',
  winddown: 'Winding down',
  settling: 'Lights low, drift off',
  asleep: 'Asleep',
  awake: 'You are up',
  sunrise: 'Sunrise',
  morning: 'Good morning',
};

const inWords = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

export function tonight(app) {
  return app.night ? running(app, app.night) : idle(app);
}

// ---------- before ----------

function missing(app) {
  const st = app.link.status;
  const r = room(app.link.settings);
  const out = [];
  if (!app.link.online) {
    out.push(['The bedroom PC is not connected.', app.phone ? `Turn it on and open Solace on it. Lights, heat and the ${r.sensorName} need it.` : `Open this page on the bedroom PC to start a night with lights, heat and ${r.sensorName}.`]);
    return out;
  }
  if (app.oldPc) out.push(['The bedroom PC program needs its update.', 'One tap, takes about two minutes. Starting from the phone works after that.', button('Update now', () => app.updatePc())]);
  if (r.radar) {
    if (!st.armbandConnected) out.push(['The radar does not answer.', 'Is it plugged in and on your Wi-Fi? Without it I can not see when you fall asleep.']);
  } else if (r.sensor && !st.armbandConnected) out.push(['The armband is not connected.', 'Put it on and press its button. Without it I can not see when you fall asleep.']);
  else if (r.sensor && !st.armbandPresent) out.push(['The armband is not on your arm yet.', null]);
  if (r.anyLamp && !lampsOn(st)) out.push(['No lamp answers.', 'Is the wall switch on?', button('Look again', () => app.link.command((st.otherLamps?.lamps || []).some((x) => x.use) ? 'lamps_find' : 'discover_lights'), { done: 'Looked again.' })]);
  if (app.link.here && !app.sound.allowed) out.push(['This browser waits for a tap before it plays sound.', null, button('Turn sound on', () => app.sound.unlock())]);
  return out;
}

function idle(app) {
  const s = app.link.settings;
  const now = Date.now();
  const plan = planForNow(s, now);
  const late = now >= plan.winddownAt;
  return h('main', { id: 'page', key: 'idle' },
    h('div', { class: 'now' },
      h('h1', null, late ? 'Time to wind down' : 'Tonight'),
      h('p', null, late ? 'Start picks up where the evening should be by now.' : `Nothing in the room changes before ${clock(plan.winddownAt)}, and only after you press Begin sleep.`)),
    h('dl', { class: 'plan' },
      h('div', null, h('dt', null, 'Lights dim'), h('dd', null, clock(plan.winddownAt))),
      h('div', null, h('dt', null, 'Bed'), h('dd', null, clock(plan.bedAt))),
      h('div', null, h('dt', null, 'Wake'), h('dd', null, clock(plan.wakeAt)))),
    app.updates.ready && h('div', { class: 'note', key: 'newer' }, h('div', null, 'A newer version of Solace is ready.'), button('Update now', () => app.updates.now())),
    clockNotes(app),
    missing(app).map(([what, how, act]) => h('div', { class: 'note', key: what }, h('div', null, what, how && h('small', null, how)), act)),
    button('Begin sleep', () => begin(app, plan), { kind: 'main', big: true }),
    h('section', { class: 'card', key: 'sound', 'aria-label': 'Sound' }, sounds(app)),
    bedTime(app, plan.key),
    wakeTime(app, plan.key),
    mostRem(app),
    app.morning && h('div', { class: 'note', key: 'morning' }, h('div', null, 'Last night is ready.', h('small', null, 'How long you slept, how fast you fell asleep, tossing and turning.')), button('Show my night', () => app.go('nights'))));
}

/** Shown until he answers it once. Everything in it is also in Settings. */
function mostRem(app) {
  const s = app.link.settings;
  const { todo, change } = remPlan(s);
  if (s.remPlanSeen || !todo.length) return null;
  return h('section', { class: 'card', key: 'rem' },
    h('header', null, h('h2', null, 'The night for most REM')),
    h('p', null, 'These settings could be kinder to your REM than what is set now:'),
    h('ul', { class: 'list' }, todo.map(([what, why]) => h('li', { key: what }, h('div', null, what, h('small', null, why))))),
    h('div', { class: 'two' },
      button('Use these', async () => { await app.link.change({ ...change, remPlanSeen: true }); say('Set. You can change each one in Settings.'); }, { kind: 'main' }),
      button('Keep mine', () => app.link.change({ remPlanSeen: true }))));
}

/** This device shows another time than home does. The alarm stays right, but he should know, and only he can say that he moved. */
export function clockNotes(app, done = () => {}) {
  const home = app.link.settings.timeZone;
  const it = app.phone ? 'This phone' : 'This computer';
  const ahead = aheadMin(home);
  const fast = app.phone ? 0 : deviceClock.fastMin;
  return [
    ahead !== 0 && h('div', { class: 'note', key: 'zone' },
      h('div', null, `${it} is set to ${placeOf(deviceZone())} time, ${hoursWords(ahead)} ${ahead > 0 ? 'ahead' : 'behind'}.`, h('small', null, `Solace goes by ${placeOf(home)} time, where it is ${clock(Date.now())} now. So does your alarm.`)),
      h('button', { type: 'button', class: 'btn', onclick: () => {
        app.link.change({ timeZone: deviceZone() });
        done();
      } }, `Switch Solace to ${placeOf(deviceZone())} time`)),
    Math.abs(fast) >= 3 && h('div', { class: 'note bad', key: 'fast' },
      h('div', null, `The clock of this computer is ${hoursWords(fast)} ${fast > 0 ? 'fast' : 'slow'}.`, h('small', null, 'Solace wakes you by it. In Windows: Settings, Time and language, Date and time, Sync now.'))),
  ];
}

/** Two clocks, two answers. Asked once, and only when this device and the website do not agree. */
function whichTime(seen) {
  const at = (zone) => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone });
  return sheet('What time is it right now?', (close) => [
    h('p', null, 'This device and the internet say different things. Your alarm goes by the one you pick.'),
    [deviceZone(), seen].map((zone) => h('button', { type: 'button', class: 'btn main big', key: zone, onclick: () => close(zone) }, `${at(zone)}  (${placeOf(zone)} time)`)),
    h('button', { type: 'button', class: 'btn plain', onclick: () => close() }, 'Not now'),
  ]);
}

/** The night that runs says another time than the box below it. A window with an older version can do that. */
function disagrees(app, n) {
  const right = buildPlan(app.link.settings, n.key).wakeAt;
  if (!n.key || !n.wakeAt || Math.abs(right - n.wakeAt) < 60000) return void (app.wrongSince = 0);
  app.wrongSince ||= Date.now();
  if (Date.now() - app.wrongSince < 20000) return null; // a change needs a moment to get to the bedroom
  return h('div', { class: 'note bad', key: 'disagrees' }, h('div', null, `The night that is running would wake you at ${clock(n.wakeAt)}, not at ${clock(right)}.`,
    h('small', null, 'End the night, close every Solace window on the bedroom PC, open it again and press Begin sleep.')));
}

async function begin(app, plan) {
  // From the first night on the time zone is fixed, so a computer that changes its own can not move the alarm.
  // It is only taken from this device when the website sees the same time here. Otherwise he says which one is right.
  if (!realZone(app.link.settings.timeZone)) {
    const seen = realZone(app.link.seenZone);
    const zone = !seen || aheadMin(seen) === 0 ? deviceZone() : await whichTime(seen);
    if (!zone) return;
    app.link.change({ timeZone: zone });
    useZone(zone);
    plan = planForNow(app.link.settings, Date.now());
  }
  const s = app.link.settings;
  const st = app.link.status;
  const waitFor = Date.now() < plan.winddownAt - 5 * 60000;
  const r = room(s);
  let ledOff = false;
  let tvOn = st.tvRemote?.on === true;
  const askTv = r.tv === 'remote' && s.rokuTvEnabled && !st.tvRemote?.certain;
  const start = await sheet('Before you lie down', (close, again) => [
    wakeLine(app, again),
    clockNotes(app, again),
    h('div', null,
      s.acEnabled && s.acDisplayLightOff && !st.acLedSilenced &&
        h('label', { class: 'row' }, h('span', null, 'The AC display is already dark', h('small', null, 'Tick this if so. Otherwise I press its button, and that would turn it on.')),
          h('input', { type: 'checkbox', class: 'switch', checked: ledOff, onchange: (e) => (ledOff = e.currentTarget.checked) })),
      askTv && h('label', { class: 'row' }, h('span', null, 'The TV is on now', h('small', null, 'Its remote has one button for on and off. So I turn it off later only when I know it is on.')),
        h('input', { type: 'checkbox', class: 'switch', checked: tvOn, onchange: (e) => (tvOn = e.currentTarget.checked) })),
      r.heater && s.heatEnabled !== false && s.heatSource !== 'ac_heat_only' &&
        h('div', { class: 'row' }, h('span', null, r.fireplace ? 'Fireplace heat off, flames on' : `${r.heaterName} off, but ready to go`,
          h('small', null, st.heatCertain ? 'I can make sure of it.' : 'The heat comes on by itself in the morning. That only works when it is off now.')),
        st.heatCertain && button('Make sure', () => app.act('preheat_off', { source: 'fireplace_only', makeSure: true }), { done: 'The heat is off.' })),
      r.sensor && !st.armbandPresent && h('div', { class: 'row' }, r.radar ? h('span', null, 'The radar sees nobody', h('small', null, 'It should once you lie down.')) : h('span', null, 'Armband on', h('small', null, 'It is not sending yet.')))),
    waitFor
      ? [h('button', { type: 'button', class: 'btn main big', onclick: () => close('wait') }, `Start, wait until ${clock(plan.winddownAt)}`), h('button', { type: 'button', class: 'btn', onclick: () => close('early') }, 'Start dimming now')]
      : h('button', { type: 'button', class: 'btn main big', onclick: () => close('wait') }, 'Start'),
    h('button', { type: 'button', class: 'btn plain', onclick: () => close() }, 'Not yet'),
  ]);
  if (!start) return;
  if (askTv && app.link.online) app.link.command('tv_confirm', { on: tvOn });
  return app.beginNight({ early: start === 'early', acLedOff: ledOff });
}

/** The last look at the alarm before the night. Another time than usual stands out, with the way back next to it. */
function wakeLine(app, again) {
  const now = Date.now();
  const { key, wakeAt } = planForNow(app.link.settings, now);
  const t = timesForDate(app.link.settings, key);
  const off = t.wakeMin !== t.plannedWakeMin;
  const usual = clockOf(hhmm(t.plannedWakeMin));
  return h('div', { class: off ? 'note bad' : 'note', key: `wake${off}` },
    h('div', null, `Waking you at ${clock(wakeAt)}, in ${hoursWords((wakeAt - now) / 60000)}`,
      h('small', null, off ? `${shiftWords(t.plannedWakeMin, t.wakeMin)} (${usual}), for this night only. ` : '', `It is ${clock(now)} now.`)),
    off && h('button', { type: 'button', class: 'btn', onclick: () => {
      app.link.change({ tonightWakeOverride: null });
      again();
    } }, `Back to ${usual}`));
}

/** The sound for each part of the night, and whether it plays all night. For every night, until it is changed here. */
function sounds(app) {
  const s = app.link.settings;
  const all = s.allNightAudioEnabled !== false;
  const list = SOUNDS.filter((x) => !['off', 'custom_track'].includes(x.id) || x.id === s.onsetSoundMode);
  return h('div', { key: 'sounds' },
    choose('Falling asleep', s.onsetSoundMode, list.map((x) => [x.id, x.id === 'studio_hypnotic_master' ? `${x.name} (best)` : x.name]), (v) => app.link.change({ onsetSoundMode: v }), { key: 'first' }),
    choose('While you sleep', all ? s.deepSoundMode : 'none', all ? DEEP_SOUNDS : [['none', 'Fades to silence']], (v) => app.link.change({ deepSoundMode: v }), { key: `then${all}`, disabled: !all }),
    h('label', { class: 'row', key: 'all' },
      h('span', null, 'Sound all night'),
      // A sound test that is about this would switch it off again on some nights.
      h('input', { type: 'checkbox', class: 'tick', checked: all, onchange: (e) => {
        const v = e.currentTarget.checked;
        app.link.change({ allNightAudioEnabled: v, ...(v && s.soundTest?.kind === 'silence' ? { soundTest: null } : {}) });
      } })));
}

const hhmm = (min) => {
  const m = (min + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** One time for this night only. The week in Settings stays as it is. */
function thisNight({ key, title, label, min, usual, set }) {
  return h('section', { class: 'card', key },
    h('header', null, h('h2', null, title), h('p', { class: farOff(usual, min) ? 'state wrong' : 'state' }, min !== usual ? `${shiftWords(usual, min)}, this night only` : 'as usual')),
    h('div', { class: 'wake' },
      h('button', { type: 'button', class: 'btn', 'aria-label': `${label}, 15 minutes earlier`, onclick: () => set(hhmm(min - 15)) }, '−15'),
      timeField({ value: hhmm(min), label: `${label} for this night`, set }),
      h('button', { type: 'button', class: 'btn', 'aria-label': `${label}, 15 minutes later`, onclick: () => set(hhmm(min + 15)) }, '+15')),
    min !== usual && button(`Back to ${clockOf(hhmm(usual))}`, () => void set(hhmm(usual)), { kind: 'plain' }));
}

/**
 * A running night has its own bedtime, earlier than planned after "Start dimming now".
 * What he just picked counts at once, also when the PC has not answered yet, so quick taps add up.
 */
function bedTime(app, key, night = null) {
  const s = app.link.settings;
  const t = timesForDate(s, key);
  const at = night && bedPick(s, key) === (night.bedPick ?? null) ? wall(night.bedAt, realZone(s.timeZone)) : null;
  const set = (v) => {
    if (!fitsTogether(parseClock(v), t.wakeMin)) {
      say(`Bed at ${clockOf(v)} does not fit with waking up at ${clockOf(hhmm(t.wakeMin))}. Check AM and PM.`, 'bad');
      return false;
    }
    app.link.change({ tonightBedOverride: !night && v === hhmm(t.plannedBedMin) ? null : { bedtime: v, forDate: key, at: Date.now() } });
  };
  return thisNight({ key: 'bed', title: 'Bed at', label: 'Bedtime', min: at ? at.h * 60 + at.min : t.bedMin, usual: t.plannedBedMin, set });
}

function wakeTime(app, key) {
  const t = timesForDate(app.link.settings, key);
  const usual = clockOf(hhmm(t.plannedWakeMin));
  const set = async (v) => {
    if (!fitsTogether(t.bedMin, parseClock(v))) {
      say(`Waking up at ${clockOf(v)} does not fit with bed at ${clockOf(hhmm(t.bedMin))}. Check AM and PM.`, 'bad');
      return false;
    }
    if (wakeNeedsYes(t.plannedWakeMin, t.wakeMin, parseClock(v))
      && !(await ask(`Wake you at ${clockOf(v)}?`, `That is ${shiftWords(t.plannedWakeMin, parseClock(v))} (${usual}), for this night only.`, `Yes, ${clockOf(v)}`, 'No'))) return false;
    app.link.change({ tonightWakeOverride: v === hhmm(t.plannedWakeMin) ? null : { wakeTime: v, forDate: key } });
  };
  return thisNight({ key: 'wake', title: 'Wake me at', label: 'Wake time', min: t.wakeMin, usual: t.plannedWakeMin, set });
}

// ---------- while it runs ----------

function running(app, n) {
  const held = Object.keys(n.holds || {}).filter((k) => HOLD_LABELS[k]);
  const s = app.link.settings;
  const light = app.link.status.light || {};
  const evening = ['winddown', 'settling', 'awake', 'asleep'].includes(n.state);
  const level = n.holds?.volume?.pct ?? n.levelPct ?? s.onsetVolumePct;
  const sub =
    n.state === 'awake' ? (s.allNightAudioEnabled !== false ? `Dark again by itself once you are calm for ten minutes${s.deepSoundMode === 'same' ? '' : `, with ${soundName(s.deepSoundMode).toLowerCase()}`}.` : 'Dark and quiet again by itself once you are calm for ten minutes.')
    : n.state === 'asleep' ? `Since ${clock(n.asleepAt)}. Waking you at ${clock(n.wakeAt)}.`
    : n.next ? `Next: ${n.next.title}, ${clock(n.next.at)}.`
    : `Finishes at ${clock(n.finishAt || n.wakeAt)}.`;
  return h('main', { id: 'page', key: 'running' },
    disagrees(app, n),
    n.ringing && h('section', { class: 'held', key: 'ring' },
      h('h1', null, 'Good morning'),
      button('Stop the sound', () => app.steer({ op: 'stop_alarm', id: n.alarmId }), { kind: 'main', big: true }),
      button('Again in 10 minutes', () => app.steer({ op: 'stop_alarm', id: n.alarmId, againInMin: 10 })),
      h('p', { class: 'ontrack' }, 'Only the sound stops. Lights and heat keep going.')),
    h('div', { class: 'now', key: 'now' },
      h('div', { class: 'clock' }, clock(Date.now())),
      h('h1', null, STATE[n.state] || 'Night'),
      h('p', null, sub),
      n.ringsAgainAt && h('p', null, `Rings again at ${clock(n.ringsAgainAt)}.`)),
    n.pageAway && h('div', { class: 'note', key: 'away' }, h('div', null, 'The window on the bedroom PC is closed.', h('small', null, 'Heat, sunrise and wake sound still happen. The sleep sound does not play.'))),
    app.link.here && !app.sound.allowed && h('div', { class: 'note', key: 'mute' }, h('div', null, 'This browser waits for a tap before it plays sound.'), button('Turn sound on', () => app.soundOn())),
    held.length
      ? h('section', { class: 'held', key: 'held' },
          h('p', null, `You changed the ${inWords(held.map(holdName))}. Everything else follows the schedule.`),
          button('Back to schedule', () => app.steer({ op: 'back_to_schedule' }), { kind: 'main', big: true }),
          held.length > 1 && h('div', { class: 'chips' }, held.map((k) => h('button', { type: 'button', class: 'chip', key: k, onclick: () => app.steer({ op: 'back_to_schedule', what: k }) }, `Only ${holdName(k)}`))))
      : h('p', { class: 'ontrack', key: 'ok' }, 'Everything is on schedule.'),
    evening && h('section', { class: 'card', key: 'sound' },
      h('header', null, h('h2', null, 'Sleep sound'), h('p', { class: 'state' }, n.sound === 'off' || n.playing === 'off' ? 'off' : n.playing && n.playing !== n.sound ? `${soundName(n.playing)} while you sleep` : soundName(n.sound))),
      sounds(app),
      n.sound !== 'off' && slider({ label: 'Volume', value: level, min: 1, move: (v) => app.steer({ op: 'volume', pct: v }, true) }),
      h('div', { class: 'two' },
        n.sound === 'off' ? button('Sound on', () => app.steer({ op: 'back_to_schedule', what: 'sound' })) : button('Sound off', () => app.steer({ op: 'sound', mode: 'off' })),
        button(n.calm ? 'Stop the calming sound' : 'Help me calm down', () => app.steer({ op: 'calm', on: !n.calm }), { kind: n.calm ? 'on' : '' }))),
    h('section', { class: 'card', key: 'light' },
      h('header', null, h('h2', null, 'Light'), h('p', { class: 'state' }, light.on ? `${Math.round(light.bri)}%` : light.on === false ? 'off' : '')),
      h('div', { class: 'three' },
        button('Off', () => app.act('light_off', {}, 'light')),
        button('1% red', () => app.act('light_barely_visible_red', {}, 'light')),
        evening ? button('Bathroom', () => app.steer({ op: 'path' }), { title: 'Soft red light for ten minutes' }) : button('Bright', () => app.act('light_hsbk', { hue: 38, saturation: 0, brightnessPct: 100, kelvin: 5000 }, 'light'))),
      slider({ label: 'Brightness', value: light.on ? Math.round(light.bri) : 0, move: (v) => app.setLight({ bri: v }) })),
    ['waiting', 'winddown', 'settling'].includes(n.state) && bedTime(app, n.key, n),
    wakeTime(app, n.key),
    evening && button('Black screen', () => app.steer({ op: 'dark', on: true })),
    button('End the night', async () => {
      const left = Date.now() < n.wakeAt;
      if (await ask('End the night?', left ? `Then there is no wake sound at ${clock(n.wakeAt)}, and no heat or sunrise.` : 'Heat and lights that are on stay on until you turn them off.', 'End the night', 'Keep it going')) return app.steer({ op: 'stop' });
    }, { kind: 'plain' }));
}

