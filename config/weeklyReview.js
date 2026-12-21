'use strict';
// The app alone assigns review tiers from recorded-session document counts.
// PLANNED records are excluded. Counts use journal creation timestamps, not
// trade times or a verified complete broker ledger.
module.exports = Object.freeze({
  thresholds: Object.freeze({ none: 0, one: 1, two: 2, full: 3 }),
  recordedStates: Object.freeze(['RECORDED', 'REFLECTED', 'ANALYZED'])
});
