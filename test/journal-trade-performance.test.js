'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const ejs = require('ejs');
const fs = require('fs');
const Journal = require('../models/Journal');
const ctrl = require('../controllers/journalTradesController');
const { buildJournalPerformanceStats, loadJournalPerformance } = require('../services/performanceStats');
const coach = require('../services/tradeCoach');
const weekly = require('../services/aiCoach');
process.env.TZ = 'UTC';
const now = new Date('2026-10-16T12:00:00Z');
const item = (extra = {}) => ({ instrument: 'EURUSD', environment: 'live', currency: 'USD', pnlMinor: 10050,
  riskMinor: 5000, ruleTag: 'followed', closedAt: new Date('2026-10-16T09:00:00Z'), utcOffsetMinutes: 60, ...extra });
const session = trades => ({ state: 'RECORDED', sessionType: 'LIVE', performanceTrades: trades });

test('journal performance summarizes actual recorded trades and never treats sessions as trades', () => {
  const records = [session([item(), item({ pnlMinor: -5000, ruleTag: 'broke' }), item({ environment: 'demo', pnlMinor: 100000 })]),
    { state: 'RECORDED', sessionType: 'LIVE', outcome: 'Win', ruleCompliance: true },
    { state: 'RECORDED', sessionType: 'STUDY', performanceTrades: [item({ pnlMinor: 500000 })] }];
  const perf = buildJournalPerformanceStats({ sessions: records, now });
  assert.equal(perf.status, 'partial'); assert.match(perf.coverage, /not zero/); assert.match(perf.source, /not broker-verified/);
  assert.equal(perf.week.sample_size, 2); assert.equal(perf.week.wins, 1); assert.equal(perf.week.losses, 1); assert.equal(perf.week.win_rate_percent, 50); assert.equal(perf.week.pnl.amount, 50.5); assert.equal(perf.week.pnl_r, 1.01);
  assert.equal(perf.week.cost_of_rule_breaks.followed.pnl.amount, 100.5);
  assert.equal(perf.week.cost_of_rule_breaks.broke.pnl.amount, -50);
  assert.equal(perf.max_drawdown_so_far, null);
  const data = weekly.buildWeeklyData({ weekSessions: [], now, performanceStats: perf });
  assert.equal(data.pnl_week.money.amount, 50.5); assert.equal(data.sample_size_30d, 2);
  const chat = coach.buildTraderContext({ user: {}, sessions: [], coachingData: { performanceStats: perf, now } });
  assert.match(chat, /Trader-entered live journal trades/); assert.doesNotMatch(chat, /EURUSD|closedAt|pnlMinor/);
  assert.doesNotMatch(weekly.buildWeeklyLetterContent({ weekSessions: [], now, performanceStats: perf }), /EURUSD|closedAt|pnlMinor/);
});

test('incomplete tags, unknown risk, no data, old dates, mixed currencies and corrupt entries fail safely', () => {
  const tagged = buildJournalPerformanceStats({ sessions: [session([item({ ruleTag: 'unknown', riskMinor: null })])], now });
  assert.equal(tagged.week.pnl_r, null); assert.equal(tagged.week.cost_of_rule_breaks, null); assert.equal(tagged.week.unclassified_trades, 1);
  const past = buildJournalPerformanceStats({ sessions: [session([item({ closedAt: new Date('2026-01-01T00:00:00Z') })])], now });
  assert.equal(past.week, null); assert.equal(past.today, null);
  assert.equal(buildJournalPerformanceStats({ sessions: [], now }).status, 'unavailable');
  assert.equal(buildJournalPerformanceStats({ sessions: [session([item(), item({ currency: 'NGN' })])], now }).status, 'unavailable');
  assert.equal(buildJournalPerformanceStats({ sessions: [session([item({ closedAt: null })])], now }).status, 'unavailable');
  assert.equal(buildJournalPerformanceStats({ sessions: [session([item()])], now, truncated: true }).status, 'unavailable');
});

test('database fetch uses owner, excludes planned, bounds results, and requests only structured trade fields', async () => {
  const old = Journal.find;
  try {
    Journal.find = q => {
      assert.equal(q.userId, 'owner'); assert.equal(q.sessionType, 'LIVE'); assert.equal(q.state.$ne, 'PLANNED');
      return { select(x) { assert.equal(x, 'state sessionType performanceTrades'); return this; }, sort() { return this; }, limit(n) { assert.equal(n, 1001); return this; }, lean: async () => [session([item()])] };
    };
    assert.equal((await loadJournalPerformance('owner', { now })).week.sample_size, 1);
    Journal.find = () => { throw new Error('database down'); };
    assert.equal((await loadJournalPerformance('owner', { now })).status, 'unavailable');
  } finally { Journal.find = old; }
});

