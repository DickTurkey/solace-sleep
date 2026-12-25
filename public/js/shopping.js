/**
 * shopping.js - What somebody needs, once with the armband and once with the radar.
 * Prices were looked up on the day below and are only a hint. `tried` says honestly what ran in a real bedroom.
 */
import { h, chips, sheet } from './ui.js';

const LOOKED_UP = 'December 25, 2026';

const BAND = {
  name: 'Armband, Coospo HW706', price: 'about $35 to $42', must: true, tried: 'Used every night in a real bedroom.',
  why: 'Your pulse all night. It tells me when you fall asleep and how much you turn. Other Bluetooth heart rate armbands should work too. Most watches do not.',
  url: 'https://www.coospo.com/product-item/coospo-hw706',
};
const RADAR = {
  name: 'Radar, Seeed Studio MR60BHA2', price: 'about $25', must: true, tried: 'Only tried with a pretend one, not with a real one.',
  why: 'Stands next to the bed, nothing on your arm. It has to be within 5 feet of your chest. It averages your pulse, so I can tell when you fall asleep, less exactly, but not how much you turn.',
  url: 'https://www.seeedstudio.com/MR60BHA2-60GHz-mmWave-Sensor-Breathing-and-Heartbeat-Module-p-5945.html',
};
const REST = [
  { name: 'A Windows PC in the bedroom', price: 'any with Windows 10 or 11', must: true, maybe: true, tried: 'Used every night.', why: 'It runs the night and stays on. The armband and Bluetooth lamps need Bluetooth in it. A Bluetooth USB stick is fine.' },
  { name: 'A speaker on that PC', price: '', must: true, maybe: true, tried: 'Used every night.', why: 'For the sleep sound and the wake sound. The ones built in work, a bigger one sounds softer.' },
  { name: 'A color lamp: LIFX Color A19', price: 'about $28 to $50', maybe: true, tried: 'Used every night.', why: 'Dims to a red that you hardly see, and makes the sunrise. Light is the part with the best studies behind it, so this is the first thing to add.', url: 'https://www.lifx.com/products/lifx-color-a19-smart-light-homekit' },
  { name: 'Or cheaper: WiZ color bulb', price: '3 for about $27', maybe: true, tried: 'Only tried with a pretend one.', why: 'Works, but most of them go down to 10%, not to 1%. Hue, Govee and Kasa color lamps can be used too.', url: 'https://www.wizconnected.com/en-us/p/modern-bulb-bulb-60w-a19-e26-x3/046677605636' },
  { name: 'Remote puck: BroadLink RM4 mini', price: 'about $17 to $25', tried: 'Used every night, a sister model.', why: 'Presses the buttons of your remotes: heater, AC, TV. Only needed for things that have a remote. Your Wi-Fi must offer 2.4 GHz, nearly all do.', url: 'https://www.klarna.com/us/shopping/pl/cl95/3414390052/Remote-Controls/Broadlink-RM4-Mini-IR-Remote-Control-Switch/' },
  { name: 'Smart plug: Kasa EP10', price: 'about $8 to $14', maybe: true, tried: 'A sister model is used every night.', why: 'For a fan or a small lamp. Never for a heater. New ones sometimes only listen to their own app, so keep the receipt.', url: 'https://www.tp-link.com/us/products/details/EP10.html' },
];
const THEIRS = 'A heater or AC with its own remote and a TV are used as they are. Nothing to buy for them but the puck. A Roku TV does not even need that.';

const item = (x) => h('li', { key: x.name }, h('div', { class: 'buy' },
  h('b', null, x.name), x.price && h('span', null, x.price),
  h('small', null, x.why), h('small', null, x.tried, x.url && [' ', h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, 'See it')])));

/** The whole list, as content for a page or a sheet. */
export function shoppingList(way, pick) {
  const first = way === 'radar' ? RADAR : BAND;
  const must = [first, ...REST.filter((x) => x.must)];
  return [
    chips('With', way, [['armband', 'With the armband'], ['radar', 'With the radar']], pick),
    h('p', { class: 'ontrack' }, way === 'radar' ? 'You need one of the two. The armband sees more, the radar is nothing to wear.' : 'You need one of the two. The armband is the better choice.'),
    h('h3', null, 'You need'), h('ul', { class: 'list' }, must.map(item)),
    h('h3', null, 'Makes it better, one at a time'), h('ul', { class: 'list' }, REST.filter((x) => !x.must).map(item)),
    h('p', null, THEIRS),
    h('p', { class: 'ontrack' }, `Prices from ${LOOKED_UP}. They move, so look again before you buy. Nobody pays me for any of these.`),
  ];
}

export const openShopping = (way = 'armband') => {
  let now = way;
  return sheet('What you need', (close, again) => [
    shoppingList(now, (v) => { now = v; again(); }),
    h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'),
  ]);
};
