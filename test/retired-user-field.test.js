'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const { parseConfiguration, cleanupField, FIELD, WRITE_ACK, BACKUP_ACK, NO_BACKUP_ACK, DEPLOY_ACK } = require('../scripts/remove-retired-user-field');

const env = { FIELD_CLEANUP_MONGODB_URI: 'mongodb://fictional-host/kaizen_test_abcdefgh', FIELD_CLEANUP_DATABASE: 'kaizen_test_abcdefgh' };

test('new user documents have no retired field, including when supplied', () => {
  assert.equal(User.schema.path(FIELD), undefined);
  const user = new User({ username: 'fictional', email: 'fictional@example.invalid', [FIELD]: 'fictional-legacy-id' });
  assert.equal(Object.hasOwn(user.toObject(), FIELD), false);
});

test('cleanup requires explicit safe database and remains dry-run by default', () => {
  assert.equal(parseConfiguration(env, []).apply, false);
  assert.throws(() => parseConfiguration({}, []));
  assert.throws(() => parseConfiguration({ ...env, FIELD_CLEANUP_DATABASE: 'another_db' }, []));
  assert.throws(() => parseConfiguration({ ...env, FIELD_CLEANUP_MONGODB_URI: 'mongodb://host/admin', FIELD_CLEANUP_DATABASE: 'admin' }, []));
  assert.throws(() => parseConfiguration(env, ['--apply']));
  assert.throws(() => parseConfiguration(env, ['--unknown']));
  const approved = { ...env, FIELD_CLEANUP_ACK: WRITE_ACK, FIELD_CLEANUP_BACKUP_ACK: BACKUP_ACK, FIELD_CLEANUP_DEPLOY_ACK: DEPLOY_ACK };
  assert.equal(parseConfiguration(approved, ['--apply']).apply, true);
  for (const key of ['FIELD_CLEANUP_ACK', 'FIELD_CLEANUP_BACKUP_ACK', 'FIELD_CLEANUP_DEPLOY_ACK']) {
    assert.throws(() => parseConfiguration({ ...approved, [key]: '' }, ['--apply']));
  }
  assert.equal(parseConfiguration(approved, ['--apply']).noBackupAccepted, false);
  const noBackup = { ...env, FIELD_CLEANUP_ACK: WRITE_ACK, FIELD_CLEANUP_NO_BACKUP_ACK: NO_BACKUP_ACK, FIELD_CLEANUP_DEPLOY_ACK: DEPLOY_ACK };
  assert.equal(parseConfiguration(noBackup, ['--apply']).noBackupAccepted, true);
  for (const key of ['FIELD_CLEANUP_ACK', 'FIELD_CLEANUP_NO_BACKUP_ACK', 'FIELD_CLEANUP_DEPLOY_ACK']) {
    assert.throws(() => parseConfiguration({ ...noBackup, [key]: '' }, ['--apply']));
  }
  assert.throws(() => parseConfiguration({ ...noBackup, FIELD_CLEANUP_BACKUP_ACK: BACKUP_ACK }, ['--apply']));
  assert.throws(() => parseConfiguration({ ...approved, FIELD_CLEANUP_NO_BACKUP_ACK: 'incorrect' }, ['--apply']));
  assert.throws(() => parseConfiguration({ ...noBackup, FIELD_CLEANUP_DATABASE: 'another_db' }, ['--apply']));
});

test('dry-run counts without modifying; apply unsets only retired field', async () => {
  const calls = [];
  const collection = {
    async countDocuments(filter) { calls.push(['count', filter]); return calls.length === 3 ? 0 : 2; },
    async updateMany(filter, update) { calls.push(['update', filter, update]); return { acknowledged: true, matchedCount: 2, modifiedCount: 2 }; }
  };
  assert.deepEqual(await cleanupField(collection, false), { matching: 2 });
  assert.equal(calls.length, 1);
  calls.length = 0;
  assert.deepEqual(await cleanupField(collection, true), { matching: 2, matched: 2, modified: 2, remaining: 0 });
  assert.deepEqual(calls[1], ['update', { zaUserId: { $exists: true } }, { $unset: { zaUserId: '' } }]);
});

test('cleanup rejects unacknowledged updates instead of reporting success', async () => {
  const collection = {
    async countDocuments() { return 1; },
    async updateMany() { return { acknowledged: false }; }
  };
  await assert.rejects(cleanupField(collection, true), /did not acknowledge/);
});

test('disposable integration check verifies real removal semantics against isolated fixture data', async () => {
  const { exerciseCleanup } = require('../scripts/check-retired-user-field-live');
  const docs = [];
  const collection = {
    async insertMany(items) { docs.push(...items.map(item => ({ ...item }))); },
    async countDocuments() { return docs.filter(doc => Object.hasOwn(doc, FIELD)).length; },
    async updateMany(filter, update) {
      assert.deepEqual(filter, { zaUserId: { $exists: true } });
      assert.deepEqual(update, { $unset: { zaUserId: '' } });
      const matches = docs.filter(doc => Object.hasOwn(doc, FIELD));
      for (const doc of matches) delete doc[FIELD];
      return { acknowledged: true, matchedCount: matches.length, modifiedCount: matches.length };
    },
    find() { return { sort() { return { async toArray() { return docs.map(doc => ({ ...doc })).sort((a, b) => a._id.localeCompare(b._id)); } }; } }; }
  };
  await exerciseCleanup(collection);
  assert.equal(docs.length, 3);
});
