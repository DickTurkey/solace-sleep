/** Settings: one table for the week, then everything else folded away. */
import { placeOf } from '../zone.js';
import { clockNotes } from './tonight.js';
import { h, button, slider, toggle, choose, timeRow, timeField, sheet, ask, say, clock, clockOf } from '../ui.js';
import { WEEK, LATEST_HUB_BUILD } from '../settings.js';
import { RELEASE } from '../updates.js';
import { SOUNDS, DEEP_SOUNDS, PROOF, soundName } from '../night-sound.js';
import { STUDIES } from '../science.js';
import { isPhone, isApple } from '../link.js';
import { room, remotes, devicesOf } from '../room.js';

export function settings(app) {
  const s = app.link.settings;
  const set = (patch) => app.link.change(patch);
  const r = room(s);
  const targets = devicesOf(s);
  const { light, heat, ac, downstairs, tv, catPad } = targets;
  const daily = Object.fromEntries(Object.entries({ light: light && 'Light', heat, ac, downstairs, tv, pandora: r.pandora && 'Pandora', catPad }).filter(([, v]) => v));
  const part = (id, title, now, ...kids) =>
    h('details', { key: id, open: app.openPart === id, ontoggle: (e) => { if (e.target === e.currentTarget) { if (e.currentTarget.open) app.openPart = id; else if (app.openPart === id) app.openPart = null; } } },
      h('summary', null, title, now && h('small', null, now)), h('div', { class: 'inside' }, kids));
  const on = (k, label, note) => toggle(label, s[k] !== false, (v) => set({ [k]: v }), { note, key: k });
  const pct = (k, label, min, max, show) => slider({ label, value: s[k], min, max, show, key: k, end: (v) => set({ [k]: v }), move: () => {} });
  const minutes = (v) => (v >= 120 ? `${Math.floor(v / 60)} h${v % 60 ? ` ${v % 60} min` : ''}` : `${v} min`);

  return h('main', { id: 'page', key: 'settings' },
    h('h1', null, 'Settings'),
    h('div', null,
      h('h2', { class: 'over' }, 'Every night'),
      part('week', 'Bed and wake times', `wake ${clockOf(s.weeklySchedule.mon.wakeTime)}, weekend ${clockOf(s.weeklySchedule.sat.wakeTime)}`,
        h('div', { class: 'week' }, h('span', null, ''), h('small', null, 'Bed'), h('small', null, 'Wake'),
          WEEK.map((d) => [
            h('span', { key: `${d.key}n` }, d.wake, h('small', null, `bed on ${d.night.replace(' night', '')}`)),
            timeField({ key: `${d.key}b`, label: `Bedtime ${d.night}`, value: s.weeklySchedule[d.key].bedtime, set: (v) => void set({ weeklySchedule: { [d.key]: { bedtime: v } } }) }),
            timeField({ key: `${d.key}w`, label: `Wake time ${d.wake}`, value: s.weeklySchedule[d.key].wakeTime, set: (v) => void set({ weeklySchedule: { [d.key]: { wakeTime: v } } }) }),
          ])),
        h('p', { class: 'ontrack' }, `One night different? Change it on Tonight. This week stays.${s.timeZone ? ` All times are ${placeOf(s.timeZone)} time, whatever a computer or phone is set to.` : ''}`),
        clockNotes(app)),

      part('sound', 'Sleep sound', soundName(s.onsetSoundMode),
        h('div', { role: 'radiogroup', 'aria-label': 'Sleep sound' }, SOUNDS.map((x) => h('div', { class: 'sound', key: x.id },
          h('label', null, h('input', { type: 'radio', name: 'sound', checked: s.onsetSoundMode === x.id, onchange: () => set({ onsetSoundMode: x.id }) }),
            h('span', null, x.name, h('small', null, `${x.what}.${x.proof ? ` ${PROOF[x.proof]}.` : ''}`))),
          x.id !== 'off' && !app.night && h('button', { type: 'button', class: 'btn', 'aria-label': `${app.sound.trying === x.id ? 'Stop' : 'Play'} ${x.name}`, onclick: () => app.sound.try(x.id, app.redraw) }, app.sound.trying === x.id ? 'Stop' : 'Play')))),
        s.onsetSoundMode === 'custom_track' && h('label', { class: 'btn', style: 'display:grid;place-items:center' }, 'Pick a file', h('input', { type: 'file', accept: 'audio/*', style: 'position:absolute;opacity:0;width:1px', onchange: async (e) => {
          const f = e.currentTarget.files[0];
          if (!f) return;
          await app.sound.engine.loadCustomAudioFile(f);
          say(app.link.here ? 'Saved on this PC.' : 'Saved on this device. For the bedroom, pick it on the bedroom PC.');
        } })),
        pct('onsetVolumePct', 'Volume at bedtime', 1, 100),
        toggle('Sound all night', s.allNightAudioEnabled !== false, (v) => set({ allNightAudioEnabled: v, ...(v && s.soundTest?.kind === 'silence' ? { soundTest: null } : {}) }), { note: s.allNightAudioEnabled !== false ? 'Never silent until your wake sound. Awake in the night, the bedtime sound comes back.' : 'Now it fades out once you are asleep.', key: 'allnight' }),
        s.allNightAudioEnabled !== false && choose('While you sleep', s.deepSoundMode, DEEP_SOUNDS, (v) => set({ deepSoundMode: v }), { note: 'Even noise covers sounds that could wake you. Keep it just loud enough to hear: loud noise can cost REM.', key: 'deep' }),
        s.allNightAudioEnabled !== false && pct('allNightWhisperFloorPct', 'How loud all night', 25, 85, (v) => `${v}% of bedtime`),
        s.allNightAudioEnabled === false && slider({ label: 'Fade takes', value: Math.round(s.onsetFadeOutSec / 60), min: 1, max: 20, show: minutes, key: 'fade', move: () => {}, end: (v) => set({ onsetFadeOutSec: v * 60 }) }),
        on('syncedPacerEnabled', 'Slow breathing layer', 'A soft swell to breathe along with. Fades out as you fall asleep.'),
        choose('Speaker', s.audioOutputDevice, [['bose_speaker', 'Bose speaker'], ['headphones', 'Headphones']], (v) => set({ audioOutputDevice: v }), { key: 'out' })),

      part('wake', 'Wake sound', s.wakeChimeEnabled === false && s.dawnChorusEnabled === false ? 'off' : `${s.wakeSoundLeadMin} min before wake`,
        !app.night && button(app.sound.trying === 'wake' ? 'Stop' : 'Play it', () => void app.sound.try('wake', app.redraw)),
        on('wakeChimeEnabled', 'Melody'), pct('wakeChimeVolumePct', 'Melody volume', 10, 100),
        on('dawnChorusEnabled', 'Birdsong'), pct('dawnChorusMaxVolPct', 'Birdsong volume', 10, 100),
        pct('wakeSoundLeadMin', 'Starts before wake time', 0, 20, minutes),
        pct('morningVolumeBoostPct', 'Speaker louder by', 0, 35),
        h('p', { class: 'ontrack' }, 'The speaker goes back to your own volume when the sound stops.')),

      r.anyLamp && part('light', 'Evening and morning light', `${minutes(s.sunsetDurationMin)} dimming, ${minutes(s.sunriseDurationMin)} sunrise`,
        on('lightEnabled', 'Lamps follow the night'),
        pct('sunsetDurationMin', 'Dimming starts before bed', 15, 240, minutes),
        pct('sunsetStartBriPct', 'Dimming starts at', 5, 100),
        on('sunsetAutoOffOnSleep', 'Red light out once asleep'),
        on('sunriseEnabled', 'Sunrise'),
        pct('sunriseDurationMin', 'Sunrise takes', 5, 60, minutes),
        pct('sunriseMaxPct', 'Brightest at wake time', 20, 100)),

      r.anyHeat && part('heat', r.ac ? 'Heat and AC' : 'Heat', s.heatEnabled === false ? 'heat off' : `heat ${s.heatLeadTimeMin} min before wake`,
        on('heatEnabled', 'Heat before waking'),
        r.heater && r.ac && choose('Which heat', s.heatSource, [['fireplace_only', r.fireplace ? 'Fireplace' : r.heaterName], ['ac_heat_only', r.cats ? 'Wall AC' : 'AC'], ['both_boost', 'Both']], (v) => set({ heatSource: v }), { key: 'src' }),
        r.fireplace && choose('Fireplace setting', String(s.heatStrength), [['1', 'I'], ['2', 'II']], (v) => set({ heatStrength: Number(v) }), { note: 'Works once I and II are paired.', key: 'str' }),
        pct('heatLeadTimeMin', 'Heat starts before wake', 3, 90, minutes),
        pct('heatAutoOffAfterWakeMin', 'Heat off after waking', 10, 180, minutes),
        r.downstairs && on('downstairsHeatEnabled', `${r.downstairsName} too`),
        r.downstairs && pct('downstairsHeatLeadTimeMin', r.cats ? 'Downstairs starts before wake' : 'That one starts before wake', 3, 90, minutes),
        r.ac && on('acEnabled', 'AC during the night'),
        r.ac && s.acEnabled !== false && choose('AC starts', s.acCoolAtBed ? 'bed' : s.acCoolOnSleep ? 'asleep' : '', [['', 'By hand'], ['bed', 'At bedtime'], ['asleep', 'Once asleep']], (v) => set({ acCoolAtBed: v === 'bed', acCoolOnSleep: v === 'asleep' }), { note: 'It goes off by itself in the morning.', key: 'acStart' }),
        r.ac && choose('Season', s.acSeasonMode, [['summer_cool', r.summer], ['winter_heat_hold', r.winter]], (v) => set({ acSeasonMode: v }), { key: 'season' }),
        r.ac && on('acDisplayLightOff', 'AC display dark at night'),
        toggle('Warm the room a little when you keep stirring', s.acColdGuardEnabled !== false && !!s.acColdGuardOnRestless, (v) => set({ acColdGuardEnabled: v, acColdGuardOnRestless: v }), { note: 'Better off for REM. Your pulse also jumps while you dream.', key: 'cold' })),

      (r.tv || r.pandora) && part('tv', r.tv && r.pandora ? 'TV and music' : r.tv ? 'TV' : 'Music', null,
        r.tv && on('rokuTvAutoOffOnSleep', 'TV off once you are really asleep', 'Never by a clock.'),
        r.tv === 'roku' && on('rokuTvNightModeAtBedtime', 'Warm TV picture at bedtime'),
        r.tv === 'roku' && on('rokuTvMorningRestore', 'Normal TV picture in the morning'),
        r.pandora && on('pandoraEnabled', 'Pandora after waking'),
        r.pandora && h('label', null, h('span', null, 'Pandora station link'), h('input', { type: 'url', class: 'wideInput', value: s.pandoraStationUrl, placeholder: 'https://www.pandora.com/station/…', onchange: (e) => set({ pandoraStationUrl: e.currentTarget.value.trim() }) })),
        r.pandora && pct('pandoraDelayAfterWakeMin', 'Pandora starts after waking', 0, 30, minutes)),

      part('off', 'Everything off in the morning', s.masterAllOffEnabled ? clockOf(s.masterAllOffTime) : 'off',
        on('masterAllOffEnabled', 'Turn everything off by itself'),
        timeRow('At', s.masterAllOffTime, (v) => set({ masterAllOffTime: v }), { key: 'at' }),
        choose('Days', s.masterAllOffDays, [['all', 'Every day'], ['weekdays', 'Work days'], ['weekends', 'Weekend']], (v) => set({ masterAllOffDays: v }), { key: 'days' }),
        h('h3', null, 'What goes off'),
        h('div', { class: 'chips' }, Object.entries(targets).map(([k, name]) => h('button', { type: 'button', class: 'chip', key: k, 'aria-pressed': String(s.masterAllOffTargets[k] !== false), onclick: () => set({ masterAllOffTargets: { [k]: s.masterAllOffTargets[k] === false } }) }, name))),
        h('p', { class: 'ontrack' }, 'Also used by "Turn everything off" on Home.')),

      h('h2', { class: 'over' }, 'The room'),
      Object.keys(daily).length > 0 && part('daily', 'Daily times per device', Object.values(s.deviceSchedules).some((d) => d.enabled) ? 'some on' : 'none',
        h('p', { class: 'ontrack' }, 'For days without a night. While a night runs, the night decides.'),
        Object.entries(daily).map(([k, name]) => {
          const d = s.deviceSchedules[k];
          const put = (v) => set({ deviceSchedules: { [k]: v } });
          return h('div', { key: k, class: 'daily' }, toggle(name, d.enabled, (v) => put({ enabled: v })),
            d.enabled && [timeRow('On', d.onTime, (v) => put({ onTime: v })), timeRow('Off', d.offTime, (v) => put({ offTime: v }))]);
        })),

      !r.cats && r.plug && part('plug', r.plugName, null, on('catPadEnabled', 'Follows the night'), on('catPadAutoOnAtBedtime', 'On at bedtime'), on('catPadAutoOffAtWake', 'Off when you wake up')),
      r.cats && part('cats', 'Cats', null,
        on('catPadEnabled', 'Heated cat bed'), on('catPadAutoOnAtBedtime', 'Warm at bedtime'), on('catPadAutoOffAtWake', 'Off when you wake up'),
        choose('Cat music', s.catMusicMode, [['purr_nursing_harp', 'Purring and harp'], ['pure_mother_purr', 'Only purring'], ['hearth_window_birds', 'Fireplace and birds']], (v) => set({ catMusicMode: v }), { key: 'cm' }),
        pct('catMusicVolumePct', 'Cat music volume', 1, 100)),
      part('devices', 'Devices and remotes', app.link.online ? null : 'PC not connected', devices(app)),
      h('h2', { class: 'over' }, 'Solace'),
      part('popups', 'Alarm popup', { on: 'on for this device', off: 'off', blocked: 'blocked', homescreen: 'not set up', no: 'not on this device' }[app.popups] || '', popups(app)),
      part('studies', 'What the studies say', null, h('div', null, STUDIES.map((x) => study(app, x)))),
      app.link.user?.owner && part('friends', 'Solace for a friend', null, friends(app)),
      app.link.here && app.link.status.screen && part('screen', 'Screen at night', app.link.status.screen.darkNights ? 'goes off' : 'stays on, black', screen(app, app.link.status.screen)),
      part('account', 'This app', app.oldPc ? 'update waiting' : null, account(app))));
}

