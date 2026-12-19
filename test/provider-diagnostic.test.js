const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');

function run(env, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/diagnose-ai-providers.js', ...args], { env, cwd: process.cwd() });
    let output = '';
    child.stdout.on('data', c => { output += c; });
    child.stderr.on('data', c => { output += c; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
}

test('diagnostic uses only fictional text and never prints credentials or provider errors', async t => {
  let payload = null;
  const server = http.createServer((req, res) => {
    let body = ''; req.setEncoding('utf8'); req.on('data', c => { body += c; });
    req.on('end', () => { payload = JSON.parse(body); res.writeHead(400); res.end('secret-provider-error-content'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = { ...process.env, ANTHROPIC_API_KEY: 'secret-example-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + server.address().port };
  delete env.GEMINI_API_KEY; delete env.OPENROUTER_API_KEY; delete env.AI_ALERT_EMAIL;
  const result = await run(env, ['--provider', 'anthropic']);
  assert.equal(result.code, 1);
  assert.match(result.output, /Claude: failed/); assert.match(result.output, /HTTP 400/);
  assert.doesNotMatch(result.output, /secret-example-key|secret-provider-error-content/);
  assert.match(JSON.stringify(payload.messages), /synthetic connection test/i);
});

test('diagnostic reports success and validates options', async t => {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(JSON.stringify({ content: [{ type: 'text', text: 'private-response-not-printed' }] }))); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = { ...process.env, ANTHROPIC_API_KEY: 'fake', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + server.address().port };
  const result = await run(env, ['--provider', 'anthropic']);
  assert.equal(result.code, 0); assert.match(result.output, /Claude: success/);
  assert.doesNotMatch(result.output, /private-response-not-printed/);
  assert.equal((await run(env, ['--provider', 'bogus'])).code, 2);
});
