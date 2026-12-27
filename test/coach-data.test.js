'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fromForm } = require('../services/coachProfile');
const { distressLevel, decideMode, scoreHistory, repeatedMistakes, summarize } = require('../services/coachContext');
const User = require('../models/User');
const { buildTraderContext, converse, streamConverse } = require('../services/tradeCoach');

const base = { riskPerTrade: '1%', maxDailyTrades: '3', dailyDrawdown: '2.5%', maxLossesPerDay: '2', maxDrawdown: '10', maxTradesPerSession: '2', method: 'ASM', methodTimeZone: 'UTC', methodStopRule: 'Beyond the marked level', coachCountry: 'NG' };

test('optional limits and universal method details are parsed and schema accepts empty values', async () => {
  const p = fromForm(base);
  assert.deepEqual(p.limits, { maxTradesPerDay: 3, maxLossesPerDay: 2, dailyLossLimit: 2.5, maxDrawdown: 10, riskPerTrade: 1 });
  assert.equal(p.methodDetails.maxTradesPerSession, 2);
  assert.equal(p.country, 'NG'); assert.equal(p.method, 'ASM');
  const u = new User({ username: 'test-user', email: 'a@example.invalid' });
  await u.validate();
  assert.equal(u.limits.maxDrawdown, null);
  assert.equal(fromForm({}).limits.maxDrawdown, null);
  for (const field of ['riskPerTrade', 'dailyDrawdown', 'maxDrawdown']) assert.throws(() => fromForm({ [field]: '101%' }));
  for (const invalid of ['-2', '0', '3.5', '2 trades', '1e4']) assert.throws(() => fromForm({ maxDailyTrades: invalid }));
  assert.throws(() => fromForm({ coachCountry: 'US' }));
});

test('mode applies thresholds and never strict for unknown/new history or heavy distress', () => {
  assert.deepEqual(decideMode({ historyCount: 5, sameMistakeCount30d: 3 }).reasons, ['repeated_mistake']);
  assert.equal(decideMode({ historyCount: 5, sameMistakeCount30d: 3 }).mode, 'strict');
  assert.equal(decideMode({ historyCount: 4, sameMistakeCount30d: 3 }).mode, 'gentle');
  assert.equal(decideMode({ sameMistakeCount30d: 3 }).mode, 'gentle');
  assert.equal(decideMode({ historyCount: 5, sameMistakeCount30d: 3, distress: 2 }).mode, 'gentle');
  assert.deepEqual(decideMode({ historyCount: 10, recentSeriousRiskBreak: true, scoreFallingWeeks: 2, daysSinceLastJournal: 3 }).reasons, ['serious_risk_break', 'score_falling', 'skipped_journaling']);
});

test('distress includes 70 percent of drawdown used, three days and serious stress keywords', () => {
  assert.equal(distressLevel({ drawdownUsedPct: 69.9 }), 1);
  assert.equal(distressLevel({ drawdownUsedPct: 70 }), 2);
  assert.equal(distressLevel({ maxLossDaysInRow: 3 }), 2);
  assert.equal(distressLevel({ message: 'I used my rent money to trade.' }), 2);
  assert.equal(distressLevel({ message: 'Thinking of going all in.' }), 2);
});

test('weekly snapshot trends need three separate weeks and repeated labels are per session', () => {
  const now = new Date('2026-10-16T12:00:00Z');
  const snap = (days, overall) => ({ computedAt: new Date(now - days * 86400000), overall });
  assert.equal(scoreHistory([snap(1, 60), snap(8, 70), snap(15, 80)], now).fallingWeeks, 2);
  assert.equal(scoreHistory([snap(1, 60), snap(15, 80)], now).fallingWeeks, null);
  const sessions = [1, 2, 3, 35].map(days => ({ createdAt: new Date(now - days * 86400000), state: 'RECORDED', violations: ['Risk break', 'Risk break'] }));
  assert.deepEqual(repeatedMistakes(sessions, now), [{ name: 'risk break', count: 3 }]);
  const ctx = summarize({ user: {}, sessions, recentViolations: sessions, snapshots: [], historyCount: 6, message: 'I used my rent money to trade.', now });
  assert.equal(ctx.mode.mode, 'gentle'); assert.equal(ctx.distress.level, 2);
  assert.match(ctx.limitsStatus, /not a complete live trade ledger/);
});

test('context includes profile, scores and explicit 30-day labels without inventing real-time limits', () => {
  const user = fromForm(base);
  const now = new Date('2026-10-16T12:00:00Z');
  const sessions = [{ createdAt: now, state: 'RECORDED', violations: ['early entry'] }];
  const context = buildTraderContext({ user, sessions, coachingData: { historyCount: 10, recentViolations: sessions, snapshots: [], now }, userMessage: 'I used my rent money to trade.' });
  assert.match(context, /ASM/); assert.match(context, /maxLossesPerDay/);
  assert.match(context, /early entry/); assert.match(context, /\"level\": 2/);
  assert.match(context, /not a complete live trade ledger/);
  assert.match(context, /\"number\": \"112\"/);
  assert.doesNotMatch(context, /\"trader_stage\"/);
});

test('Nigeria emergency number is used only when country explicitly selected, including streaming', async () => {
  const text = "I don't see the point of living anymore.";
  const n = await converse({ user: { country: 'NG' }, userMessage: text });
  assert.match(n.reply, /112/);
  const other = await converse({ user: {}, userMessage: text });
  assert.doesNotMatch(other.reply, /112/);
  let streamed = '';
  for await (const c of streamConverse({ user: { country: 'NG' }, userMessage: text })) streamed += c;
  assert.equal(streamed, n.reply);
});

test('heavy-stress outage fallback is caring and discloses unavailable provider', async () => {
  const llm = require('../services/llm');
  const previous = llm.available;
  llm.available = () => false;
  try {
    const reply = (await converse({ userMessage: 'I used my rent money to trade.' })).reply;
    assert.match(reply, /could not reach an AI provider/i);
    assert.match(reply, /someone you trust/i);
    assert.doesNotMatch(reply, /\?/);
  } finally { llm.available = previous; }
});

test('app integration flags unresolved method claims and score-outcome caveat', () => {
  const prompt = require('../services/tradeCoach').buildSystemPrompt();
  assert.match(prompt, /owner identifies ASM as the Asian Map Model/);
  assert.match(prompt, /mentor's markets or private rules as independently verified/);
  assert.match(prompt, /loss outcomes as context/);
});
