/**
 * KAIZEN AI controller — the ONE reflection conversation (owner
 * directive 20 Oct 2026): trades, emotions and the patterns connecting
 * both live in the same room. Surfaces both thread kinds ('trading' and
 * legacy 'psychology'), keeps the old Psychology threads readable, and
 * captures emotional patterns on every exchange via psychCoach into the
 * MindState — so the coach's next reply connects them to the record.
 */
const PsychThread = require('../models/PsychThread');
const systemProposal = require('../services/systemChangeProposal');

async function loadContext(userId) {
  const User = require('../models/User');
  const Journal = require('../models/Journal');
  const TradingSystem = require('../models/TradingSystem');
  const MindState = require('../models/MindState');
  const Goal = require('../models/Goal');
  const Memory = require('../models/Memory');
  const ScoreSnapshot = require('../models/ScoreSnapshot');
  const config = require('../config/coachPolicy');
  const user = await User.findById(userId);
  if (!user) return null;
  const now = new Date();
  const since = new Date(now.getTime() - config.patternWindowDays * 86400000);
  const scoreSince = new Date(now.getTime() - config.scoreHistoryDays * 86400000);
  const [sessions, system, mindState, goals, memories, historyCount, recentViolations, snapshots] = await Promise.all([
    Journal.find({ userId, state: { $ne: 'PLANNED' } }).sort({ createdAt: -1 }).limit(25).lean(),
    TradingSystem.ensureForUser(user),
    MindState.ensureForUser(userId),
    Goal.find({ userId, status: 'ACTIVE' }).lean().catch(() => null),
    Memory.find({ userId }).sort({ createdAt: -1 }).limit(15).lean().catch(() => null),
    Journal.countDocuments({ userId, state: { $ne: 'PLANNED' } }).catch(() => null),
    Journal.find({ userId, createdAt: { $gte: since }, state: { $ne: 'PLANNED' } }, { createdAt: 1, state: 1, violations: 1 }).sort({ createdAt: -1 }).limit(500).lean().catch(() => null),
    ScoreSnapshot.find({ userId, computedAt: { $gte: scoreSince } }, { computedAt: 1, overall: 1, dimensions: 1 }).sort({ computedAt: -1 }).limit(200).lean().catch(() => null)
  ]);
  const performanceStats = await require('../services/performanceStats').loadJournalPerformance(userId, { now });
  return { user, sessions, system, mindState, goals, memories, historyCount, recentViolations, snapshots, performanceStats, now };
}

// Context-aware openers from the trader's real situation.
function openersFor(sessions, system) {
  const list = [];
  const last = sessions && sessions[0];
  if (last && last.quickChecks &&
      Object.values(last.quickChecks).includes('NO')) {
    list.push('Want to review today\'s entry against your rules?');
  }
  if (system && system.setups && system.setups.length) {
    list.push(`Quiz me on my rules`);
  } else {
    list.push('Help me write my first entry rule');
  }
  list.push('Review a setup I\'m watching');
  return list.slice(0, 3);
}

// ── GET /kaizen-ai — thread list (+ legacy analysis, if redirected here) ──
async function getIndex(req, res) {
  try {
    const userId = req.session.user.id;
    // One inbox: trading threads AND legacy psychology threads.
    const threads = await PsychThread.find({ userId, kind: { $in: ['trading', 'psychology'] } })
      .sort({ lastMessageAt: -1 }).limit(30).lean();
    const ctx = await loadContext(userId);
    res.render('kaizen-ai', {
      user: req.session.user,
      mode: 'index',
      threads,
      openers: ctx ? openersFor(ctx.sessions, ctx.system) : [],
      themes: (ctx && ctx.mindState && ctx.mindState.themes) || [],
      aiResponse: req.session.aiResponse || null,
      title: 'KAIZEN AI'
    });
    if (req.session.aiResponse) {
      delete req.session.aiResponse;
      req.session.save(() => {});
    }
  } catch (err) {
    console.error('KAIZEN AI index error:', err.message);
    res.render('kaizen-ai', {
      user: req.session.user, mode: 'index', threads: [],
      openers: [], themes: [], aiResponse: null, title: 'KAIZEN AI'
    });
  }
}

// ── GET /kaizen-ai/t/:id — one conversation ──
async function getThread(req, res) {
  try {
    const thread = await PsychThread.findOne({
      _id: req.params.id, userId: req.session.user.id,
      kind: { $in: ['trading', 'psychology'] }
    }).lean();
    if (!thread) return res.redirect('/kaizen-ai');
    const ctx = await loadContext(req.session.user.id);
    // Old threads may hold asterisked replies — clean on the way out.
    const cleanText = require('../services/cleanText');
    if (thread.messages) {
      thread.messages = thread.messages.map(m =>
        m && m.role === 'kaizen' ? Object.assign({}, m, { text: cleanText(m.text) }) : m);
    }
    res.render('kaizen-ai', {
      user: req.session.user,
      mode: 'thread',
      thread,
      openers: thread.messages && thread.messages.length ? [] : ['Review a setup I\'m watching', 'Quiz me on my rules'],
      themes: (ctx && ctx.mindState && ctx.mindState.themes) || [],
      aiResponse: null,
      title: thread.title
    });
  } catch (err) {
    console.error('KAIZEN AI thread error:', err.message);
    res.redirect('/kaizen-ai');
  }
}

