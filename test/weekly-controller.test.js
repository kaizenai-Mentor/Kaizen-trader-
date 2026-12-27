'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Journal = require('../models/Journal');
const ScoreSnapshot = require('../models/ScoreSnapshot');
const MindState = require('../models/MindState');
const Goal = require('../models/Goal');
const Memory = require('../models/Memory');
const coach = require('../services/aiCoach');
const controller = require('../controllers/weeklyController');
function chain(value) { return { select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value }; }

test('weekly controller carries privacy-safe prior focus, does not cache fallback, and refreshes on included data edits', async () => {
  const originals = [[User,'findById'], [Journal,'find'], [ScoreSnapshot,'find'], [MindState,'ensureForUser'], [Goal,'find'], [Memory,'findOne'], [Memory,'create'], [coach,'writeWeeklyLetter']].map(([o,k]) => [o,k,o[k]]);
  let records = [], mode = 'fallback', calls = 0;
  const start = new Date(); start.setDate(start.getDate() - start.getDay()); start.setHours(0, 0, 0, 0);
  const older = new Date(start.getTime() - 86400000);
  const archive = [
    { sessionData: 'old-v6', weeklyNote: 'old private session excerpt', weeklyFocus: 'not safe', weeklyProtocol: '', createdAt: older },
    { sessionData: 'old-v8', weeklyNote: 'Prior generated note.', weeklyFocus: 'Review my plan.', weeklyProtocol: 'v8', createdAt: older }
  ];
  try {
    User.findById = async () => ({ username: 'Kai', badges: [] });
    Journal.find = q => chain(q.createdAt.$gte < start ? [] : records);
    ScoreSnapshot.find = () => {
      const query = chain([]);
      query.select = fields => {
        assert.match(fields, /dimensions\.behavior\.score/);
        assert.match(fields, /dimensions\.risk\.score/);
        assert.doesNotMatch(fields, /reasons/);
        return query;
      };
      return query;
    };
    MindState.ensureForUser = async () => ({ themes: [] });
    Goal.find = () => chain([{ title: 'Pass my evaluation', status: 'ACTIVE' }]);
    Memory.findOne = q => chain(archive.slice().reverse().find(m => q.sessionData ? m.sessionData === q.sessionData : m.weeklyProtocol === 'v8' && m.createdAt < q.createdAt.$lt && m.weeklyFocus && m.weeklyNote) || null);
    Memory.create = async m => { archive.push({ ...m, createdAt: new Date() }); };
    coach.writeWeeklyLetter = async args => {
      calls++;
      assert.equal(args.goals[0].title, 'Pass my evaluation');
      assert.equal(args.lastFocus.text, 'Review my plan.');
      assert.equal(args.lastNote, 'Prior generated note.');
      args.onResult({ source: mode });
      if (mode === 'ai') { args.onFocus('Read my checklist.'); args.onNote('Focus on the checklist.'); }
      return mode === 'ai' ? 'A generated weekly review.' : 'Limited record summary.';
    };
    async function request() {
      let result;
      await controller.getWeekly({ session: { user: { id: 'u1' } } }, { render: (view, data) => { result = { view, ...data }; }, redirect: p => { throw Error('Unexpected redirect ' + p); } });
      return result;
    }
    const first = await request();
    assert.equal(first.stats.total, 0); assert.equal(first.reviewTier, 'none');
    assert.equal(first.letterSource, 'fallback'); assert.equal(archive.length, 2);
    mode = 'ai'; await request();
    assert.equal(archive.length, 3); assert.equal(archive[2].weeklyFocus, 'Read my checklist.');
    assert.equal(archive[2].weeklyNote, 'Focus on the checklist.'); assert.equal(archive[2].weeklyProtocol, 'v8');
    await request(); assert.equal(calls, 2, 'unchanged successful review is cached');
    records = [{ state: 'RECORDED', sessionType: 'LIVE', notes: 'Private note', createdAt: new Date(), reportedChecks: {} }];
    assert.equal((await request()).reviewTier, 'one'); assert.equal(calls, 3);
    records[0].notes = 'Changed private note'; await request();
    assert.equal(calls, 3, 'private text is not included in the AI cache context');
    records[0].notes = 'I reviewed my entry'; await request();
    assert.equal(calls, 4, 'a changed journal topic invalidates the cache');
    records[0].reportedChecks.followedPlan = 'YES'; await request();
    assert.equal(calls, 5, 'included check data invalidates the cache');
    assert.equal(archive.length, 6);
  } finally { for (const [o,k,v] of originals) o[k] = v; }
});

test('weekly review sends journal aggregates and refreshes cache after a sample change', async () => {
  const perf = require('../services/performanceStats');
  const originals = [[User,'findById'], [Journal,'find'], [ScoreSnapshot,'find'], [MindState,'ensureForUser'], [Goal,'find'], [Memory,'findOne'], [Memory,'create'], [coach,'writeWeeklyLetter'], [perf,'loadJournalPerformance']].map(([o,k]) => [o,k,o[k]]);
  let amount = 10, calls = 0;
  const archive = [];
  try {
    User.findById = async () => ({ username: 'Kai', badges: [] });
    Journal.find = () => chain([{ state: 'RECORDED', sessionType: 'LIVE', createdAt: new Date(), reportedChecks: {} }, { state: 'RECORDED', sessionType: 'LIVE', createdAt: new Date(), reportedChecks: {} }]);
    ScoreSnapshot.find = () => chain([]); MindState.ensureForUser = async () => null; Goal.find = () => chain([]);
    Memory.findOne = q => chain(q.sessionData ? archive.find(m => m.sessionData === q.sessionData) || null : null);
    Memory.create = async m => { archive.push(m); };
    perf.loadJournalPerformance = async (id, opts) => {
      assert.equal(id, 'u1'); assert.ok(opts.weekStart instanceof Date);
      return { status: 'partial', source: 'self-reported', week: { pnl: { currency: 'USD', amount }, pnl_r: 1, sample_size: 1 }, month: null, last_30_days: null };
    };
    coach.writeWeeklyLetter = async args => {
      calls++; assert.equal(args.performanceStats.week.pnl.amount, amount);
      args.onResult({ source: 'ai' }); args.onFocus('Review the plan.'); args.onNote('Review recorded results.'); return 'Review';
    };
    async function request() {
      let result;
      await controller.getWeekly({ session: { user: { id: 'u1' } } }, { render: (view, data) => { result = data; }, redirect: p => { throw Error('Unexpected redirect ' + p); } });
      return result;
    }
    assert.equal((await request()).performanceStats.week.pnl.amount, 10); await request(); assert.equal(calls, 1);
    amount = -20; assert.equal((await request()).performanceStats.week.pnl.amount, -20); assert.equal(calls, 2);
  } finally { for (const [o,k,v] of originals) o[k] = v; }
});
