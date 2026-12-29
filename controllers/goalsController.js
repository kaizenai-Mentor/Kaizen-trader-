/**
 * Goal Guidance controller (owner directive 19 Oct 2026).
 *
 * /goals — set, track and adapt behaviour goals with the coach.
 * English only; guidance is computed from the trader's own record
 * (LLM when a provider key is set, deterministic otherwise).
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Journal = require('../models/Journal');
const TradingSystem = require('../models/TradingSystem');
const Goal = require('../models/Goal');
const goalGuidanceCache = require('../services/goalGuidanceCache');

const STATUSES = ['ACTIVE', 'PAUSED', 'ACHIEVED', 'ARCHIVED'];

async function loadContext(userId) {
  const [user, sessionsDesc] = await Promise.all([
    User.findById(userId),
    Journal.find({ userId, state: { $ne: 'PLANNED' } }).sort({ createdAt: -1 }).limit(60).lean()
  ]);
  const sessions = Array.isArray(sessionsDesc) ? sessionsDesc.slice().reverse() : [];
  const system = user ? await TradingSystem.ensureForUser(user) : null;
  return { user, sessions, system };
}

function userId(req) {
  return req.session.user.id || req.session.user._id;
}

async function getList(req, res) {
  try {
    // Goals are the trader's own (owner directive 20 Oct 2026): KAIZEN
    // never proposes goals here — it only lists and guides what they set.
    const uid = userId(req);
    const goals = await Goal.find({ userId: uid }).sort({ status: 1, createdAt: -1 }).lean();
    res.render('goals', {
      user: req.session.user,
      goals
    });
  } catch (err) {
    console.error('goals list:', err.message);
    res.redirect('/dashboard');
  }
}

async function postCreate(req, res) {
  try {
    const title = String(req.body.title || 'Untitled goal').slice(0, 140);
    const rationale = String(req.body.rationale || '').slice(0, 500);
    // A goal such as confidence or funding is not a rule-compliance percentage.
    // Preserve it in the trader's own words without assuming a metric.
    const metric = 'CUSTOM';
    await Goal.create({
      userId: userId(req),
      title,
      metric,
      target: null, unit: '', cadence: null,
      rationale
    });
    res.redirect('/goals');
  } catch (err) {
    console.error('goal create:', err.message);
    res.redirect('/goals');
  }
}

async function getDetail(req, res) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.redirect('/goals');
    const goal = await Goal.findOne({ _id: req.params.id, userId: userId(req) }).lean();
    if (!goal) return res.redirect('/goals');
    const ctx = await loadContext(userId(req));
    const guidance = await goalGuidanceCache.getOrCreate({ Goal, goal, userId: userId(req), ctx });
    res.render('goal-detail', {
      user: req.session.user,
      goal,
      guidance,
      statuses: STATUSES
    });
  } catch (err) {
    console.error('goal detail:', err.message);
    res.redirect('/goals');
  }
}

// Retired: keep existing historical notes, but no new daily-feedback entry.
async function postFeedback(req, res) {
  return res.status(410).send('Daily goal feedback has been retired. Your previous notes remain in your goal history.');
}

async function postStatus(req, res) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.redirect('/goals');
    const status = STATUSES.includes(req.body.status) ? req.body.status : 'ACTIVE';
    await Goal.updateOne({ _id: req.params.id, userId: userId(req) }, { $set: { status } });
    res.redirect('/goals/' + req.params.id);
  } catch (err) {
    console.error('goal status:', err.message);
    res.redirect('/goals');
  }
}

module.exports = { getList, postCreate, getDetail, postFeedback, postStatus };