// ── POST /kaizen-ai/ask — one exchange (message + optional chart image) ──
async function postAsk(req, res) {
  try {
    const userId = req.session.user.id;
    const message = String(req.body.message || '').trim().slice(0, 4000);
    const imageDataUrl = String(req.body.image || '').slice(0, 3_000_000) || null; // ~2MB base64 cap
    const mode = req.body.mode === 'quiz' ? 'quiz' : null;

    if (!message && !imageDataUrl) {
      return res.status(400).json({ error: 'Say something or attach a chart.' });
    }

    let thread = null;
    if (req.body.threadId) {
      thread = await PsychThread.findOne({ _id: req.body.threadId, userId, kind: { $in: ['trading', 'psychology'] } });
      if (!thread) return res.status(404).json({ error: 'Conversation not found.' });
    } else {
      const title = mode === 'quiz'
        ? 'Rules quiz'
        : (message.split(/\s+/).slice(0, 7).join(' ').slice(0, 60) || 'Chart review');
      thread = await PsychThread.create({
        userId, kind: 'trading', title, messages: [], messageCount: 0
      });
    }

    // A new message replaces any undecided draft; it never approves a change.
    if (thread.pendingSystemChange && thread.pendingSystemChange.status === 'pending') thread.pendingSystemChange.status = 'dismissed';
    thread.messages.push({
      role: 'user', text: message || '(chart attached)',
      hasImage: !!imageDataUrl, createdAt: new Date()
    });

    // Save the trader's message before context loading or provider requests,
    // so an outage does not silently discard it.
    thread.messageCount = thread.messages.length;
    thread.lastMessageAt = new Date();
    await thread.save();

    const ctx = await loadContext(userId);
    if (!ctx) return res.status(401).json({ error: 'Not logged in.' });

    const tradeCoach = require('../services/tradeCoach');
    const cleanText = require('../services/cleanText');

    // Pattern capture (five layers): every exchange is scanned for the
    // emotional/behavioral layer and written to the MindState, so the
    // coach's next reply — and the Improve recommendations — see it.
    const capturePatterns = async () => {
      try {
        const psychCoach = require('../services/psychCoach');
        const psychState = psychCoach.deterministicState(message);
        if (psychState && Array.isArray(psychState.themes) && psychState.themes.length && ctx.mindState) {
          psychCoach.applyPsychState(ctx.mindState, psychState);
          await ctx.mindState.save();
        }
      } catch (capErr) {
        console.error('Pattern capture error:', capErr.message);
      }
    };

    // ── Streaming path (SSE): the reply arrives as it is written ──
    if (String(req.body.stream) === '1') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no'
      });
      if (res.flushHeaders) res.flushHeaders();
      const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
      send({ type: 'meta', threadId: String(thread._id), title: thread.title, newThread: !req.body.threadId });

      let full = '';
      let emitted = false;
      let holdback = require('../services/llm').createTailHoldback(systemProposal.MARKER);
      const persist = async (visible) => {
        thread.messages.push({ role: 'kaizen', text: visible, createdAt: new Date() });
        thread.messageCount = thread.messages.length;
        thread.lastMessageAt = new Date();
        await thread.save();
        try {
          const Memory = require('../models/Memory');
          await Memory.create({
            userId, type: 'trading',
            sessionData: (message || '(chart attached)').substring(0, 300),
            response: visible, asset: 'KAIZEN AI', sessionScore: 0
          });
        } catch (memErr) {
          console.error('KAIZEN AI archive error:', memErr.message);
        }
      };
      try {
        for await (const chunk of tradeCoach.streamConverse({
          user: ctx.user, system: ctx.system, sessions: ctx.sessions,
          mindState: ctx.mindState, goals: ctx.goals, memories: ctx.memories,
          coachingData: { historyCount: ctx.historyCount, recentViolations: ctx.recentViolations, snapshots: ctx.snapshots, performanceStats: ctx.performanceStats, now: ctx.now },
          threadMessages: thread.messages.slice(0, -1),
          userMessage: message || (mode === 'quiz' ? 'Quiz me on my rules.' : ''),
          imageDataUrl, mode,
          onReset: ({ retrying }) => { full = ''; emitted = false; holdback = require('../services/llm').createTailHoldback(systemProposal.MARKER); send({ type: 'reset', retrying }); }
        })) {
          const safeChunk = String(chunk || '').replace(/[*✳✱✢✦＊`]/g, '');
          full += safeChunk;
          const safe = holdback.push(safeChunk);
          if (safe) { emitted = true; send({ type: 'delta', text: safe }); }
        }
        const tail = holdback.flush();
        if (tail.rest) { emitted = true; send({ type: 'delta', text: tail.rest }); }
        const split = systemProposal.splitProposal(full, ctx.system);
        const psych = require('../services/psychCoach');
        const stress = require('../services/coachContext').HEAVY_STRESS.test(message) || psych.CRISIS_RE.test(message) || psych.UNCLEAR_CRISIS_RE.test(message);
        if (split.proposal && !stress) thread.pendingSystemChange = { ...split.proposal, status: 'pending' };
        const visible = cleanText(split.reply);
        await persist(visible);
        await capturePatterns();
        send({ type: 'done', threadId: String(thread._id), messageCount: thread.messageCount, final: visible, systemProposal: !stress ? split.proposal : null });
      } catch (err) {
        console.error('KAIZEN AI stream error:', err.message);
        if (emitted) {
          try {
            const visible = cleanText(systemProposal.splitProposal(full, ctx.system).reply) || '…';
            await persist(visible);
            send({ type: 'done', threadId: String(thread._id), messageCount: thread.messageCount, partial: true, final: visible });
          } catch (e2) {
            send({ type: 'done', partial: true });
          }
        } else {
          send({ type: 'error', error: 'KAIZEN could not respond. Try again in a moment.' });
        }
      }
      return res.end();
    }

    const result = await tradeCoach.converse({
      user: ctx.user, system: ctx.system, sessions: ctx.sessions,
      mindState: ctx.mindState, goals: ctx.goals, memories: ctx.memories,
      coachingData: { historyCount: ctx.historyCount, recentViolations: ctx.recentViolations, snapshots: ctx.snapshots, performanceStats: ctx.performanceStats, now: ctx.now },
      threadMessages: thread.messages.slice(0, -1),
      userMessage: message || (mode === 'quiz' ? 'Quiz me on my rules.' : ''),
      imageDataUrl, mode
    });

    const split = systemProposal.splitProposal(result.reply, ctx.system);
    const psych = require('../services/psychCoach');
    const stress = require('../services/coachContext').HEAVY_STRESS.test(message) || psych.CRISIS_RE.test(message) || psych.UNCLEAR_CRISIS_RE.test(message);
    if (split.proposal && !stress) thread.pendingSystemChange = { ...split.proposal, status: 'pending' };
    const reply = cleanText(split.reply);
    thread.messages.push({ role: 'kaizen', text: reply, createdAt: new Date() });
    thread.messageCount = thread.messages.length;
    thread.lastMessageAt = new Date();
    await thread.save();
    await capturePatterns();

    // Archive write-through so Memories stays the complete record.
    try {
      const Memory = require('../models/Memory');
      await Memory.create({
        userId, type: 'trading',
        sessionData: (message || '(chart attached)').substring(0, 300),
        response: reply, asset: 'KAIZEN AI', sessionScore: 0
      });
    } catch (memErr) {
      console.error('KAIZEN AI archive error:', memErr.message);
    }

    res.json({
      reply,
      threadId: thread._id,
      title: thread.title,
      messageCount: thread.messageCount,
      systemProposal: !stress ? split.proposal : null
    });
  } catch (err) {
    console.error('KAIZEN AI ask error:', err.message);
    res.status(500).json({ error: 'KAIZEN could not respond. Try again in a moment.' });
  }
}

async function systemChange(req, res) {
  if (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Invalid request.' });
  const userId = req.session.user.id;
  const { proposalId, action } = req.body || {};
  if (!require('mongoose').isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation.' });
  if (action === 'dismiss') {
    try {
      const result = await PsychThread.updateOne({ _id: req.params.id, userId, 'pendingSystemChange.id': proposalId, 'pendingSystemChange.status': 'pending' }, { $set: { 'pendingSystemChange.status': 'dismissed' } });
      return result.modifiedCount ? res.json({ dismissed: true }) : res.status(409).json({ error: 'That proposal is no longer available.' });
    } catch (_) { return res.status(500).json({ error: 'Could not dismiss this proposal.' }); }
  }
  if (action !== 'confirm') return res.status(400).json({ error: 'Choose confirm or dismiss.' });
  try {
    const result = await systemProposal.confirmProposal({ Thread: PsychThread, TradingSystem: require('../models/TradingSystem'), userId, threadId: req.params.id, proposalId });
    return result.status === 200 ? res.json({ saved: true }) : res.status(result.status).json({ error: result.error });
  } catch (_) { return res.status(500).json({ error: 'Could not save. Please check your Trading System.' }); }
}

module.exports = { getIndex, getThread, postAsk, systemChange };
