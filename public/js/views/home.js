/** Home: everything in the bedroom, any time of day. During a night every change here is "by hand", so the schedule waits for it. */
import { h, button, slider, card, chips, sheet, ask, clock, say, choose } from '../ui.js';
import { room } from '../room.js';

const COLORS = [
  ['Red', '#d62617', { hue: 0, sat: 100, kel: 1500 }],
  ['Ember', '#e0671d', { hue: 18, sat: 82, kel: 1800 }],
  ['Candle', '#efa44f', { hue: 30, sat: 38, kel: 1900 }],
  ['Warm', '#f6cf98', { hue: 35, sat: 0, kel: 2700 }],
  ['Neutral', '#f7eddb', { hue: 38, sat: 0, kel: 4000 }],
  ['Daylight', '#dfe9fb', { hue: 38, sat: 0, kel: 6000 }],
];

/** Built-in scenes. Each is a list of ordinary steps, nothing special. */
export const SCENES = [
  { id: 'movie', name: 'Movie', light: { hue: 18, sat: 82, kel: 1800, bri: 12 }, tv: 'on', music: 'stop' },
  { id: 'reading', name: 'Reading', light: { hue: 35, sat: 0, kel: 2700, bri: 60 }, tv: 'off' },
  { id: 'relax', name: 'Relax', light: { hue: 30, sat: 38, kel: 1900, bri: 30 } },
  { id: 'bright', name: 'Bright', light: { hue: 38, sat: 0, kel: 5000, bri: 100 } },
  { id: 'red', name: 'Evening red', light: { hue: 0, sat: 100, kel: 1500, bri: 8 } },
];

export async function runScene(app, s) {
  const steps = [];
  if (s.light) steps.push(app.setLight(s.light));
  if (s.light === false) steps.push(app.act('light_off', {}, 'light'));
  if (s.tv) steps.push(app.act('roku_key', { key: s.tv === 'on' ? 'PowerOn' : 'PowerOff', ip: app.link.settings.rokuTvIp }, 'tv'));
  if (s.music) steps.push(s.music === 'play' ? app.act('pandora_play', { stationUrl: app.link.settings.pandoraStationUrl }) : app.act('pandora_stop'));
  if (s.ac) steps.push(app.act({ cool: 'ac_sleep_cool', heat: 'ac_heat_on', off: 'ac_off' }[s.ac], {}, 'heat', { device: 'ac' }));
  if (s.heat) steps.push(app.heat(s.heat === 'on'));
  const bad = (await Promise.all(steps)).filter((r) => r?.ok === false);
  return bad.length ? { ok: false, message: `${s.name}: ${bad[0].message || 'something did not answer.'}` } : { ok: true };
}

