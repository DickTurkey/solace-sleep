/**
 * zone.js - Whose clock counts: always the one at home, never whatever the computer happens to be set to.
 *
 * A bedroom PC that is set to a time zone two hours ahead ran the whole wake-up for 6:20 at 4:20, with 6:20 on the screen.
 * So every time of a night is worked out in the time zone saved in the settings.
 */

const made = new Map();
function reader(zone) {
  if (!made.has(zone)) {
    made.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  }
  return made.get(zone);
}

/** The name when it is a real time zone, otherwise ''. */
export function realZone(zone) {
  try {
    return zone && reader(String(zone)) ? String(zone) : '';
  } catch {
    return '';
  }
}

export const deviceZone = () => realZone(new Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Date and time on the wall at this moment. Without a zone: this device's own clock. */
export function wall(ms, zone = '') {
  if (!zone) {
    const d = new Date(ms);
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), min: d.getMinutes(), s: d.getSeconds() };
  }
  const p = {};
  for (const { type, value } of reader(zone).formatToParts(ms)) p[type] = Number(value);
  return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute, s: p.second };
}

/** How far the wall clock there is from UTC, in ms. */
export function offsetAt(ms, zone = '') {
  const w = wall(ms, zone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(ms / 1000) * 1000;
}

/** The moment when the wall clock there shows this. Minutes and days may run over. */
export function momentOf(y, m, d, minutes, zone = '') {
  if (!zone) return new Date(y, m - 1, d, 0, minutes, 0, 0).getTime();
  const asUtc = Date.UTC(y, m - 1, d, 0, minutes);
  const first = asUtc - offsetAt(asUtc, zone);
  return asUtc - offsetAt(first, zone);
}

/** Minutes the device is ahead of home (or behind, below zero). 0 when they show the same time. */
export function aheadMin(home, ms = Date.now(), device = '') {
  const zone = realZone(home);
  return zone ? Math.round((offsetAt(ms, device) - offsetAt(ms, zone)) / 60000) : 0;
}

/** "America/New_York" as people say it: "New York" */
export const placeOf = (zone) => String(zone || '').split('/').pop().replace(/_/g, ' ');
