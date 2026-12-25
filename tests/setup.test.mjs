/** The guided setup: the right pages in the right order, nothing is used before a yes, and leaving a page changes nothing. */
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, getElementById: () => ({}), addEventListener() {}, createElement: () => ({}), activeElement: null, hidden: false };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test Windows', maxTouchPoints: 0 }, configurable: true });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { host: 'solacesleep.us', origin: 'https://solacesleep.us', search: '', pathname: '/' };
globalThis.addEventListener = () => {};
globalThis.scrollTo = () => {};
globalThis.setTimeout = ((real) => (f, ms) => real(f, Math.min(ms, 1)))(globalThis.setTimeout);

const { setup, stepsFor, needsSetup } = await import('../public/js/views/setup.js');
const { complete, withChange, LATEST_HUB_BUILD } = await import('../public/js/settings.js');
const { shoppingList } = await import('../public/js/shopping.js');

const ALL = ['heater_on', 'heater_off', 'fireplace_heat_on', 'fireplace_heat_1', 'fireplace_heat_2', 'ac_off', 'ac_sleep_cool', 'ac_winter_hold', 'ac_heat_on', 'ac_display_off', 'tv_power'];
const FULL = { hubBuild: LATEST_HUB_BUILD, armbandConnected: true, armbandPresent: true, hr: 61, puckIp: '1', learnedSlots: ALL, kasaPlugs: [{ ip: '9', alias: 'Fan', isOn: false }], rokuTvIp: '8', cornerLampConnected: true };

function person({ status = FULL, online = true, here = true, settings = {}, phone = false, answer = () => ({ ok: true }) } = {}) {
  const app = {
    phone, ready: true, night: null, popups: 'off', sound: { trying: null, try() {} }, sent: [], redraw() {}, go(tab) { this.tab = tab; }, updatePc() {}, tab: 'tonight',
    link: {
      online, here, status, user: { id: 'u' }, name: 'Sam', settings: complete(settings), otherPc: false, look: async () => {},
      change: async (patch) => { app.link.settings = withChange(app.link.settings, patch); },
      command: async (type, payload) => { app.sent.push([type, payload]); return answer(type, payload); },
    },
  };
  const all = (v, out = []) => (out.push(v), (v.kids || []).forEach((k) => all(k, out)), out);
  const words = (v) => ('text' in v ? v.text : v.kids.map(words).join(' '));
  return Object.assign(app, {
    page: () => setup(app),
    words: () => words(setup(app)),
    button: (label) => all(setup(app)).find((v) => v.tag === 'button' && words(v).trim().startsWith(label)),
    async tap(label) {
      const b = app.button(label);
      assert.ok(b, `no button "${label}" in: ${app.words().slice(0, 400)}`);
      assert.ok(!b.props.disabled, `"${label}" can not be tapped`);
      await b.props.onclick({ currentTarget: { classList: { contains: () => false, add() {}, remove() {} } } });
    },
  });
}

test('only the pages for what somebody has, the puck only when there is a remote', () => {
  assert.deepEqual(stepsFor([]), ['have', 'pc', 'sound', 'times', 'popup', 'try', 'done']);
  assert.deepEqual(stepsFor(['armband', 'roku']), ['have', 'pc', 'armband', 'roku', 'sound', 'times', 'popup', 'try', 'done']);
  assert.ok(stepsFor(['tv']).includes('puck'));
  assert.deepEqual(stepsFor(['armband', 'heater'], false), ['have', 'pc', 'sound', 'times', 'popup', 'done']);
});

test('accounts from before never see it, new ones do, and not in the middle of a night', () => {
  const p = person();
  assert.equal(needsSetup(p), true);
  p.night = { state: 'asleep' };
  assert.equal(needsSetup(p), false);
  assert.equal(needsSetup(person({ settings: { settingsRev: 202612260, bedtime: '22:30' } })), false);
  const owner = person();
  owner.link.user.owner = true;
  assert.equal(needsSetup(owner), false, 'the owner never lands in it by himself');
  const offline = person();
  offline.link.user = null;
  assert.equal(needsSetup(offline), false, 'without the website nobody knows whether it was done');
});