export function popups(app) {
  const p = app.popups;
  const run = (fn) => async () => {
    try { app.popups = (await fn()) ?? app.popups; } catch (e) { say(e.message || 'That did not work.', 'bad'); }
    app.redraw();
  };
  return [
    h('p', null, 'When the wake sound starts, your phone gets a popup. Tap it and only the sound stops. Lights and heat keep going.'),
    p === 'homescreen' && h('p', { class: 'note' }, 'iPhone only allows this for apps on the home screen. In Safari tap Share, then Add to Home Screen. Open Solace from there and come back here.'),
    p === 'blocked' && h('p', { class: 'note bad' }, isApple ? 'Popups are switched off for Solace. Turn them on in the iPhone settings under Notifications, Solace.' : 'Popups are blocked for this site. Allow them in the browser, next to the address.'),
    p === 'no' && h('p', { class: 'note' }, 'This browser can not show popups.'),
    p === 'off' && button('Turn popups on', run(() => app.link.popupsOn()), { kind: 'main' }),
    p === 'on' && h('div', { class: 'two' },
      button('Send a test', async () => { const r = await app.link.testPopup(); say(r.sent ? 'Sent. It should be here in a few seconds.' : 'Nothing was sent.', r.sent ? '' : 'bad'); }),
      button('Turn off', run(() => app.link.popupsOff()))),
  ];
}

