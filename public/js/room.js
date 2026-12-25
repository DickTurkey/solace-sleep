/**
 * room.js - What is in this room, and what each thing is called. The screens show only that.
 * What the night does is decided by its own switches (heatEnabled, acEnabled, ...), never by this list.
 */
const deg = (t) => (t ? ` ${t}°` : '');

export function room(s) {
  const has = s?.has || {};
  const names = s?.names || {};
  const t = s?.acTemps || {};
  const fireplace = has.heater === 'fireplace';
  return {
    ...has,
    anyLamp: !!(has.lamp || has.corner),
    anyHeat: !!(has.heater || has.ac || has.downstairs),
    radar: has.sensor === 'radar',
    sensorName: has.sensor === 'radar' ? 'radar' : 'armband',
    fireplace,
    heaterName: names.heater || 'Heater',
    heaterOn: fireplace ? 'Fireplace on' : `${names.heater || 'Heater'} on`,
    downstairsName: names.downstairs || 'Heat in another room',
    plugName: names.plug || 'Plug for the night',
    cool: t.cool ? `Cool, ${t.cool}°` : 'Cool',
    warm: t.warm ? `Heat, ${t.warm}°` : 'Heat',
    hold: `Hold${deg(t.hold)} in winter`,
    summer: t.cool ? `Summer, cool ${t.cool}°` : 'Summer, cool',
    winter: t.hold ? `Winter, hold ${t.hold}°` : 'Winter, keep it just warm enough',
  };
}

const point = (mode, set, press) => `Point at the floor and set ${mode} ${set}. Then point at the puck and press ${press} once.`;
const aim = (mode, t, from, press, what) => (t ? point(mode, t + from, press) : `Set the remote to ${what}. Point it away for the last step, then at the puck and press once.`);

/** Remote buttons the puck can learn: [group, [[slot, name, how, must]]]. `must`: the night needs it. */
export function remotes(s) {
  const r = room(s);
  const { cool, hold, warm } = s.acTemps || {};
  const own = r.fireplace && r.cats; // the words for the two remotes in the first bedroom this was made for
  return [
    r.fireplace && [own ? 'Fireplace' : r.heaterName, [
      ['fireplace_heat_1', 'Heat I', `Press I on the ${own ? 'fireplace ' : ''}remote.`, true],
      ['fireplace_heat_2', 'Heat II', `Press II on the ${own ? 'fireplace ' : ''}remote.`, true],
      ['fireplace_heat_on', 'Heat on and off', 'The heat button. Only needed when I and II are not paired.', false],
    ]],
    r.heater === 'switch' && [r.heaterName, [
      ['heater_on', 'On', 'Press the on button once.', true],
      ['heater_off', 'Off', 'Press the off button once.', true],
    ]],
    r.heater === 'flip' && [r.heaterName, [['fireplace_heat_on', 'On and off', 'Press the power button once.', true]]],
    r.ac && [own ? 'Wall AC' : 'AC', [
      ['ac_off', 'Off', own ? 'With the remote on, press the orange power button once.' : 'With the AC on, point at the puck and press the power button once.', true],
      ['ac_sleep_cool', r.cool, aim('COOL', cool, 1, 'down', 'cool'), true],
      ['ac_winter_hold', hold ? `Winter night, heat ${hold}°` : 'Winter night, low heat', aim('HEAT', hold, 1, 'down', 'heat, low'), own],
      ['ac_heat_on', warm ? `Morning heat, ${warm}°` : 'Morning heat', aim('HEAT', warm, -1, 'up', 'heat, warm'), own || s.heatSource !== 'fireplace_only'],
      ['ac_display_off', 'Display light', own ? 'Press the LED button once.' : 'Press the button that turns its display light off, once.', own],
      ['ac_step_up', cool ? `A little warmer, ${cool + 3}°` : 'A little warmer', aim('COOL', cool, 2, 'up', 'cool, three degrees warmer than at night'), false],
    ]],
    r.tv === 'remote' && ['TV', [
      ['tv_power', 'Power', 'Press the TV\'s power button once.', !0],
      ['tv_off', 'Off', 'Only when the remote has an own button for off.', false],
      ['tv_on', 'On', 'Only when the remote has an own button for on.', false],
    ]],
    r.downstairs && [own ? 'Downstairs AC' : r.downstairsName, [
      ['downstairs_heat_on', 'Heat on', own ? 'Set the downstairs remote to heat, 70 to 72, point it at the puck down there and press once.' : 'Set that remote to heat, point it at the puck in that room and press once.', false],
      ['downstairs_heat_off', 'Off', own ? 'Press power off on the downstairs remote.' : 'Press power off on that remote.', false],
    ]],
    r.cats && ['Cat room AC', [
      ['cat_ac_warm', 'Warm, 73°', 'Set the cat room remote to 72. Then point at the puck there and press up once.', false],
      ['cat_ac_cool', 'Cool', 'Set it one degree off, then press once toward the puck.', false],
      ['cat_ac_display_off', 'Display light', 'Press the LED button once.', false],
      ['cat_ac_off', 'Off', 'Press the power button once.', false],
    ]],
  ].filter(Boolean);
}

/** What can be switched off in the morning, and what can have daily times. */
export function devicesOf(s) {
  const r = room(s);
  const all = {
    light: r.anyLamp && 'Lights', heat: r.heater && r.heaterName, ac: r.ac && 'AC', downstairs: r.downstairs && r.downstairsName,
    tv: r.tv && 'TV', music: 'Music', catPad: r.plug && r.plugName,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}
