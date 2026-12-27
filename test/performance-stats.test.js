'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPerformanceStats } = require('../services/performanceStats');
const { buildWeeklyData, buildWeeklyLetterContent } = require('../services/aiCoach');
const { buildTraderContext, buildSystemPrompt } = require('../services/tradeCoach');
process.env.TZ = 'UTC';
const now = new Date('2026-10-16T12:00:00Z');
const weekStart = new Date('2026-10-11T00:00:00Z');
const record = (id, closedAt, pnlMinor, ruleTag, tagSource = 'trader_confirmed') => ({ id, status: 'closed', closedAt, pnlMinor, riskMinor: 10000, ruleTag, tagSource });
const ledger = () => ({ source: 'trader_confirmed', complete: true, pnlBasis: 'net_of_costs', currency: 'USD', minorUnit: 2,
  coverageStart: '2026-09-01T00:00:00Z', coverageEnd: '2026-10-17T00:00:00Z', trades: [
    record('A', '2026-10-16T09:00:00Z', 20000, 'followed'),
    record('B', '2026-10-16T10:00:00Z', -10000, 'broke'),
    record('C', '2026-10-12T10:00:00Z', 10000, 'followed'),
    record('D', '2026-09-20T10:00:00Z', -10000, 'broke', 'ai_inferred')
  ] });

test('no complete per-trade ledger means unavailable rather than zero or inferred sessions', () => {
  const stats = buildPerformanceStats();
  assert.equal(stats.status, 'unavailable'); assert.equal(stats.today, null); assert.equal(stats.week, null);
  const weekly = buildWeeklyData({ weekSessions: [{ state: 'RECORDED', sessionType: 'LIVE', outcome: 'Win', rrAchieved: '1:2', ruleCompliance: true }], now, weekStart });
  for (const key of ['pnl_week', 'pnl_month', 'expectancy_30d', 'profit_factor_30d', 'sample_size_30d', 'cost_of_rule_breaks_week']) assert.equal(weekly[key], null);
  const context = JSON.parse(buildTraderContext({ user: {}, sessions: [], coachingData: { now } }).split('\n').slice(1).join('\n'));
  assert.equal(context.performance_stats.status, 'unavailable');
});

test('calculates net outcomes and self-reported groups from complete fictional trades', () => {
  const stats = buildPerformanceStats({ ledger: ledger(), now, weekStart });
  assert.equal(stats.status, 'available'); assert.match(stats.source, /not independently verified/);
  assert.equal(stats.today.sample_size, 2); assert.equal(stats.today.pnl.amount, 100); assert.equal(stats.today.pnl_r, 1);
  assert.equal(stats.week.sample_size, 3); assert.equal(stats.week.pnl.amount, 200); assert.equal(stats.week.pnl_r, 2);
  assert.equal(stats.week.win_rate, 0.666667); assert.equal(stats.week.average_win, 150); assert.equal(stats.week.average_loss, 100);
  assert.equal(stats.week.risk_reward_achieved, 1.5); assert.equal(stats.week.expectancy, 66.666667); assert.equal(stats.week.profit_factor, 3);
  assert.equal(stats.week.cost_of_rule_breaks.followed.pnl.amount, 300);
  assert.equal(stats.week.cost_of_rule_breaks.broke.pnl.amount, -100);
  assert.equal(stats.last_30_days.sample_size, 4); assert.equal(stats.last_30_days.cost_of_rule_breaks, null);
  assert.equal(stats.last_30_days.unclassified_trades, 1); assert.equal(stats.max_drawdown_so_far, null);
  const weekly = buildWeeklyData({ weekSessions: [], now, weekStart, performanceLedger: ledger() });
  assert.equal(weekly.pnl_week.money.amount, 200); assert.equal(weekly.pnl_week.r, 2);
  assert.equal(weekly.sample_size_30d, 4); assert.equal(weekly.cost_of_rule_breaks_week.broke.pnl.amount, -100);
  assert.doesNotMatch(buildWeeklyLetterContent({ weekSessions: [{ state: 'RECORDED', notes: 'PRIVATE_JOURNAL_SENTINEL' }], now, weekStart, performanceLedger: ledger() }), /PRIVATE_JOURNAL_SENTINEL|"closedAt"|"id"/);
});

