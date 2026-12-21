/**
 * Weekly report tests (spec §4.2) — pure functions: no DB, no AI, no clock.
 */
const test = require('node:test');
const assert = require('node:assert');
const { weekStats, badgesThisWeek } = require('../services/weekly');
const { buildWeeklyFallback } = require('../services/aiCoach');

// ── weekStats ────────────────────────────────────────────────────

test('weekStats counts record types and states without a compliance aggregate', () => {
  const s = weekStats([
    { sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true },
    { sessionType: 'LIVE', state: 'RECORDED', ruleCompliance: false },
    { sessionType: 'BACKTEST', state: 'ANALYZED', ruleCompliance: true },
    { sessionType: 'STUDY', state: 'PLANNED' }, // no ruleCompliance recorded
    { state: 'REFLECTED', ruleCompliance: true } // legacy document has no known type
  ]);
  assert.equal(s.total, 5);
  assert.equal(s.byType.LIVE, 2);
  assert.equal(s.byType.UNKNOWN, 1);
  assert.equal(s.byType.BACKTEST, 1);
  assert.equal(s.byType.STUDY, 1);
  assert.equal(s.loopCompleted, 2);
  assert.equal(s.loopOpen, 3);
  assert.ok(!('checked' in s));
  assert.ok(!('compliant' in s));
  assert.ok(!('complianceRate' in s));
});

test('weekStats with nothing → zero records, never a compliance guess', () => {
  const s = weekStats([]);
  assert.equal(s.total, 0);
  assert.ok(!('complianceRate' in s));
  assert.equal(s.loopOpen, 0);
});

// ── badgesThisWeek ───────────────────────────────────────────────

test('badgesThisWeek keeps only in-window milestones', () => {
  const weekStart = new Date('2026-09-07T00:00:00Z');
  const earned = badgesThisWeek([
    { name: 'Five Sessions', earnedAt: new Date('2026-09-10T12:00:00Z') },
    { name: 'Ten Sessions', earnedAt: new Date('2026-08-30T12:00:00Z') },
    { name: 'No Date' }
  ], weekStart);
  assert.equal(earned.length, 1);
  assert.equal(earned[0].name, 'Five Sessions');
});

test('fallback names goals and prior focus without inferring achievement', () => {
  const letter = buildWeeklyFallback({ weekSessions: [], goals: [{ title: 'Pass my evaluation' }], lastFocus: { text: 'Review my plan.' } });
  assert.match(letter, /No recorded session entries/);
  assert.match(letter, /Pass my evaluation/);
  assert.match(letter, /previous focus was/);
  assert.match(letter, /not enough evidence/);
  assert.doesNotMatch(letter, /habit slipped|market gave nothing/);
});

test('tier thresholds use only recorded states, not planned entries', () => {
  const { reviewTier, recordedSessions } = require('../services/weekly');
  assert.deepEqual([0, 1, 2, 3, 4].map(reviewTier), ['none', 'one', 'two', 'full', 'full']);
  assert.throws(() => reviewTier(-1));
  assert.equal(recordedSessions([{ state: 'PLANNED' }, { state: 'RECORDED' }, { state: 'REFLECTED' }]).length, 2);
});

test('last two lines are parsed together and malformed output is not leaked', () => {
  const { splitWeeklyNote } = require('../services/aiCoach');
  assert.deepEqual(splitWeeklyNote('Review here.\nFOCUS_FOR_NEXT_WEEK: Review the plan.\nNOTE_FOR_NEXT_WEEK: Continue the focus.'),
    { letter: 'Review here.', focus: 'Review the plan.', note: 'Continue the focus.', valid: true });
  for (const bad of ['Review\nNOTE_FOR_NEXT_WEEK: no focus', 'Review\nFOCUS_FOR_NEXT_WEEK: action',
    'FOCUS_FOR_NEXT_WEEK: extra\nReview\nFOCUS_FOR_NEXT_WEEK: action\nNOTE_FOR_NEXT_WEEK: note',
    'Review\nNOTE_FOR_NEXT_WEEK: note\nFOCUS_FOR_NEXT_WEEK: action',
    'Review\nFOCUS_FOR_NEXT_WEEK: action\nNOTE_FOR_NEXT_WEEK: note\nExtra',
    'Review\nFOCUS_FOR_NEXT_WEEK: Make 5% this week.\nNOTE_FOR_NEXT_WEEK: Aim higher.']) {
    assert.deepEqual(splitWeeklyNote(bad), { letter: '', focus: '', note: '', valid: false });
  }
});

