'use strict';

// Disposable-cluster integration check: does not touch the users collection.
// It creates and deletes one random temporary collection with fictional data.
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { validate } = require('../test/helpers/throwawayMongo');
const { cleanupField, FIELD } = require('./remove-retired-user-field');

async function exerciseCleanup(collection) {
  const original = [
    { _id: 'fictional-empty', username: 'fictional-one', score: 21, [FIELD]: '' },
    { _id: 'fictional-value', username: 'fictional-two', score: 42, [FIELD]: 'fictional-id' },
    { _id: 'fictional-absent', username: 'fictional-three', score: 63 }
  ];
  await collection.insertMany(original);
  const dryRun = await cleanupField(collection, false);
  assert.equal(dryRun.matching, 2, 'Dry-run count was incorrect');
  let docs = await collection.find({}).sort({ _id: 1 }).toArray();
  assert.equal(docs.length, 3, 'Dry-run changed document count');
  assert.equal(docs.find(doc => doc._id === 'fictional-value')[FIELD], 'fictional-id', 'Dry-run changed data');
  const result = await cleanupField(collection, true);
  assert.deepEqual(result, { matching: 2, matched: 2, modified: 2, remaining: 0 }, 'Removal counts were incorrect');
  docs = await collection.find({}).sort({ _id: 1 }).toArray();
  const expected = original.map(({ [FIELD]: ignored, ...doc }) => doc).sort((a, b) => a._id.localeCompare(b._id));
  assert.deepEqual(docs, expected, 'Other user data changed');
}

async function main() {
  const uri = process.env.TEST_MONGODB_URI || '';
  const databaseName = validate(uri, process.env.MONGODB_URI || '', process.env.TEST_MONGODB_DESTRUCTIVE_ACK);
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  const collectionName = 'field_cleanup_test_' + crypto.randomBytes(12).toString('hex');
  let created = false;
  try {
    await client.connect();
    const db = client.db(databaseName);
    const collection = await db.createCollection(collectionName);
    created = true;
    await exerciseCleanup(collection);
    console.log('PASS: dry-run detected fictional fields without changing them');
    console.log('PASS: removal cleared only the retired field; other data remained intact');
    await collection.drop();
    created = false;
    console.log('PASS: temporary fictional collection removed');
  } finally {
    if (created) {
      try {
        await client.db(databaseName).collection(collectionName).drop();
        console.log('Temporary fictional collection removed after failure');
      } catch (_) {
        console.error('WARNING: temporary fictional collection cleanup failed; inspect the test database.');
      }
    }
    await client.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    // Avoid exposing a URI, hostname, or other driver error details.
    console.error(`Disposable field check failed (${error.name}). No connection details displayed.`);
    if (error.code === 'ERR_ASSERTION') console.error('A test assertion failed; no user documents were targeted.');
    else if (typeof error.code === 'number' || (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code))) {
      console.error(`Error code: ${error.code}`);
    }
    process.exitCode = 1;
  });
}

module.exports = { exerciseCleanup };