test('coverage, duplicate ids, bad totals and unconfirmed records fail closed', () => {
  const missing = ledger(); missing.complete = false; assert.equal(buildPerformanceStats({ ledger: missing, now }).status, 'unavailable');
  const source = ledger(); source.source = 'ai_extracted'; assert.equal(buildPerformanceStats({ ledger: source, now }).status, 'unavailable');
  const gross = ledger(); gross.pnlBasis = 'unknown'; assert.equal(buildPerformanceStats({ ledger: gross, now }).status, 'unavailable');
  const dup = ledger(); dup.trades[1].id = dup.trades[0].id; assert.equal(buildPerformanceStats({ ledger: dup, now }).status, 'unavailable');
  const invalid = ledger(); invalid.trades[0].pnlMinor = 0.1; assert.equal(buildPerformanceStats({ ledger: invalid, now }).status, 'unavailable');
  const partial = ledger(); partial.coverageStart = '2026-10-11T00:00:00Z'; partial.trades.pop();
  const stats = buildPerformanceStats({ ledger: partial, now, weekStart });
  assert.equal(stats.week.sample_size, 3); assert.equal(stats.month, null); assert.equal(stats.last_30_days, null);
});

test('no-loss ratio and unknown risk or classifications do not create fabricated values', () => {
  const a = ledger(); a.trades = [record('A', '2026-10-16T09:00:00Z', 20000, 'followed')];
  delete a.trades[0].riskMinor; a.trades[0].tagSource = 'ai_inferred';
  const result = buildPerformanceStats({ ledger: a, now, weekStart }).week;
  assert.equal(result.profit_factor, null); assert.equal(result.risk_reward_achieved, null);
  assert.equal(result.pnl_r, null); assert.equal(result.cost_of_rule_breaks, null);
});

test('prompt includes requested money topics and prioritizes safety and missing data', () => {
  const p = buildSystemPrompt();
  for (const phrase of ['BALANCE: DISCIPLINE AND MONEY', '<performance_stats>', 'MONEY AND PERFORMANCE KNOWLEDGE', 'MONEY GOAL PRESSURE', 'position size from risk and stop distance', 'Did I stay balanced', 'what is unavailable rather than inventing numbers']) assert.ok(p.includes(phrase), phrase);
  assert.match(p, /heavy stress or crisis levels, care takes priority/i);
  assert.match(p, /one-third at 1:2 is break-even/);
  assert.match(p, /account currency, pip or point value and contract specifications/);
  assert.match(p, /current Behaviour formula can use loss outcomes/);
  const weeklyPrompt = require('../services/aiCoach').buildWeeklyLetterPrompt();
  assert.match(weeklyPrompt, /Your results: profit and loss/);
  assert.match(weeklyPrompt, /do not bring up performance results or profit goals/);
});

test('closed-equity drawdown needs opening balance, no flows and unambiguous order', () => {
  const a = ledger(); a.openingEquityMinor = 100000; a.noExternalCashFlows = true;
  const d = buildPerformanceStats({ ledger: a, now, weekStart }).max_drawdown_so_far;
  assert.equal(d.max_amount, 100); assert.equal(d.max_percent, 10);
  assert.match(d.basis, /excludes open positions/);
  a.noExternalCashFlows = false; assert.equal(buildPerformanceStats({ ledger: a, now }).max_drawdown_so_far, null);
  a.noExternalCashFlows = true; a.trades[1].closedAt = a.trades[0].closedAt;
  assert.equal(buildPerformanceStats({ ledger: a, now }).max_drawdown_so_far, null);
});
