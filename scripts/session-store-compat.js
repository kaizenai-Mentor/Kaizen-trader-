'use strict';

// Test-only, fictional session migration against a separately verified cluster.
// The surrounding shell script runs each phase in a fresh Node process.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { MongoClient, ObjectId } = require('mongodb');
const { validate } = require('../test/helpers/throwawayMongo');
const { newFixture, validateFixture } = require('../test/helpers/sessionUpgradeFixture');

const uri = process.env.TEST_MONGODB_URI || '';
const stateFile = process.env.TEST_SESSION_STATE_FILE || '';
const phase = process.argv[2];

function saveState(state, flags = 'w') {
  fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600, flag: flags });
}
function readState(requireCookie = false) {
  return validateFixture(JSON.parse(fs.readFileSync(stateFile, 'utf8')), requireCookie);
}
function checkPreconditions() {
  validate(uri, process.env.MONGODB_URI || '', process.env.TEST_MONGODB_DESTRUCTIVE_ACK);
  assert.ok(stateFile, 'Missing private fixture path');
  assert.ok(['seed', 'verify', 'cleanup'].includes(phase), 'Invalid test phase');
  assert.equal(fs.existsSync('.env'), false, 'Refusing to load a local .env file');
}
async function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}
async function closeServer(server) {
  if (server) await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
}
function request(base, route, cookie, method = 'GET') {
  return fetch(base + route, {
    method,
    headers: { connection: 'close', ...(cookie ? { cookie } : {}) },
    redirect: 'manual'
  });
}

async function seed() {
  const legacyPath = '../test/fixtures/legacy-session-store/node_modules/connect-mongo';
  const LegacyStore = require(legacyPath);
  const legacyVersion = require(legacyPath + '/package.json').version;
  assert.equal(legacyVersion, '5.1.0', 'Unexpected legacy session-store version');
  assert.equal(require('connect-mongo/package.json').version, '6.0.0', 'Unexpected upgraded session-store version');
  const state = newFixture();
  saveState(state, 'wx');
  const client = new MongoClient(uri);
  let store;
  let server;
  try {
    await client.connect();
    const db = client.db();
    await db.collection('users').insertOne({
      _id: new ObjectId(state.userId),
      username: state.username,
      email: `${state.username}@example.invalid`,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    store = LegacyStore.create({ mongoUrl: uri, ttl: 7200 });
    await store.collectionP;
    const express = require('express');
    const session = require('express-session');
    const app = express();
    app.use(session({
      secret: state.secret,
      resave: false,
      saveUninitialized: false,
      cookie: { secure: false },
      store,
      genid: () => state.sessionId
    }));
    app.post('/fictional-login', (req, res) => {
      req.session.user = { id: state.userId, username: state.username, email: `${state.username}@example.invalid`, lang: 'en' };
      res.sendStatus(204);
    });
    server = await listen(app);
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await request(base, '/fictional-login', '', 'POST');
    assert.equal(response.status, 204, 'Legacy session creation failed');
    state.cookie = String(response.headers.get('set-cookie') || '').split(';')[0];
    validateFixture(state, true);
    const doc = await db.collection('sessions').findOne({ _id: state.sessionId });
    assert.ok(doc && typeof doc.session === 'string', 'Legacy session not stored');
    const serialized = JSON.parse(doc.session);
    assert.equal(String(serialized.user.id), state.userId, 'Legacy session user mismatch');
    assert.ok(doc.expires instanceof Date && doc.expires > new Date(), 'Legacy session expiry missing');
    saveState(state);
    console.log('PASS: legacy store created a fictional session');
  } finally {
    await closeServer(server);
    if (store) await store.close();
    await client.close();
  }
}

async function verify() {
  const state = readState(true);
  const mongoose = require('mongoose');
  let server;
  try {
    // Connect before requiring the app to avoid duplicate-connection startup races.
    process.env.MONGODB_URI = uri;
    process.env.SESSION_SECRET = state.secret;
    await mongoose.connect(uri);
    const app = require('../server');
    server = await listen(app);
    const base = `http://127.0.0.1:${server.address().port}`;
    let response = await request(base, '/auth/onboarding/rules', state.cookie);
    assert.equal(response.status, 200, 'Upgraded app did not accept the legacy session');
    const beforeLogout = await mongoose.connection.db.collection('sessions').findOne({ _id: state.sessionId });
    assert.ok(beforeLogout, 'Legacy session disappeared before logout');
    response = await request(base, '/auth/logout', state.cookie);
    assert.equal(response.status, 302, 'Logout did not redirect');
    const afterLogout = await mongoose.connection.db.collection('sessions').findOne({ _id: state.sessionId });
    assert.equal(afterLogout, null, 'Logout did not delete the session');
    response = await request(base, '/auth/onboarding/rules', state.cookie);
    assert.equal(response.status, 302, 'Old cookie was accepted after logout');
    assert.equal(response.headers.get('location'), '/auth/register', 'Unexpected redirect after logout');
    console.log('PASS: upgraded app accepted the legacy session after process restart');
    console.log('PASS: logout deleted the session and the old cookie was rejected');
  } finally {
    await closeServer(server);
    await mongoose.disconnect();
  }
}

async function cleanup() {
  if (!fs.existsSync(stateFile)) return;
  const state = readState();
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db();
    await db.collection('sessions').deleteOne({ _id: state.sessionId });
    await db.collection('users').deleteOne({ _id: new ObjectId(state.userId), username: state.username });
    console.log('PASS: fictional session and test user cleanup');
  } finally {
    await client.close();
  }
}

(async () => {
  try {
    checkPreconditions();
    await ({ seed, verify, cleanup })[phase]();
    // server.js owns a separate MongoStore connection. This is an intentionally
    // short-lived test process; exit after all assertions and explicit cleanup.
    process.exit(0);
  } catch (error) {
    console.error(`Session test ${phase || 'setup'} failed: ${error.name}`);
    const safeMessages = [
      'Unexpected legacy session-store version', 'Unexpected upgraded session-store version',
      'Legacy session creation failed', 'Legacy session not stored', 'Legacy session user mismatch',
      'Legacy session expiry missing', 'Upgraded app did not accept the legacy session',
      'Legacy session disappeared before logout', 'Logout did not redirect',
      'Logout did not delete the session', 'Old cookie was accepted after logout',
      'Unexpected redirect after logout', 'Refusing to load a local .env file'
    ];
    const safe = safeMessages.find(message => String(error.message || '').startsWith(message));
    if (safe) console.error(safe);
    else if (typeof error.code === 'number' || (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code))) console.error(`Error code: ${error.code}`);
    process.exit(1);
  }
})();
