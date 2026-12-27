const test = require('node:test');
const assert = require('node:assert/strict');
const Journal = require('../models/Journal');
const User = require('../models/User');
const TradingSystem = require('../models/TradingSystem');
const Snapshot = require('../models/ScoreSnapshot');
const MindState = require('../models/MindState');
const Goal = require('../models/Goal');
const coach = require('../services/aiCoach');
const scoring = require('../services/scoreEngine');
const feedback = require('../services/sessionGoalFeedback');

// Stub database and unrelated scoring work, while exercising the actual
// postReflect streaming controller, its tail holdback, and its save path.
scoring.computeScore = () => ({ overall: null, dimensions: {}, sessionsConsidered: 0 });
feedback.syncSessionFeedback = async () => {};
const controller = require('../controllers/sessionsController');
User.findById = async () => ({ _id: 'user', v1Evidence: {}, save: async () => {} });
TradingSystem.ensureForUser = async () => ({});
Journal.find = () => ({ sort() { return this; }, limit() { return this; }, lean: async () => [] });
Snapshot.create = async () => ({});
Snapshot.findOne = () => ({ sort: async () => null });
MindState.ensureForUser = async () => null;
Goal.find = () => ({ lean: async () => [] });

async function run(streamImpl) {
  const session = {
    _id: 'session', state: 'RECORDED', sessionType: 'LIVE', outcome: 'Pending',
    notes: '', quickChecks: {}, toObject() { return { ...this }; },
    save: async function () {}
  };
  Journal.findOne = async () => session;
  coach.streamAnalysis = streamImpl;
  const events = [];
  const res = {
    writeHead() {}, flushHeaders() {},
    write(text) { events.push(JSON.parse(text.slice(6))); },
    end() {}
  };
  await controller.postReflect({ params: { id: 'session' }, session: { user: { id: 'user' } }, body: { stream: '1' }, headers: {} }, res);
  return { session, events };
}

test('reset discards failed response and extraction before saving replacement', async () => {
  const { session, events } = await run(async function* ({ onReset }) {
    yield 'Failed provider partial EXTRACTED: outcome=Loss rr=1 pips=20';
    onReset({ retrying: true });
    yield 'Successful provider review EXTRACTED: outcome=Win rr=2 pips=10';
  });
  assert.equal(session.state, 'ANALYZED');
  assert.equal(session.aiAnalysis, 'Successful provider review');
  assert.equal(session.outcome, 'Win');
  assert.equal(session.rrAchieved, '2');
  assert.equal(events.filter(e => e.type === 'reset').length, 1);
  assert.ok(events.findIndex(e => e.type === 'reset') < events.findIndex(e => e.type === 'delta' && e.text.includes('Successful')));
  assert.equal(events.at(-1).type, 'done');
});

test('all-provider failure preserves reflection and discards partial responses without a substitute', async () => {
  const { session, events } = await run(async function* ({ onReset }) {
    yield 'Incomplete provider response that is long enough to appear';
    onReset({ retrying: false });
    throw new Error('failed');
  });
  assert.equal(session.state, 'REFLECTED');
  assert.equal(session.aiAnalysis, '');
  assert.ok(session.reflection.completedAt);
  const resetIndex = events.findIndex(e => e.type === 'reset');
  assert.equal(events[resetIndex].retrying, false);
  assert.equal(events.slice(resetIndex + 1).some(e => e.type === 'delta'), false);
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.at(-1).reviewAvailable, false);
});

test('failure without a provider reset also clears visible partial output', async () => {
  const { session, events } = await run(async function* () {
    yield 'Incomplete output that must not survive';
    throw new Error('failed before reset');
  });
  assert.equal(session.state, 'REFLECTED');
  assert.equal(session.aiAnalysis, '');
  assert.ok(events.some(e => e.type === 'reset' && e.retrying === false));
  assert.equal(events.at(-1).reviewAvailable, false);
});

test('session detail hides old fallback and missing reviews without changing stored text', async () => {
  Snapshot.findOne = () => ({ sort() { return this; }, lean: async () => null });
  const old = 'AI review is temporarily unavailable. This is a limited automated response.\n\nSESSION SUMMARY\nHistoric fallback';
  for (const analysis of ['', old, 'A genuine provider response']) {
    const session = { _id: 'session', state: 'REFLECTED', sessionType: 'LIVE', asset: 'XAUUSD', aiAnalysis: analysis, save: async () => {} };
    Journal.findOne = async () => session;
    let locals;
    await controller.getDetail({ params: { id: 'session' }, session: { user: { id: 'user' } } }, { render(view, data) { locals = data; } });
    assert.equal(Boolean(locals.review), analysis === 'A genuine provider response');
    assert.equal(session.aiAnalysis, analysis);
  }
});

test('non-streaming provider failure saves reflection without a substitute', async () => {
  const session = {
    _id: 'session', state: 'RECORDED', sessionType: 'LIVE', outcome: 'Pending',
    notes: '', quickChecks: {}, toObject() { return { ...this }; }, save: async function () {}
  };
  Journal.findOne = async () => session;
  const original = coach.analyzeSession;
  coach.analyzeSession = async () => { throw new Error('provider failed'); };
  let payload;
  try {
    await controller.postReflect({ params: { id: 'session' }, session: { user: { id: 'user' } }, body: { json: '1', learned: 'Patience' }, headers: {} }, { json(value) { payload = value; } });
  } finally { coach.analyzeSession = original; }
  assert.equal(session.reflection.learned, 'Patience');
  assert.equal(session.state, 'REFLECTED');
  assert.equal(session.aiAnalysis, '');
  assert.equal(payload.analysis, '');
  assert.equal(payload.ok, true);
});