export function home(app) {
  const { link } = app;
  const st = link.status;
  const s = link.settings;
  if (!link.online) {
    return h('main', { id: 'page', key: 'off' }, h('h1', null, 'Home'),
      h('div', { class: 'note bad' }, h('div', null, 'The bedroom PC is not connected.', h('small', null, link.room.seenAt ? `Last seen ${new Date(`${link.room.seenAt.replace(' ', 'T')}Z`).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. ` : '', 'Lights, heat, TV and music go through it, so turn it on first.'))));
  }
  const held = app.night && Object.keys(app.night.holds || {}).length > 0;
  const r = room(s);
  const scenes = SCENES.filter((x) => r.anyLamp || r.tv).map((x) => ({ ...x, light: r.anyLamp ? x.light : undefined, tv: r.tv ? x.tv : undefined, music: r.pandora ? x.music : undefined }));
  const all = [r.anyLamp && 'lights', r.anyHeat && 'heat', r.ac && 'AC', r.tv && 'TV'].filter(Boolean);
  const list = (more) => { const t = [...all, ...more]; return t.length < 2 ? t.join('') : `${t.slice(0, -1).join(', ')} and ${t.at(-1)}`; };
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  return h('main', { id: 'page', class: 'wide', key: 'on' },
    h('h1', null, 'Home'),
    app.night && h('div', { class: held ? 'held' : 'note', key: 'night' },
      h('p', null, held ? 'You changed something, so that part waits. The rest of the night goes on.' : 'A night is running. You can change anything here without breaking it.'),
      held && button('Back to schedule', () => app.steer({ op: 'back_to_schedule' }), { kind: 'main' })),
    h('div', { class: 'chips', key: 'scenes' },
      [...scenes, ...s.scenes].map((x) => h('button', { type: 'button', class: 'chip', key: x.id, onclick: async () => { const r = await runScene(app, x); say(r.ok ? `${x.name} is on.` : r.message, r.ok ? '' : 'bad'); } }, x.name)),
      h('button', { type: 'button', class: 'chip', key: 'new', onclick: () => editScenes(app) }, '+ My scenes')),
    h('div', { class: 'cards' },
      r.anyLamp && light(app, st, s), r.tv === 'roku' && tv(app, st, s), r.tv === 'remote' && remoteTv(app, st), r.heater && heat(app, st, r), ac(app, st, s, r), music(app, st, r), downstairs(app, st, r), r.cats ? cats(app, st, s) : r.plug && nightPlug(app, st, s, r)),
    button('Turn everything off', async () => {
      const ok = await ask('Turn everything off?', app.night ? `${cap(list(['music']))} go off. The night and your wake sound stay.` : `${cap(list([r.downstairs && r.downstairsName.toLowerCase(), 'music'].filter(Boolean)))}.`, 'Everything off');
      if (ok) return app.act('master_all_off', { targets: s.masterAllOffTargets }, 'all', { targets: s.masterAllOffTargets }, 40000);
    }, { big: true, done: 'Sent. Everything is going off.' }));
}

/** Off by itself in a while. Only offered when there is something to turn off. */
function offIn(app, what, on = true) {
  const at = app.link.status.timers?.[what];
  if (at) return h('div', { class: 'row', key: 't' }, h('span', null, `Off at ${clock(at)}`), button('Cancel', () => app.link.command('timer_clear', { what }).then(() => void app.link.look()), { kind: 'plain' }));
  if (!on) return null;
  const set = async (minutes) => {
    const r = await app.link.command('timer_set', { what, minutes });
    say(r.ok ? `Off in ${minutes} minutes.` : r.message, r.ok ? '' : 'bad');
    app.link.look();
  };
  return h('div', { class: 'offin', key: 't' }, h('span', null, 'Off in'), [30, 60, 90].map((m) => h('button', { type: 'button', class: 'chip', key: String(m), 'aria-label': `Off in ${m} minutes`, onclick: () => set(m) }, `${m} min`)));
}

/** Lamps that answer, of every brand. */
export const lampsOn = (st) => (st.lifxCount || 0) + (st.cornerLampConnected ? 1 : 0) + (st.otherLamps?.lamps || []).filter((x) => x.use && x.ok !== false).length;

function light(app, st, s) {
  const l = st.light || {};
  const n = lampsOn(st);
  const near = (c) => l.on && Math.abs((l.sat ?? 0) - c.sat) < 6 && (c.sat < 10 ? Math.abs((l.kel ?? 0) - c.kel) < 350 : Math.abs((((l.hue - c.hue) % 360) + 540) % 360 - 180) < 6);
  return card('Light', !n ? 'no lamp answers' : l.on ? `${Math.round(l.bri)}%` : l.on === false ? 'off' : '',
    h('div', { class: 'two' },
      button('Off', () => app.act('light_off', { target: s.liveLightTarget }, 'light'), { kind: l.on === false ? 'on' : '' }),
      button('On', () => app.setLight({ bri: Math.max(30, app.lamp().bri) }), { kind: l.on ? 'on' : '' })),
    slider({ label: 'Brightness', value: l.on ? Math.round(l.bri) : 0, move: (v) => app.setLight({ bri: v }) }),
    h('div', { class: 'colors', role: 'group', 'aria-label': 'Color' },
      COLORS.map(([name, css, c]) => h('button', { type: 'button', class: 'color', key: name, style: `background:${css}`, 'aria-label': name, title: name, 'aria-pressed': String(near(c)), onclick: () => app.setLight(c) })),
      h('input', { type: 'color', class: 'color', key: 'any', 'aria-label': 'Any color', title: 'Any color', oninput: (e) => app.setLight(fromHex(e.currentTarget.value), true) })),
    st.cornerLampPaired && st.lifxCount > 0 && chips('Which lamp', s.liveLightTarget, [['both', 'Both lamps'], ['lifx', 'Bedside'], ['corner', 'Corner']], (v) => app.link.change({ liveLightTarget: v })),
    offIn(app, 'light', l.on !== false));
}

