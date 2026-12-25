/** Settings: one table for the week, then everything else folded away. */
import { h, button, slider, toggle, choose, timeRow, sheet, ask, say, clockOf } from '../ui.js';
import { WEEK, LATEST_HUB_BUILD } from '../settings.js';
import { RELEASE } from '../updates.js';
import { SOUNDS, PROOF, soundName } from '../night-sound.js';
import { STUDIES } from '../science.js';
import { isPhone, isApple } from '../link.js';

/** Remote buttons the puck can learn. `must`: the night needs it. */
const REMOTE = [
  ['Fireplace', [
    ['fireplace_heat_1', 'Heat I', 'Press I on the fireplace remote.', true],
    ['fireplace_heat_2', 'Heat II', 'Press II on the fireplace remote.', true],
    ['fireplace_heat_on', 'Heat on and off', 'The heat button. Only needed when I and II are not paired.', false],
  ]],
  ['Wall AC', [
    ['ac_off', 'Off', 'With the remote on, press the orange power button once.', true],
    ['ac_sleep_cool', 'Cool, 60°', 'Point at the floor and set COOL 61. Then point at the puck and press down once.', true],
    ['ac_winter_hold', 'Winter night, heat 60°', 'Point at the floor and set HEAT 61. Then point at the puck and press down once.', true],
    ['ac_heat_on', 'Morning heat, 68°', 'Point at the floor and set HEAT 67. Then point at the puck and press up once.', true],
    ['ac_display_off', 'Display light', 'Press the LED button once.', true],
    ['ac_step_up', 'A little warmer, 63°', 'Point at the floor and set COOL 62. Then point at the puck and press up once.', false],
  ]],
  ['Downstairs AC', [
    ['downstairs_heat_on', 'Heat on', 'Set the downstairs remote to heat, 70 to 72, point it at the puck down there and press once.', false],
    ['downstairs_heat_off', 'Off', 'Press power off on the downstairs remote.', false],
  ]],
  ['Cat room AC', [
    ['cat_ac_warm', 'Warm, 73°', 'Set the cat room remote to 72. Then point at the puck there and press up once.', false],
    ['cat_ac_cool', 'Cool', 'Set it one degree off, then press once toward the puck.', false],
    ['cat_ac_display_off', 'Display light', 'Press the LED button once.', false],
    ['cat_ac_off', 'Off', 'Press the power button once.', false],
  ]],
];
const DAILY = { light: 'Light', heat: 'Fireplace heat', ac: 'AC', downstairs: 'Downstairs heat', tv: 'TV', pandora: 'Pandora', catPad: 'Cat bed' };

const TARGETS = { light: 'Lights', heat: 'Fireplace heat', ac: 'AC', downstairs: 'Downstairs heat', tv: 'TV', music: 'Music', catPad: 'Cat bed' };

