'use strict';
// Source reviewed 2026-10-16; publication is not a live test and resources
// need periodic re-verification. Only returned for a user-selected country.
const RESOURCES = Object.freeze({
  NG: Object.freeze([{ name: 'Nigeria emergency services', number: '112', source: 'https://ncc.gov.ng/node/3132', reviewed: '2026-10-16' }])
});
function forCountry(country) { return RESOURCES[String(country || '').toUpperCase()] || []; }
module.exports = { forCountry };
