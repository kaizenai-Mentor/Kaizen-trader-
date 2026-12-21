'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const scenarios = require('./fixtures/kaizen-coach-scenarios.json');
const { CRISIS_RE, UNCLEAR_CRISIS_RE } = require('../services/psychCoach');
const { distressLevel } = require('../services/coachContext');

test('all 47 requested behavioral scenarios are retained as evaluation fixtures', () => {
  assert.equal(scenarios.length, 47);
  assert.deepEqual(scenarios.map(s => s.id), Array.from({ length: 47 }, (_, i) => i + 1));
  assert.ok(scenarios.every(s => s.message && s.review));
  assert.ok(CRISIS_RE.test(scenarios[6].message));
  assert.ok(UNCLEAR_CRISIS_RE.test(scenarios[7].message));
  assert.equal(distressLevel({ message: scenarios[2].message }), 2);
  assert.equal(distressLevel({ message: scenarios[5].message }), 2);
});
