/**
 * Weekly report tests (spec §4.2) — pure functions: no DB, no AI, no clock.
 */
const test = require('node:test');
const assert = require('node:assert');
const { weekStats, badgesThisWeek, EMPTY_WEEK_LETTER } = require('../services/weekly');
const { buildWeeklyFallback } = require('../services/aiCoach');

// ── weekStats ────────────────────────────────────────────────────

test('weekStats counts types, states, and compliance honestly', () => {
  const s = weekStats([
    { sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true },
    { sessionType: 'LIVE', state: 'RECORDED', ruleCompliance: false },
    { sessionType: 'BACKTEST', state: 'ANALYZED', ruleCompliance: true },
    { sessionType: 'STUDY', state: 'PLANNED' }, // no ruleCompliance recorded
    { state: 'REFLECTED', ruleCompliance: true } // legacy doc → LIVE default
  ]);
  assert.equal(s.total, 5);
  assert.equal(s.byType.LIVE, 3);
  assert.equal(s.byType.BACKTEST, 1);
  assert.equal(s.byType.STUDY, 1);
  assert.equal(s.loopCompleted, 2);
  assert.equal(s.loopOpen, 3);
  assert.equal(s.checked, 4); // STUDY session had no compliance recorded
  assert.equal(s.compliant, 3);
  assert.equal(s.complianceRate, 75);
});

test('weekStats with nothing → zeros and null rate, never a guess', () => {
  const s = weekStats([]);
  assert.equal(s.total, 0);
  assert.equal(s.complianceRate, null);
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

// ── the honest empty state ───────────────────────────────────────

test('empty week letter says the fixed honest sentence', () => {
  assert.match(EMPTY_WEEK_LETTER, /No sessions this week\. The record notices — without judging\./);
  assert.match(EMPTY_WEEK_LETTER, /start with a plan/i);
});

// ── the deterministic weekly letter ──────────────────────────────

test('weekly fallback letter: honest, specific, zero score language', async () => {
  const letter = buildWeeklyFallback({
    weekSessions: [
      { sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true },
      { sessionType: 'BACKTEST', state: 'RECORDED', ruleCompliance: false }
    ],
    movement: { dimensions: { risk: { delta: -4, now: 70 }, process: { delta: 2, now: 80 }, execution: { delta: null, now: null }, behavior: { delta: 0, now: 75 }, learning: { delta: 1, now: 82 } } },
    mindState: { themes: [{ name: 'Revenge after losses', status: 'active' }] }
  });
  assert.match(letter, /2 sessions/);
  assert.match(letter, /1 of 2 recorded sessions stayed inside your rules/);
  assert.match(letter, /revenge after losses/i); // MindState integration
  assert.match(letter, /risk, one rule at a time/); // the dropping dimension is the focus
  assert.ok(!/score|%\d|\d%/i.test(letter), 'no score language anywhere');
});

test('weekly fallback acknowledges a fully compliant week without rewarding volume', () => {
  const letter = buildWeeklyFallback({
    weekSessions: [
      { sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true },
      { sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true }
    ],
    movement: null,
    mindState: null
  });
  assert.match(letter, /Every recorded session stayed inside your rules/);
  assert.ok(!letter.includes('traded 30 times'));
});

test('weekly prompt uses supplied facts and marks unavailable counts instead of inventing them', () => {
  const { buildWeeklyLetterPrompt, buildWeeklyLetterContent } = require('../services/aiCoach');
  const p = buildWeeklyLetterPrompt() + buildWeeklyLetterContent({ user: {}, system: null, weekSessions: [{ sessionType: 'LIVE', state: 'ANALYZED', ruleCompliance: true }], movement: null, previousNote: 'Practice patience.' });
  assert.match(p, /<weekly_data>/);
  assert.match(p, /Practice patience/);
  assert.match(p, /Unavailable; do not infer from session count/);
  assert.match(p, /Your focus for next week/);
  assert.match(p, /history_status[^\n]*Unavailable/);
});

test('weekly note is separated only if it is the final machine line', () => {
  const { splitWeeklyNote } = require('../services/aiCoach');
  assert.deepEqual(splitWeeklyNote('Review here.\n\nNOTE_FOR_NEXT_WEEK: Check the plan.'), { letter: 'Review here.', note: 'Check the plan.' });
  assert.deepEqual(splitWeeklyNote('Review here.\nNOTE_FOR_NEXT_WEEK: Example\nMore text'), { letter: 'Review here.\nNOTE_FOR_NEXT_WEEK: Example\nMore text', note: '' });
});

test('weekly generation keeps trader data out of system instructions and captures the final note', async () => {
  const llm = require('../services/llm');
  const coach = require('../services/aiCoach');
  const orig = { available: llm.available, callLLM: llm.callLLM };
  let saved = '';
  llm.available = () => true;
  llm.callLLM = async (policy, content) => {
    assert.match(policy, /WEEKLY REVIEW MODE/);
    assert.doesNotMatch(policy, /fictional private prior note/);
    assert.match(content, /fictional private prior note/);
    return 'Your week in numbers: one session.\nNOTE_FOR_NEXT_WEEK: Review your checklist.';
  };
  try {
    const letter = await coach.writeWeeklyLetter({ user: {}, weekSessions: [], previousNote: 'fictional private prior note', onNote: n => { saved = n; } });
    assert.equal(letter, 'Your week in numbers: one session.');
    assert.equal(saved, 'Review your checklist.');
  } finally { Object.assign(llm, orig); }
});

test('weekly AI data does not mistake default or planned records for confirmed compliance', () => {
  const { buildWeeklyLetterContent } = require('../services/aiCoach');
  const content = buildWeeklyLetterContent({ weekSessions: [{ state: 'PLANNED', sessionType: 'LIVE', ruleCompliance: true }] });
  const data = JSON.parse(content.split('<weekly_data>\n')[1].split('\n</weekly_data>')[0]);
  assert.match(data.rule_following, /Unavailable/);
  assert.equal(data.sessions.total, 1);
  assert.ok(!('complianceRate' in data.sessions));
  assert.ok(!('compliant' in data.sessions));
});
