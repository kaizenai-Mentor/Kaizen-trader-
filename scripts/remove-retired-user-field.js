'use strict';

// Manual migration, NEVER loaded by the application. Dry-run by default.
// This removes one retired field only; it does not delete users or databases.
const FIELD = 'zaUserId';
const FILTER = { [FIELD]: { $exists: true } };
const UPDATE = { $unset: { [FIELD]: '' } };
const WRITE_ACK = 'remove-retired-user-field-only';
const BACKUP_ACK = 'verified-restorable-backup';
const NO_BACKUP_ACK = 'accept-unrecoverable-data-loss';
const DEPLOY_ACK = 'old-app-instances-stopped';

function parseConfiguration(env, args) {
  if (args.some(arg => arg !== '--apply') || args.filter(arg => arg === '--apply').length > 1) {
    throw new Error('Unsupported arguments');
  }
  const uri = env.FIELD_CLEANUP_MONGODB_URI;
  const databaseName = env.FIELD_CLEANUP_DATABASE;
  if (!uri || !databaseName || !/^[a-zA-Z0-9_-]{1,63}$/.test(databaseName)) {
    throw new Error('A URI and an explicit valid database name are required');
  }
  let parsed;
  try { parsed = new URL(uri); } catch (_) { throw new Error('Invalid database URI'); }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) throw new Error('Invalid database protocol');
  let uriDatabase;
  try { uriDatabase = decodeURIComponent(parsed.pathname.replace(/^\//, '')); }
  catch (_) { throw new Error('Invalid URI database name'); }
  if (uriDatabase !== databaseName || ['admin', 'local', 'config'].includes(databaseName.toLowerCase())) {
    throw new Error('Explicit database name must match the URI and must not be a system database');
  }
  const apply = args.includes('--apply');
  const backupVerified = env.FIELD_CLEANUP_BACKUP_ACK === BACKUP_ACK && !env.FIELD_CLEANUP_NO_BACKUP_ACK;
  const noBackupAccepted = env.FIELD_CLEANUP_NO_BACKUP_ACK === NO_BACKUP_ACK && !env.FIELD_CLEANUP_BACKUP_ACK;
  if (apply && (env.FIELD_CLEANUP_ACK !== WRITE_ACK || env.FIELD_CLEANUP_DEPLOY_ACK !== DEPLOY_ACK || !(backupVerified || noBackupAccepted))) {
    throw new Error('Write, deployment and exactly one backup or no-backup risk acknowledgement are required');
  }
  return { uri, databaseName, apply, noBackupAccepted };
}

async function cleanupField(users, apply) {
  const matching = await users.countDocuments(FILTER);
  if (!apply) return { matching };
  const result = await users.updateMany(FILTER, UPDATE);
  if (result.acknowledged !== true) throw new Error('Database did not acknowledge the update');
  const remaining = await users.countDocuments(FILTER);
  return { matching, matched: result.matchedCount, modified: result.modifiedCount, remaining };
}

async function main() {
  const config = parseConfiguration(process.env, process.argv.slice(2));
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(config.uri, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    if (config.apply && config.noBackupAccepted) {
      console.warn('WARNING: Proceeding without a verified restorable backup. Data loss may be unrecoverable.');
    }
    const result = await cleanupField(client.db(config.databaseName).collection('users'), config.apply);
    console.log(config.apply ? 'APPLY' : 'DRY RUN — no data changed');
    for (const [name, count] of Object.entries(result)) console.log(`${name}: ${count}`);
    if (config.apply && result.remaining !== 0) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    // Database error messages can include connection details; do not log them.
    console.error(`Field cleanup failed (${error.name}). No connection details displayed.`);
    if (typeof error.code === 'number' || (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code))) {
      console.error(`Error code: ${error.code}`);
    }
    process.exitCode = 1;
  });
}

module.exports = { parseConfiguration, cleanupField, FIELD, WRITE_ACK, BACKUP_ACK, NO_BACKUP_ACK, DEPLOY_ACK };