export function settings(app) {
  const s = app.link.settings;
  const set = (patch) => app.link.change(patch);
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
            h('input', { key: `${d.key}b`, type: 'time', 'aria-label': `Bedtime ${d.night}`, value: s.weeklySchedule[d.key].bedtime, onchange: (e) => e.currentTarget.value && set({ weeklySchedule: { [d.key]: { bedtime: e.currentTarget.value } } }) }),
            h('input', { key: `${d.key}w`, type: 'time', 'aria-label': `Wake time ${d.wake}`, value: s.weeklySchedule[d.key].wakeTime, onchange: (e) => e.currentTarget.value && set({ weeklySchedule: { [d.key]: { wakeTime: e.currentTarget.value } } }) }),
          ])),
        h('p', { class: 'ontrack' }, 'One night different? Change it on Tonight. This week stays.')),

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
        choose('Once you are asleep', s.allNightAudioEnabled !== false ? 'on' : 'off', [['off', 'Fade to silence'], ['on', 'Keep playing, quieter']], (v) => set({ allNightAudioEnabled: v === 'on' }), { note: 'Studies lean toward silence, for REM.', key: 'allnight' }),
        s.allNightAudioEnabled !== false && pct('allNightWhisperFloorPct', 'How loud all night', 25, 85, (v) => `${v}% of bedtime`),
        slider({ label: 'Fade takes', value: Math.round(s.onsetFadeOutSec / 60), min: 1, max: 20, show: minutes, key: 'fade', move: () => {}, end: (v) => set({ onsetFadeOutSec: v * 60 }) }),
        on('syncedPacerEnabled', 'Slow breathing layer', 'A soft swell to breathe along with. Fades out as you fall asleep.'),
        choose('Speaker', s.audioOutputDevice, [['bose_speaker', 'Bose speaker'], ['headphones', 'Headphones']], (v) => set({ audioOutputDevice: v }), { key: 'out' })),

      part('wake', 'Wake sound', s.wakeChimeEnabled === false && s.dawnChorusEnabled === false ? 'off' : `${s.wakeSoundLeadMin} min before wake`,
        !app.night && button(app.sound.trying === 'wake' ? 'Stop' : 'Play it', () => void app.sound.try('wake', app.redraw)),
        on('wakeChimeEnabled', 'Melody'), pct('wakeChimeVolumePct', 'Melody volume', 10, 100),
        on('dawnChorusEnabled', 'Birdsong'), pct('dawnChorusMaxVolPct', 'Birdsong volume', 10, 100),
        pct('wakeSoundLeadMin', 'Starts before wake time', 0, 20, minutes),
        pct('morningVolumeBoostPct', 'Speaker louder by', 0, 35),
        h('p', { class: 'ontrack' }, 'The speaker goes back to your own volume when the sound stops.')),

      part('light', 'Evening and morning light', `${minutes(s.sunsetDurationMin)} dimming, ${minutes(s.sunriseDurationMin)} sunrise`,
        on('lightEnabled', 'Lamps follow the night'),
        pct('sunsetDurationMin', 'Dimming starts before bed', 15, 240, minutes),
        pct('sunsetStartBriPct', 'Dimming starts at', 5, 100),
        on('sunsetAutoOffOnSleep', 'Red light out once asleep'),
        on('sunriseEnabled', 'Sunrise'),
        pct('sunriseDurationMin', 'Sunrise takes', 5, 60, minutes),
        pct('sunriseMaxPct', 'Brightest at wake time', 20, 100)),

      part('heat', 'Heat and AC', s.heatEnabled === false ? 'heat off' : `heat ${s.heatLeadTimeMin} min before wake`,
        on('heatEnabled', 'Heat before waking'),
        choose('Which heat', s.heatSource, [['fireplace_only', 'Fireplace'], ['ac_heat_only', 'Wall AC'], ['both_boost', 'Both']], (v) => set({ heatSource: v }), { key: 'src' }),
        choose('Fireplace setting', String(s.heatStrength), [['1', 'I'], ['2', 'II']], (v) => set({ heatStrength: Number(v) }), { note: 'Works once I and II are paired.', key: 'str' }),
        pct('heatLeadTimeMin', 'Heat starts before wake', 3, 90, minutes),
        pct('heatAutoOffAfterWakeMin', 'Heat off after waking', 10, 180, minutes),
        on('downstairsHeatEnabled', 'Downstairs heat too'),
        pct('downstairsHeatLeadTimeMin', 'Downstairs starts before wake', 3, 90, minutes),
        on('acEnabled', 'AC during the night'),
        choose('Season', s.acSeasonMode, [['summer_cool', 'Summer, cool 60°'], ['winter_heat_hold', 'Winter, hold 60°']], (v) => set({ acSeasonMode: v }), { key: 'season' }),
        on('acDisplayLightOff', 'AC display dark at night'),
        toggle('Warm the room a little when you keep stirring', s.acColdGuardEnabled !== false && !!s.acColdGuardOnRestless, (v) => set({ acColdGuardEnabled: v, acColdGuardOnRestless: v }), { note: 'Better off for REM. Your pulse also jumps while you dream.', key: 'cold' })),

      part('tv', 'TV and music', null,
        on('rokuTvAutoOffOnSleep', 'TV off once you are really asleep', 'Never by a clock.'),
        on('rokuTvNightModeAtBedtime', 'Warm TV picture at bedtime'),
        on('rokuTvMorningRestore', 'Normal TV picture in the morning'),
        on('pandoraEnabled', 'Pandora after waking'),
        h('label', null, h('span', null, 'Pandora station link'), h('input', { type: 'url', class: 'wideInput', value: s.pandoraStationUrl, placeholder: 'https://www.pandora.com/station/…', onchange: (e) => set({ pandoraStationUrl: e.currentTarget.value.trim() }) })),
        pct('pandoraDelayAfterWakeMin', 'Pandora starts after waking', 0, 30, minutes)),

      part('off', 'Everything off in the morning', s.masterAllOffEnabled ? clockOf(s.masterAllOffTime) : 'off',
        on('masterAllOffEnabled', 'Turn everything off by itself'),
        timeRow('At', s.masterAllOffTime, (v) => set({ masterAllOffTime: v }), { key: 'at' }),
        choose('Days', s.masterAllOffDays, [['all', 'Every day'], ['weekdays', 'Work days'], ['weekends', 'Weekend']], (v) => set({ masterAllOffDays: v }), { key: 'days' }),
        h('h3', null, 'What goes off'),
        h('div', { class: 'chips' }, Object.entries(TARGETS).map(([k, name]) => h('button', { type: 'button', class: 'chip', key: k, 'aria-pressed': String(s.masterAllOffTargets[k] !== false), onclick: () => set({ masterAllOffTargets: { [k]: s.masterAllOffTargets[k] === false } }) }, name))),
        h('p', { class: 'ontrack' }, 'Also used by "Turn everything off" on Home.')),

      h('h2', { class: 'over' }, 'The room'),
      part('daily', 'Daily times per device', Object.values(s.deviceSchedules).some((d) => d.enabled) ? 'some on' : 'none',
        h('p', { class: 'ontrack' }, 'For days without a night. While a night runs, the night decides.'),
        Object.entries(DAILY).map(([k, name]) => {
          const d = s.deviceSchedules[k];
          const put = (v) => set({ deviceSchedules: { [k]: v } });
          return h('div', { key: k, class: 'daily' }, toggle(name, d.enabled, (v) => put({ enabled: v })),
            d.enabled && [timeRow('On', d.onTime, (v) => put({ onTime: v })), timeRow('Off', d.offTime, (v) => put({ offTime: v }))]);
        })),

      part('cats', 'Cats', null,
        on('catPadEnabled', 'Heated cat bed'), on('catPadAutoOnAtBedtime', 'Warm at bedtime'), on('catPadAutoOffAtWake', 'Off when you wake up'),
        choose('Cat music', s.catMusicMode, [['purr_nursing_harp', 'Purring and harp'], ['pure_mother_purr', 'Only purring'], ['hearth_window_birds', 'Fireplace and birds']], (v) => set({ catMusicMode: v }), { key: 'cm' }),
        pct('catMusicVolumePct', 'Cat music volume', 1, 100)),
      part('devices', 'Devices and remotes', app.link.online ? null : 'PC not connected', devices(app)),
      h('h2', { class: 'over' }, 'Solace'),
      part('popups', 'Alarm popup', { on: 'on for this device', off: 'off', blocked: 'blocked', homescreen: 'not set up', no: 'not on this device' }[app.popups] || '', popups(app)),
      part('studies', 'What the studies say', null, h('div', null, STUDIES.map((x) => study(app, x)))),
      part('account', 'This app', app.oldPc ? 'update waiting' : null, account(app))));
}