test('every page draws in every state', () => {
  const states = [FULL, { hubBuild: 1 }, { hubBuild: LATEST_HUB_BUILD }, { ...FULL, learnedSlots: [], armbandPresent: false, cornerLampConnected: false }];
  for (const status of states) for (const online of [true, false]) for (const phone of [true, false]) for (const only of [true, false])
    for (const step of ['have', 'pc', 'armband', 'radar', 'lamps', 'corner', 'puck', 'heater', 'ac', 'tv', 'roku', 'plug', 'sound', 'times', 'popup', 'try', 'done'])
      for (const tmp of [{}, { safe: true, kind: 'flip' }, { safe: true, kind: 'fireplace', stage: 'isOn' }, { screen: true, stage: 'on', lamps: [{ id: 'x', name: 'L', brand: 'wiz' }], bridge: 'found', asked: { id: 'x', name: 'L' } }]) {
        const app = person({ status, online, phone, here: !phone, settings: { setupWant: ['heater', 'ac', 'tv'], has: { sensor: step === 'radar' ? 'radar' : '' } } });
        app.setup = { step, only, tmp: { ...tmp } };
        assert.ok(!/undefined|null|NaN|\[object/.test(app.words()), `${step}: ${app.words()}`);
      }
  for (const way of ['armband', 'radar']) assert.ok(shoppingList(way, () => {}).length > 5);
});

test('the heater is only used after on and off were really seen, and never without the safety yes', async () => {
  const p = person({ settings: { setupWant: ['heater'], has: { puck: true } } });
  p.setup = { step: 'heater', only: false, tmp: {} };
  assert.equal(p.button('One button for on'), undefined);
  assert.equal(p.button('Next').props.disabled, true);
  p.setup.tmp.safe = true;
  await p.tap('One button for on');
  await p.tap('Yes');
  await p.tap('Turn it on now');
  assert.deepEqual(p.sent.at(-1), ['preheat_start', { source: 'fireplace_only', autoOffMin: 10 }], 'goes off by itself when somebody walks away here');
  await p.tap('Yes');
  await p.tap('Turn it off now');
  assert.equal(p.button('Next').props.disabled, true);
  assert.equal(p.link.settings.heatEnabled, false);
  await p.tap('Yes');
  await p.tap('Next');
  assert.equal(p.link.settings.heatEnabled, true);
  assert.equal(p.link.settings.has.heater, 'switch');
  assert.equal(p.setup.step, 'sound');
});

test('leaving a page half way leaves the room as it was', async () => {
  const p = person({ settings: { setupWant: ['heater'], has: { heater: 'fireplace', puck: true }, heatEnabled: true, setupDone: true } });
  p.setup = { step: 'heater', only: true, tmp: {} };
  await p.tap('One button for both');
  assert.equal(p.link.settings.has.heater, 'flip');
  await p.button('Back').props.onclick();
  assert.equal(p.link.settings.has.heater, 'fireplace');
});

test('no lamp is used before "yes, that one turned red", and a new account asks first', async () => {
  const lamps = [{ id: 'lifx:b', name: 'Bed', brand: 'lifx', use: false }, { id: 'lifx:k', name: 'Kitchen', brand: 'lifx', use: false }];
  const p = person({ settings: { setupWant: ['lamps'] }, answer: (type, pl) => { if (type === 'lamp_use') lamps.find((l) => l.id === pl.id).use = pl.on; return { ok: true, lamps: lamps.map((l) => ({ ...l })) }; } });
  p.setup = { step: 'lamps', only: false, tmp: {} };
  await p.tap('Search for lamps');
  assert.deepEqual(p.sent.at(-1), ['lamps_find', { askFirst: true }]);
  await p.tap('Show me');
  await p.tap('No');
  assert.equal(p.button('Next').props.disabled, true);
  assert.equal(p.link.settings.lightEnabled, false);
  await p.tap('Show me');
  await p.tap('Yes');
  await p.tap('Next');
  assert.equal(p.link.settings.has.lamp, true);
  assert.equal(p.link.settings.lightEnabled, true);
  assert.ok(!p.sent.some(([t, x]) => t === 'lamp_use' && x.id === 'lifx:k'));
});

test('an AC remote without a screen is turned down', async () => {
  const p = person({ settings: { setupWant: ['ac'], has: { puck: true } } });
  p.setup = { step: 'ac', only: false, tmp: {} };
  await p.tap('No');
  assert.match(p.words(), /can not use it safely/);
  assert.equal(p.button('Next').props.disabled, true);
  await p.button('Leave the AC out').props.onclick();
  assert.equal(p.link.settings.acEnabled, false);
  assert.equal(p.setup.step, 'sound');
});

test('without a PC it goes on with sound and times', async () => {
  const p = person({ online: false, here: false, status: {}, settings: { setupWant: ['armband', 'heater'] } });
  p.setup = { step: 'pc', only: false, tmp: {} };
  await p.button('Go on without a PC').props.onclick();
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push(p.setup.step); if (p.setup.step !== 'done') await p.tap('Next'); }
  assert.deepEqual(seen, ['sound', 'times', 'popup', 'done']);
  assert.match(p.words(), /only the sounds work/);
  assert.ok(!/light comes up/.test(p.words()), 'no lamp, so no promise of light');
  await p.tap('Go to Tonight');
  assert.equal(p.link.settings.setupDone, true);
  assert.equal(needsSetup(p), false);
});
