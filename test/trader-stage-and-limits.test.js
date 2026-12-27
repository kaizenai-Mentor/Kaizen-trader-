'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTraderContext, buildSystemPrompt } = require('../services/tradeCoach');
const aiCoach = require('../services/aiCoach');
const guide = require('../services/goalGuidance');
const { fromForm } = require('../services/coachProfile');

function data(user, sessions = []) {
  return JSON.parse(buildTraderContext({ user, system: {}, sessions, userMessage: 'How am I doing?' }).split('\n').slice(1).join('\n'));
}

test('stage is an optional trader self-report in chat, session review and goals', () => {
  assert.equal(fromForm({ traderStage: 'consistent' }).traderStage, 'consistent');
  assert.ok(!('traderStage' in fromForm({})));
  assert.throws(() => fromForm({ traderStage: 'invented' }), /stage/);
  assert.ok(!('trader_stage' in data({})));
  assert.ok(!('trader_stage' in data({ traderStage: 'unknown' })));
  const user = { traderStage: 'consistent' };
  assert.equal(data(user).trader_stage.value, 'consistent');
  assert.match(data(user).trader_stage.source, /self-assessment/);
  assert.match(aiCoach.buildSystemPrompt({ user, session: { sessionType: 'LIVE' }, system: {} }), /Trader-selected stage: consistent \(self-assessment/);
  assert.equal(guide.goalContext({ user }).traderStage.value, 'consistent');
  assert.ok(!('traderStage' in guide.goalContext({ user: {} })));
  assert.ok(!('stage' in aiCoach.buildWeeklyData({ weekSessions: [] })));
});

test('journal and conversation provide provisional evidence without invented totals', () => {
  const notes = 'I took three losses today and my maximum is three losses.';
  const ctx = data({ limits: { maxLossesPerDay: 3 } }, [{ state: 'RECORDED', sessionType: 'LIVE', createdAt: new Date('2026-10-15T22:00:00Z'), notes }]);
  assert.match(ctx.recent_sessions, /three losses today/);
  assert.match(ctx.recent_sessions, /journal created 2026-10-15 UTC, not necessarily the trade date/);
  assert.match(ctx.limits_status, /self-reported evidence/);
  assert.match(ctx.limits_status, /not a complete live trade ledger/);
  assert.doesNotMatch(JSON.stringify(ctx), /"trades_taken_today"|"losses_today"/);
  const prompt = buildSystemPrompt();
  assert.match(prompt, /when their stated trades or losses meet their stated rule/);
  assert.match(prompt, /their own rule calls for stopping/);
  assert.match(prompt, /below a limit.*self-report/);
  assert.match(prompt, /Do not equate journal sessions with trade counts/);
  assert.doesNotMatch(prompt, /do not state that the trader is within limits/);
});