function fromHex(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const hue = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: Math.round((hue * 60 + 360) % 360), sat: max ? Math.round((d / max) * 100) : 0, kel: 3500 };
}

function tv(app, st, s) {
  const key = (k, text, title) => button(text, () => app.act('roku_key', { key: k, ip: s.rokuTvIp }, 'tv'), { title });
  const on = st.rokuTvPowerMode === 'PowerOn';
  const known = !!st.rokuTvPowerMode;
  return card('TV', !st.rokuTvIp ? 'not found yet' : known ? (on ? 'on' : 'off') : '',
    h('div', { class: 'two' },
      button('Off', () => app.act('roku_key', { key: 'PowerOff', ip: s.rokuTvIp }, 'tv'), { kind: known && !on ? 'on' : '' }),
      button('On', () => app.act('roku_key', { key: 'PowerOn', ip: s.rokuTvIp }, 'tv'), { kind: on ? 'on' : '' })),
    h('details', { class: 'more', key: 'remote' }, h('summary', null, 'Remote'),
      h('div', { class: 'inside' },
        h('div', { class: 'three' }, key('Back', 'Back'), key('Up', '↑', 'Up'), key('Home', 'Home'), key('Left', '←', 'Left'), key('Select', 'OK'), key('Right', '→', 'Right'), key('Info', '✱', 'Options'), key('Down', '↓', 'Down'), key('VolumeMute', 'Mute')),
        h('div', { class: 'two' }, key('VolumeDown', 'Volume −'), key('VolumeUp', 'Volume +')),
        button('Warm picture without blue', () => app.act('tv_night_mode_on', { ip: s.rokuTvIp, macro: s.rokuTvNightMacro, delayMs: s.rokuTvStepDelayMs, force: true }, 'tv', {}, 45000)),
        button('Normal picture', () => app.act('tv_morning_restore', { ip: s.rokuTvIp, macro: s.rokuTvNormalMacro, delayMs: s.rokuTvStepDelayMs, wakeWaitSec: 1 }, 'tv', {}, 45000)))),
    offIn(app, 'tv', on || !known));
}

/** A TV that only has a remote. It can not say whether it is on. */
function remoteTv(app, st) {
  const t = st.tvRemote || {};
  const go = (key) => () => app.act('roku_key', { key }, 'tv');
  return card('TV', t.on === true ? 'on' : t.on === false ? 'off' : 'on or off, I do not know',
    h('div', { class: 'two' },
      t.on === null && !t.certain ? button('It is on now', () => app.link.command('tv_confirm', { on: true }).then((r) => (app.link.look(), r))) : button('Off', go('PowerOff'), { kind: t.on === false ? 'on' : '' }),
      t.on === null && !t.certain ? button('It is off now', () => app.link.command('tv_confirm', { on: false }).then((r) => (app.link.look(), r))) : button('On', go('PowerOn'), { kind: t.on ? 'on' : '' })),
    !t.certain && h('p', { class: 'ontrack' }, 'The TV can not answer. If you used its own remote, tell me here.'),
    offIn(app, 'tv', !!t.on));
}

