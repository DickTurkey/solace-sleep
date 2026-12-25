/** Nights: how last night went, what the room did, the last weeks, and what works for him. */
import { h, button, chips, clock, dayOf, ask, say, sheet } from '../ui.js';
import { sleepSuccess, usualNight, usualStages, hm } from '../results.js';
import { SILENCE_TEST, LIGHT_TEST, HEAT_TEST, soundsTest, startTest, judge, verdictText, decidedOn, bySound } from '../learning.js';
import { SOUNDS, soundName } from '../night-sound.js';
import { room } from '../room.js';

const has = (v) => typeof v === 'number' && Number.isFinite(v);

export function nights(app) {
  const list = app.link.nights.filter((n) => n.summary?.v === 2);
  const old = app.link.nights.length - list.length;
  if (!list.length) {
    return h('main', { id: 'page', key: 'none' }, h('h1', null, 'Nights'),
      h('p', null, 'Your first night shows up here in the morning: how long you slept, how fast you fell asleep, and how much you tossed and turned.'),
      old > 0 && h('p', { class: 'ontrack' }, `${old} older nights are kept, but not shown. Their sleep stages were made up by the old version, not measured.`));
  }
  const shown = list.find((n) => n.id === app.nightId) || list[0];
  return h('main', { id: 'page', key: 'some' },
    oneNight(app, shown, list),
    list.length > 1 && trend(app, list, shown),
    works(app, list.map((n) => n.summary)),
    h('section', { class: 'card', key: 'list' }, h('header', null, h('h2', null, 'All nights')),
      h('ul', { class: 'list' }, list.slice(0, app.allNights ? 400 : 14).map((n) => h('li', { key: n.id },
        h('button', { type: 'button', class: 'line', 'aria-current': String(n.id === shown.id), onclick: () => { app.showNight(n.id); scrollTo({ top: 0 }); } },
          h('span', null, dayOf(n.summary.key, { weekday: 'short', month: 'short', day: 'numeric' })),
          h('span', null, has(n.summary.sleepMin) ? hm(n.summary.sleepMin) : room(app.link.settings).sensor ? `no ${sees(n.summary)}` : 'not measured'))))),
      list.length > 14 && !app.allNights && button('Show all', () => { app.allNights = true; app.redraw(); }, { kind: 'plain' }),
      old > 0 && h('p', { class: 'ontrack' }, `${old} older nights are kept but not shown, because their sleep stages were made up, not measured.`)));
}

/** What watched that night. */
const sees = (s) => (s.sensor === 'radar' ? 'radar' : 'armband');

