const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const coach = require('../services/tradeCoach');
const weekly = require('../services/aiCoach');

const envKeys = ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL'];

test('full prompt reaches provider intact on chat, stream and weekly while user content is filtered', async t => {
  const old = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body); bodies.push(parsed);
      if (parsed.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"A response."}}]}\n\ndata: [DONE]\n\n');
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: 'A response.' } }] }));
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    for (const k of envKeys) old[k] === undefined ? delete process.env[k] : process.env[k] = old[k];
  });
  delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fictional-test-key';
  process.env.OPENROUTER_BASE_URL = 'http://127.0.0.1:' + server.address().port;
  const args = { user: { username: 'Fear', email: 'test-person@example.invalid' }, system: {}, sessions: [], userMessage: 'Email test-person@example.invalid for context.' };
  await coach.converse(args);
  for await (const _ of coach.streamConverse(args)) { /* consume */ }
  await weekly.writeWeeklyLetter({ user: args.user, system: { entryRules: 'PRIVATE_SYSTEM_SENTINEL' },
    weekSessions: [{ state: 'RECORDED', sessionType: 'LIVE', notes: 'PRIVATE_JOURNAL_SENTINEL', reflection: { learned: 'PRIVATE_REFLECTION_SENTINEL' }, reportedChecks: { followedPlan: 'YES' } }],
    goals: [{ title: 'First payout', progressLog: [{ note: 'PRIVATE_GOAL_LOG_SENTINEL' }] }],
    lastFocus: { text: 'Review my plan.' }, lastNote: 'Keep the focus.' });
  assert.equal(bodies.length, 3);
  const weeklyPayload = JSON.stringify(bodies[2]);
  assert.doesNotMatch(weeklyPayload, /PRIVATE_SYSTEM_SENTINEL|PRIVATE_JOURNAL_SENTINEL|PRIVATE_REFLECTION_SENTINEL|PRIVATE_GOAL_LOG_SENTINEL/);
  assert.match(weeklyPayload, /First payout/);
  assert.match(weeklyPayload, /review_tier/);
  assert.match(weeklyPayload, /Review my plan/);
  const prompt = fs.readFileSync(path.join(__dirname, '../prompts/kaizen-coach.md'), 'utf8').trim();
  for (const body of bodies) {
    assert.ok(body.messages[0].content.startsWith(prompt), 'owner prompt is unchanged in provider system message');
    assert.doesNotMatch(JSON.stringify(body), /test-person@example\.invalid/);
  }
});