function heat(app, st, r) {
  const on = st.fireplaceHeatActive;
  const levels = r.fireplace ? st.learnedSlots?.includes('fireplace_heat_1') && st.learnedSlots?.includes('fireplace_heat_2') : st.heatCertain;
  return card(r.heaterName, on ? (st.fireplaceHeatOffAt ? `on until ${clock(st.fireplaceHeatOffAt)}` : 'on') : 'off',
    h('div', { class: 'two' },
      button('Off', () => app.heat(false), { kind: on ? '' : 'on' }),
      button('On', () => app.heat(true), { kind: on ? 'on' : '' })),
    st.heatNote && h('div', { class: 'note bad', key: 'note' }, st.heatNote),
    levels
      ? offIn(app, 'heat', on)
      : h('p', { class: 'ontrack', key: 'guess' }, 'The heater can not answer, so on or off is my best guess. ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); app.link.command('heat_confirm', { on: !on }).then(() => app.link.look()); } }, on ? 'It is really off' : 'It is really on'), r.fireplace ? [' or ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); app.go('settings', 'devices'); } }, 'pair I and II'), ' once, then I know for sure.'] : '.'));
}

function ac(app, st, s, r) {
  const go = (cmd) => () => app.act(cmd, { displayOff: s.acDisplayLightOff }, 'heat', { device: 'ac' });
  const has = (k) => st.learnedSlots?.includes(k);
  if (!r.ac || !has('ac_off')) return null;
  const b = (slot, label, cmd) => (has(slot) || r.cats) && button(label, go(cmd), { done: 'Sent.' });
  return card('AC', '',
    h('div', { class: 'two' }, button('Off', go('ac_off'), { done: 'Sent.' }), b('ac_sleep_cool', r.cool, 'ac_sleep_cool'), b('ac_heat_on', r.warm, 'ac_heat_on'), b('ac_winter_hold', r.hold, 'ac_winter_hold')),
    has('ac_display_off') && button(st.acLedSilenced ? 'Display light on' : 'Display light off', () => app.act('ac_toggle_led'), { kind: 'plain' }),
    h('p', { class: 'ontrack' }, 'The AC hears me but can not answer.'),
    offIn(app, 'ac'));
}

function music(app, st, r) {
  return card(r.pandora ? 'Music and volume' : 'Speaker', st.pandoraActive ? 'Pandora is on' : '',
    r.pandora && h('div', { class: 'four' },
      button('Play', () => app.act('pandora_play', { stationUrl: app.link.settings.pandoraStationUrl })),
      button('Pause', () => app.act('media_play_pause')), button('Next', () => app.act('media_next')), button('Stop', () => app.act('pandora_stop'))),
    typeof st.pcVolumePct === 'number' && slider({ label: st.pcMuted ? 'Speaker, muted' : 'Speaker', value: st.pcVolumePct, move: (v) => app.link.command('volume_set', { volumePct: v }, { quick: true }) }),
    button(st.pcMuted ? 'Sound back on' : 'Mute', () => app.act('volume_mute_toggle'), { kind: st.pcMuted ? 'on' : '' }),
    r.pandora && offIn(app, 'music', st.pandoraActive));
}

function downstairs(app, st, r) {
  if (!r.downstairs || !st.learnedSlots?.includes('downstairs_heat_on')) return null;
  return card(r.downstairsName, '', h('div', { class: 'two' }, button('Off', () => app.act('downstairs_heat_off'), { done: 'Sent.' }), button('On', () => app.act('downstairs_heat_on'), { done: 'Sent.' })), offIn(app, 'downstairs'));
}

function nightPlug(app, st, s, r) {
  const plug = (st.kasaPlugs || []).find((p) => p.ip === (s.catPadPlugIp || st.catPlugIp));
  return card(r.plugName, plug ? (plug.isOn ? 'on' : 'off') : 'no answer',
    h('div', { class: 'two' },
      button('Off', () => app.act('cat_pad_off', { plugIp: s.catPadPlugIp }), { kind: plug && !plug.isOn ? 'on' : '' }),
      button('On', () => app.act('cat_pad_on', { plugIp: s.catPadPlugIp }), { kind: plug?.isOn ? 'on' : '' })));
}