function oneNight(app, n, list) {
  const s = n.summary;
  const usual = usualNight(list.map((x) => x.summary), s.key);
  const score = sleepSuccess(s, usual);
  const detail = app.details[n.id];
  if (!detail) app.loadDetail(n.id);
  const versus = (v, u, fmt = hm, less = 'less', more = 'more') => (has(u) && Math.abs(v - u) >= Math.max(1, u * 0.05) ? `${fmt(Math.abs(v - u))} ${v < u ? less : more} than usual` : has(u) ? 'as usual' : null);
  const stage = usualStages(s.sleepMin);
  const fact = (name, value, note) => h('div', { key: name }, h('dt', null, name), h('dd', null, value), note && h('small', null, note));
  return h('section', { class: 'card', key: 'night' },
    h('header', null, h('h1', null, dayOf(s.key)), button('Delete', async () => {
      if (await ask('Delete this night?', `${dayOf(s.key)} is removed for good. This can not be undone.`, 'Delete')) { await app.link.deleteNight(n.id); say('Deleted.'); }
    }, { kind: 'plain' })),
    !has(s.sleepMin) && h('p', null, `No ${sees(s)} reading, so I can not say how you slept.`),
    score && h('div', { class: 'score' }, h('b', null, score.total),
      h('div', null, h('h2', null, 'Sleep success'), h('p', { class: 'state', style: 'text-align:left' }, 'out of 100. ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); sheet('How the number is made', (close) => [
          h('table', null, h('tr', null, h('th', null, ''), h('th', null, 'Points'), h('th', null, '')), score.parts.map((p) => h('tr', null, h('td', null, p.name), h('td', null, `${p.got} of ${p.of}`), h('td', null, p.say)))),
          h('p', null, `My own sum of things the ${sees(s)} measures, not a medical score. REM is not in it, because the ${sees(s)} can not measure REM.`),
          h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close')]); } }, 'How?')))),
    has(s.sleepMin) && h('dl', { class: 'facts' },
      fact('Asleep', hm(s.sleepMin), versus(s.sleepMin, usual.sleepMin)),
      fact('Fell asleep in', hm(s.toSleepMin), `at ${clock(s.asleepAt)}`),
      fact('Tossing and turning', has(s.turns) ? `about ${s.turns} times` : 'can not tell', has(s.turnsPerHour) ? versus(s.turnsPerHour, usual.turnsPerHour, (v) => `${v.toFixed(1)} an hour`) || `${s.turnsPerHour} an hour` : sees(s) === 'radar' ? 'a radar averages the pulse, so turns do not show' : 'too little from the armband'),
      fact('REM', 'not measured', stage ? `most people get ${hm(stage.rem[0])} to ${hm(stage.rem[1])} in this much sleep` : 'short nights lose REM first')),
    has(s.sleepMin) && detail?.timeline?.length > 0 && picture(app, detail.timeline, s),
    has(s.sleepMin) && h('details', { key: 'how' }, h('summary', null, 'How sure is this?'), h('div', { class: 'inside' },
      sees(s) === 'radar'
        ? h('p', null, 'I ran this app on 31 nights that were also scored in a sleep lab, with the pulse averaged the way a radar does it. Falling asleep was found in 30, half of them within 12 minutes. That is with a pulse that is right. How often this radar gets the pulse itself right in a bed, I could not find a test of.')
        : h('p', null, 'I ran this app on nights that were also scored in a sleep lab. Falling asleep was found every time, half of them within 5 minutes.'),
      has(s.turns) && h('p', null, 'A turn is a big jump in your pulse. About 2 in 3 of those were a real move, so look at the trend, not at one night.'),
      h('p', null, `REM, deep sleep and short wake-ups can not be told from the plain pulse the ${sees(s)} sends: a dream looks just like being awake. So you get no number for them instead of a made-up one, and short wake-ups count as asleep.`),
      s.seenPct < 95 && h('p', null, `The ${sees(s)} saw ${s.seenPct}% of this night.`))),
    questions(app, n),
    s.diary?.length > 0 && h('details', { key: 'diary' }, h('summary', null, 'What the room did'), h('dl', { class: 'diary inside' }, s.diary.map((d) => [h('dt', null, clock(d.t)), h('dd', null, d.text)]))));
}

/** Drawn about as wide as it is shown, so the writing in it stays readable on a phone. */
const wide = () => (innerWidth < 600 ? 330 : 600);

/** Asleep as a bar, a mark for every turn under it. Holes in the bar: the armband was off. */
function picture(app, timeline, s) {
  const W = wide(), L = 52, R = 6, H = 78;
  const from = s.asleepAt, to = s.upAt;
  const x = (t) => L + ((t - from) / (to - from)) * (W - L - R);
  const hours = [];
  for (let t = Math.ceil(from / 3600000) * 3600000; t < to; t += 3600000 * (to - from > 5 * 3600000 ? 2 : 1)) hours.push(t);
  const turns = timeline.filter((b) => b.s === 'turn');
  const at = app.pointed;
  const hour = at && turns.filter((b) => Math.abs(b.t - at) <= 1800000).length;
  const off = at && timeline.some((b) => b.s === 'gap' && at >= b.t && at < b.until);
  const point = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    app.pointed = Math.max(from, Math.min(to, from + ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * (to - from)));
    app.redraw();
  };
  return h('figure', { key: 'picture' },
    h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Asleep from ${clock(from)} to ${clock(to)}${has(s.turns) ? `, about ${s.turns} turns` : ''}`, onpointermove: point, onpointerdown: point, onpointerleave: () => { app.pointed = null; app.redraw(); } },
      h('text', { x: 0, y: 19 }, 'Asleep'),
      timeline.filter((b) => b.s === 'asleep').map((b) => h('rect', { key: `a${b.t}`, x: x(b.t).toFixed(1), y: 6, width: Math.max(2, x(b.until) - x(b.t)).toFixed(1), height: 18, rx: 4, fill: 'var(--light)' })),
      has(s.turns) && [h('text', { key: 'tl', x: 0, y: 45 }, 'Turns'), h('line', { key: 'tb', x1: L, x2: W - R, y1: 50, y2: 50, stroke: 'var(--line)' }),
        turns.map((b) => h('rect', { key: `t${b.t}`, x: (x(b.t) - 1.5).toFixed(1), y: 34, width: 3, height: 16, rx: 1.5, fill: 'var(--awake)' }))],
      hours.map((t) => h('text', { key: `h${t}`, x: x(t), y: H - 6, 'text-anchor': 'middle' }, new Date(t).toLocaleTimeString([], { hour: 'numeric' }))),
      at && h('line', { key: 'cursor', x1: x(at), x2: x(at), y1: 0, y2: 52, stroke: 'var(--ink)' })),
    h('figcaption', null, at ? `Around ${clock(at)}: ${off ? `${sees(s)} saw nothing` : has(s.turns) ? `${hour} ${hour === 1 ? 'turn' : 'turns'} in that hour` : 'asleep'}` : `${clock(from)} to ${clock(to)}. Touch the picture for details.`));
}

function questions(app, n) {
  const s = n.summary;
  const tags = s.tags || {};
  const save = (patch) => app.link.saveNight({ ...n, summary: { ...s, ...patch } });
  const tag = (k, v) => save({ tags: { ...tags, [k]: v } });
  return h('details', { key: 'ask', open: !s.feel && n.id === app.link.nights[0]?.id },
    h('summary', null, 'How was it?', h('small', null, { bad: 'rough', ok: 'okay', good: 'good' }[s.feel] || 'not answered')),
    h('div', { class: 'inside' },
      chips('How do you feel', s.feel, [['bad', 'Rough'], ['ok', 'Okay'], ['good', 'Good']], (v) => save({ feel: v })),
      h('h3', null, 'Alcohol the evening before'),
      chips('Alcohol', tags.alcohol ?? null, [[0, 'None'], [1, '1'], [2, '2'], [3, '3 or more']], (v) => tag('alcohol', v)),
      h('h3', null, 'Last coffee or energy drink'),
      chips('Caffeine', tags.caffeine ?? null, [['none', 'None'], ['am', 'Before noon'], ['pm', 'Noon to 4'], ['late', 'After 4']], (v) => tag('caffeine', v)),
      h('h3', null, 'Anything else'),
      h('div', { class: 'chips' }, [['cannabis', 'Cannabis'], ['workout', 'Hard workout after 7 PM'], ['ill', 'Ill or away']].map(([k, text]) => h('button', { type: 'button', class: 'chip', key: k, 'aria-pressed': String(!!tags[k]), onclick: () => tag(k, !tags[k]) }, text))),
      h('p', { class: 'ontrack' }, 'These change sleep more than any sound does, so nights with alcohol are kept out of the sound test.')));
}

/** One measure at a time, one bar per night. */
function trend(app, list, shown) {
  const M = { sleepMin: ['Asleep', 'var(--light)', hm], turnsPerHour: ['Turning', 'var(--awake)', (v) => `${Number(v).toFixed(1)} an hour`], toSleepMin: ['Time to fall asleep', 'var(--rem)', hm] };
  const k = M[app.measure] ? app.measure : 'sleepMin';
  const [name, color, fmt] = M[k];
  const rows = list.slice(0, 30).reverse();
  const vals = rows.map((n) => n.summary[k]).filter(has);
  const W = wide(), H = 150, base = 126, L = 34;
  const top = Math.max(...vals, 1) * 1.08;
  const step = (W - L) / Math.max(14, rows.length);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const yOf = (v) => base - (v / top) * (base - 10);
  const perHour = k === 'turnsPerHour';
  const lines = perHour ? [top / 2.16, top / 1.08] : top < 75 ? [15, 30, 60].filter((x) => x < top) : [...Array(Math.floor(top / 60) + 1).keys()].slice(1).map((x) => x * 60).filter((x) => top < 260 || x % 120 === 0);
  return h('section', { class: 'card', key: 'trend' },
    h('header', null, h('h2', null, `Last ${rows.length} nights`), avg !== null && h('p', { class: 'state' }, `average ${fmt(avg)}`)),
    chips('Show', k, Object.entries(M).map(([id, m]) => [id, m[0]]), (v) => { app.measure = v; app.redraw(); }),
    vals.length ? h('figure', null, h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${name} per night` },
      lines.map((v) => h('g', { key: `g${v}` }, h('line', { x1: L, x2: W, y1: yOf(v), y2: yOf(v), stroke: 'var(--line)' }), h('text', { x: 0, y: yOf(v) + 4 }, perHour ? v.toFixed(1) : v < 60 ? `${v} m` : `${v / 60} h`))),
      rows.map((n, i) => h('g', { key: n.id, onclick: () => app.showNight(n.id), style: 'cursor:pointer' },
        h('rect', { x: L + i * step, y: 0, width: step, height: H, fill: 'transparent' }),
        has(n.summary[k]) && h('path', { d: bar(L + i * step + 2, yOf(n.summary[k]), step - 4, base), fill: color, opacity: n.id === shown.id ? 1 : 0.55 }),
        h('title', null, `${dayOf(n.summary.key)}: ${has(n.summary[k]) ? fmt(n.summary[k]) : 'not measured'}`),
        (i === 0 || i === rows.length - 1 || (rows.length > 9 && i === Math.floor(rows.length / 2))) && h('text', { x: L + i * step + step / 2, y: H - 6, 'text-anchor': i === 0 ? 'start' : i === rows.length - 1 && rows.length > 13 ? 'end' : 'middle' }, dayOf(n.summary.key, { month: 'short', day: 'numeric' }))))),
      h('figcaption', null, `${dayOf(shown.summary.key, { weekday: 'short', month: 'short', day: 'numeric' })}: ${has(shown.summary[k]) ? fmt(shown.summary[k]) : 'not measured'}. Tap a bar for that night.`))
      : h('p', null, 'Not measured yet.'));
}
const bar = (x, y, w, base) => {
  const r = Math.min(4, w / 2, base - y);
  return `M${x} ${base}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${base}Z`;
};