test('previously saved trades remain owner-viewable and removal remains owner-only', async () => {
  const owner = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
  const doc = new Journal({ userId: owner, state: 'RECORDED', sessionType: 'LIVE', notes: 'Private', performanceTrades: [item()] });
  doc.save = async function () { return this; };
  const old = Journal.findOne;
  Journal.findOne = async q => String(q.userId) === String(owner) && String(q._id) === String(doc._id) ? doc : null;
  const response = () => ({ code: 200, status(n) { this.code = n; return this; }, send(s) { this.body = s; return this; }, redirect(s) { this.location = s; return this; }, render(v, data) { this.view = v; this.data = data; return this; } });
  const req = (user, extra = {}) => ({ params: { id: String(doc._id), ...(extra.params || {}) }, body: extra.body || {}, session: { user: { id: String(user) } } });
  try {
    const id = String(doc.performanceTrades[0]._id);
    assert.equal(ctrl.saveTrade, undefined); assert.equal(ctrl.getEdit, undefined);
    let res = response(); await ctrl.getTrades(req(owner), res);
    assert.equal(res.view, 'session-trades'); assert.equal(res.data.trades[0].pnl, '100.50');
    assert.equal(doc.performanceTrades.length, 1);
    res = response(); await ctrl.getTrades(req(other), res); assert.equal(res.code, 404);
    res = response(); await ctrl.deleteTrade(req(other, { params: { tradeId: id } }), res);
    assert.equal(res.code, 404); assert.equal(doc.performanceTrades.length, 1);
    res = response(); await ctrl.deleteTrade(req(owner, { params: { tradeId: id } }), res);
    assert.equal(doc.performanceTrades.length, 0);
  } finally { Journal.findOne = old; }
});

test('trade view is read-only apart from existing removal and is omitted for sessions without trades', () => {
  const source = fs.readFileSync('views/session-trades.ejs', 'utf8');
  assert.doesNotThrow(() => ejs.compile(source));
  const renderable = source.replace(/<%- include\('partials\/head'\) %>/g, '').replace(/<%- include\('partials\/navbar'\) %>/g, '').replace(/<%- include\('partials\/footer'\) %>/g, '');
  const empty = ejs.render(renderable, { lang: 'en', session: { _id: 's' }, trades: [] });
  assert.match(empty, /no individual trade entries/i); assert.doesNotMatch(empty, /Add trade|<input|<select/);
  const html = ejs.render(renderable, { lang: 'en', session: { _id: 's' }, trades: [{ id: 't', instrument: '<unsafe>', environment: 'live', currency: 'USD', pnl: '100.50', closedLocal: '2026-10-16T10:00', offsetLabel: 'UTC+01:00', risk: '50.00', ruleTag: 'followed' }] });
  assert.match(html, /&lt;unsafe&gt;/); assert.doesNotMatch(html, /<unsafe>|Add trade|<input|<select/);
  assert.match(html, /not broker-verified/); assert.match(html, /AI provider/); assert.match(html, /\/delete/);
  const detail = fs.readFileSync('views/session-detail.ejs', 'utf8');
  const card = detail.slice(detail.indexOf("<% if (session.performanceTrades"), detail.indexOf('<div class="k-detail-grid">'));
  assert.match(card, /session.performanceTrades.length/); assert.match(card, /View recorded trades/); assert.doesNotMatch(card, /add trades/i);
  assert.doesNotMatch(ejs.render(card, { session: { _id: 's', performanceTrades: [] } }), /View recorded trades/);
  assert.match(ejs.render(card, { session: { _id: 's', performanceTrades: [{}] } }), /View recorded trades/);
});

test('saved trade fields are not score-engine inputs', () => {
  const { computeScore } = require('../services/scoreEngine');
  const base = { _id: 'existing', state: 'RECORDED', sessionType: 'LIVE', createdAt: new Date('2026-10-01T00:00:00Z'),
    notes: 'Recorded session', plan: { skipped: false }, outcome: 'Loss',
    quickChecks: { followedPlan: 'YES', withinEntryCriteria: 'YES', respectedRisk: 'YES' } };
  const score = entries => computeScore([{ ...base, performanceTrades: entries }], null, null, now);
  assert.deepEqual(score([]), score([{ pnlMinor: -99900, ruleTag: 'broke' }]));
  assert.deepEqual(score([]), score([{ pnlMinor: 99900, ruleTag: 'followed' }]));
});

test('retired trade-create and edit URLs do not accept direct HTTP requests', async () => {
  const express = require('express');
  const app = express();
  app.use((req, res, next) => { req.session = { user: { id: String(new mongoose.Types.ObjectId()) } }; next(); });
  app.use('/dashboard', require('../routes/dashboard'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/dashboard/sessions/${new mongoose.Types.ObjectId()}/trades/${new mongoose.Types.ObjectId()}`;
  try {
    const get = await fetch(base + '/edit', { redirect: 'manual' });
    const post = await fetch(base, { method: 'POST', redirect: 'manual' });
    const create = await fetch(base.slice(0, base.lastIndexOf('/')), { method: 'POST', redirect: 'manual' });
    assert.equal(get.status, 404); assert.equal(post.status, 404); assert.equal(create.status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
