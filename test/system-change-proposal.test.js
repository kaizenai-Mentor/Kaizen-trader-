'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../services/systemChangeProposal');
const llm = require('../services/llm');

const initial = { _id: 's', userId: 'owner', version: 2, name: 'My system', entryRules: 'Wait for a close.', exitRules: '', positionRules: '', tradingHours: '', marketConditions: '', riskRules: {}, setups: [], noTradeConditions: [], psychologicalRules: [] };
const text = 'Would you like to save this?\nKAIZEN_SYSTEM_PROPOSAL: {"field":"entryRules","value":"Wait for the candle to close."}';

test('only validated, changed, allowlisted suggestions become preview proposals', () => {
  const { reply, proposal } = P.splitProposal(text, initial);
  assert.equal(reply, 'Would you like to save this?');
  assert.equal(proposal.before, initial.entryRules); assert.equal(proposal.value, 'Wait for the candle to close.');
  assert.equal(proposal.version, 2); assert.match(proposal.id, /^[a-f0-9]{32}$/);
  for (const suffix of ['bad json', '{"field":"riskRules.dailyDrawdown","value":"90%"}', '{"field":"__proto__","value":"x"}', '{"field":"entryRules","value":""}']) {
    assert.equal(P.splitProposal('Look\n' + P.MARKER + suffix, initial).proposal, null);
  }
  assert.equal(P.splitProposal('KAIZEN_SYSTEM_PROPOSAL: {"field":"entryRules","value":"x"}', initial).proposal, null);
});

test('streaming holdback hides split proposal marker and tail', () => {
  const hold = llm.createTailHoldback(P.MARKER); let visible = '';
  for (const part of ['Would you like to save?\nKAI', 'ZEN_SYSTEM_PRO', 'POSAL: {"field":"entryRules",', '"value":"Rule"}']) visible += hold.push(part);
  const tail = hold.flush(); visible += tail.rest;
  assert.equal(visible, 'Would you like to save?\n'); assert.ok(tail.tailFound); assert.match(tail.tail, /entryRules/);
});

function fake({ user = 'owner', version = 2 } = {}) {
  const system = { ...initial, version, history: [] };
  const proposal = { ...P.splitProposal(text, initial).proposal, status: 'pending' };
  const thread = { _id: 'thread', userId: user, pendingSystemChange: proposal };
  const Thread = {
    async findOneAndUpdate(filter) {
      if (filter._id !== thread._id || filter.userId !== thread.userId || filter['pendingSystemChange.id'] !== proposal.id || proposal.status !== 'pending') return null;
      proposal.status = 'processing'; return thread;
    },
    async updateOne(filter, update) { if (filter.userId === thread.userId && filter['pendingSystemChange.id'] === proposal.id) proposal.status = update.$set['pendingSystemChange.status']; }
  };
  const TradingSystem = {
    findOne(filter) { return { async lean() { return filter.userId === system.userId ? { ...system } : null; } }; },
    async findOneAndUpdate(filter, update) {
      if (filter.userId !== system.userId || filter.version !== system.version || filter.entryRules !== system.entryRules) return null;
      Object.assign(system, update.$set); system.version += update.$inc.version; system.history.push(update.$push.history); return system;
    }
  };
  return { proposal, system, Thread, TradingSystem };
}

test('owner confirmation saves exactly one version and replay cannot save again', async () => {
  const f = fake();
  const args = { ...f, userId: 'owner', threadId: 'thread', proposalId: f.proposal.id };
  assert.equal((await P.confirmProposal(args)).status, 200);
  assert.equal(f.system.version, 3); assert.equal(f.system.entryRules, 'Wait for the candle to close.');
  assert.equal(f.system.history[0].snapshot.entryRules, f.system.entryRules);
  assert.equal((await P.confirmProposal(args)).status, 409); assert.equal(f.system.history.length, 1);
});

