'use strict';
// The live journey drops its database. Reject ambiguous or production targets.
function validate(testUri, productionUri, acknowledgement) {
  if (!testUri) throw new Error('TEST_MONGODB_URI is required');
  if (acknowledgement !== 'drop-only-this-test-database') throw new Error('Explicit destructive-test acknowledgement is required');
  let test;
  try { test = new URL(testUri); } catch (_) { throw new Error('Invalid test database URI'); }
  if (!['mongodb:', 'mongodb+srv:'].includes(test.protocol)) throw new Error('Invalid test database protocol');
  let database;
  try { database = decodeURIComponent(test.pathname.replace(/^\//, '')); } catch (_) { throw new Error('Invalid test database name'); }
  if (!/^kaizen_test_[a-z0-9_]{8,40}$/.test(database)) throw new Error('Test database name must start kaizen_test_ and have a unique suffix');
  if (productionUri) {
    let prod;
    try { prod = new URL(productionUri); } catch (_) { throw new Error('Cannot safely compare the configured production database'); }
    if (test.host.toLowerCase() === prod.host.toLowerCase()) throw new Error('Test must use a separate MongoDB cluster from MONGODB_URI');
  }
  return database;
}
module.exports = { validate };
