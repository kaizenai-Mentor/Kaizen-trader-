#!/usr/bin/env node
// Diagnostic: synthetic content only. Uses local environment or .env, never prints keys,
// full provider errors or model responses. Does not access the database or journal.
require('dotenv').config({ quiet: true });
const llm = require('../services/llm');

const providers = [
  { name: 'anthropic', key: 'ANTHROPIC_API_KEY', label: 'Claude' },
  { name: 'gemini', key: 'GEMINI_API_KEY', label: 'Gemini' },
  { name: 'openrouter', key: 'OPENROUTER_API_KEY', label: 'OpenRouter' }
];
const option = process.argv.slice(2);
if (option.length && (option.length !== 2 || option[0] !== '--provider' || !providers.some(p => p.name === option[1]))) {
  console.error('Usage: node scripts/diagnose-ai-providers.js [--provider anthropic|gemini|openrouter]');
  process.exitCode = 2;
} else {
  const selected = option.length ? providers.filter(p => p.name === option[1]) : providers;
  const keys = Object.fromEntries(providers.map(p => [p.key, process.env[p.key]]));
  // The diagnostic intentionally does not trigger owner alert emails.
  delete process.env.AI_ALERT_EMAIL;
  (async () => {
    let failed = false;
    for (const p of selected) {
      if (!keys[p.key]) {
        console.log(p.label + ': not configured in this environment.');
        failed = true;
        continue;
      }
      for (const q of providers) delete process.env[q.key];
      process.env[p.key] = keys[p.key];
      try {
        await llm.callLLM('You are a test service. Return a short response.', 'This is a synthetic connection test. Reply OK.', { maxTokens: 128 });
        console.log(p.label + ': success.');
      } catch (_) {
        // providerFailed already logged a sanitized status/category.
        console.log(p.label + ': failed. Check the status above and provider settings.');
        failed = true;
      }
    }
    if (failed) process.exitCode = 1;
  })().catch(() => {
    console.error('Diagnostic could not complete.');
    process.exitCode = 1;
  });
}
