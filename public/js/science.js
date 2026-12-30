/**
 * science.js - What real studies say, in plain words, with a link to each one.
 * `strength`: how sure the studies are. `use`: the setting that follows from it, if he wants it.
 */
const pm = (id, name) => [name, `https://pubmed.ncbi.nlm.nih.gov/${id}/`];
const week = (keys, row) => ({ weeklySchedule: Object.fromEntries(keys.map((k) => [k, row])) });

export const STUDIES = [
  {
    title: 'More sleep is the best way to more REM',
    strength: 'Good evidence',
    text: 'REM comes mostly in the last hours. Cutting the night from 10 to 6 hours in bed took away mainly REM. Going to bed half an hour earlier on work nights likely does more than any sound or light.',
    links: [pm(29722893, 'Skorucak 2018'), pm(7751928, 'Dijk 1995')],
    use: { label: 'Bed at 10:00 PM before work days', on: (s) => ['mon', 'tue', 'wed', 'thu', 'fri'].every((k) => s.weeklySchedule[k].bedtime <= '22:00'), change: week(['mon', 'tue', 'wed', 'thu', 'fri'], { bedtime: '22:00' }) },
  },
  {
    title: 'Alcohol takes REM away',
    strength: 'Strong evidence',
    text: 'Across 27 studies REM came later and was shorter, already at about two drinks, and more so with more.',
    links: [pm(39631226, 'Gardiner 2025')],
  },
  {
    title: 'Coffee lasts longer than it feels',
    strength: 'Strong evidence',
    text: 'It cost 45 minutes of sleep on average. For a 10:30 bedtime the last coffee is best before about 1:40 PM.',
    links: [pm(36870101, 'Gardiner 2023')],
  },
  {
    title: 'Slow music helps at bedtime',
    strength: 'Fair evidence',
    text: 'People who sleep badly felt they slept better after 25 to 60 minutes of calm music. What a sleep lab measures often did not change. Slow, wordless and not a song you know: known songs stick in your head.',
    links: [pm(36000763, '13 trials, Cochrane 2022'), pm(34105416, 'Scullin 2021')],
  },
  {
    title: 'Sound all night: covers noises, but can cost REM',
    strength: 'Weak to fair evidence, both ways',
    text: 'Nothing is proven to keep people asleep. Even noise has the most behind it: in a sleep lab, pink noise made other sounds wake people less often, and reviews found people often felt they slept better. But pink noise at 50 dB took 19 minutes of REM, and a low hum at 32 dB took 11. So it is as quiet as you can still hear it, and without its bright part. Nobody tested the sounds in this app.',
    links: [pm(42120238, 'Basner 2026, waking up'), pm(41627391, 'Basner 2026, REM'), pm(41151421, 'Ding 2025, review'), pm(34964434, 'Capezuti 2022, review'), pm(32211778, 'Smith 2020')],
  },
  {
    title: 'Rain, cello, hums, brown noise and drifting tones',
    strength: 'No solid evidence',
    text: 'No good sleep study exists for these. If you like one, use it, but nobody can call it proven. In 221 people, tones with beats in them did nothing more than plain sound.',
    links: [],
  },
  {
    title: 'Dim light in the evening, dark at night',
    strength: 'Good evidence',
    text: 'Sleep researchers advise dim light from three hours before bed, and as dark as possible while asleep. Dim red is better than white, dark is better than red. That is why the red light goes out once you sleep.',
    links: [pm(35298459, 'Brown 2022'), pm(37692298, 'Pan 2023')],
    use: { label: 'Start dimming three hours before bed', on: (s) => s.sunsetDurationMin >= 180, change: { sunsetDurationMin: 180 } },
  },
  {
    title: 'A sunrise makes waking easier, but not longer dreams',
    strength: 'Fair evidence',
    text: 'Slowly growing light made people feel more awake. It does not add REM. In one study light before waking took a third of the sleep in the last half hour, and that is when most REM happens. So I keep it to 15 minutes, with most of the light in the last 5.',
    links: [pm(20408928, 'van de Werken 2010'), pm(24509892, 'Thompson 2014'), pm(32307533, 'Gabel 2020')],
    use: { label: 'Sunrise over 15 minutes', on: (s) => s.sunriseDurationMin <= 15, change: { sunriseDurationMin: 15 } },
  },
  {
    title: 'A jump in your pulse should not change the room',
    strength: 'No study, plain caution',
    text: 'In REM your pulse jumps by itself, so a program that reacts to it can wake you out of a dream. Warmth at night costs REM and deep sleep more than cold does, as long as the covers are warm. So the room stays as it is until morning.',
    links: [pm(35243361, 'Ioannides 2022'), pm(22738673, 'Okamoto-Mizuno 2012')],
    use: { label: 'Leave the room alone while you sleep', on: (s) => !s.acColdGuardOnRestless, change: { acColdGuardOnRestless: false } },
  },
  {
    title: 'A cool room with warm covers',
    strength: 'Weak to fair evidence',
    text: '63 °F gave a little more REM than 72 °F (23.9 against 22.1 percent) in 17 people with normal bedding. Colder than 63 has no proven extra. Warm feet and a warm shower one to two hours before bed help you fall asleep.',
    links: [pm(27217803, 'Shin 2016'), pm(31102877, 'Haghayegh 2019')],
  },
  {
    title: 'A melody instead of a beep',
    strength: 'Weak evidence',
    text: 'People with a melodic alarm said they felt less groggy, but that was a survey and a very small test. It is pleasant and does no harm. Pressing snooze over and over adds light, broken sleep.',
    links: [pm(31990906, 'McFarlane 2020'), pm(36587230, 'Ogawa 2022')],
  },
  {
    title: 'Pulses that should deepen sleep',
    strength: 'Does not work without a brain sensor',
    text: 'They only did something when each pulse hit the right moment of a brain wave. An armband can not see that, so I took them out.',
    links: [pm(23583623, 'Ngo 2013'), pm(27422437, 'Weigenand 2016')],
  },
  {
    title: 'What an armband can see',
    strength: 'Good for trends, not for one night',
    text: 'I ran this app on 31 nights from a real sleep lab. It finds when you fall asleep, half the time within 5 minutes, and big jumps in the pulse were a real move about two out of three times. REM, deep sleep and short wake-ups can not be told from a plain pulse, so I show no number for them. A band that sends the exact time between beats might do better. That is not proven here.',
    links: [pm(29367845, 'Herzig 2017'), pm(31579900, 'Walch 2019')],
  },
];

/**
 * The night for most REM: what the studies above support and what sound, light and temperature can do.
 * Only things that are on now and work against it are listed, and his own times stay his.
 */
const REM_PLAN = [
  ['Do not heat the room when your pulse jumps', 'That may be a dream, not you being cold. The room stays as it is until your morning heat.', (s) => !s.acColdGuardOnRestless, { acColdGuardOnRestless: false }],
  ['Sunrise in the last 15 minutes, not longer', 'The last half hour is when you dream most.', (s) => s.sunriseEnabled === false || s.sunriseDurationMin <= 15, { sunriseDurationMin: 15 }],
];
export const remPlan = (s) => {
  const todo = REM_PLAN.filter(([, , on]) => !on(s));
  return { todo, change: Object.assign({}, ...todo.map(([, , , change]) => change)) };
};