function popups(app) {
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
  if (!app.link.online) return h('p', null, 'The bedroom PC is not connected. Turn it on and open Solace there.');
  const cmd = (type, payload, timeout = 25000) => app.link.command(type, payload, { timeout }).then((r) => (app.link.look(), r));
  const line = (name, state, ...acts) => h('div', { class: 'row', key: name }, h('span', null, name, h('small', null, state)), h('div', { class: 'acts' }, acts));
  return [
    h('div', null,
      line('Armband', st.armbandConnected ? 'connected' : 'not connected. Put it on and press its button.'),
      line('Bedside lamp', st.lifxCount ? `${st.lifxCount} found` : 'none found', button('Find', () => cmd('discover_lights'), { done: 'Looked.' })),
      line('Corner lamp', st.cornerLampConnected ? 'connected' : st.cornerLampPaired ? 'paired, not reachable now' : 'not paired', button('Find', () => findCorner(app))),
      line('TV', st.rokuTvIp ? `found${st.rokuTvName ? `: ${st.rokuTvName}` : ''}` : 'not found', button('Find', async () => { const r = await cmd('discover_roku', { ip: '' }); if (r.ok && r.roku?.ip) await app.link.change({ rokuTvIp: r.roku.ip }); return r; }, { done: 'Found.' })),
      line('Plugs', st.kasaPlugs?.length ? st.kasaPlugs.map((p) => p.alias).join(', ') : 'none found', button('Find', () => cmd('discover_plugs'), { done: 'Looked.' })),
      line('Remote puck', st.puckConnected || st.puckIp ? 'connected' : 'not found', button('Find', () => cmd('discover_puck'), { done: 'Found.' }), app.link.here && button('Wi-Fi', () => puckWifi(app)))),
    (st.kasaPlugs?.length || 0) > 1 && choose('Cat bed plug', app.link.settings.catPadPlugIp, [['', 'Find it by name'], ...st.kasaPlugs.map((p) => [p.ip, p.alias])], (v) => app.link.change({ catPadPlugIp: v })),
    h('h3', null, 'Remote buttons'),
    h('p', { class: 'ontrack' }, app.link.here || isPhone ? 'Stand near the puck with the real remote. Tap Pair, then press the button once.' : 'Tap Pair, then press the button on the real remote once.'),
    REMOTE.map(([group, slots]) => h('div', { key: group }, h('h3', null, group), slots.map(([key, name, how, must]) => {
      const ok = st.learnedSlots?.includes(key);
      return h('div', { class: 'row', key }, h('span', null, name, h('small', null, ok ? 'paired' : must ? 'not paired yet' : 'not paired, optional')),
        h('div', { class: 'acts' }, ok && button('Try', () => app.act('send_ir', { slotKey: key }), { done: 'Sent.' }), button(ok ? 'Again' : 'Pair', () => pair(app, group, key, name, how))));
    }))),
  ];
}