test('weekly generation saves focus and note separately and omits both from the displayed letter', async () => {
  const llm = require('../services/llm'), coach = require('../services/aiCoach');
  const orig = { available: llm.available, callLLM: llm.callLLM };
  let focus = '', note = '', source = '';
  try {
    llm.available = () => true;
    llm.callLLM = async (policy, content) => {
      assert.match(policy, /WEEKLY REVIEW MODE/);
      assert.doesNotMatch(policy, /private prior focus/);
      assert.match(content, /private prior focus/);
      return 'Your review.\nFOCUS_FOR_NEXT_WEEK: Review the plan.\nNOTE_FOR_NEXT_WEEK: The plan was the focus.';
    };
    const letter = await coach.writeWeeklyLetter({ user: {}, weekSessions: [], lastFocus: { text: 'private prior focus' }, onFocus: v => { focus = v; }, onNote: v => { note = v; }, onResult: v => { source = v.source; } });
    assert.equal(letter, 'Your review.'); assert.equal(focus, 'Review the plan.');
    assert.equal(note, 'The plan was the focus.'); assert.equal(source, 'ai');
    llm.callLLM = async () => 'Review.\nFOCUS_FOR_NEXT_WEEK: action\nNOTE_FOR_NEXT_WEEK: note\nExtra';
    assert.match(await coach.writeWeeklyLetter({ weekSessions: [], onResult: v => { source = v.source; } }), /Personalised AI analysis is unavailable/);
    assert.equal(source, 'fallback');
  } finally { Object.assign(llm, orig); }
});

test('weekly data excludes private journal and goal-log text, inferred checks and invented counts', () => {
  const { buildWeeklyLetterContent } = require('../services/aiCoach');
  const content = buildWeeklyLetterContent({
    weekSessions: [{ state: 'RECORDED', sessionType: 'LIVE', notes: 'PRIVATE_SESSION_SENTINEL', reflection: { learned: 'PRIVATE_REFLECTION_SENTINEL' }, quickChecks: { followedPlan: 'NO' }, ruleCompliance: true, reportedChecks: { followedPlan: 'YES' } }, { state: 'PLANNED' }],
    goals: [{ title: 'First payout', status: 'ACTIVE', rationale: 'PRIVATE_RATIONALE', progressLog: [{ source: 'SESSION', note: 'PRIVATE_PROGRESS_SENTINEL' }] }],
    lastWeekSessions: [], lastFocus: { text: 'Check my own rules', set_on: '2026-10-01' }, lastNote: 'Review focus.'
  });
  assert.doesNotMatch(content, /PRIVATE_SESSION_SENTINEL|PRIVATE_REFLECTION_SENTINEL|PRIVATE_RATIONALE|PRIVATE_PROGRESS_SENTINEL|quickChecks|ruleCompliance/);
  const data = JSON.parse(content.split('<weekly_data>\n')[1].split('\n</weekly_data>')[0]);
  assert.equal(data.review_tier, 'one'); assert.equal(data.sessions_this_week, 1);
  assert.equal(data.last_week_summary.sessions, 0); assert.equal(data.last_focus.text, 'Check my own rules');
  assert.equal(data.last_note, 'Review focus.'); assert.deepEqual(data.reported_checks.followedPlan, { yes: 1, no: 0 });
  assert.equal(data.session_summaries.length, 1);
  assert.equal(data.session_summaries[0].reported_checks.followedPlan, 'YES');
  for (const key of ['rule_follow_rate','trades_this_week','reflection_streak_days','goals_kept','heavy_stress_flag','last_focus_evidence','stage','scores_this_week']) assert.ok(!(key in data), key);
});

test('score snapshots require actual dated data, never fill missing trend weeks or leak reasons', () => {
  const { buildWeeklyData } = require('../services/aiCoach');
  const start = new Date('2026-10-11T00:00:00Z'), now = new Date('2026-10-16T10:00:00Z');
  const make = (date, n) => ({ computedAt: new Date(date), dimensions: { behavior: { score: n, reasons: ['PRIVATE_SCORE_REASON'] } } });
  const snapshots = [make('2026-09-21',40), make('2026-09-28',45), make('2026-10-05',50), make('2026-10-12',55)];
  const base = { weekStart: start, weekEnd: new Date('2026-10-18'), now, snapshots, weekSessions: [{state:'RECORDED'}, {state:'RECORDED'}] };
  const result = buildWeeklyData(base);
  assert.equal(result.review_tier, 'two'); assert.equal(result.scores_this_week.dimensions.behaviour, 55);
  assert.equal(result.scores_trend_4_weeks.behaviour, 'rising');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SCORE_REASON/);
  assert.ok(!buildWeeklyData({ ...base, snapshots: snapshots.slice(1) }).scores_trend_4_weeks);
  assert.ok(!buildWeeklyData({ ...base, weekSessions: [{state:'RECORDED'}] }).scores_this_week);
});

