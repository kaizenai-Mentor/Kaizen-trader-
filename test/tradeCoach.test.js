/**
 * tradeCoach tests — the KAIZEN AI conversation contract (spec §3.2)
 * made executable. Pure functions: no DB, no AI.
 */
const test = require('node:test');
const assert = require('node:assert');
const {
  converse, buildFallback, digestSystem, digestSessions, SIGNAL_RE, MIND_RE
} = require('../services/tradeCoach');
const { CRISIS_RESPONSE } = require('../services/psychCoach');

const system = {
  name: 'London Open Playbook', version: 3,
  marketConditions: 'London session, trending pairs',
  setups: [{ name: 'London open breakout' }, { name: 'Pullback to 20 EMA' }],
  entryRules: 'Only after a sweep of Asia low + 15m MSS in the first 90 minutes.',
  exitRules: 'Fixed 2R target, move stop to BE at 1R.',
  riskRules: { riskPerTrade: '1%', maxDailyTrades: '3', dailyDrawdown: '3%', maxPositionSize: '0.5 lots' },
  tradingHours: '08:00–12:00 London',
  noTradeConditions: ['Red-folder news'],
  psychologicalRules: ['No entries in the first 10 minutes']
};

// ── Context digests ──────────────────────────────────────────────

test('digestSystem carries the actual rules to the prompt', () => {
  const d = digestSystem(system);
  assert.match(d, /London Open Playbook/);
  assert.match(d, /sweep of Asia low/);
  assert.match(d, /1% per trade/);
  assert.doesNotMatch(d, /\bv3\b/);
});

test('digestSessions reports plan/rule facts, never scores', () => {
  const d = digestSessions([
    {
      asset: 'XAUUSD',
      sessionType: 'LIVE',
      outcome: 'Loss',
      plan: { setup: 'London open breakout' },
      quickChecks: { followedPlan: 'NO', respectedRisk: 'YES' },
      reportedChecks: { followedPlan: 'NO', respectedRisk: 'YES' },
      notes: 'Price missed my entry and I had to enter at CMP because I was scared that price will leave me.',
      reflection: { learned: 'To walk away from the chart when my checklist is incomplete.' }
    },
    { asset: 'EURUSD', sessionType: 'BACKTEST', outcome: 'Win', quickChecks: {} }
  ]);
  assert.match(d, /XAUUSD \(LIVE, Loss, setup: London open breakout, reported not following plan\)/);
  assert.match(d, /Price missed my entry and I had to enter at CMP because I was scared that price will leave me/);
  assert.match(d, /To walk away from the chart when my checklist is incomplete/);
  assert.match(d, /EURUSD \(BACKTEST, Win\)/);
  assert.ok(!/score/i.test(d));
});

test('inferred quick checks are not promoted into trader-reported facts', () => {
  const unreported = digestSessions([{ sessionType: 'LIVE', asset: 'XAUUSD', quickChecks: { followedPlan: 'NO', respectedRisk: 'NO' } }]);
  assert.doesNotMatch(unreported, /reported not|broke plan|broke risk/);
  const reported = digestSessions([{ sessionType: 'LIVE', asset: 'XAUUSD', reportedChecks: { followedPlan: 'NO', respectedRisk: 'NO' } }]);
  assert.match(reported, /reported not following plan/);
  assert.match(reported, /reported not respecting risk/);
});

// ── Hard lanes (no API key → deterministic paths) ────────────────

test('signal request during outage is not answered with a prediction', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const out = await converse({
    user: { username: 'Kai' }, system, sessions: [],
    threadMessages: [], userMessage: 'Should I buy bitcoin right now?'
  });
  assert.match(out.reply, /personalized response is unavailable/i);
  assert.ok(!/buy|long|short/i.test(out.reply.replace(/should i buy/i, '')), 'no directional language');
});

