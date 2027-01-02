'use strict';
// A model suggestion is untrusted. Only an explicit confirmation of an exact,
// server-stored proposal can alter a versioned TradingSystem.
const { randomBytes } = require('crypto');
const MARKER = 'KAIZEN_SYSTEM_PROPOSAL:';
const LABELS = Object.freeze({
  entryRules: 'Entry rules', exitRules: 'Exit / target rules',
  positionRules: 'Position management', tradingHours: 'Trading hours',
  marketConditions: 'Markets and conditions'
});
function splitProposal(raw, system) {
  const text = String(raw || '');
  const i = text.indexOf(MARKER);
  if (i < 0) return { reply: text, proposal: null };
  const reply = text.slice(0, i).trim();
  const tail = text.slice(i + MARKER.length).trim();
  let parsed;
  try { parsed = JSON.parse(tail); } catch (_) { return { reply, proposal: null }; }
  if (!parsed || typeof parsed !== 'object' || !Object.hasOwn(LABELS, parsed.field) || typeof parsed.value !== 'string') return { reply, proposal: null };
  const value = parsed.value.trim();
  if (!reply || !value || value.length > 2000 || !system || !Number.isSafeInteger(Number(system.version)) || Number(system.version) < 1) return { reply, proposal: null };
  const before = String(system[parsed.field] || '');
  if (before === value) return { reply, proposal: null };
  return { reply, proposal: { id: randomBytes(16).toString('hex'), field: parsed.field, label: LABELS[parsed.field], before, value, version: Number(system.version), createdAt: new Date() } };
}

function snapshotAfter(system, proposal) {
  return {
    name: system.name, marketConditions: system.marketConditions, setups: system.setups,
    entryRules: system.entryRules, exitRules: system.exitRules, riskRules: system.riskRules,
    positionRules: system.positionRules, tradingHours: system.tradingHours,
    noTradeConditions: system.noTradeConditions, psychologicalRules: system.psychologicalRules,
    [proposal.field]: proposal.value
  };
}

async function confirmProposal({ Thread, TradingSystem, userId, threadId, proposalId }) {
  if (!/^[a-f0-9]{32}$/.test(String(proposalId || ''))) return { status: 400, error: 'Invalid proposal.' };
  // Atomically claim once. A duplicate request cannot apply a second version.
  const thread = await Thread.findOneAndUpdate({ _id: threadId, userId, 'pendingSystemChange.id': proposalId, 'pendingSystemChange.status': 'pending' },
    { $set: { 'pendingSystemChange.status': 'processing' } }, { returnDocument: 'after' });
  if (!thread) return { status: 409, error: 'That proposal is no longer available.' };
  const p = thread.pendingSystemChange;
  let error = 'Your Trading System changed since this proposal. Please review it again before saving.';
  try {
    if (!Object.hasOwn(LABELS, p.field) || typeof p.value !== 'string' || !p.value.trim() || p.value.length > 2000) throw new Error('invalid proposal');
    const system = await TradingSystem.findOne({ userId }).lean();
    if (system && system.version === p.version && String(system[p.field] || '') === p.before) {
      const updated = await TradingSystem.findOneAndUpdate(
        { _id: system._id, userId, version: p.version, [p.field]: system[p.field] },
        { $set: { [p.field]: p.value }, $inc: { version: 1 }, $push: { history: { version: p.version + 1, changeNote: 'Trader confirmed a KAIZEN AI suggestion.', snapshot: snapshotAfter(system, p) } } },
        { returnDocument: 'after', runValidators: true }
      );
      if (updated) {
        await Thread.updateOne({ _id: threadId, userId, 'pendingSystemChange.id': proposalId }, { $set: { 'pendingSystemChange.status': 'applied' } });
        return { status: 200, version: updated.version };
      }
    }
  } catch (_) { error = 'Could not save the proposal. Check your Trading System before trying again.'; }
  await Thread.updateOne({ _id: threadId, userId, 'pendingSystemChange.id': proposalId }, { $set: { 'pendingSystemChange.status': 'unavailable' } });
  return { status: 409, error };
}
module.exports = { MARKER, LABELS, splitProposal, snapshotAfter, confirmProposal };
