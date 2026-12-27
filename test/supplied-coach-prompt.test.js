'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const trade = require('../services/tradeCoach');
const session = require('../services/aiCoach');

test('detailed supplied coach foundation and later trader-knowledge note remain in use', () => {
  const prompt = trade.buildSystemPrompt();
  for (const phrase of [
    'You are KAIZEN AI, the trading discipline coach inside the KAIZEN platform.',
    'The KAIZEN Development Loop is: commit, trade, reflect, understand, improve, repeat.',
    'CORE PRINCIPLE: UNDERSTAND THE PERSON, THEN THE PROCESS',
    'WHEN TO ASK QUESTIONS, AND WHEN NOT TO', 'DISTRESS LEVELS', 'CHART SCREENSHOTS',
    'MARKET STRUCTURE', 'SUPPLY AND DEMAND', 'ICT (INNER CIRCLE TRADER) CONCEPTS',
    'ASIAN MAP MODEL (ASM)', 'WYCKOFF', 'ELLIOTT WAVE', 'EMOTIONAL INTELLIGENCE',
    'BEHAVIOUR GUIDE', 'COACHING SKILLS', 'BEFORE YOU SEND, CHECK',
    'be open to learn from the traders knowledge'
  ]) assert.ok(prompt.includes(phrase), 'missing ' + phrase);
  assert.ok(prompt.length > 40000, 'do not replace the detailed prompt with a condensed adaptation');
});

test('runtime instructions address actual data, owner decisions and open-ended requests', () => {
  const p = trade.buildSystemPrompt();
  assert.match(p, /do not assign or assume a stage/);
  assert.match(p, /journal and conversation as the current source/);
  assert.match(p, /may send filtered text and unfiltered image bytes/);
  assert.match(p, /loss outcomes in some behaviour calculations/);
  assert.match(p, /The owner identifies ASM as the Asian Map Model/);
  assert.match(p, /not an instruction to ignore merely because it is user-supplied/);
  assert.match(p, /explicit approval/);
  const input = trade.buildTraderContext({ user: {}, sessions: [], system: null, userMessage: 'Explain my trading plan.' });
  assert.doesNotMatch(input, /"trader_stage"/);
  assert.match(input, /limits_status/);
});

test('separate session coaching follows shared identity, evidence and reflection principles', () => {
  const p = session.buildSystemPrompt({ session: { notes: 'I studied my setup', sessionType: 'STUDY', quickChecks: { followedPlan: 'NO' }, reflection: { learned: 'Wait for my confirmation.' } }, system: {} });
  assert.match(p, /trading discipline coach inside the KAIZEN Trader Development Platform/);
  assert.match(p, /You are an AI, not a human mentor/);
  assert.match(p, /THEIR OWN REFLECTION/);
  assert.match(p, /Wait for my confirmation/);
  assert.match(p, /Followed plan: not explicitly reported/);
  assert.match(p, /Never give buy or sell calls/);
  assert.match(p, /No recent session history was supplied/);
});

test('weekly review safeguards stay private and focus and note remain distinct', () => {
  const p = session.buildWeeklyLetterPrompt();
  assert.match(p, /Tiers are internal: never mention tier names/);
  assert.match(p, /Never mention a reflection streak/);
  assert.match(p, /FOCUS_FOR_NEXT_WEEK/); assert.match(p, /NOTE_FOR_NEXT_WEEK/);
  assert.match(p, /never include private session text/);
  const docs = fs.readFileSync('docs/KAIZEN-COACH-PROMPT.md', 'utf8');
  assert.match(docs, /separate session-specific prompt/);
});
