'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const User = require('../models/User');

test('Mongoose save hashes new and changed passwords without rehashing unchanged passwords', async (t) => {
  const originalInsert = User.collection.insertOne;
  const originalUpdate = User.collection.updateOne;
  const inserted = [];
  const updates = [];
  User.collection.insertOne = async doc => { inserted.push({ ...doc }); return { acknowledged: true, insertedId: doc._id }; };
  User.collection.updateOne = async (filter, update) => { updates.push(update); return { acknowledged: true, matchedCount: 1, modifiedCount: 1 }; };
  t.after(() => { User.collection.insertOne = originalInsert; User.collection.updateOne = originalUpdate; });

  const user = new User({ username: 'fictional-trader', email: 'fictional@example.invalid', password: 'example-password' });
  await user.save();
  assert.notEqual(inserted[0].password, 'example-password');
  assert.equal(await bcrypt.compare('example-password', inserted[0].password), true);
  assert.equal(await user.comparePassword('example-password'), true);
  assert.equal(await user.comparePassword('wrong-password'), false);

  const firstHash = user.password;
  user.username = 'renamed-trader';
  await user.save();
  assert.equal(user.password, firstHash);
  assert.equal(updates[0].$set.password, undefined);

  user.password = 'new-example-password';
  await user.save();
  assert.notEqual(user.password, firstHash);
  assert.equal(await bcrypt.compare('new-example-password', updates[1].$set.password), true);
});

test('Mongoose save permits a user without a password', async (t) => {
  const originalInsert = User.collection.insertOne;
  let inserted;
  User.collection.insertOne = async doc => { inserted = doc; return { acknowledged: true, insertedId: doc._id }; };
  t.after(() => { User.collection.insertOne = originalInsert; });
  const user = new User({ username: 'oauth-trader', email: 'oauth@example.invalid' });
  await user.save();
  assert.equal(inserted.password, null);
  assert.equal(await user.comparePassword('anything'), false);
});

test('a hashing failure rejects save without writing a user', async (t) => {
  const originalHash = bcrypt.hash;
  const originalInsert = User.collection.insertOne;
  let wrote = false;
  bcrypt.hash = async () => { throw new Error('fictional hashing failure'); };
  User.collection.insertOne = async () => { wrote = true; };
  t.after(() => { bcrypt.hash = originalHash; User.collection.insertOne = originalInsert; });
  const user = new User({ username: 'hash-failure', email: 'failure@example.invalid', password: 'example-password' });
  await assert.rejects(user.save(), /fictional hashing failure/);
  assert.equal(wrote, false);
});