function cats(app, st, s) {
  const plug = (st.kasaPlugs || []).find((p) => p.ip === (s.catPadPlugIp || st.catPlugIp));
  const has = (k) => st.learnedSlots?.includes(k);
  const playing = app.sound.engine.catSpaRunning;
  return card('Cats', plug ? (plug.isOn ? 'bed is warm' : 'bed is off') : '',
    h('div', { class: 'two' },
      button('Bed off', () => app.act('cat_pad_off', { plugIp: s.catPadPlugIp }), { kind: plug && !plug.isOn ? 'on' : '' }),
      button('Warm bed', () => app.act('cat_pad_on', { plugIp: s.catPadPlugIp }), { kind: plug?.isOn ? 'on' : '' })),
    has('cat_ac_warm') && h('div', { class: 'three' }, button('Room off', () => app.act('cat_ac_off', { puckIp: s.catPuckIp }), { done: 'Sent.' }), button('Warm', () => app.act('cat_ac_warm', { puckIp: s.catPuckIp }), { done: 'Sent.' }), button('Cool', () => app.act('cat_ac_cool', { puckIp: s.catPuckIp }), { done: 'Sent.' })),
    !app.runner?.running && button(playing ? 'Stop the cat music' : 'Cat music, on this device', async () => {
      if (playing) app.sound.engine.stopCatSpaAudio();
      else await app.sound.engine.startCatSpaAudio({ mode: s.catMusicMode, volumePct: s.catMusicVolumePct });
      app.redraw();
    }, { kind: playing ? 'on' : '' }));
}

function editScenes(app) {
  const l = app.link.status.light || {};
  const r = room(app.link.settings);
  const draft = { name: '', light: 'now', tv: '', heat: '', ac: '', music: '' };
  return sheet('My scenes', (close, again) => [
    app.link.settings.scenes.length > 0 && h('ul', { class: 'list' }, app.link.settings.scenes.map((x) => h('li', { class: 'row', key: x.id }, h('span', null, x.name), button('Remove', async () => { await app.link.change({ scenes: app.link.settings.scenes.filter((y) => y.id !== x.id) }); again(); }, { kind: 'plain' })))),
    h('h3', null, 'New scene'),
    h('p', { class: 'ontrack' }, 'Set the light the way you like it first. Then give it a name here.'),
    h('input', { type: 'text', class: 'wideInput', placeholder: 'Name, for example Gaming', maxlength: 24, 'aria-label': 'Name', oninput: (e) => (draft.name = e.currentTarget.value) }),
    h('div', null,
      r.anyLamp && choose('Light', draft.light, [['now', l.on ? `As it is now, ${Math.round(l.bri)}%` : 'Off, as it is now'], ['', 'Leave it']], (v) => (draft.light = v)),
      r.tv && choose('TV', '', [['', 'Leave it'], ['on', 'On'], ['off', 'Off']], (v) => (draft.tv = v)),
      r.heater && choose(r.heaterName, '', [['', 'Leave it'], ['on', 'On'], ['off', 'Off']], (v) => (draft.heat = v)),
      r.ac && choose('AC', '', [['', 'Leave it'], ['cool', 'Cool'], ['heat', 'Heat'], ['off', 'Off']], (v) => (draft.ac = v)),
      r.pandora && choose('Music', '', [['', 'Leave it'], ['play', 'Play'], ['stop', 'Stop']], (v) => (draft.music = v))),
    h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'),
      h('button', { type: 'button', class: 'btn main', onclick: async () => {
        if (!draft.name.trim()) return say('Give it a name first.', 'bad');
        const x = { id: `s${Date.now().toString(36)}`, name: draft.name.trim() };
        if (r.anyLamp && draft.light === 'now') x.light = l.on ? { hue: l.hue, sat: l.sat, kel: l.kel, bri: Math.round(l.bri) } : false;
        for (const k of ['tv', 'heat', 'ac', 'music']) if (draft[k]) x[k] = draft[k];
        await app.link.change({ scenes: [...app.link.settings.scenes, x].slice(-12) });
        close();
        say(`${x.name} is saved.`);
      } }, 'Save')),
  ]);
}
