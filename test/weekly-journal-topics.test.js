'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionTopics, topicCounts } = require('../services/weeklyJournalTopics');
const { buildWeeklyData, buildWeeklyLetterContent, splitWeeklyNote, buildWeeklyLetterPrompt } = require('../services/aiCoach');

test('journal narrative is classified locally as topic mentions, not events or verdicts', () => {
  const entry = { state: 'RECORDED', sessionType: 'LIVE', notes: 'I did not move my stop-loss and I considered an entry. PRIVATE_SENTINEL', reflection: { learned: 'Review the plan.' } };
  const data = buildWeeklyData({ weekSessions: [entry], lastWeekSessions: [entry] });
  const topics = data.session_summaries[0].journal_topics_mentioned;
  assert.ok(topics.includes('risk_or_limits')); assert.ok(topics.includes('entry_or_exit')); assert.ok(topics.includes('plan_or_rules'));
  assert.equal(data.last_week_summary.topics_mentioned_counts.risk_or_limits, 1);
  assert.match(data.session_summary_coverage, /negated, hypothetical or educational/);
  assert.doesNotMatch(buildWeeklyLetterContent({ weekSessions: [entry], lastWeekSessions: [entry] }), /PRIVATE_SENTINEL|I did not move|I considered/);
  assert.deepEqual(sessionTopics({ notes: 'No relevant terms here.' }), []);
  assert.deepEqual(topicCounts([{ notes: 'Risk was discussed; risk again.' }]), { risk_or_limits: 1 });
});

test('review tier and reflection streak are not exposed in generated weekly output', () => {
  const prompt = buildWeeklyLetterPrompt();
  assert.match(prompt, /Tiers are internal: never mention tier names/);
  const good = 'Your review.\nFOCUS_FOR_NEXT_WEEK: Review my plan.\nNOTE_FOR_NEXT_WEEK: The plan is the focus.';
  assert.equal(splitWeeklyNote(good).valid, true);
  assert.equal(splitWeeklyNote('Your Tier 1 account is your goal.\nFOCUS_FOR_NEXT_WEEK: Review my plan.\nNOTE_FOR_NEXT_WEEK: The plan is the focus.').valid, true);
  for (const leaked of ['This review is in the full tier.', 'review_tier: none', 'Your reflection streak is four days.']) {
    assert.equal(splitWeeklyNote(leaked + '\nFOCUS_FOR_NEXT_WEEK: Review my plan.\nNOTE_FOR_NEXT_WEEK: The plan is the focus.').valid, false);
  }
});

test('trader reflection remains available to session coaching without a reflection streak', () => {
  const coach = require('../services/aiCoach');
  const fs = require('node:fs');
  const session = { state: 'REFLECTED', sessionType: 'LIVE', plan: {}, notes: 'My session', reflection: { learned: 'Review my risk rules.', completedAt: new Date('2026-10-16') } };
  const prompt = coach.buildSystemPrompt({ user: {}, system: {}, session });
  assert.match(prompt, /THEIR OWN REFLECTION/);
  assert.match(prompt, /Review my risk rules/);
  const data = buildWeeklyData({ weekSessions: [session] });
  assert.equal(data.session_summaries[0].reflection_recorded, true);
  assert.ok(data.session_summaries[0].journal_topics_mentioned.includes('risk_or_limits'));
  assert.ok(!('reflection_streak_days' in data));
  assert.doesNotMatch(buildWeeklyLetterContent({ weekSessions: [session] }), /Review my risk rules/);
  assert.match(fs.readFileSync('controllers/sessionsController.js', 'utf8'), /async function postReflect/);
});
