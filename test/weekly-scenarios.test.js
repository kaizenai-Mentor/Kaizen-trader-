'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWeeklyData, buildWeeklyLetterPrompt, splitWeeklyNote } = require('../services/aiCoach');
const fixtures = require('./fixtures/kaizen-coach-scenarios.json');
const sessions = n => Array.from({ length: n }, () => ({ state: 'RECORDED', sessionType: 'LIVE' }));
const prompt = buildWeeklyLetterPrompt();
// These are deterministic input/prompt contracts, not behavioral evaluation
// of a live AI model. Scenarios 39–47 still require real-model evaluation.
test('39: no-session tier carries previous focus and asks for one easy action', () => {
  const d = buildWeeklyData({ weekSessions: [], lastWeekSessions: sessions(2), lastFocus: { text: 'Follow my plan', set_on: '2026-10-01' } });
  assert.equal(d.review_tier, 'none'); assert.equal(d.last_focus.text, 'Follow my plan');
  assert.match(prompt, /Encourage them to log a session when ready/); assert.match(prompt, /No scores and no claims about patterns this week/);
  assert.match(prompt, /absence of entries does not mean no trading occurred/);
  assert.match(prompt, /not proof that it was followed or still needs work/);
});
test('40: no previous information stays unknown rather than invented', () => {
  const d = buildWeeklyData({ weekSessions: [] });
  assert.equal(d.review_tier, 'none'); assert.equal(d.last_focus, null); assert.equal(d.last_note, null); assert.equal(d.last_week_summary, null);
  assert.match(prompt, /warm welcome nudge and do not invent history/);
});
test('41: one session retains prior context without score data', () => {
  const d = buildWeeklyData({ weekSessions: sessions(1), lastWeekSessions: sessions(2), lastNote: 'Earlier context.' });
  assert.equal(d.review_tier, 'one'); assert.equal(d.last_week_summary.sessions, 2); assert.equal(d.last_note, 'Earlier context.');
  assert.ok(!('scores_this_week' in d)); assert.match(prompt, /One entry is not a trend/);
});
test('42: two sessions request tentative wording, not stage progress', () => {
  const d = buildWeeklyData({ weekSessions: sessions(2) });
  assert.equal(d.review_tier, 'two'); assert.ok(!('stage' in d));
  assert.match(prompt, /early signs.*so far.*worth watching/); assert.match(prompt, /No firm pattern claims, no stage progress/);
});
test('43: full tier accepts explicitly measured focus evidence and parses both final lines', () => {
  const d = buildWeeklyData({ weekSessions: sessions(3), lastFocus: { text: 'Review plan' }, lastFocusEvidence: { times_tested: 2, times_followed: 2 } });
  assert.equal(d.review_tier, 'full'); assert.equal(d.last_focus_evidence.times_followed, 2);
  assert.match(prompt, /If they followed it: say so specifically and celebrate it/);
  assert.equal(splitWeeklyNote('Review.\nFOCUS_FOR_NEXT_WEEK: Review the plan.\nNOTE_FOR_NEXT_WEEK: Focus on the plan.').valid, true);
});
test('44: explicit unsuccessful focus evidence calls for a no-shame response', () => {
  const d = buildWeeklyData({ weekSessions: sessions(3), lastFocus: { text: 'Review plan' }, lastFocusEvidence: { times_tested: 2, times_followed: 0 } });
  assert.equal(d.last_focus_evidence.times_followed, 0); assert.match(prompt, /If they did not: no shame/);
  assert.ok(!buildWeeklyData({ weekSessions: sessions(3), lastFocus: { text: 'Review plan' }, lastFocusEvidence: { times_tested: 1, times_followed: 2 } }).last_focus_evidence);
});
test('45: explicit stress flag passes only the flag and calls for care', () => {
  const d = buildWeeklyData({ weekSessions: sessions(3), heavyStressFlag: true });
  assert.equal(d.heavy_stress_flag, true); assert.match(prompt, /Never mention private details\. Only say that it was a heavy week/);
  assert.ok(!('heavy_stress_flag' in buildWeeklyData({ weekSessions: sessions(3) })));
});
test('46: outcome goal is supplied as a goal and prompt asks for a process focus', () => {
  const d = buildWeeklyData({ weekSessions: sessions(3), goals: [{ title: 'make 5%', status: 'ACTIVE' }] });
  assert.equal(d.goals.goals[0].title, 'make 5%');
  assert.match(prompt, /Never make the focus a profit target or an outcome/); assert.match(prompt, /turn it into a suitable process action/);
});
test('47: absent sections remain unavailable and prompt requires skipping them', () => {
  const d = buildWeeklyData({ weekSessions: sessions(3) });
  for (const key of ['trades_this_week', 'last_focus_evidence', 'key_moments_gap', 'repeat_mistakes', 'stage', 'pnl_context']) assert.ok(!(key in d));
  assert.match(prompt, /skip any section that has no data/);
  assert.deepEqual(fixtures.slice(38, 47).map(f => f.id), [39,40,41,42,43,44,45,46,47]);
});
