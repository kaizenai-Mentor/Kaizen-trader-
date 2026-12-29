'use strict';
const crypto = require('crypto');
const guidanceService = require('./goalGuidance');
const VERSION = 'goal-guidance-v1';
const FALLBACK_RETRY_MS = 15 * 60 * 1000;

function fingerprint(ctx) {
  // Only a digest is stored here; the bounded input is already sent to the
  // configured provider by goalGuidance.guide when a fresh response is needed.
  return crypto.createHash('sha256').update(VERSION + '\n' + JSON.stringify(guidanceService.goalContext(ctx))).digest('hex');
}
function usable(cache, key, now) {
  if (!cache || cache.key !== key || !cache.result || cache.result.safety) return false;
  const result = cache.result;
  if (!Array.isArray(result.steps) || result.steps.length < 3 || result.steps.length > 5 ||
      !result.steps.every(s => s && typeof s.title === 'string' && typeof s.detail === 'string') ||
      typeof result.notice !== 'string' || typeof result.nextStep !== 'string') return false;
  const generated = new Date(cache.generatedAt).getTime();
  return !result.limited || (Number.isFinite(generated) && now - generated < FALLBACK_RETRY_MS && now >= generated);
}
async function getOrCreate({ Goal, goal, userId, ctx, now = Date.now() }) {
  const input = { goal, ...ctx };
  const safety = guidanceService.safetyResponse(input);
  if (safety) return safety;
  const key = fingerprint(input);
  const previous = goal.guidanceCache;
  if (usable(previous, key, now)) return previous.result;
  const result = await guidanceService.guide(input);
  if (result.safety) return result;
  const guard = previous && previous.key ? previous.key : { $exists: false };
  const filter = { _id: goal._id, userId, 'guidanceCache.key': guard };
  if (previous && previous.key) filter['guidanceCache.generatedAt'] = previous.generatedAt || { $exists: false };
  if (goal.updatedAt) filter.updatedAt = goal.updatedAt;
  const cache = { key, result, generatedAt: new Date(now) };
  try {
    const updated = await Goal.findOneAndUpdate(
      filter,
      { $set: { guidanceCache: cache } }, { returnDocument: 'after' }
    ).lean();
    if (updated && usable(updated.guidanceCache, key, now)) return updated.guidanceCache.result;
    // If concurrent requests generated the same context, show the stored winner.
    const winner = await Goal.findOne({ _id: goal._id, userId }).lean();
    return winner && usable(winner.guidanceCache, key, now) ? winner.guidanceCache.result : result;
  } catch (err) {
    console.error('goal guidance cache could not be saved:', err.message);
    return result;
  }
}
module.exports = { fingerprint, usable, getOrCreate, FALLBACK_RETRY_MS };