async function pair(app, group, key, name, how) {
  const go = await sheet(`${group}: ${name}`, (close) => [h('p', null, how), h('p', { class: 'ontrack' }, 'After Start you have about 15 seconds.'), h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { type: 'button', class: 'btn main', onclick: () => close(true) }, 'Start'))]);
  if (!go) return;
  say('Press the button now.');
  const r = await app.link.command('learn_ir', { slotKey: key, label: `${group} ${name}`, deviceGroup: key.split('_')[0] }, { timeout: 40000 });
  if (!r.ok) return { ok: false, message: r.message || 'I did not see a press. Go closer and try again.' };
  await app.link.look();
  say('Paired.');
}

async function findCorner(app) {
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

function puckWifi(app) {
  const w = { ssid: '', password: '' };
  return sheet('Puck on your Wi-Fi', (close) => [
    h('p', null, 'Hold the button on the puck until it blinks. Connect this PC to the Wi-Fi called BroadLinkProv. Then type your home Wi-Fi here. It must be the 2.4 GHz one.'),
    h('input', { type: 'text', class: 'wideInput', placeholder: 'Wi-Fi name', autocomplete: 'off', oninput: (e) => (w.ssid = e.currentTarget.value) }),
    h('input', { type: 'password', class: 'wideInput', placeholder: 'Wi-Fi password', autocomplete: 'off', oninput: (e) => (w.password = e.currentTarget.value) }),
    h('p', { class: 'ontrack' }, 'It goes straight from this PC to the puck and is not saved.'),
    h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'), button('Connect', async () => { const r = await app.link.command('setup_puck_wifi', w, { timeout: 30000 }); if (r.ok) { close(); say('Sent. Go back to your own Wi-Fi now, then tap Find.'); } return r; }, { kind: 'main' })),
  ]);
}

function account(app) {
  const st = app.link.status;
  return [
    app.link.online && h('div', { class: 'row' }, h('span', null, 'Bedroom PC program', h('small', null, app.oldPc ? 'There is a newer one.' : st.hubBuild >= LATEST_HUB_BUILD ? 'Up to date.' : '')), app.oldPc && button('Update', () => app.updatePc(), { kind: 'main' })),
    h('div', { class: 'row' }, h('span', null, 'This app', h('small', null, app.updates.waiting ? 'A newer version is ready. It goes in by itself when no night is running.' : `Version ${RELEASE || 'in the making'}. New versions go in by themselves, never during a night.`)),
      app.updates.waiting && !app.night && button('Use it now', () => app.updates.maybe(true) || { ok: false, message: 'Not between wind-down and morning.' })),
    h('div', { class: 'row' }, h('span', null, 'Solace on another computer'), h('a', { class: 'btn', href: '/download' }, 'Get it')),
    h('div', { class: 'row' }, h('span', null, 'Signed in', h('small', null, app.link.user?.name || '')), button('Sign out', async () => { if (await ask('Sign out here?', 'The bedroom PC keeps running. You need your PIN to come back in.', 'Sign out')) await app.link.signOut(); })),
  ];
}
