'use strict';

// Read-only primitives: no signer, sendTransaction, contract writes, or database writes.
const crypto = require('crypto');
const { ethers } = require('ethers');
const events = new ethers.Interface([
  'event ScoreChanged(bytes32 indexed userId,uint8 previousScore,uint8 newScore,string reason,uint256 timestamp)',
  'event MilestoneReached(bytes32 indexed userId,string milestoneType,uint8 score,uint256 timestamp)',
  'event PatternDetected(bytes32 indexed userId,string patternType,string severity,uint256 timestamp)'
]);
const topics = ['ScoreChanged', 'MilestoneReached', 'PatternDetected'].map(name => events.getEvent(name).topicHash);

function hashUserId(id) { return '0x' + crypto.createHash('sha256').update(String(id)).digest('hex'); }
function time(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
function parseArgs(args) {
  const out = { fromBlock: null, toBlock: null, demo: false, help: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help') out.help = true;
    else if (arg === '--demo') out.demo = true;
    else if (arg === '--from-block' || arg === '--to-block') {
      if (++i >= args.length || !/^\d+$/.test(args[i])) throw new Error('Block numbers must be non-negative integers.');
      const n = Number(args[i]);
      if (!Number.isSafeInteger(n)) throw new Error('Block number is too large.');
      const key = arg === '--from-block' ? 'fromBlock' : 'toBlock';
      if (out[key] !== null) throw new Error('Repeated block option.');
      out[key] = n;
    } else throw new Error('Unknown option.');
  }
  if (out.demo && (out.fromBlock !== null || out.toBlock !== null)) throw new Error('Demo does not accept block options.');
  return out;
}

function decode(log) {
  const p = events.parseLog(log);
  if (!p) throw new Error('Unrecognized event in RPC response.');
  const a = p.args;
  const base = { block: Number(log.blockNumber), tx: log.transactionHash, timestamp: time(Number(a.timestamp) * 1000) };
  if (p.name === 'ScoreChanged') {
    const known = ['Compliant session', 'Rule violation', 'Compliant reflected session', 'Verified session sync'];
    return { ...base, type: 'score', previous: Number(a.previousScore), score: Number(a.newScore), reason: known.includes(a.reason) ? a.reason : 'Other reason (not displayed)' };
  }
  if (p.name === 'MilestoneReached') {
    const label = /^(?:1|5|10|25|50|100)_sessions$|^elite_tier_reached$/.test(a.milestoneType) ? a.milestoneType : 'Other milestone (not displayed)';
    return { ...base, type: 'milestone', milestone: label, score: Number(a.score) };
  }
  return { ...base, type: 'pattern', detail: 'Pattern text omitted for privacy' };
}

// An RPC error aborts the entire scan. Never quietly skip ranges or report an
// empty/partial result as a complete search. The user can retry a smaller range.
async function scan({ provider, contract, userId, from, to, chunkSize = 2000, onProgress = () => {} }) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to || !Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error('Invalid block range.');
  const logs = [];
  for (let start = from; start <= to; start += chunkSize) {
    const end = Math.min(to, start + chunkSize - 1);
    const chunk = await provider.getLogs({ address: contract, fromBlock: start, toBlock: end, topics: [topics, hashUserId(userId)] });
    for (const log of chunk) {
      if (log.removed || !Number.isSafeInteger(log.blockNumber) || log.blockNumber < start || log.blockNumber > end || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash || '')) throw new Error('RPC returned an invalid or removed log.');
      if (String(log.address).toLowerCase() !== contract.toLowerCase() || String(log.topics[1]).toLowerCase() !== hashUserId(userId).toLowerCase()) throw new Error('RPC returned a log outside the requested account or contract.');
      logs.push(decode(log));
    }
    onProgress(end, to);
  }
  return logs.sort((a, b) => a.block - b.block);
}

function sessionRows(docs, chainEvents) {
  const scores = chainEvents.filter(e => e.type === 'score' && e.timestamp);
  return docs.map(s => {
    const refs = [time(s.createdAt), time(s.reflection && s.reflection.completedAt)].filter(Boolean);
    const recordedScore = typeof s.sessionScore === 'number' && Number.isFinite(s.sessionScore) ? s.sessionScore : null;
    // This is a review hint, not a match. A journal's createdAt is not
    // necessarily when it was recorded; multiple sessions can share a score.
    const candidates = recordedScore === null ? [] : scores.filter(e => e.score === recordedScore && refs.some(t => Math.abs(Date.parse(e.timestamp) - Date.parse(t)) <= 2 * 60 * 60 * 1000));
    return {
      id: String(s._id), created: time(s.createdAt), reflected: time(s.reflection && s.reflection.completedAt),
      state: ['RECORDED', 'REFLECTED', 'ANALYZED'].includes(s.state) ? s.state : 'legacy/unknown', score: recordedScore,
      possibleScoreEvents: candidates.map(e => e.tx)
    };
  });
}

async function readAccount(db, email) {
  const user = await db.collection('users').findOne({ email }, { projection: { _id: 1, disciplineScore: 1 } });
  if (!user) return null;
  const docs = await db.collection('journals').find({ userId: user._id, state: { $ne: 'PLANNED' } }, { projection: { _id: 1, createdAt: 1, state: 1, sessionScore: 1, 'reflection.completedAt': 1 } }).sort({ createdAt: 1 }).toArray();
  return { user, docs };
}

function makeReport({ docs, chainEvents, from, to, chainId, accountScore }) {
  return {
    notice: 'READ ONLY. Possible score events are hints, NOT confirmed session matches. No event is classified missing or duplicate. Do not resend based on this report.',
    coverage: { chainId, fromBlock: from, toBlock: to, fromGenesis: from === 0, statement: from === 0 ? 'Requested scan from genesis through the stated block; current chain state may change.' : 'Partial history only. Absence in this range does not mean an event is missing.' },
    accountScore: typeof accountScore === 'number' ? accountScore : null,
    sessions: sessionRows(docs, chainEvents), events: chainEvents,
    explanation: 'Score events lack journal-session IDs and can be created for both record and reflection. Exact associations and completeness cannot be inferred from counts, scores, dates, or this report.'
  };
}
module.exports = { events, hashUserId, parseArgs, decode, scan, sessionRows, readAccount, makeReport };
