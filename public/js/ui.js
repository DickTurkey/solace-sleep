/**
 * ui.js - The small toolbox the screens are made with. A screen is a function that says what it looks like now;
 * draw() changes only what is different, so a slider in his hand or an open menu is left alone.
 */

import { realZone } from './zone.js';

const SVG = new Set(['svg', 'g', 'rect', 'path', 'line', 'circle', 'text', 'title']);

export const h = (tag, props, ...kids) => ({
  tag,
  props: props || {},
  kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false && k !== true).map((k) => (typeof k === 'object' ? k : { text: String(k) })),
});

function make(v) {
  if ('text' in v) return document.createTextNode(v.text);
  const el = SVG.has(v.tag) ? document.createElementNS('http://www.w3.org/2000/svg', v.tag) : document.createElement(v.tag);
  el._on = {};
  setProps(el, {}, v.props);
  v.kids.forEach((k) => el.append(make(k)));
  if (v.tag === 'select' && 'value' in v.props) el.value = v.props.value;
  el._v = v;
  return el;
}

function setProps(el, old, now) {
  for (const k of new Set([...Object.keys(old), ...Object.keys(now)])) {
    const v = now[k];
    if (k === 'key') continue;
    if (k.startsWith('on')) {
      const type = k.slice(2);
      if (v && !el._on[type]) el.addEventListener(type, (e) => el._on[type]?.(e));
      el._on[type] = v;
    } else if (k === 'value' && el.tagName === 'OPTION') {
      el.setAttribute('value', v ?? ''); // without it an empty choice would count as its own text
    } else if (k === 'value') {
      // Not while he is moving it, and not in the moment before his change comes back around.
      // A time that is only selected and not being typed always shows what really counts, or the box could say 6:20 while the alarm is set to 5:05.
      if (el === document.activeElement && !['range', 'button'].includes(el.type) && (el.type !== 'time' || el._typed)) continue;
      if (el._heldUntil > Date.now()) continue;
      if (String(el.value) !== String(v ?? '')) el.value = v ?? '';
      if (el.type === 'range') fill(el);
    } else if (k === 'checked' || k === 'disabled' || k === 'open' || k === 'hidden') {
      if (k !== 'open' || old[k] !== v) el[k] = !!v;
    } else if (old[k] !== v) {
      if (v === null || v === undefined || v === false) el.removeAttribute(k);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
}

export function draw(el, v) {
  const old = el._v || { props: {}, kids: [] };
  setProps((el._on ||= {}, el), old.props, v.props);
  const have = [...el.childNodes];
  const sameKind = (node, k) =>
    node && ('text' in k ? node.nodeType === 3 : node._v && node._v.tag === k.tag && node._v.props.key === k.props.key && node._v.props.class === k.props.class);
  let at = 0;
  for (const k of v.kids) {
    let node = have[at];
    if (!sameKind(node, k)) {
      const later = 'text' in k ? -1 : have.findIndex((n, i) => i > at && sameKind(n, k));
      if (later > 0) {
        for (; at < later; at++) have[at].remove();
        node = have[at];
      } else {
        el.insertBefore(make(k), node || null);
        continue;
      }
    }
    at++;
    if ('text' in k) {
      if (node.data !== k.text) node.data = k.text;
    } else draw(node, k);
  }
  for (; at < have.length; at++) have[at].remove();
  if (v.tag === 'select' && 'value' in v.props && el !== document.activeElement) el.value = v.props.value;
  el._v = v;
}

/** The colored part of a slider. */
const fill = (el) => el.style.setProperty('--at', `${((el.value - el.min) / (el.max - el.min || 1)) * 100}%`);

// ---------- pieces ----------

/** A button that shows it is working, and says so when it did not work. `run` may return {ok, message}. */
export function button(label, run, { kind = '', key, disabled, title, big, done } = {}) {
  return h('button', {
    type: 'button', class: `btn ${kind}${big ? ' big' : ''}`, key, disabled, 'aria-label': title,
    onclick: async (e) => {
      const el = e.currentTarget;
      if (el.classList.contains('busy')) return;
      el.classList.add('busy');
      try {
        const res = await run(el);
        if (res && res.ok === false) say(res.message || 'That did not work.', 'bad');
        else if (done && res !== undefined) say(done);
      } catch (err) {
        console.error(err);
        say('That did not work.', 'bad');
      } finally {
        el.classList.remove('busy');
      }
    },
  }, label);
}

/** Slider. `move` while dragging (at most every 150 ms), `end` once when let go. */
export function slider({ value, min = 0, max = 100, step = 1, label, show = (v) => `${v}%`, move, end, key }) {
  const text = (el) => (el.parentNode.querySelector('output').textContent = show(Number(el.value)));
  return h('label', { class: 'slider', key },
    h('span', null, label),
    h('output', null, value === null || value === undefined ? '' : show(value)),
    h('input', {
      type: 'range', min, max, step, value: value ?? min, 'aria-label': label,
      oninput: (e) => {
        const el = e.currentTarget;
        el._heldUntil = Date.now() + 4000;
        text(el);
        fill(el);
        if (!move) return;
        clearTimeout(el._later);
        const go = () => ((el._sentAt = Date.now()), move(Number(el.value)));
        if (Date.now() - (el._sentAt || 0) > 150) go();
        else el._later = setTimeout(go, 160);
      },
      onchange: (e) => {
        clearTimeout(e.currentTarget._later);
        (end || move)(Number(e.currentTarget.value));
      },
    }));
}

/**
 * A time he types or picks. Typing 10 passes through 1, and that must never count as one o'clock,
 * so it counts when he is done: Enter, leaving the field, or a moment without another key.
 * `set` may return false when the time can not be used. Then the old one is back.
 */
export function timeField({ value, label, set, key }) {
  const back = (el) => (el.value = el._v.props.value);
  const finish = (el) => {
    clearTimeout(el._later);
    if (!el._typed) return;
    el._typed = false;
    if (!el.value) return void back(el);
    const took = set(el.value); // false: not taken. It may also ask first and answer later.
    if (took === false) back(el);
    else took?.then?.((yes) => yes === false && back(el));
  };
  return h('input', {
    type: 'time', value, key, 'aria-label': label,
    onchange: (e) => {
      const el = e.currentTarget;
      el._typed = true;
      clearTimeout(el._later);
      el._later = setTimeout(() => finish(el), 2500);
    },
    onblur: (e) => finish(e.currentTarget),
    onkeydown: (e) => {
      if (e.key === 'Enter') finish(e.currentTarget);
      // Somebody who scrolls with the arrow keys after a tap here would move the hour: two presses, two hours, without a word.
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
    },
  });
}

export const toggle = (label, on, change, { note, key } = {}) =>
  h('label', { class: 'row', key },
    h('span', null, label, note && h('small', null, note)),
    h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !!on, onchange: (e) => change(e.currentTarget.checked) }));

