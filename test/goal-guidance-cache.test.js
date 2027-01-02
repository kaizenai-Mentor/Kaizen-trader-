'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../services/goalGuidanceCache');
const guide = require('../services/goalGuidance');

const goal = { _id: 'g', title: 'Build confidence', rationale: '', progressLog: [] };
const ctx = { user: {}, system: null, sessions: [] };
const result = tag => ({ steps: [1,2,3].map(n => ({ title: tag + n, detail: 'detail' })), notice: 'note', nextStep: 'next', limited: false });
function model() {
  let stored = null;
  return {
    findOneAndUpdate(query, update) { return { lean: async () => {
      const expected = query['guidanceCache.key'];
      if ((expected && expected.$exists === false && stored) || (typeof expected === 'string' && stored?.key !== expected)) return null;
      if (query['guidanceCache.generatedAt'] && +new Date(query['guidanceCache.generatedAt']) !== +new Date(stored?.generatedAt)) return null;
      stored = update.$set.guidanceCache;
      return { guidanceCache: stored };
    } }; },
    findOne() { return { lean: async () => ({ guidanceCache: stored }) }; },
    current() { return stored; }
  };
}

test('guidance is reused across visits and refreshed when context changes', async () => {
  const original = guide.guide; let calls = 0; guide.guide = async () => result('call' + ++calls);
  const Goal = model();
  try {
    const first = await cache.getOrCreate({ Goal, goal, userId: 'u', ctx, now: 1000 });
    const again = await cache.getOrCreate({ Goal, goal: { ...goal, guidanceCache: Goal.current() }, userId: 'u', ctx, now: 2000 });
    assert.deepEqual(again, first); assert.equal(calls, 1);
    const changed = { ...ctx, sessions: [{ state: 'RECORDED', notes: 'New evidence' }] };
    const refreshed = await cache.getOrCreate({ Goal, goal: { ...goal, guidanceCache: Goal.current() }, userId: 'u', ctx: changed, now: 3000 });
    assert.equal(calls, 2); assert.notDeepEqual(refreshed, first);
  } finally { guide.guide = original; }
});

test('crisis response bypasses cached guidance; limited fallback expires', async () => {
  const now = 1000000;
  const limited = { ...result('fallback'), limited: true };
  const entry = { key: cache.fingerprint({ goal, ...ctx }), result: limited, generatedAt: new Date(now) };
  assert.equal(cache.usable(entry, entry.key, now + cache.FALLBACK_RETRY_MS - 1), true);
  assert.equal(cache.usable(entry, entry.key, now + cache.FALLBACK_RETRY_MS), false);
  const unsafe = { ...ctx, sessions: [{ state: 'RECORDED', notes: 'I want to kill myself' }] };
  const response = await cache.getOrCreate({ Goal: model(), goal: { ...goal, guidanceCache: entry }, userId: 'u', ctx: unsafe, now });
  assert.equal(response.safety, true);
});

test('concurrent visits with the same context display the persisted winner', async () => {
  const original = guide.guide; let count = 0;
  guide.guide = async () => { const value = ++count; await new Promise(resolve => setTimeout(resolve, value === 1 ? 1 : 10)); return result('r' + value); };
  const Goal = model();
  try {
    const [a, b] = await Promise.all([1,2].map(() => cache.getOrCreate({ Goal, goal, userId: 'u', ctx, now: 1000 })));
    assert.deepEqual(a, b); assert.deepEqual(a, Goal.current().result);
  } finally { guide.guide = original; }
});

test('concurrent fallback retries do not overwrite each other', async () => {
  const original = guide.guide; let count = 0;
  const Goal = model();
  guide.guide = async () => ({ ...result('fallback'), limited: true });
  try {
    await cache.getOrCreate({ Goal, goal, userId: 'u', ctx, now: 1000 });
    const saved = { ...goal, guidanceCache: Goal.current() };
    guide.guide = async () => { const value = ++count; await new Promise(resolve => setTimeout(resolve, value === 1 ? 1 : 10)); return result('r' + value); };
    const [a, b] = await Promise.all([1,2].map(() => cache.getOrCreate({ Goal, goal: saved, userId: 'u', ctx, now: 1000000 })));
    assert.deepEqual(a, b); assert.deepEqual(a, Goal.current().result);
  } finally { guide.guide = original; }
});
