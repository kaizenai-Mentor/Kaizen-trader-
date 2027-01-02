'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MongoStore } = require('connect-mongo');
const { validate } = require('./helpers/throwawayMongo');

test('destructive test guard rejects missing acknowledgement, unsafe names and same cluster', () => {
  const ack = 'drop-only-this-test-database';
  const safe = 'mongodb://test-host:27017/kaizen_test_abcdefgh';
  assert.throws(() => validate(safe, '', ''));
  assert.throws(() => validate('mongodb://test-host:27017/production', '', ack));
  assert.throws(() => validate(safe, 'mongodb://other-user@test-host:27017/production', ack));
  assert.equal(validate(safe, 'mongodb://different-host:27017/production', ack), 'kaizen_test_abcdefgh');
});

test('mongoose and session store resolve the same driver and expose the supported store constructor', () => {
  const { createRequire } = require('node:module');
  const mongooseRequire = createRequire(require.resolve('mongoose'));
  const storeRequire = createRequire(require.resolve('connect-mongo'));
  assert.equal(mongooseRequire.resolve('mongodb'), storeRequire.resolve('mongodb'));
  assert.equal(require('mongodb/package.json').version, '7.9.1');
  assert.equal(typeof MongoStore.create, 'function');
});

test('session store can save, reload, touch and destroy using simulated collection I/O', async () => {
  const entries = new Map();
  const collection = {
    async createIndex() { return 'expires_1'; },
    async updateOne(filter, update) {
      const old = entries.get(filter._id); entries.set(filter._id, { ...old, ...update.$set });
      return { upsertedCount: old ? 0 : 1, matchedCount: old ? 1 : 0 };
    },
    async findOne(filter) { const value = entries.get(filter._id); return value && (!value.expires || value.expires > new Date()) ? { ...value } : null; },
    async deleteOne(filter) { entries.delete(filter._id); return { deletedCount: 1 }; }
  };
  const client = { db() { return { collection() { return collection; } }; } };
  const store = MongoStore.create({ client, ttl: 7200 });
  const invoke = (method, ...args) => new Promise((resolve, reject) => store[method](...args, (err, value) => err ? reject(err) : resolve(value)));
  const session = { cookie: { expires: new Date(Date.now() + 60000).toISOString() }, user: { id: 'fictional-user' } };
  await invoke('set', 'test-id', session);
  assert.deepEqual(await invoke('get', 'test-id'), session);
  await invoke('touch', 'test-id', session);
  await invoke('destroy', 'test-id');
  assert.equal(await invoke('get', 'test-id'), null);
});

test('legacy session format can be read by the upgraded store', async () => {
  const doc = { _id: 'old-session', expires: new Date(Date.now() + 60000), session: JSON.stringify({ cookie: { originalMaxAge: 7200000 }, user: { id: 'old-user' } }) };
  const collection = { async createIndex() {}, async findOne() { return doc; } };
  const store = MongoStore.create({ client: { db() { return { collection() { return collection; } }; } } });
  const value = await new Promise((resolve, reject) => store.get('old-session', (err, result) => err ? reject(err) : resolve(result)));
  assert.equal(value.user.id, 'old-user');
});

test('retired external reputation data is not fetched or shown on public profiles', () => {
  const fs = require('node:fs');
  assert.equal(fs.existsSync('config/za.js'), false);
  assert.doesNotMatch(fs.readFileSync('server.js', 'utf8'), /zaUserId|config\/za|routes\/za/);
  assert.doesNotMatch(fs.readFileSync('views/public-profile.ejs', 'utf8'), /zaUserId|zeroauthoritydao/i);
  assert.doesNotMatch(fs.readFileSync('controllers/reputationController.js', 'utf8'), /zaClient|zeroauthoritydao/i);
});

test('retained dossier endpoint rejects anyone other than its owner', async () => {
  const { downloadDossierPdf } = require('../controllers/reputationController');
  let status = 0;
  const res = { status(code) { status = code; return this; }, send() { return this; } };
  await downloadDossierPdf({ session: { user: { id: 'other-user' } }, params: { userId: 'owner-id' } }, res);
  assert.equal(status, 404);
});

test('live journey waits for initial connection and database cleanup before importing the app', async () => {
  const { prepareLiveJourney } = require('./helpers/prepareLiveJourney');
  const calls = [];
  let finishConnect;
  const connecting = new Promise(resolve => { finishConnect = resolve; });
  const mongoose = {
    connect(uri) { calls.push(['connect', uri]); return connecting; },
    connection: { async dropDatabase() { calls.push(['dropDatabase']); } }
  };
  const app = {};
  const preparing = prepareLiveJourney(mongoose, 'test-uri', () => { calls.push(['loadApp']); return app; });
  assert.deepEqual(calls, [['connect', 'test-uri']]);
  finishConnect();
  assert.equal(await preparing, app);
  assert.deepEqual(calls, [['connect', 'test-uri'], ['dropDatabase'], ['loadApp']]);
});

test('live journey never drops the database or loads the app when connection fails', async () => {
  const { prepareLiveJourney } = require('./helpers/prepareLiveJourney');
  const calls = [];
  const mongoose = {
    async connect() { throw new Error('fictional connection failure'); },
    connection: { async dropDatabase() { calls.push('dropDatabase'); } }
  };
  await assert.rejects(prepareLiveJourney(mongoose, 'test-uri', () => calls.push('loadApp')), /fictional connection failure/);
  assert.deepEqual(calls, []);
});
