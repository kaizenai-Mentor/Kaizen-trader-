'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const fs = require('fs');
const service = require('../services/goalGuidance');
const llm = require('../services/llm');

const ctx = { goal: { title: 'Pass my prop firm evaluation', rationale: 'Become funded' }, user: { country: 'NG' }, system: { name: 'My system', entryRules: 'Wait for my setup', riskRules: { perTrade: 1 }, version: 12 }, sessions: [
  { state: 'PLANNED', notes: 'not recorded' },
  { state: 'RECORDED', sessionType: 'LIVE', asset: 'XAUUSD', notes: 'I waited and did not enter.', reportedChecks: { followedPlan: 'YES' } }
] };
test('goal context is bounded and separates record time, reported checks and missing facts', () => {
  const c = service.goalContext(ctx);
  assert.equal(c.goal.title, ctx.goal.title);
  assert.equal(c.recentSessions.length, 1);
  assert.equal(c.recentSessions[0].reportedChecks.followedPlan, 'YES');
  assert.match(c.coverage, /not necessarily trade times/);
  assert.equal(c.system.entryRules, 'Wait for my setup');
  assert.ok(!JSON.stringify(c).includes('"version"'));
  assert.equal(service.goalContext({ sessions: Array.from({ length: 15 }, (_, i) => ({ state: 'RECORDED', notes: String(i) })) }).recentSessions.length, 10);
});
test('fallback is honest and uses the actual goal without claiming achievement', () => {
  const f = service.fallback(ctx);
  assert.equal(f.limited, true);
  assert.equal(f.steps.length, 4);
  assert.match(f.steps[0].title, /account terms/i);
  assert.match(f.notice, /I waited and did not enter/);
  assert.match(service.fallback({ goal: { title: 'Become more confident' } }).steps[0].title, /confidence/i);
  assert.match(service.fallback({}).notice, /not enough/);
});
test('guidance parser rejects malformed model output', () => {
  const good = { steps: [1, 2, 3].map(() => ({ title: 'Practice', detail: 'Use your plan.' })), notice: 'Not enough evidence yet.', nextStep: 'Review your plan.' };
  assert.equal(service.parseGuide(JSON.stringify(good)).steps.length, 3);
  assert.equal(service.parseGuide('unstructured'), null);
  assert.equal(service.parseGuide(JSON.stringify({ ...good, steps: [{}] })), null);
  assert.equal(service.parseGuide(JSON.stringify({ ...good, steps: [null, null, null] })), null);
});
test('crisis detection takes precedence over model or fallback', async () => {
  const x = { ...ctx, goal: { title: 'I want to kill myself' } };
  const result = await service.guide(x);
  assert.equal(result.safety, true);
  assert.equal(result.steps.length, 0);
  assert.match(result.notice, /112/);
});
test('model request uses trusted policy, data context and falls back on errors', async () => {
  const available = llm.available, callLLM = llm.callLLM;
  try {
    llm.available = () => true;
    llm.callLLM = async (system, content, options) => {
      assert.match(system, /not a complete broker ledger/);
      assert.match(content[0].text, /I waited and did not enter/);
      assert.equal(options.trustedSystem, true);
      return JSON.stringify({ steps: [1, 2, 3].map(() => ({ title: 'Practice', detail: 'Use your plan.' })), notice: 'You described waiting.', nextStep: 'Review your plan.' });
    };
    assert.equal((await service.guide(ctx)).limited, false);
    llm.callLLM = async () => { throw Error('provider down'); };
    assert.equal((await service.guide(ctx)).limited, true);
  } finally { llm.available = available; llm.callLLM = callLLM; }
});
test('goal template escapes user and model text and preserves prior manual notes', () => {
  const template = fs.readFileSync('views/goal-detail.ejs', 'utf8');
  const render = ejs.compile(template, { filename: 'views/goal-detail.ejs' });
  const output = render({ lang: 'en', t: () => 'Goals', user: null, goal: { _id: '123', title: '<script>alert(1)</script>', status: 'ACTIVE', progressLog: [{ note: 'old note', source: 'MANUAL' }] }, guidance: { steps: [{ title: '<img onerror=alert(1)>', detail: 'detail' }], notice: 'notice', nextStep: 'next' }, statuses: ['ACTIVE'], include: () => '' });
  assert.match(output, /&lt;script&gt;/);
  assert.match(output, /&lt;img/);
  assert.match(output, /old note/);
  assert.doesNotMatch(output, /\/feedback/);
});

test('fallback steps provide substantive, stage-aware actions for payout and confidence', () => {
  const payout = service.fallback({ goal: { title: 'Receive my first payout' } });
  assert.match(payout.steps[0].detail, /eligibility/);
  assert.doesNotMatch(payout.steps[0].detail, /must pass the evaluation/);
  for (const step of payout.steps) assert.ok(step.detail.length > 120);
  const confidence = service.fallback({ goal: { title: 'Build trading confidence' } });
  assert.match(confidence.steps[1].detail, /journal|session/i);
  assert.match(service.GUIDE_POLICY, /two to four concrete sentences/);
  assert.match(service.GUIDE_POLICY, /what is unknown/);
  assert.match(service.GUIDE_POLICY, /three to five/);
});

test('guidance accepts longer details and flexible step count', () => {
  const details = 'A detailed action grounded in what was actually supplied. '.repeat(8);
  const steps = Array.from({ length: 4 }, (_, i) => ({ title: `Step ${i + 1}`, detail: details }));
  const parsed = service.parseGuide(JSON.stringify({ steps, notice: 'A stated observation.', nextStep: 'A concrete action.' }));
  assert.equal(parsed.steps.length, 4);
  assert.equal(parsed.steps[0].detail.replace(/\s+/g, ' ').trim(), details.replace(/\s+/g, ' ').trim());
  assert.ok(parsed.steps[0].detail.length > 300);
});