export const choose = (label, value, options, change, { note, key, disabled = false } = {}) =>
  h('label', { class: 'row', key },
    h('span', null, label, note && h('small', null, note)),
    h('select', { value, disabled, onchange: (e) => change(e.currentTarget.value) }, options.map(([v, text]) => h('option', { value: v, selected: String(v) === String(value) }, text))));

export const timeRow = (label, value, change, { note, key } = {}) =>
  h('label', { class: 'row', key },
    h('span', null, label, note && h('small', null, note)),
    timeField({ value, label, set: (v) => void change(v) }));

/** A few choices next to each other, one picked. */
export const chips = (label, value, options, pick) =>
  h('div', { class: 'chips', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', { type: 'button', class: 'chip', key: String(v), 'aria-pressed': String(v === value), onclick: () => pick(v) }, text)));

export const card = (title, state, ...kids) =>
  h('section', { class: 'card', key: title }, h('header', null, h('h2', null, title), state && h('p', { class: 'state' }, state)), kids);

// ---------- messages and questions ----------

let sayEnd;
export function say(text, kind = '') {
  const el = document.getElementById('say');
  el.textContent = text;
  el.className = `show ${kind}`;
  clearTimeout(sayEnd);
  sayEnd = setTimeout(() => (el.className = ''), kind === 'bad' ? 7000 : 3500);
}

/** A sheet over the page. `body(close)` gives the content. Returns what close() was called with, or null. */
export function sheet(title, body) {
  return new Promise((done) => {
    const el = document.createElement('dialog');
    el.className = 'sheet';
    let result = null;
    const close = (v = null) => {
      result = v;
      el.close();
    };
    const again = () => draw(el, h('dialog', { class: 'sheet' }, h('h2', null, title), body(close, again)));
    el.addEventListener('close', () => {
      el.remove();
      done(result);
    });
    el.addEventListener('click', (e) => e.target === el && close());
    document.body.append(el);
    again();
    el.showModal();
  });
}

export const ask = (title, text, yes, no = 'Cancel') =>
  sheet(title, (close) => [
    text && h('p', null, text),
    h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, no), h('button', { type: 'button', class: 'btn main', onclick: () => close(true) }, yes)),
  ]).then(Boolean);

// ---------- time ----------

/** Every time on the screen is the time at home. */
let zone;
export const useZone = (name) => (zone = realZone(name) || undefined);
export const clock = (ms, opts = { hour: 'numeric', minute: '2-digit' }) => new Date(ms).toLocaleTimeString([], { ...opts, timeZone: zone });
export const clockOf = (hhmm) => {
  const [a, b] = String(hhmm).split(':').map(Number);
  return new Date(2000, 0, 1, a, b).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};
export const dayOf = (key, opts = { weekday: 'long', month: 'short', day: 'numeric' }) => new Date(`${key}T12:00:00`).toLocaleDateString([], opts);