function works(app, summaries) {
  const s = app.link.settings;
  const t = s.soundTest;
  const v = t && judge(t, summaries);
  const rows = bySound(summaries);
  const begin = async () => {
    const other = SOUNDS.filter((x) => !['off', 'custom_track', s.onsetSoundMode].includes(x.id));
    const pick = await sheet('What should I find out?', (close) => [
      h('p', null, 'I switch between two choices in random order and compare. It takes at least 28 nights, because one night says nothing.'),
      h('button', { type: 'button', class: 'btn main', onclick: () => close('silence') }, SILENCE_TEST.title),
      h('p', { class: 'ontrack' }, `Studies found that sound all night can cost REM. Your ${room(app.link.settings).sensorName} can not see REM, so quiet is the safe choice, and this test looks at how much you toss and turn.`),
      h('button', { type: 'button', class: 'btn', onclick: () => close('light') }, LIGHT_TEST.title),
      h('button', { type: 'button', class: 'btn', onclick: () => close('heat') }, HEAT_TEST.title),
      h('h3', null, `Or ${soundName(s.onsetSoundMode)} against`),
      chips('Other sound', null, other.map((x) => [x.id, x.name]), close),
    ]);
    if (!pick) return;
    await app.link.change({ soundTest: startTest({ silence: SILENCE_TEST, light: LIGHT_TEST, heat: HEAT_TEST }[pick] || soundsTest(s.onsetSoundMode, pick, soundName)) });
    say('The test starts with your next night.');
  };
  return h('section', { class: 'card', key: 'works' },
    h('header', null, h('h2', null, 'What works for you')),
    t ? [h('h3', null, t.title), h('p', null, verdictText(t, v)), h('p', { class: 'ontrack' }, `Decided on ${decidedOn(t.kind)}.`),
      v.leftOut > 0 && h('p', { class: 'ontrack' }, `${v.leftOut} left out: alcohol, a short night or no ${room(s).sensorName}.`),
      h('div', { class: 'two' },
        v.winner && button(`Keep "${t[v.winner].name}"`, async () => { await app.link.change({ ...t[v.winner].change, soundTest: null }); say('Set for every night.'); }, { kind: 'main' }),
        button('Stop the test', async () => { if (await ask('Stop the test?', 'Your usual settings come back. The nights stay.', 'Stop')) await app.link.change({ soundTest: null }); }))]
      : room(s).sensor !== 'armband'
        ? h('p', null, 'To find out which sound or light works for you I compare how much you turn, and only the armband shows me that. Until then I follow the studies.')
        : [h('p', null, 'I can test two choices on you, night by night, and then use what works best more often. One thing at a time: sound, light or heat. For REM I follow the studies, because your armband can not measure it.'), button('Start a test', begin)],
    rows.length > 0 && h('details', null, h('summary', null, 'Nights per sound'), h('div', { class: 'inside' },
      h('table', null, h('tr', null, ['Sound', 'Nights', 'Asleep', 'To sleep', 'Turns'].map((x) => h('th', null, x))),
        rows.map((r) => h('tr', { key: r.sound }, h('td', null, soundName(r.sound)), h('td', null, r.nights), h('td', null, r.sleepMin === null ? '' : hm(r.sleepMin)), h('td', null, r.toSleepMin === null ? '' : hm(r.toSleepMin)), h('td', null, r.turns ?? '')))),
      h('p', { class: 'ontrack' }, 'Just averages, not a fair test. A sound you only played on good days looks good here.'))));
}
