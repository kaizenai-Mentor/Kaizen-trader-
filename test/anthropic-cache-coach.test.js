'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const coach = require('../services/tradeCoach');
const weekly = require('../services/aiCoach');

test('Claude caches only stable system prefix and uses weekly model for weekly review', async t => {
  const keys = ['ANTHROPIC_API_KEY','ANTHROPIC_BASE_URL','ANTHROPIC_MODEL','ANTHROPIC_WEEKLY_MODEL','ANTHROPIC_PROMPT_CACHE','GEMINI_API_KEY','OPENROUTER_API_KEY'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const parsed = JSON.parse(body); requests.push(parsed);
      if (parsed.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"type":"content_block_delta","delta":{"text":"OK"}}\n\ndata: {"type":"message_stop"}\n\n'); }
      else res.end(JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); for (const k of keys) saved[k] === undefined ? delete process.env[k] : process.env[k] = saved[k]; });
  delete process.env.GEMINI_API_KEY; delete process.env.OPENROUTER_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'fictional'; process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + server.address().port;
  process.env.ANTHROPIC_MODEL = 'small-test'; process.env.ANTHROPIC_WEEKLY_MODEL = 'large-test'; delete process.env.ANTHROPIC_PROMPT_CACHE;
  const args = { user: { email: 'person@example.invalid' }, sessions: [], userMessage: 'My email is person@example.invalid' };
  await coach.converse(args);
  for await (const _ of coach.streamConverse(args)) { /* consume */ }
  await weekly.writeWeeklyLetter({ user: args.user, weekSessions: [] });
  assert.equal(requests.length, 3);
  assert.deepEqual(requests.map(r => r.model), ['small-test', 'small-test', 'large-test']);
  for (const p of requests) {
    assert.ok(Array.isArray(p.system));
    assert.deepEqual(p.system[0].cache_control, { type: 'ephemeral' });
    assert.equal(p.system[0].text, coach.buildSystemPrompt());
    assert.doesNotMatch(JSON.stringify(p.system[0]), /person@example\.invalid|\[\[KZ_/);
    assert.doesNotMatch(JSON.stringify(p.messages), /person@example\.invalid/);
  }
  process.env.ANTHROPIC_PROMPT_CACHE = '0';
  await coach.converse(args);
  assert.equal(typeof requests[3].system, 'string');
});