test('weekly prompt contains the tier, stress, layout and missing-data safeguards', () => {
  const p = require('../services/aiCoach').buildWeeklyLetterPrompt();
  for (const phrase of ['Read review_tier', 'No scores and no claims about patterns this week', 'One session is not a trend', 'early signs', 'If heavy_stress_flag is true', 'skip any section that has no data', 'never include private session text', 'FOCUS_FOR_NEXT_WEEK:', 'NOTE_FOR_NEXT_WEEK:']) assert.ok(p.includes(phrase), phrase);
});

test('failed provider yields a limited summary and never saves a generated focus', async () => {
  const llm = require('../services/llm'), coach = require('../services/aiCoach');
  const orig = { available: llm.available, callLLM: llm.callLLM };
  try {
    llm.available = () => true; llm.callLLM = async () => { throw new Error('offline test'); };
    let source, calls = 0;
    const result = await coach.writeWeeklyLetter({ weekSessions: [], goals: [{ title: 'First payout' }], onResult: v => { source = v.source; }, onFocus: () => calls++ });
    assert.equal(source, 'fallback'); assert.equal(calls, 0);
    assert.match(result, /First payout/); assert.match(result, /Personalised AI analysis is unavailable/);
  } finally { Object.assign(llm, orig); }
});

test('weekly template labels limited output and does not display defaulted compliance or streaks', () => {
  const fs = require('node:fs');
  const ejs = require('ejs');
  const template = fs.readFileSync('views/weekly-summary.ejs', 'utf8');
  const html = ejs.compile(template, { filename: 'views/weekly-summary.ejs' })({
    lang: 'en', t: k => k, user: null, include: () => '',
    dateRange: 'Oct 11 – Oct 17, 2026', letter: 'limited summary', letterSource: 'fallback',
    stats: weekStats([{ sessionType: 'LIVE', state: 'RECORDED', ruleCompliance: true }]),
    move: null, themes: [], earned: [], labels: { type: v => v, badge: v => v }
  });
  assert.match(html, /Limited record-based summary/);
  assert.match(html, /not be calculated from these records/);
  assert.doesNotMatch(html, /inside their rules|k-streakchip/);
  assert.doesNotMatch(html, /\b1 of 1\b/);
});

test('weekly score view dates snapshots and does not claim their movement happened this week', () => {
  const fs = require('node:fs');
  const ejs = require('ejs');
  const dimensions = Object.fromEntries(['process','risk','execution','behavior','learning'].map(k => [k, { now: 60, delta: 2 }]));
  const html = ejs.compile(fs.readFileSync('views/weekly-summary.ejs', 'utf8'), { filename: 'views/weekly-summary.ejs' })({
    lang: 'en', t: k => k, user: null, include: () => '', dateRange: 'Oct 11 – Oct 17, 2026',
    letter: 'Review', letterSource: 'ai', stats: weekStats([]), themes: [], earned: [],
    reviewTier: 'full', move: { overall: { now: 60, delta: 2, same: false }, dimensions, latestAt: '2026-09-25T12:00:00Z', comparedAt: '2026-09-01T12:00:00Z' },
    dimensionLabels: { process: 'Process', risk: 'Risk', execution: 'Execution', behavior: 'Behavior', learning: 'Learning' },
    labels: { type: v => v, badge: v => v }
  });
  assert.match(html, /Sep 25, 2026/);
  assert.match(html, /Sep 1, 2026/);
  assert.match(html, /Not proof of rule-following or goal achievement/);
  assert.doesNotMatch(html, /wk\.thisWeek|wk\.flatWeek/);
});

test('none and one tiers hide score cards even if old score snapshots exist', () => {
  const fs = require('node:fs'), ejs = require('ejs');
  const render = ejs.compile(fs.readFileSync('views/weekly-summary.ejs', 'utf8'), { filename: 'views/weekly-summary.ejs' });
  for (const reviewTier of ['none', 'one']) {
    const html = render({ lang: 'en', t: k => k, user: null, include: () => '', dateRange: 'Oct 11 – Oct 17',
      letter: 'Review', letterSource: 'ai', stats: weekStats([]), themes: [], earned: [], reviewTier,
      move: { overall: { now: 987, same: true }, dimensions: {} }, labels: { type: v => v, badge: v => v } });
    assert.doesNotMatch(html, /987|wk\.scoreMove/);
  }
});