test('another user or a stale system version cannot apply a proposal', async () => {
  const f = fake();
  assert.equal((await P.confirmProposal({ ...f, userId: 'other', threadId: 'thread', proposalId: f.proposal.id })).status, 409);
  assert.equal(f.proposal.status, 'pending'); assert.equal(f.system.version, 2);
  f.system.version = 3;
  assert.equal((await P.confirmProposal({ ...f, userId: 'owner', threadId: 'thread', proposalId: f.proposal.id })).status, 409);
  assert.equal(f.system.entryRules, initial.entryRules); assert.equal(f.system.history.length, 0);
});

test('chat streaming and JSON paths show a proposal without changing the system', async t => {
  const User = require('../models/User'), Journal = require('../models/Journal'), TradingSystem = require('../models/TradingSystem');
  const MindState = require('../models/MindState'), Goal = require('../models/Goal'), Memory = require('../models/Memory');
  const Snapshot = require('../models/ScoreSnapshot'), Thread = require('../models/PsychThread'), coach = require('../services/tradeCoach');
  const originals = [
    [User,'findById'], [Journal,'find'], [Journal,'countDocuments'], [TradingSystem,'ensureForUser'],
    [MindState,'ensureForUser'], [Goal,'find'], [Memory,'find'], [Memory,'create'], [Snapshot,'find'],
    [Thread,'create'], [coach,'streamConverse'], [coach,'converse']
  ].map(([obj, key]) => [obj,key,obj[key]]);
  t.after(() => { for (const [obj,key,old] of originals) obj[key] = old; });
  const chain = data => ({ sort() { return this; }, limit() { return this; }, lean() { return Promise.resolve(data); } });
  User.findById = async () => ({ _id: 'owner' }); Journal.find = () => chain([]); Journal.countDocuments = async () => 0;
  TradingSystem.ensureForUser = async () => ({ ...initial });
  MindState.ensureForUser = async () => ({ themes: [], async save() {} });
  Goal.find = () => chain([]); Memory.find = () => chain([]); Memory.create = async () => ({}); Snapshot.find = () => chain([]);
  const threads = [];
  Thread.create = async fields => { const thread = { ...fields, _id: 'thread', async save() {} }; threads.push(thread); return thread; };
  coach.streamConverse = async function* () { yield text.slice(0, 40); yield text.slice(40); };
  coach.converse = async () => ({ reply: text });
  const ctrl = require('../controllers/kaizenAiController');
  const req = stream => ({ session: { user: { id: 'owner' } }, body: { message: 'My confirmation rule is to wait for the candle to close.', stream: stream ? '1' : '0' } });
  let wire = '';
  const streamRes = { writeHead() {}, flushHeaders() {}, write(x) { wire += x; }, end() {} };
  await ctrl.postAsk(req(true), streamRes);
  const events = wire.trim().split('\n\n').map(x => JSON.parse(x.slice(6)));
  const done = events.find(x => x.type === 'done');
  assert.ok(done.systemProposal); assert.equal(done.systemProposal.before, initial.entryRules);
  assert.doesNotMatch(wire, /KAIZEN_SYSTEM_PROPOSAL/);
  assert.equal(threads[0].pendingSystemChange.status, 'pending');
  assert.equal(threads[0].messages[1].text, 'Would you like to save this?');
  let json; const jsonRes = { json(data) { json = data; } };
  await ctrl.postAsk(req(false), jsonRes);
  assert.ok(json.systemProposal); assert.equal(json.reply, 'Would you like to save this?');
  assert.equal(initial.entryRules, 'Wait for a close.');
  let stressData; const stressRes = { json(data) { stressData = data; } };
  const stressReq = req(false); stressReq.body.message = 'I used my rent money to trade.';
  await ctrl.postAsk(stressReq, stressRes);
  assert.equal(stressData.systemProposal, null);
  assert.ok(!threads[2].pendingSystemChange || threads[2].pendingSystemChange.status !== 'pending');
});
