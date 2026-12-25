/**
 * before.js - Accounts from before there was a guided setup.
 *
 * They were made for one house, with that house's values as the starting values. New accounts start empty,
 * so what the older ones were living with is written into them once. Stays on the server, no page loads it.
 */
export const BEFORE_SETUP = {
  setupDone: true,
  has: { sensor: 'armband', lamp: true, corner: true, puck: true, ac: true, heater: 'fireplace', downstairs: true, tv: 'roku', plug: true, cats: true, pandora: true },
  names: { heater: 'Fireplace heat', downstairs: 'Downstairs heat', plug: 'Cat bed' },
  acTemps: { cool: 60, hold: 60, warm: 68 },
};

/** Starting values that are different now. Only fills what an account does not have itself. */
export const OLD_STARTS = {
  wakeWindowStart: '06:20', wakeWindowEnd: '06:35', weekendWakeStart: '09:30', weekendExtraHours: 3.1667, timeZone: 'America/Denver',
  lightEnabled: true, heatEnabled: true, acEnabled: true, downstairsHeatEnabled: true, rokuTvEnabled: true, pandoraEnabled: true, catPadEnabled: true,
  masterAllOffEnabled: true, masterAllOffTime: '07:20',
};
