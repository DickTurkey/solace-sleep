/**
 * setup.js - The guided setup. One device per page, and every page ends with a look at the real thing:
 * the pulse is there, the lamp turned red, the heater got warm. Only then does the night use it.
 *
 * It shows on Tonight until it is done, and can go on on the phone where it was left on the PC. From Settings
 * a single page of it can be opened again. A page: { title, body, ok, save, next, skip, undo }.
 */
import { h, button, slider, toggle, choose, chips, timeRow, sheet, ask, say } from '../ui.js';
import { WEEK, LATEST_HUB_BUILD } from '../settings.js';
import { room, remotes } from '../room.js';
import { SOUNDS } from '../night-sound.js';
import { openShopping } from '../shopping.js';
import { popups, findRoku, findCorner, puckWifi, remoteButtons, otherPc } from './settings.js';

const HAVE = [
  ['To see how you sleep', [['armband', 'Heart rate armband'], ['radar', 'Radar next to the bed']]],
  ['Light', [['lamps', 'Smart color lamp'], ['corner', 'Bluetooth lamp']]],
  ['With a remote control', [['heater', 'Heater'], ['ac', 'AC'], ['tv', 'TV with a remote']]],
  ['On your Wi-Fi', [['roku', 'Roku TV'], ['plug', 'Smart plug']]],
];
const NAMES = { ...Object.fromEntries(HAVE.flatMap(([, l]) => l)), puck: 'Remote puck', sound: 'Speaker', times: 'Bed and wake times', popup: 'Alarm popup on the phone', pc: 'Bedroom PC', try: 'One-minute tryout' };
const REMOTE = ['heater', 'ac', 'tv'];
const NEEDS_PC = ['armband', 'radar', 'lamps', 'corner', 'puck', 'heater', 'ac', 'tv', 'roku', 'plug', 'try'];

/** The pages this person gets, in order. */
export function stepsFor(want, withPc = true) {
  const has = (k) => want.includes(k);
  return ['have', 'pc', 'armband', 'radar', 'lamps', 'corner', has('heater') || has('ac') || has('tv') ? 'puck' : '', 'heater', 'ac', 'tv', 'roku', 'plug', 'sound', 'times', 'popup', 'try', 'done']
    .filter((k) => k && (!(k in NAMES) || !HAVE.some(([, l]) => l.some(([id]) => id === k)) || has(k)) && (withPc || !NEEDS_PC.includes(k)));
}

export const needsSetup = (app) => !app.night && (app.setup?.only || (app.ready && !!app.link.user && !app.link.user.owner && !app.link.settings.setupDone));

export function startSetup(app, step) {
  app.setup = { step, only: true, from: app.tab, tmp: {} };
  app.go('tonight');
}

export function setup(app) {
  const s = app.link.settings;
  const g = (app.setup ||= { step: s.setupStep || 'have', only: false, tmp: {} });
  const want = s.setupWant;
  const steps = stepsFor(want, !g.noPc);
  const at = Math.max(0, steps.indexOf(g.step));
  const go = (step) => {
    app.sound.trying && app.sound.try(app.sound.trying, app.redraw);
    g.tmp = {};
    g.step = step;
    if (!g.only) app.link.change({ setupStep: step });
    scrollTo(0, 0);
    app.redraw();
  };
  const leave = () => {
    const back = g.from || 'tonight';
    app.setup = null;
    app.go(back, back === 'settings' ? 'devices' : null);
  };
  const next = () => (g.only ? (REMOTE.includes(g.then) ? go(take(g, 'then')) : g.step === 'menu' ? leave() : go('menu')) : go(steps[at + 1]));
  const x = { app, s, st: app.link.status, g, t: g.tmp, go, next, leave, set: (p) => app.link.change(p), cmd: (type, payload, timeout = 25000) => app.link.command(type, payload, { timeout }).then((r) => (app.link.look(), r)) };
  const step = g.only && g.step === 'have' ? 'menu' : g.step;
  const needsPc = NEEDS_PC.includes(step) && !app.link.online;
  const page = needsPc ? away(x) : (PAGES[step] || PAGES.have)(x);
  const without = (then) => () => { page.undo?.(); then(); }; // left without a yes: the room stays as it was
  return h('main', { id: 'page', key: `setup-${step}` },
    !g.only && at > 0 && step !== 'done' && h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Setup', 'aria-valuemin': 0, 'aria-valuemax': steps.length - 1, 'aria-valuenow': at }, h('i', { style: `width:${(at / (steps.length - 1)) * 100}%` })),
    h('h1', null, page.title),
    page.body,
    page.next !== null && button(page.next || (g.only ? 'Done' : 'Next'), async () => (page.save && (await page.save()) === false ? undefined : next()), { kind: 'main', big: true, disabled: page.ok === false, key: 'next' }),
    h('div', { class: 'two', key: 'nav' },
      at > 0 && !g.only ? h('button', { type: 'button', class: 'btn plain', onclick: without(() => go(steps[at - 1])) }, 'Back') : g.only ? h('button', { type: 'button', class: 'btn plain', onclick: without(() => (step === 'menu' ? leave() : go('menu'))) }, 'Back') : h('span'),
      page.skip && !g.only && h('button', { type: 'button', class: 'btn plain', onclick: without(() => (page.onSkip ? page.onSkip() : next())) }, page.skip)));
}

