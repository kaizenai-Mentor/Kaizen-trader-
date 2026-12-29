'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { newFixture, validateFixture } = require('./helpers/sessionUpgradeFixture');

test('session compatibility fixture contains only new fictional identifiers', () => {
  const first = newFixture();
  const second = newFixture();
  assert.equal(validateFixture(first), first);
  assert.notEqual(first.userId, second.userId);
  assert.notEqual(first.username, second.username);
  assert.notEqual(first.sessionId, second.sessionId);
  assert.notEqual(first.secret, second.secret);
  assert.throws(() => validateFixture(first, true));
  first.cookie = 'connect.sid=fictional-signed-cookie';
  assert.equal(validateFixture(first, true), first);
});

test('session compatibility cleanup rejects malformed fixture identifiers', () => {
  for (const [key, value] of Object.entries({
    userId: 'not-a-mongo-id', username: 'real-user', sessionId: '', secret: 'short', cookie: 'another-cookie=x'
  })) {
    const fixture = { ...newFixture(), cookie: 'connect.sid=fictional-cookie', [key]: value };
    assert.throws(() => validateFixture(fixture, true));
  }
});

test('legacy test fixture pins old session store and old driver independently', () => {
  const fixture = require('./fixtures/legacy-session-store/package.json');
  assert.equal(fixture.private, true);
  assert.equal(fixture.dependencies['connect-mongo'], '5.1.0');
  assert.equal(fixture.overrides.mongodb, '6.21.0');
  assert.equal(require('../package.json').dependencies['connect-mongo'], '^6.0.0');
});