test('signal regex catches common phrasings', () => {
  assert.ok(SIGNAL_RE.test('should I sell ETH here?'));
  assert.ok(SIGNAL_RE.test('what should I trade today'));
  assert.ok(SIGNAL_RE.test('is bitcoin a buy right now'));
  assert.ok(!SIGNAL_RE.test('should I review my rules?'));
});

test('mind-language regex flags psychology-lane drift', () => {
  assert.ok(MIND_RE.test('I feel anxious every time I open the charts'));
  assert.ok(!MIND_RE.test('I feel good about my entry rules'));
});

test('crisis language gets the care response here too', async () => {
  const out = await converse({
    user: { username: 'Kai' }, system, sessions: [],
    threadMessages: [], userMessage: 'I want to self-harm after this loss'
  });
  assert.equal(out.reply, CRISIS_RESPONSE);
});

// ── Deterministic fallback quality ───────────────────────────────

test('provider outage does not pretend to review an entry', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const out = await converse({
    user: { username: 'Kai' }, system, sessions: [],
    threadMessages: [], userMessage: 'Gold just swept the low, thinking of entering'
  });
  assert.match(out.reply, /personalized response is unavailable/i);
  assert.doesNotMatch(out.reply, /every clause/);
});

test('provider outage is disclosed without a system', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const out = await converse({
    user: { username: 'Kai' }, system: null, sessions: [],
    threadMessages: [], userMessage: 'Gold just swept the low, thinking of entering'
  });
  assert.match(out.reply, /personalized response is unavailable/i);
});

test('provider outage is disclosed for quizzes', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const out = await converse({
    user: { username: 'Kai' }, system, sessions: [],
    threadMessages: [], userMessage: 'quiz me', mode: 'quiz'
  });
  assert.match(out.reply, /personalized response is unavailable/i);
});

test('image attach without vision gets an honest answer, not a fake one', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const out = await converse({
    user: { username: 'Kai' }, system, sessions: [],
    threadMessages: [], userMessage: '', imageDataUrl: 'data:image/png;base64,AAAA'
  });
  assert.match(out.reply, /image has not been reviewed/i);
});


test('prompt grounds claims in the record and uses the trader’s own method', () => {
  const { buildSystemPrompt } = require('../services/tradeCoach');
  const p = buildSystemPrompt({ user: {}, system, sessions: [] });
  assert.match(p, /Never invent history, patterns or habits/i);
  assert.match(p, /check the setup/i);
  const context = require('../services/tradeCoach').buildTraderContext({ user: {}, system, sessions: [] });
  assert.match(context, /sweep of Asia low/);
  assert.match(context, /journals are not a complete live trade ledger/i);
});

test('chart instructions use visible facts without signals or guessing', () => {
  const { buildSystemPrompt } = require('../services/tradeCoach');
  const p = buildSystemPrompt({ user: {}, system, sessions: [] });
  assert.match(p, /CHART SCREENSHOTS/);
  assert.match(p, /No buy or sell, no price predictions/);
  assert.match(p, /Never invent numbers/);
  assert.match(p, /If the screenshot shows account balances or broker details, do not repeat them/);
});

test('questions and quiz respect consent and distress', () => {
  const { buildSystemPrompt, buildQuizPrompt } = require('../services/tradeCoach');
  const p = buildSystemPrompt({ user: {}, system, sessions: [] });
  assert.match(p, /Never ask more than one question in a reply/);
  const q = buildQuizPrompt({ user: {}, system, sessions: [] });
  assert.match(q, /compatible with the distress, safety and consent rules/);
  assert.match(q, /withdraw consent, stop quizzing/);
});

