const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const audit = require('../services/mantleAudit');

const contract = '0x1234567890123456789012345678901234567890';
const id = 'fictional-user';
function event(name, values, block, hash = 'ab') {
  const e = audit.events.encodeEventLog(name, [audit.hashUserId(id), ...values]);
  return { ...e, address: contract, transactionHash: '0x' + hash.repeat(32), blockNumber: block, removed: false };
}

test('scans each range once, filters by account and contract, and decodes events', async () => {
  const calls = [];
  const all = [event('ScoreChanged', [79, 82, 'Compliant session', 1767261600n], 2), event('MilestoneReached', ['25_sessions', 82, 1767261601n], 5, 'cd')];
  const provider = { async getLogs(filter) { calls.push(filter); return all.filter(x => x.blockNumber >= filter.fromBlock && x.blockNumber <= filter.toBlock); } };
  const result = await audit.scan({ provider, contract, userId: id, from: 0, to: 5, chunkSize: 2 });
  assert.deepEqual(calls.map(x => [x.fromBlock, x.toBlock]), [[0, 1], [2, 3], [4, 5]]);
  assert.ok(calls.every(x => x.address === contract && x.topics[1] === audit.hashUserId(id)));
  assert.equal(result.length, 2); assert.equal(result[0].score, 82); assert.equal(result[1].milestone, '25_sessions');
});

test('aborts instead of treating failed, foreign, removed, or malformed logs as complete', async () => {
  const a = event('ScoreChanged', [1, 2, 'private arbitrary reason', 1767261600n], 2);
  assert.equal(audit.decode(a).reason, 'Other reason (not displayed)');
  const run = item => audit.scan({ provider: { async getLogs() { return [item]; } }, contract, userId: id, from: 0, to: 3 });
  await assert.rejects(run({ ...a, removed: true }));
  await assert.rejects(run({ ...a, address: '0x' + '99'.repeat(20) }));
  await assert.rejects(run({ ...a, blockNumber: 5 }));
  await assert.rejects(audit.scan({ provider: { async getLogs() { throw Error('sensitive credential'); } }, contract, userId: id, from: 0, to: 3 }));
});

test('read-only database access is limited to selected user fields, no writes', async () => {
  const methods = [];
  const db = { collection(name) {
    methods.push(name);
    if (name === 'users') return { async findOne(query, opts) { assert.deepEqual(query, { email: 'example@invalid.test' }); assert.deepEqual(opts.projection, { _id: 1, disciplineScore: 1 }); return { _id: 'u1', disciplineScore: 70 }; } };
    if (name === 'journals') return { find(query, opts) {
      assert.deepEqual(query, { userId: 'u1', state: { $ne: 'PLANNED' } });
      assert.deepEqual(Object.keys(opts.projection).sort(), ['_id', 'createdAt', 'reflection.completedAt', 'sessionScore', 'state'].sort());
      return { sort() { return { async toArray() { return [{ _id: 's1' }]; } }; } };
    } };
    throw Error('unexpected collection');
  } };
  const out = await audit.readAccount(db, 'example@invalid.test');
  assert.equal(out.user._id, 'u1'); assert.equal(out.docs[0]._id, 's1'); assert.deepEqual(methods, ['users', 'journals']);
});

test('possible candidates are never labeled as matches, missing or duplicates', () => {
  const s = { _id: 'one', createdAt: '2026-01-01T10:00:00Z', sessionScore: 82, notes: 'never include this' };
  const event = { type: 'score', score: 82, tx: 'public-tx', timestamp: '2026-01-01T10:30:00Z' };
  const report = audit.makeReport({ docs: [s, { ...s, _id: 'two' }], chainEvents: [event], from: 50, to: 100, chainId: 5003 });
  assert.deepEqual(report.sessions.map(x => x.possibleScoreEvents), [['public-tx'], ['public-tx']]);
  assert.match(report.notice, /NOT confirmed/); assert.match(report.coverage.statement, /Partial history/);
  assert.doesNotMatch(JSON.stringify(report), /never include this/);
});

test('demo needs no secrets or network; CLI rejects invalid options safely', () => {
  const demo = spawnSync(process.execPath, ['scripts/audit-mantle-records.js', '--demo'], { encoding: 'utf8', env: {} });
  assert.equal(demo.status, 0); assert.match(demo.stdout, /fictional-session/); assert.match(demo.stdout, /NOT confirmed/);
  const bad = spawnSync(process.execPath, ['scripts/audit-mantle-records.js', '--from-block', '-1'], { encoding: 'utf8', env: {} });
  assert.equal(bad.status, 1); assert.match(bad.stderr, /non-negative/);
});

test('stage-specific errors reveal no URI, credentials, account or raw RPC response', async () => {
  const { stageFailure, atStage, SafeStageError } = require('../scripts/audit-mantle-records');
  const secret = 'mongodb+srv://fictional-user:private-password@example.invalid/db';
  const auth = Object.assign(new Error('Authentication failed ' + secret), { code: 18 });
  const denied = Object.assign(new Error('not authorized ' + secret), { code: 13 });
  assert.match(stageFailure('database connection', auth), /authentication was rejected/i);
  assert.match(stageFailure('database read', denied), /permission was denied/i);
  for (const stage of ['database connection', 'database read', 'Mantle connection', 'Mantle scan']) {
    const text = stageFailure(stage, new Error(secret));
    assert.doesNotMatch(text, /fictional-user|private-password|example\.invalid/);
    await assert.rejects(atStage(stage, () => { throw new Error(secret); }), e => e instanceof SafeStageError && !e.message.includes(secret));
  }
});