function study(app, x) {
  const s = app.link.settings;
  const using = x.use?.on(s);
  return h('article', { class: 'study', key: x.title },
    h('div', null, h('h3', null, x.title), h('small', null, x.strength)),
    h('p', null, x.text),
    x.links.length > 0 && h('small', null, x.links.map(([name, url], i) => [i > 0 && ' · ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name)])),
    x.use && (using ? h('small', null, `In use: ${x.use.label.toLowerCase()}`) : button(x.use.label, async () => { await app.link.change(x.use.change); say('Set.'); })));
}

function devices(app) {
  const st = app.link.status;
  const s = app.link.settings;
  const r = room(s);
  if (app.link.otherPc) return otherPc(app);
  if (!app.link.online) return h('p', null, 'The bedroom PC is not connected. Turn it on and open Solace there.');
  const cmd = (type, payload, timeout = 25000) => app.link.command(type, payload, { timeout }).then((x) => (app.link.look(), x));
  const line = (name, state, ...acts) => h('div', { class: 'row', key: name }, h('span', null, name, h('small', null, state)), h('div', { class: 'acts' }, acts));
  const others = (st.otherLamps?.lamps || []).filter((x) => x.use);
  const list = r.puck ? remotes(s) : [];
  return [
    h('div', null,
      h('div', { class: 'row', key: 'setup' }, h('span', null, 'Set up a device', h('small', null, 'New or changed. One thing at a time, with a try-out.')), button('Set up', () => app.startSetup('have'))),
      r.sensor === 'armband' && line('Armband', st.armbandConnected ? 'connected' : 'not connected. Put it on and press its button.'),
      r.radar && line('Radar', st.armbandPresent ? `sees you, pulse ${st.hr}` : st.armbandConnected ? 'connected, sees nobody' : st.radarProblem || 'does not answer'),
      r.lamp && (st.lifxCount > 0 || !others.length) && line('Bedside lamp', st.lifxCount ? `${st.lifxCount} found` : 'none found', button('Find', () => cmd('discover_lights'), { done: 'Looked.' })),
      others.map((x) => line(x.name, x.ok === false ? 'does not answer. Is its wall switch on?' : 'ready')),
      r.corner && line('Corner lamp', st.cornerLampConnected ? 'connected' : st.cornerLampPaired ? 'paired, not reachable now' : 'not paired', button('Find', () => findCorner(app))),
      r.tv === 'roku' && line('TV', st.rokuTvIp ? `found${st.rokuTvName ? `: ${st.rokuTvName}` : ''}` : 'not found', button('Find', () => findRoku(app), { done: 'Found.' })),
      r.plug && line('Plugs', st.kasaPlugs?.length ? st.kasaPlugs.map((p) => p.alias).join(', ') : 'none found', button('Find', () => cmd('discover_plugs'), { done: 'Looked.' })),
      r.puck && line('Remote puck', st.puckConnected || st.puckIp ? 'connected' : 'not found', button('Find', () => cmd('discover_puck'), { done: 'Found.' }), app.link.here && button('Wi-Fi', () => puckWifi(app)))),
    r.plug && (st.kasaPlugs?.length || 0) > 1 && choose(r.cats ? 'Cat bed plug' : r.plugName, s.catPadPlugIp, [['', 'Find it by name'], ...st.kasaPlugs.map((p) => [p.ip, p.alias])], (v) => app.link.change({ catPadPlugIp: v })),
    list.length > 0 && [
      h('h3', null, 'Remote buttons'),
      h('p', { class: 'ontrack' }, app.link.here || isPhone ? 'Stand near the puck with the real remote. Tap Pair, then press the button once.' : 'Tap Pair, then press the button on the real remote once.'),
      list.map((g) => remoteButtons(app, g)),
    ],
  ];
}

export function remoteButtons(app, [group, slots], title = true) {
  const st = app.link.status;
  return h('div', { key: group }, title && h('h3', null, group), slots.map(([key, name, how, must]) => {
    const ok = st.learnedSlots?.includes(key);
    return h('div', { class: 'row', key }, h('span', null, name, h('small', null, ok ? 'paired' : must ? 'not paired yet' : 'not paired, optional')),
      h('div', { class: 'acts' }, ok && button('Try', () => app.act('send_ir', { slotKey: key }), { done: 'Sent.' }), button(ok ? 'Again' : 'Pair', () => pair(app, group, key, name, how))));
  }));
}

export async function findRoku(app) {
  const r = await app.link.command('discover_roku', { ip: '' }, { timeout: 25000 });
  if (r.ok && r.roku?.ip) await app.link.change({ rokuTvIp: r.roku.ip });
  await app.link.look();
  return r;
}

/** The program on this computer works for somebody else. */
export const otherPc = (app) => h('div', { class: 'note bad', key: 'other' },
  h('div', null, 'The program on this computer belongs to another account.', h('small', null, 'Two people can not use one bedroom PC. If this one is yours now, take it over. The other person then has to connect their own.')),
  button('Use this PC for my account', async () => {
    if (!(await ask('Use this PC for your account?', 'It forgets the other person\'s settings and remote buttons on this computer. Their account and their nights stay with them.', 'Use it'))) return;
    return app.link.takeThisPc();
  }));

export async function pair(app, group, key, name, how) {
  const go = await sheet(`${group}: ${name}`, (close) => [h('p', null, how), h('p', { class: 'ontrack' }, 'After Start you have about 15 seconds.'), h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { type: 'button', class: 'btn main', onclick: () => close(true) }, 'Start'))]);
  if (!go) return;
  say('Press the button now.');
  const r = await app.link.command('learn_ir', { slotKey: key, label: `${group} ${name}`, deviceGroup: key.split('_')[0] }, { timeout: 40000 });
  if (!r.ok) return { ok: false, message: r.message || 'I did not see a press. Go closer and try again.' };
  await app.link.look();
  say('Paired.');
}

export async function findCorner(app) {
  const r = await app.link.command('discover_corner_lamp', {}, { timeout: 30000 });
  if (r.ok && r.connected) {
    await app.link.look();
    return void say(`Connected to ${r.name || 'the corner lamp'}.`);
  }
  const found = r.candidates || app.link.status.cornerLampCandidates || [];
  if (!found.length) return { ok: false, message: r.message || 'No corner lamp found. Is it on, and is its own app closed?' };
  const pick = await sheet('Which one is it?', (close) => [found.map((d) => h('button', { type: 'button', class: 'btn', key: d.address, onclick: () => close(d) }, d.name || d.address)), h('button', { type: 'button', class: 'btn plain', onclick: () => close() }, 'Cancel')]);
  if (!pick) return;
  const p = await app.link.command('pair_corner_lamp', { address: pick.address, name: pick.name }, { timeout: 30000 });
  await app.link.look();
  if (p.ok) say('Paired.');
  return p;
}

export function puckWifi(app) {
  const w = { ssid: '', password: '' };
  return sheet('Puck on your Wi-Fi', (close) => [
    h('p', null, 'Hold the button on the puck until it blinks. Connect this PC to the Wi-Fi called BroadLinkProv. Then type your home Wi-Fi here. It must be the 2.4 GHz one.'),
    h('input', { type: 'text', class: 'wideInput', placeholder: 'Wi-Fi name', autocomplete: 'off', oninput: (e) => (w.ssid = e.currentTarget.value) }),
    h('input', { type: 'password', class: 'wideInput', placeholder: 'Wi-Fi password', autocomplete: 'off', oninput: (e) => (w.password = e.currentTarget.value) }),
    h('p', { class: 'ontrack' }, 'It goes straight from this PC to the puck and is not saved.'),
    h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'), button('Connect', async () => { const r = await app.link.command('setup_puck_wifi', w, { timeout: 30000 }); if (r.ok) { close(); say('Sent. Go back to your own Wi-Fi now, then tap Find.'); } return r; }, { kind: 'main' })),
  ]);
}

/** May the screen of this PC go off during a night? Only after its alarm was heard that way. */
function screen(app, t) {
  const op = (o) => async () => { const r = await app.link.command('screen_try', { op: o }); if (r?.ok === false && r.message) say(r.message); app.redraw(); };
  if (t.darkNights) return [h('p', { class: 'ontrack' }, `The screen goes off at night as set in Windows. You heard the alarm that way on ${new Date(t.at).toLocaleDateString([], { month: 'long', day: 'numeric' })}.`), button('Keep it on at night', op('stop'))];
  return [
    h('p', { class: 'ontrack' }, 'It can go off too, once your alarm has rung on this PC with the screen off. Some PCs cut the sound or the connection then, so try it once by day.'),
    t.note && h('p', { class: 'note' }, t.note),
    t.state === 'waiting' ? h('p', null, `Now leave the PC alone. Windows turns the screen off${t.minutes ? ` after ${Math.round(t.minutes)} minutes` : ''}, and 5 minutes later the alarm rings.`)
      : t.state === 'dark' ? h('p', null, `The screen is off. It rings at ${clock(t.ringsAt)}.`) : null,
    t.state ? button('Stop the try', op('stop')) : button('Try it now', op('start')),
  ];
}

function account(app) {
  const st = app.link.status;
  return [
    app.link.online && h('div', { class: 'row' }, h('span', null, 'Bedroom PC program', h('small', null, app.oldPc ? 'There is a newer one.' : st.hubBuild >= LATEST_HUB_BUILD ? 'Up to date.' : '')), app.oldPc && button('Update', () => app.updatePc(), { kind: 'main' })),
    h('div', { class: 'row' }, h('span', null, 'This app', h('small', null, app.updates.ready ? `Version ${RELEASE}. A newer one is ready.` : `Version ${RELEASE || 'in the making'}. New versions go in by themselves, never during a night.`)),
      button('Update now', () => app.updates.now())),
    h('div', { class: 'row' }, h('span', null, 'Solace on another computer'), h('a', { class: 'btn', href: '/download' }, 'Get it')),
    h('div', { class: 'row' }, h('span', null, 'Signed in', h('small', null, app.link.name)), button('Sign out', async () => { if (await ask('Sign out here?', 'The bedroom PC keeps running. You need your PIN to come back in.', 'Sign out')) await app.link.signOut(); })),
    app.link.user && !app.link.user.owner && h('div', { class: 'row' }, h('span', null, 'Delete my account', h('small', null, 'All your nights, settings and remote buttons, for good.')), button('Delete', () => leave(app))),
  ];
}

function leave(app) {
  let pin = '';
  return sheet('Delete your account?', (close) => [
    h('p', null, 'Everything you have here is removed: nights, settings, remote buttons, popups. This can not be undone.'),
    h('input', { type: 'password', class: 'wideInput', inputmode: 'numeric', autocomplete: 'current-password', placeholder: 'Your PIN', 'aria-label': 'Your PIN', oninput: (e) => (pin = e.currentTarget.value) }),
    h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Keep it'), button('Delete it all', () => app.link.deleteAccount(pin))),
  ]);
}

/** Only the owner sees this. A link works once and for a week. */
function friends(app) {
  const f = (app.friends ||= {});
  const get = (how) => app.link.invites(how).then((x) => { Object.assign(f, x, how === 'POST' ? {} : { link: how === 'DELETE' ? null : f.link }); app.redraw(); });
  if (!f.asked) {
    f.asked = true;
    get().catch(() => (f.asked = false));
  }
  const date = (t) => new Date(`${String(t).replace(' ', 'T')}${/Z$/.test(t) ? '' : 'Z'}`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return [
    h('p', null, 'Your friend gets an own account with an own PIN and starts with an empty room. Neither of you sees anything of the other: no nights, no devices, no times.'),
    f.link
      ? [h('input', { type: 'text', class: 'wideInput', readonly: true, value: f.link, 'aria-label': 'Invite link', onfocus: (e) => e.currentTarget.select() }),
        h('div', { class: 'two' },
          button('Copy', async () => { await navigator.clipboard.writeText(f.link); say('Copied. It works once, for seven days.'); }, { kind: 'main' }),
          navigator.share ? button('Send', () => navigator.share({ title: 'Solace', url: f.link }).catch(() => {})) : button('Another link', () => get('POST')))]
      : button('Make an invite link', () => get('POST'), { kind: 'main' }),
    f.openInvites > 0 && h('div', { class: 'row' }, h('span', null, f.openInvites === 1 ? 'One link was not used yet' : `${f.openInvites} links were not used yet`), button('Cancel them', () => get('DELETE'))),
    f.people?.length > 0 && h('ul', { class: 'list' }, f.people.map((x) => h('li', { class: 'row', key: x.name }, h('span', null, x.name, h('small', null, `since ${date(x.since)}`))))),
  ];
}