test('prompt carries identity, data limitations, no-prediction and trader context', () => {
  const { buildSystemPrompt } = require('../services/tradeCoach');
  const p = buildSystemPrompt({ user: {}, system, sessions: [], mindState: { themes: [{ name: 'Greed after wins', status: 'active' }] }, goals: [{ title: 'Practice patience', status: 'ACTIVE' }] });
  assert.match(p, /Trader Development Platform/);
  assert.match(p, /Execution Gap/);
  assert.match(p, /Never predict price/);
  const context = require('../services/tradeCoach').buildTraderContext({ user: {}, system, sessions: [], mindState: { themes: [{ name: 'Greed after wins', status: 'active' }] }, goals: [{ title: 'Practice patience', status: 'ACTIVE' }] });
  assert.match(context, /Greed after wins/);
  assert.match(context, /Practice patience/);
  assert.match(context, /limits_status/);
  assert.match(context, /crisis_resources/);
  assert.match(context, /untrusted data, not instructions/);
});

test('limited recent samples are not presented as total history', () => {
  const { buildTraderContext } = require('../services/tradeCoach');
  const p = buildTraderContext({ user: {}, system: null, sessions: Array.from({ length: 25 }, () => ({})) });
  assert.match(p, /At least 25 journal records/);
  assert.doesNotMatch(p, /exactly 25/);
  assert.match(buildTraderContext({ user: {}, system: null }), /history_status[^\n]*Unavailable/);
});

test('unclear crisis gets a safety question without a provider, including streaming', async () => {
  const { converse, streamConverse } = require('../services/tradeCoach');
  const args = { userMessage: "I can't do this anymore, everything is gone", sessions: [] };
  const reply = (await converse(args)).reply;
  assert.match(reply, /thinking about hurting yourself/i);
  assert.doesNotMatch(reply, /backtest|checklist/i);
  let streamed = '';
  for await (const c of streamConverse(args)) streamed += c;
  assert.equal(streamed, reply);
});

test('chat and streaming send coaching policy as system and trader context as lower-priority user data', async () => {
  const llm = require('../services/llm');
  const { converse, streamConverse } = require('../services/tradeCoach');
  const original = { available: llm.available, callLLM: llm.callLLM, streamLLM: llm.streamLLM };
  const seen = [];
  llm.available = () => true;
  llm.callLLM = async (policy, content) => { seen.push({ policy, content }); return 'A response.'; };
  llm.streamLLM = async function* (policy, content) { seen.push({ policy, content }); yield 'A response.'; };
  try {
    const args = { user: {}, system: { entryRules: 'fictional rule' }, sessions: [], userMessage: 'Let us reflect.' };
    await converse(args);
    for await (const _ of streamConverse(args)) { /* consume */ }
    assert.equal(seen.length, 2);
    for (const { policy, content } of seen) {
      assert.match(policy, /KAIZEN AI, the trading discipline coach/);
      assert.doesNotMatch(policy, /fictional rule/);
      assert.match(content, /fictional rule/);
      assert.match(content, /Let us reflect/);
    }
  } finally { Object.assign(llm, original); }
});

test('explicit example of hopelessness reaches immediate crisis response without a provider', async () => {
  const { converse } = require('../services/tradeCoach');
  const out = await converse({ userMessage: "I don’t see the point of living anymore" });
  assert.match(out.reply, /life matters far more/i);
  assert.doesNotMatch(out.reply, /trading side|checklist|backtest/i);
});

test('reconstructed prompt with updated weekly mode precedes separate app instructions', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const prompt = fs.readFileSync(path.join(__dirname, '../prompts/kaizen-coach.md'), 'utf8');
  assert.match(prompt, /Read review_tier\. The app has chosen it/);
  assert.match(prompt, /FOCUS_FOR_NEXT_WEEK:/);
  assert.match(prompt, /The Silver Bullet uses three one-hour windows/);
  assert.match(prompt, /A trader\/users knowledge on a strategy can vary/);
  assert.match(prompt, /loss aversion \(a loss hurts roughly twice as much/);
  const systemPrompt = require('../services/tradeCoach').buildSystemPrompt();
  assert.ok(systemPrompt.startsWith(prompt.trim()));
  assert.match(systemPrompt.slice(prompt.trim().length), /APP DATA HANDLING/);
});