const take = (o, k) => { const v = o[k]; delete o[k]; return v; };
const p = (...kids) => h('p', null, kids);
const soft = (...kids) => h('p', { class: 'ontrack' }, kids);
const list = (...items) => h('ol', { class: 'steps' }, items.filter(Boolean).map((i, n) => h('li', { key: n }, i)));
const good = (text, small) => h('div', { class: 'note good', key: 'good' }, h('div', null, text, small && h('small', null, small)));
const bad = (text, small) => h('div', { class: 'note bad', key: 'bad' }, h('div', null, text, small && h('small', null, small)));
const yesNo = (question, yes, no, small) => h('section', { class: 'held', key: question }, h('h2', null, question), small && soft(small), h('div', { class: 'two' }, button('Yes', yes, { kind: 'main' }), button('No', no)));

const away = (x) => ({ title: 'The bedroom PC is not there', ok: false, skip: 'Skip this one', body: [bad('I can not reach the bedroom PC right now.', 'Is it on? This page goes on by itself once it answers.')] });

const PAGES = {
  have: ({ app, s, set }) => {
    const want = s.setupWant;
    const flip = (k) => {
      const other = { armband: 'radar', radar: 'armband', tv: 'roku', roku: 'tv' }[k];
      set({ setupWant: want.includes(k) ? want.filter((v) => v !== k) : [...want.filter((v) => v !== other), k] });
    };
    return {
      title: app.link.name ? `Hello ${app.link.name}` : 'Hello', next: 'Next',
      body: [
        p('Solace dims your light in the evening, plays a sleep sound, goes quiet and dark when you are asleep, and wakes you with light and music. It uses what is in your bedroom.'),
        h('h2', null, 'Tap everything you have'),
        HAVE.map(([title, items]) => h('div', { key: title, class: 'pick' }, h('h3', null, title), h('div', { class: 'chips' }, items.map(([k, name]) => h('button', { type: 'button', class: 'chip', key: k, 'aria-pressed': String(want.includes(k)), onclick: () => flip(k) }, name))))),
        h('div', { class: 'row' }, h('span', null, 'Nothing yet, or not sure?', h('small', null, 'Sound and wake times work without any device. Everything else can be added later.')), button('What to buy', () => void openShopping(want.includes('radar') ? 'radar' : 'armband'))),
      ],
    };
  },

  /** Opened from Settings: one device, new or again. */
  menu: ({ app, s, g, go, leave }) => {
    const r = room(s);
    const there = { armband: r.sensor === 'armband', radar: r.radar, lamps: r.lamp, corner: r.corner, puck: r.puck, heater: !!r.heater, ac: r.ac, tv: r.tv === 'remote', roku: r.tv === 'roku', plug: r.plug };
    return {
      title: 'Set up a device', next: null,
      body: [
        h('ul', { class: 'list' }, ['armband', 'radar', 'lamps', 'corner', 'puck', 'heater', 'ac', 'tv', 'roku', 'plug', 'sound', 'try'].map((k) => h('li', { key: k },
          h('button', { type: 'button', class: 'line', onclick: () => { if (REMOTE.includes(k) && !r.puck) { g.then = k; go('puck'); } else go(k); } }, h('span', null, NAMES[k]), h('span', { class: 'state' }, there[k] ? 'set up' : k === 'try' ? 'see it all once' : ''))))),
        h('div', { class: 'two' }, button('What to buy', () => void openShopping(r.radar ? 'radar' : 'armband')), h('button', { type: 'button', class: 'btn', onclick: leave }, 'Close')),
      ],
    };
  },

  pc: ({ app, st, g, go }) => {
    const there = app.link.online && !app.link.otherPc;
    const old = there && (st.hubBuild || 0) < LATEST_HUB_BUILD;
    return {
      title: 'The bedroom PC', ok: there && !old, skip: there ? null : 'Go on without a PC',
      onSkip: () => { g.noPc = true; go('sound'); },
      body: app.link.otherPc ? otherPc(app) : there ? [
        good('Connected.', 'The program is running on it.'),
        old && h('div', { class: 'note' }, h('div', null, 'It needs an update first.', h('small', null, 'About two minutes.')), button('Update', () => app.updatePc())),
        soft('Leave this PC on and plugged in at night. The screen may go dark. The program keeps the PC awake, but closing the lid of a laptop still puts it to sleep.'),
      ] : [
        p('A small program on the PC in your bedroom talks to your devices and runs the night, also when your phone is off.'),
        !/Windows/.test(navigator.userAgent)
          ? list(['On the PC in the bedroom, open ', h('b', null, `${location.host}/download`), ' and sign in with your name and PIN.'], 'Download it there and double-click it. It explains each step.', 'When Solace opens on the PC, sign in once more.')
          : [list('Download it and double-click it. It explains each step.', 'If Windows shows a blue warning, click More info, then Run anyway. The program is new and not signed, so Windows does not know it yet.', 'When Solace opens, sign in once.'), h('a', { class: 'btn main', href: '/api/download/windows-exe', download: 'SolaceSleepSetup.exe', key: 'dl' }, 'Download for Windows')],
        h('p', { class: 'ontrack waiting' }, 'Waiting for the PC. This page goes on by itself.'),
      ],
    };
  },

  armband: (x) => {
    const { s, st, set } = x;
    const seen = st.armbandPresent && (x.app.link.here ? st.hr > 0 : true);
    return {
      title: 'Armband', ok: !!seen, skip: 'Later',
      save: () => set({ has: { sensor: 'armband' } }),
      body: [
        seen ? good(x.app.link.here ? `I see your pulse: ${st.hr}` : 'I see your pulse.', st.armbandName || '') : st.armbandConnected ? h('div', { class: 'note', key: 'c' }, h('div', null, `Connected${st.armbandName ? ` to ${st.armbandName}` : ''}, but no pulse yet.`, h('small', null, 'Pull it a little tighter. The green light has to touch your skin.')))
          : h('p', { class: 'ontrack waiting' }, 'Looking for it. This page changes by itself.'),
        list('Charge it. A full night needs a full battery.', 'Strap it on your forearm or upper arm, light on the skin, snug but not tight.', 'Press its button once, so its light blinks.', 'Close its own app on your phone. The band only talks to one at a time.'),
        soft('Do not add it in the Windows Bluetooth menu. Solace finds it by itself. Only Bluetooth has to be on.'),
        soft('What it shows: when you fall asleep, and how much you turn. It can not measure REM, and I never show a made-up number for that.'),
      ],
    };
  },

  radar: (x) => {
    const { app, s, st, t, set, cmd } = x;
    const on = s.has.sensor === 'radar';
    const use = async (ip, name = '') => {
      const r = await cmd('radar_use', { ip, name });
      if (r.ok) { t.was ??= s.has.sensor; await set({ has: { sensor: 'radar' } }); }
      return r;
    };
    return {
      title: 'Radar', ok: on && !!st.armbandPresent, skip: 'Later', undo: () => t.was !== undefined && set({ has: { sensor: t.was } }),
      body: [
        on && (st.armbandPresent ? good(app.link.here ? `It sees you. Pulse ${st.hr}` : 'It sees you.') : h('div', { class: 'note' }, h('div', null, st.armbandConnected ? 'Connected. Lie down in front of it and keep still for a minute.' : st.radarProblem || 'Connecting.'))),
        list('Put it next to the bed, at most 5 feet from your chest and pointed at it. Nothing thick in between.', ['Plug it in. On your phone, join the Wi-Fi called ', h('b', null, 'seeedstudio-mr60bha2'), '. A page opens, or go to 192.168.4.1. Type your home Wi-Fi there.'], 'Then tap Find it.'),
        button('Find it', async () => { const r = await cmd('radar_find', {}); t.found = r.radars || []; if (t.found.length === 1) return use(t.found[0].ip, t.found[0].name); app.redraw(); return r; }),
        t.found?.length > 1 && h('div', { class: 'chips' }, t.found.map((d) => h('button', { type: 'button', class: 'chip', key: d.ip, onclick: () => use(d.ip, d.name) }, d.name))),
        h('details', null, h('summary', null, 'It is not found'), h('div', { class: 'inside' },
          p('Your router shows the address of every device. Type the one of the radar here.'),
          h('input', { type: 'text', class: 'wideInput', placeholder: '192.168.1.50', inputmode: 'decimal', 'aria-label': 'Address of the radar', oninput: (e) => (t.ip = e.currentTarget.value.trim()) }),
          button('Use this address', () => use(t.ip || '')))),
        soft('Honestly: the radar averages your pulse over about a minute. So I can tell when you fall asleep, less exactly than with an armband, but not how much you turn. I could not find a test of how well it works at night, and I only tried it with a pretend one. If you can wear an armband, take the armband.'),
      ],
    };
  },

  lamps: (x) => {
    const { app, s, t, set, cmd } = x;
    const take = (r) => { if (r.lamps) t.lamps = r.lamps; t.bridge = r.hueBridge ?? t.bridge; t.locked = r.locked ?? t.locked; app.redraw(); return r; };
    const lamps = t.lamps || [];
    const mine = lamps.filter((l) => l.use);
    const find = async () => take(await cmd('lamps_find', { askFirst: !s.has.lamp }, 40000));
    return {
      title: 'Lamps', ok: mine.length > 0, skip: 'Later',
      save: async () => { await set({ has: { lamp: true }, lightEnabled: true }); await cmd('light_off', {}); },
      body: [
        t.asked && yesNo('Did it turn red?', async () => { const id = t.asked.id; t.asked = null; return take(await cmd('lamp_use', { id, on: true })); }, () => { t.asked = null; t.not = [...(t.not || []), 1]; app.redraw(); }, `${t.asked.name}. Only say yes when it is in your bedroom.`),
        !t.lamps ? p('First put the lamp on your home Wi-Fi with the app it came with. Turn its wall switch on and leave it on from now on.') : !lamps.length && bad('No lamp answered.', 'Is it on, and on the same Wi-Fi as the bedroom PC?'),
        button(t.lamps ? 'Search again' : 'Search for lamps', find, { kind: t.lamps ? '' : 'main' }),
        lamps.length > 0 && h('ul', { class: 'list' }, lamps.map((l) => h('li', { class: 'row', key: l.id }, h('span', null, l.name || 'Lamp', h('small', null, l.use ? 'in your bedroom' : { lifx: 'LIFX', hue: 'Hue', wiz: 'WiZ', govee: 'Govee', kasa: 'Kasa' }[l.brand])),
          h('div', { class: 'acts' }, l.use ? button('Not this one', async () => take(await cmd('lamp_use', { id: l.id, on: false }))) : button('Show me', async () => { const r = await cmd('lamp_show', { id: l.id }); if (r.ok) t.asked = l; app.redraw(); return r; }))))),
        t.not?.length > 0 && !t.asked && soft('Fine, I leave that one alone.'),
        t.bridge === 'found' && h('div', { class: 'note' }, h('div', null, 'There is a Hue bridge.', h('small', null, 'Tap Connect, then press the round button on it within 30 seconds.')), button('Connect', async () => take(await cmd('hue_link', {}, 45000)))),
        h('details', null, h('summary', null, 'My lamp is not in the list'), h('div', { class: 'inside' },
          p(h('b', null, 'Govee: '), 'in the Govee app open the lamp, its settings, and turn on LAN Control. Not every Govee lamp has it. Without it I can not reach it.'),
          p(h('b', null, 'LIFX: '), 'you can add it with the Home app of an iPhone. Its own app works too.'),
          p(h('b', null, 'WiZ: '), 'in the WiZ app, Settings, Security, Allow local communication has to be on.'),
          p(h('b', null, 'Kasa and Tapo: '), 'Kasa color lamps work. Some new ones only listen to their own app.'),
          p('Other brands: not yet. A Bluetooth lamp has its own page.'))),
      ],
    };
  },

  corner: (x) => {
    const { app, s, st, t, set, cmd } = x;
    return {
      title: 'Bluetooth lamp', ok: !!t.red, skip: 'Later',
      save: () => set({ has: { corner: true }, lightEnabled: true }),
      body: [
        p('For LED strips and corner lamps with a Bluetooth app of their own. Many of these speak the same language, some do not. We try it.'),
        list('Turn the lamp on.', 'Close its own app on your phone. The lamp only talks to one at a time.', 'Tap Find it.'),
        button(st.cornerLampConnected ? 'Find another' : 'Find it', () => findCorner(app), { kind: st.cornerLampConnected ? '' : 'main' }),
        st.cornerLampConnected && !t.red && [good(`Connected to ${st.cornerLampName || 'the lamp'}.`), button('Make it red', async () => { const r = await cmd('light_hsbk', { hue: 0, saturation: 100, brightnessPct: 50, kelvin: 1500, target: 'corner' }); t.ask = r.ok; app.redraw(); return r; }, { kind: 'main' })],
        t.ask && yesNo('Did it turn red?', async () => { t.ask = false; t.red = true; app.redraw(); return cmd('light_off', { target: 'corner' }); }, () => { t.ask = false; t.no = true; app.redraw(); }),
        t.red && good('That works.'), t.no && bad('Then I can not use this lamp.', 'Try Find another if there is more than one. If not, leave it out.'),
      ],
    };
  },

  puck: (x) => {
    const { app, st, set, cmd, g } = x;
    const there = !!(st.puckConnected || st.puckIp);
    return {
      title: 'Remote puck', ok: there, skip: 'Later',
      onSkip: () => { const w = x.s.setupWant.filter((k) => !REMOTE.includes(k)); set({ setupWant: w }); const l = stepsFor(w, true); x.go(l[l.findIndex((k) => ['roku', 'plug', 'sound'].includes(k))]); },
      save: () => set({ has: { puck: true } }),
      body: [
        there ? good('Found.', st.puckIp || '') : null,
        p('It presses the buttons of your remotes for you. Put it where it can see the heater, the AC and the TV. It works like a flashlight: whatever is behind a wall or a curtain stays dark.'),
        !there && list('Plug it in.', 'Put it on your Wi-Fi. Use the 2.4 GHz one if your router shows two.', 'Tap Find it.'),
        !there && h('div', { class: 'two' }, button('Find it', () => cmd('discover_puck', {}).then((r) => (r.ok ? r : { ok: false, message: 'No puck answered.' })), { kind: 'main' }),
          app.link.here ? button('Put it on my Wi-Fi', () => void puckWifi(app)) : h('small', null, 'Wi-Fi for the puck is set on the bedroom PC, on this same page.')),
        !there && h('details', null, h('summary', null, 'It is not found'), h('div', { class: 'inside' },
          p('If you set it up with the BroadLink app: open the puck there, then its settings, and turn Lock device off. Locked, it only listens to that app.'),
          p('Or start fresh: hold its button until the light blinks quickly, then use Put it on my Wi-Fi.'))),
      ],
    };
  },

  heater: (x) => {
    const { app, s, st, t, set, cmd } = x;
    const kind = t.kind || s.has.heater;
    const group = kind && remotes({ ...s, has: { ...s.has, heater: kind, ac: false, tv: '', cats: false, downstairs: false } })[0];
    const paired = kind && group[1].filter(([, , , must]) => must).every(([k]) => st.learnedSlots?.includes(k));
    const flip = kind === 'flip';
    return {
      title: 'Heater', ok: t.stage === 'works', skip: 'Leave the heater out', undo: () => t.was !== undefined && set({ has: { heater: t.was } }),
      save: () => set({ has: { heater: kind }, names: { heater: t.name || s.names.heater }, heatEnabled: true, heatSource: 'fireplace_only' }),
      body: [
        h('label', { class: 'note bad', key: 'safe' }, h('div', { class: 'row' }, h('span', null, 'My heater is electric, built in or fixed, and made to run with nobody watching', h('small', null, 'It comes on about 20 minutes before you wake, so while you sleep. The US safety agency says never to do that with a portable heater. Then please leave it out.')),
          h('input', { type: 'checkbox', class: 'switch', checked: !!(t.safe ?? s.has.heater), onchange: (e) => { t.safe = e.currentTarget.checked; app.redraw(); } }))),
        (t.safe ?? s.has.heater) && [
          h('h2', null, 'What does its remote have?'),
          chips('Buttons', kind, [['switch', 'One button for on, another for off'], ['flip', 'One button for both'], ['fireplace', 'I and II, and both also turn it off']], async (v) => { t.was ??= s.has.heater; t.kind = v; t.stage = null; await set({ has: { heater: v } }); }),
          kind && h('label', { class: 'row' }, h('span', null, 'What do you call it?'), h('input', { type: 'text', maxlength: 30, value: s.names.heater, onchange: (e) => { t.name = e.currentTarget.value.trim(); if (t.name) set({ names: { heater: t.name } }); } })),
          kind && [soft('Take the remote and stand near the puck. Tap Pair, then press the button once.'), remoteButtons(app, group, false)],
          paired && t.stage !== 'works' && !t.stage && yesNo('Is the heater off right now?', async () => { const r = await cmd('heat_confirm', { on: false }); t.stage = 'on'; app.redraw(); return r; }, () => say('Please turn it off with its remote first. Then tap Yes.'), 'I have to know where we start.'),
          t.stage === 'on' && button('Turn it on now', async () => { const r = await cmd('preheat_start', { source: 'fireplace_only', autoOffMin: 10 }, 40000); if (r.ok) t.stage = 'isOn'; app.redraw(); return r; }, { kind: 'main' }),
          t.stage === 'isOn' && yesNo('Is it heating?', () => { t.stage = 'off'; app.redraw(); }, async () => { t.stage = null; await cmd('heat_confirm', { on: false }); app.redraw(); return { ok: false, message: 'Then the puck did not reach it. Turn the puck toward it, or pair the button again.' }; }, 'Give it a few seconds.'),
          t.stage === 'off' && button('Turn it off now', async () => { const r = await cmd('preheat_off', { source: 'fireplace_only' }, 40000); if (r.ok) t.stage = 'isOff'; app.redraw(); return r; }, { kind: 'main' }),
          t.stage === 'isOff' && yesNo('Is it off?', () => { t.stage = 'works'; app.redraw(); }, () => { t.stage = 'on'; app.redraw(); return { ok: false, message: 'Please turn it off with its remote. Without a sure off I do not use it. Try again from the start.' }; }),
          t.stage === 'works' && good('On and off both work.', flip ? 'With one button for both I can not see which it is. So leave it off in the evening, and do not press the remote while a night runs. If your remote has an own off button, use that kind.' : 'Off is certain, even when somebody used the remote.'),
        ],
      ],
    };
  },

  ac: (x) => {
    const { app, s, st, t, set, cmd } = x;
    const temp = (k, label, from, to, start) => choose(label, s.acTemps[k] ?? '', [['', 'Pick'], ...Array.from({ length: to - from + 1 }, (_, i) => [from + i, `${from + i}°`])], (v) => set({ acTemps: { [k]: v ? Number(v) : null } }), { note: start, key: k });
    const group = remotes({ ...s, has: { ...s.has, heater: '', ac: true, tv: '', cats: false, downstairs: false } })[0];
    const got = (k) => st.learnedSlots?.includes(k);
    const winter = s.acSeasonMode === 'winter_heat_hold';
    const main = winter ? 'ac_winter_hold' : 'ac_sleep_cool';
    const ready = s.acTemps.cool && s.acTemps.hold && s.acTemps.warm;
    return {
      title: 'AC', ok: t.stage === 'works', skip: 'Leave the AC out',
      save: async () => {
        const heatWithIt = !room(s).heater && got('ac_heat_on') && s.acTemps.warm;
        await set({ has: { ac: true }, acEnabled: true, ...(s.has.ac ? {} : { acCoolAtBed: true }), acDisplayLightOff: !!got('ac_display_off'), ...(heatWithIt ? { heatEnabled: true, heatSource: 'ac_heat_only' } : {}) });
      },
      body: [
        !s.has.ac && t.screen === undefined && yesNo('Does its remote have a little screen that shows the temperature?', () => { t.screen = true; app.redraw(); }, () => { t.screen = false; app.redraw(); }),
        t.screen === false && bad('Then I can not use it safely.', 'A remote without a screen only says "one step cooler". Nobody knows where it stands, so I could make your room too cold or too hot.'),
        (t.screen || s.has.ac) && [
          p('Each press of such a remote sends everything at once: cool or heat, and the temperature. So I learn a few complete presses.'),
          temp('cool', 'Cool at night, in summer', 60, 76, 'Most studies point to 60 to 68.'), temp('hold', 'Not below, in winter', 60, 72, 'The room stays just warm enough.'), temp('warm', 'Warm in the morning', 64, 76, 'For getting up.'),
          choose('What should it do now?', s.acSeasonMode, [['summer_cool', 'Cool the room at night'], ['winter_heat_hold', 'Keep it just warm enough']], (v) => set({ acSeasonMode: v }), { note: 'It starts at bedtime. You can switch with the seasons.', key: 'season' }),
          ready && [soft('Set the temperature on the remote while it points away from the AC and the puck. Only the last press goes to the puck.'), remoteButtons(app, group, false)],
          ready && got('ac_off') && got(main) && t.stage !== 'works' && (t.stage === 'on'
            ? yesNo(winter ? 'Is it heating?' : 'Is it cooling?', async () => { const r = await cmd('ac_off', {}); t.stage = r.ok ? 'off' : 'on'; app.redraw(); return r; }, () => { t.stage = null; app.redraw(); return { ok: false, message: 'Then the puck did not reach it, or the press was not a complete one. Pair that button again.' }; }, 'Look at the display of the AC: mode and temperature.')
            : t.stage === 'off' ? yesNo('Is it off now?', () => { t.stage = 'works'; app.redraw(); }, () => { t.stage = null; app.redraw(); return { ok: false, message: 'Pair Off again: with the AC on, press the power button once toward the puck.' }; })
            : button('Try it', async () => { const r = await cmd(main, { displayOff: false }); if (r.ok) t.stage = 'on'; app.redraw(); return r; }, { kind: 'main' })),
          t.stage === 'works' && good('On and off both work.'),
        ],
      ],
    };
  },

  tv: (x) => {
    const { app, s, st, t, set, cmd } = x;
    const group = remotes({ ...s, has: { ...s.has, heater: '', ac: false, tv: 'remote', cats: false, downstairs: false } })[0];
    const got = (k) => st.learnedSlots?.includes(k);
    const save = () => set({ has: { tv: 'remote' }, rokuTvEnabled: true, rokuTvAutoOffOnSleep: true });
    return {
      title: 'TV', ok: !!t.works, skip: 'Leave the TV out', save, undo: () => t.was !== undefined && set({ has: { tv: t.was } }),
      body: [
        p('I turn it off once you are really asleep. Never by a clock.'),
        soft('Take the TV remote and stand near the puck.'),
        remoteButtons(app, group, false),
        (got('tv_power') || got('tv_off')) && !t.works && (t.off
          ? yesNo('Did it go off?', () => { t.works = true; app.redraw(); }, () => { t.off = false; app.redraw(); return { ok: false, message: 'Then the puck did not reach it. Some TV remotes use Bluetooth or radio, those can not be learned.' }; })
          : [soft('Turn the TV on, then:'), button('Turn it off now', async () => { t.was ??= s.has.tv; await set({ has: { tv: 'remote' } }); await cmd('tv_confirm', { on: true }); const r = await cmd('tv_power_off', {}); t.off = r.ok; app.redraw(); return r; }, { kind: 'main' })]),
        t.works && good('That works.', got('tv_off') ? '' : 'With one button for on and off I ask you in the evening whether the TV is on.'),
      ],
    };
  },

  roku: (x) => {
    const { app, s, st, t, set, cmd } = x;
    return {
      title: 'Roku TV', ok: !!t.works, skip: 'Later',
      save: () => set({ has: { tv: 'roku' }, rokuTvEnabled: true, rokuTvAutoOffOnSleep: true }),
      body: [
        p('I turn it off once you are really asleep. Never by a clock.'),
        list('On the TV: Settings, System, Advanced system settings, Control by mobile apps: Enabled.', 'Then Settings, System, Power, Fast TV start: on. Otherwise it can not be turned on again from here.', 'Leave the TV on and tap Find it.'),
        button('Find it', () => findRoku(app), { kind: s.rokuTvIp || st.rokuTvIp ? '' : 'main' }),
        (s.rokuTvIp || st.rokuTvIp) && !t.works && [good(`Found${st.rokuTvName ? `: ${st.rokuTvName}` : ''}.`),
          t.off ? yesNo('Did it go off?', () => { t.works = true; app.redraw(); }, () => { t.off = false; app.redraw(); }) : button('Turn it off now', async () => { const r = await cmd('roku_key', { ip: s.rokuTvIp || '', key: 'PowerOff' }); t.off = r.ok; app.redraw(); return r; }, { kind: 'main' })],
        t.works && good('That works.'),
      ],
    };
  },

  plug: (x) => {
    const { app, s, st, t, set, cmd } = x;
    const plugs = st.kasaPlugs || [];
    const mine = plugs.find((q) => q.ip === (t.ip || s.catPadPlugIp));
    return {
      title: 'Smart plug', ok: !!mine && !!t.yes, skip: 'Later',
      save: () => set({ has: { plug: true }, catPadEnabled: true, catPadPlugIp: mine.ip, nightPlugName: mine.alias || '', ...(t.named || !mine.alias ? {} : { names: { plug: mine.alias } }) }),
      body: [
        p('For something that should run all night, like a fan. On at bedtime, off when you get up. TP-Link Kasa plugs work.'),
        bad('Never a heater, a heating blanket or anything else that gets hot.', 'A plug can not tell when something gets too hot.'),
        button(plugs.length ? 'Search again' : 'Find plugs', () => cmd('discover_plugs', {}).then((r) => (r.plugs?.length ? r : { ok: false, message: 'No plug answered. Is it on your Wi-Fi? Put it there with the Kasa app.' })), { kind: plugs.length ? '' : 'main' }),
        plugs.map((q) => h('div', { class: 'row', key: q.ip }, h('span', null, q.alias || q.ip, h('small', null, q.isOn ? 'on' : 'off')), button('Switch it', async () => { const r = await cmd('plug_set', { ip: q.ip, on: !q.isOn }); if (r.ok) { t.ip = q.ip; t.yes = false; t.ask = true; } app.redraw(); return r; }))),
        t.ask && yesNo('Did the right thing switch?', () => { t.ask = false; t.yes = true; app.redraw(); }, () => { t.ask = false; app.redraw(); }),
        t.yes && [good('That works.'), h('label', { class: 'row' }, h('span', null, 'What is plugged in?'), h('input', { type: 'text', maxlength: 30, value: t.named || mine?.alias || '', onchange: (e) => { t.named = e.currentTarget.value.trim(); if (t.named) set({ names: { plug: t.named } }); } })), h('div', null,
          toggle('On at bedtime', s.catPadAutoOnAtBedtime, (v) => set({ catPadAutoOnAtBedtime: v }), { key: 'on' }), toggle('Off when you wake up', s.catPadAutoOffAtWake, (v) => set({ catPadAutoOffAtWake: v }), { key: 'off' }))],
      ],
    };
  },

  sound: ({ app, s, set, g }) => ({
    title: 'Sound', body: [
      !app.link.here && !g.noPc && h('div', { class: 'note' }, h('div', null, 'At night the sound comes from the bedroom PC.', h('small', null, 'Here you only hear what it is. Set the volume while you sit at the PC.'))),
      p('It plays while you fall asleep and then fades to silence. Studies lean toward silence for the rest of the night, because sound all night can cost REM.'),
      chips('Sleep sound', s.onsetSoundMode, SOUNDS.filter((q) => !['off', 'custom_track'].includes(q.id)).map((q) => [q.id, q.name]), (v) => { set({ onsetSoundMode: v }); if (app.sound.trying && app.sound.trying !== v) app.sound.try(v, app.redraw); }),
      button(app.sound.trying === s.onsetSoundMode ? 'Stop' : 'Play it', () => void app.sound.try(s.onsetSoundMode, app.redraw), { kind: 'main', key: 'play' }),
      slider({ label: 'Volume at bedtime', value: s.onsetVolumePct, min: 1, key: 'vol', move: () => {}, end: (v) => set({ onsetVolumePct: v }) }),
      soft('It should be quiet, just loud enough to hear it lying down. You can change it at any time in the night.'),
      choose('Speaker', s.audioOutputDevice, [['bose_speaker', 'Speaker in the room'], ['headphones', 'Headphones']], (v) => set({ audioOutputDevice: v }), { key: 'out' }),
      h('div', { class: 'row' }, h('span', null, 'Wake sound', h('small', null, 'Starts very quietly two minutes before you get up, with the light.')), button(app.sound.trying === 'wake' ? 'Stop' : 'Play it', () => void app.sound.try('wake', app.redraw))),
    ],
  }),

  times: ({ s, set }) => {
    const days = (weekend, what, v) => Object.fromEntries(WEEK.filter((d) => weekend === null || d.weekend === weekend).map((d) => [d.key, { [what]: v }]));
    const w = s.weeklySchedule;
    return {
      title: 'Your times', body: [
        h('div', null,
          timeRow('In bed', w.mon.bedtime, (v) => set({ bedtime: v, weeklySchedule: days(null, 'bedtime', v) }), { note: 'The light starts to dim before that.', key: 'bed' }),
          timeRow('Wake up on work days', w.mon.wakeTime, (v) => set({ wakeWindowStart: v, weeklySchedule: days(false, 'wakeTime', v) }), { key: 'wd' }),
          timeRow('Wake up on the weekend', w.sat.wakeTime, (v) => set({ weekendWakeStart: v, weeklySchedule: days(true, 'wakeTime', v) }), { note: 'Close to the same time every day works best.', key: 'we' })),
        soft('Each day can have its own times later, in Settings. One night different? That is one tap on Tonight.'),
        h('h2', null, 'Music after waking?'),
        h('label', null, h('span', null, 'Link to a Pandora station, if you have one'), h('input', { type: 'url', class: 'wideInput', value: s.pandoraStationUrl, placeholder: 'https://www.pandora.com/station/…', onchange: (e) => { const v = e.currentTarget.value.trim(); set({ pandoraStationUrl: v, pandoraEnabled: !!v, has: { pandora: !!v } }); } })),
      ],
    };
  },

  popup: ({ app }) => ({
    title: 'Stop the alarm from your phone', skip: app.popups === 'on' ? null : 'Later',
    body: app.phone ? popups(app) : [
      p('When the wake sound starts, your phone can get a popup. One tap and only the sound stops. Light and heat keep going.'),
      list('Point the camera of your phone at this code and sign in there.', 'iPhone: tap Share, then Add to Home Screen, and open Solace from there. Only then popups are allowed.', 'In Solace on the phone: Settings, Alarm popup.'),
      h('img', { src: '/api/qr.svg', alt: 'Code that opens Solace on your phone', width: 160, height: 160, class: 'qr' }),
    ],
  }),

  try: (x) => {
    const { app, s, t } = x;
    const r = room(s);
    const mark = { ok: '✓', no: '✗', now: '…' };
    return {
      title: 'A whole night in one minute', next: null, skip: t.done ? null : 'Skip',
      body: [
        p('Go to the bedroom and watch. Everything you set up plays its part once, without the heater and the AC.'),
        button(t.running ? 'Running' : t.done ? 'Once more' : 'Start', () => rehearse(x), { kind: t.done ? '' : 'main', disabled: !!t.running, key: 'go' }),
        t.acts && h('ul', { class: 'list' }, t.acts.map((a) => h('li', { class: 'row', key: a.name }, h('span', null, a.name, a.why && h('small', null, a.why)), h('b', { class: a.how === 'no' ? 'wrong' : '' }, mark[a.how] || '')))),
        !r.anyLamp && !t.acts && soft('Without a lamp this is only the sound.'),
        t.done && (t.acts.some((a) => a.how === 'no') ? bad('Something did not answer.', 'Go back to that page and try it there. The rest works.') : h('section', { class: 'held' }, h('h2', null, 'Did you see and hear all of it?'), h('div', { class: 'two' }, button('Yes', () => x.next(), { kind: 'main' }), button('No', () => say('Tap Back to the page of what was missing, and try it there once more.'))))),
        t.done && t.acts.some((a) => a.how === 'no') && button('Go on anyway', () => x.next()),
      ],
    };
  },

  done: ({ app, s, g, set }) => {
    const r = room(s);
    const what = [r.sensor && (r.radar ? 'Radar' : 'Armband'), r.anyLamp && 'Lamps', r.heater && r.heaterName, r.ac && 'AC', r.tv && 'TV', r.plug && r.plugName, 'Sound'].filter(Boolean);
    return {
      title: 'Ready for tonight', next: null, body: [
        h('ul', { class: 'list ticks' }, what.map((w) => h('li', { key: w }, w))),
        p(h('b', null, 'In the evening '), 'open Solace and tap Begin sleep. Nothing in your room happens on its own before you do that.'),
        p(h('b', null, 'If you change something in the night, '), 'like the light or the sound, only that waits. One tap on Back to schedule and it is where it should be at that minute.'),
        p(h('b', null, 'In the morning '), r.sensor ? 'you see how long you slept, how fast you fell asleep' + (r.radar ? '.' : ' and how much you turned.') : `${r.anyLamp ? 'the light comes up and a quiet sound wakes you' : 'a quiet sound wakes you'}. For a report about your sleep you need the armband or the radar.`),
        !app.link.online && h('div', { class: 'note' }, h('div', null, 'Without the bedroom PC only the sounds work.', h('small', null, 'They come from this device: plug it in and leave this page open all night. Once the PC is there, go to Settings, Set up a device.'))),
        soft('It is a helper, not a medical device. If you sleep badly for weeks, or somebody hears you stop breathing, please see a doctor.'),
        button('Go to Tonight', async () => { app.setup = null; await set({ setupDone: true, setupStep: '' }); app.go('tonight'); }, { kind: 'main', big: true }),
      ],
    };
  },
};

