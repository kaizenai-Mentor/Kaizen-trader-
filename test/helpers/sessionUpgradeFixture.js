'use strict';

const crypto = require('node:crypto');
const assert = require('node:assert/strict');

function newFixture() {
  const token = crypto.randomBytes(16).toString('hex');
  return {
    userId: crypto.randomBytes(12).toString('hex'),
    username: `sessioncheck_${token}`,
    sessionId: crypto.randomBytes(24).toString('base64url'),
    secret: crypto.randomBytes(32).toString('hex'),
    cookie: ''
  };
}

function validateFixture(state, requireCookie = false) {
  assert.ok(state && typeof state === 'object', 'Invalid test fixture');
  assert.match(state.userId, /^[a-f0-9]{24}$/, 'Invalid test user id');
  assert.match(state.username, /^sessioncheck_[a-f0-9]{32}$/, 'Invalid test username');
  assert.match(state.sessionId, /^[A-Za-z0-9_-]{32}$/, 'Invalid test session id');
  assert.match(state.secret, /^[a-f0-9]{64}$/, 'Invalid test secret');
  if (requireCookie) assert.match(state.cookie, /^connect\.sid=[^;\s]+$/, 'Missing test cookie');
  return state;
}

module.exports = { newFixture, validateFixture };
