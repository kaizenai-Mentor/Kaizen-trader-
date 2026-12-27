const test = require('node:test');
const assert = require('node:assert/strict');
const coach = require('../services/aiCoach');
const llm = require('../services/llm');

test('missing provider returns no fabricated session review in either path', async () => {
  const available = llm.available;
  llm.available = () => false;
  try {
    await assert.rejects(() => coach.analyzeSession({ session: {}, user: {} }), /unavailable/);
    const chunks = [];
    await assert.rejects(async () => {
      for await (const chunk of coach.streamAnalysis({ session: {}, user: {} })) chunks.push(chunk);
    }, /unavailable/);
    assert.deepEqual(chunks, []);
  } finally { llm.available = available; }
});