/** Everything once, fast. Stops where somebody leaves the page. */
async function rehearse({ app, s, g, t }) {
  const r = room(s);
  const tell = (type, payload) => app.link.command(type, payload, { timeout: 15000 });
  const light = (hue, saturation, brightnessPct, kelvin) => tell('light_hsbk', { hue, saturation, brightnessPct, kelvin, target: 'both' });
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const here = () => app.setup === g && g.tmp === t;
  const sound = (id) => (app.link.here || g.noPc ? app.sound.try(id, app.redraw) : null);
  const heard = app.link.here ? '' : 'You hear it when you do this on the PC.';
  const acts = [
    r.sensor && { name: r.radar ? 'The radar sees you' : 'The armband sends your pulse', run: async () => ({ ok: !!app.link.status.armbandPresent }), ms: 800 },
    r.anyLamp && { name: 'Evening light', run: () => light(35, 0, 45, 2600), ms: 5000 },
    { name: 'Sleep sound', why: heard, run: async () => { sound(s.onsetSoundMode); return { ok: true }; }, ms: 8000 },
    r.anyLamp && { name: 'Bedtime: 1% red', run: () => tell('light_barely_visible_red', {}), ms: 6000 },
    r.anyLamp && { name: 'Asleep: dark and quiet', run: () => { if (app.sound.trying) sound(app.sound.trying); return tell('light_off', {}); }, ms: 5000 },
    r.anyLamp && { name: 'Sunrise', run: async () => { let a; for (const [b, k] of [[3, 1800], [12, 2200], [30, 2700], [60, 3500], [100, 5000]]) { a = await light(35, 0, b, k); if (!here() || !a.ok) break; await pause(1800); } return a; }, ms: 1500 },
    { name: 'Wake sound', why: heard, run: async () => { sound('wake'); return { ok: true }; }, ms: 12000 },
    { name: 'All off', run: async () => { if (app.sound.trying) sound(app.sound.trying); return r.anyLamp ? tell('light_off', {}) : { ok: true }; }, ms: 500 },
  ].filter(Boolean);
  Object.assign(t, { acts, running: true, done: false });
  for (const a of acts) {
    if (!here()) return;
    a.how = 'now';
    app.redraw();
    a.how = (await a.run())?.ok === false ? 'no' : 'ok';
    app.redraw();
    await pause(a.ms);
  }
  Object.assign(t, { running: false, done: true });
  app.redraw();
}
