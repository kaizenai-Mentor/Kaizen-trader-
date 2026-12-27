/** Weekly review: bounded journal/goal evidence and context-keyed AI letters. */
const User = require('../models/User');
const Journal = require('../models/Journal');
const ScoreSnapshot = require('../models/ScoreSnapshot');
const MindState = require('../models/MindState');
const Memory = require('../models/Memory');
const Goal = require('../models/Goal');
const { createHash } = require('crypto');
const progress = require('../services/progress');
const weekly = require('../services/weekly');
const aiCoach = require('../services/aiCoach');

async function getWeekly(req, res) {
  try {
    const userId = req.session.user.id;
    const now = new Date();
    // Owner directive (20 Oct 2026): a week runs SUNDAY → SATURDAY.
    // weekStart is this week's Sunday 00:00; weekEnd is next Sunday
    // (exclusive), so the window is exactly Sun–Sat.
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - now.getDay());
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);

    const previousWeek = new Date(weekStart);
    previousWeek.setDate(previousWeek.getDate() - 7);
    const [user, snapshotsAsc, weekSessions, lastWeekSessions, mindState, goals] = await Promise.all([
      User.findById(userId),
      ScoreSnapshot.find({ userId, computedAt: { $lte: now } }).select('computedAt overall dimensions.behavior.score dimensions.execution.score dimensions.risk.score dimensions.learning.score dimensions.process.score').sort({ computedAt: -1 }).limit(200).lean(),
      Journal.find({ userId, createdAt: { $gte: weekStart, $lt: new Date(Math.min(weekEnd.getTime(), now.getTime() + 1)) } }).select('createdAt state sessionType reportedChecks notes reflection.whatHappened reflection.followedProcess reflection.learned reflection.wouldChange reflection.completedAt').sort({ createdAt: -1 }).lean(),
      Journal.find({ userId, createdAt: { $gte: previousWeek, $lt: weekStart } }).select('createdAt state sessionType notes reflection.whatHappened reflection.followedProcess reflection.learned reflection.wouldChange').sort({ createdAt: -1 }).lean().catch(() => null),
      MindState.ensureForUser(userId),
      Goal.find({ userId, status: { $in: ['ACTIVE', 'PAUSED', 'ACHIEVED'] } }).select('title status').sort({ updatedAt: -1 }).limit(51).lean().catch(() => null)
    ]);

    snapshotsAsc.reverse();
    const stats = weekly.weekStats(weekSessions);
    const move = progress.movement(snapshotsAsc, 7, now);
    if (move) {
      const latest = snapshotsAsc.filter(s => s && s.overall != null).slice(-1)[0];
      move.latestAt = latest && (latest.computedAt || latest.createdAt) || null;
    }
    const earned = weekly.badgesThisWeek(user.badges, weekStart).filter(b => new Date(b.earnedAt) <= now);

    // Visible dates on every card (owner directive 20 Oct 2026) —
    // always the calendar week: Sunday through Saturday.
    const weekSat = new Date(weekStart);
    weekSat.setDate(weekStart.getDate() + 6);
    const fShort = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const fFull = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const dateRange = weekStart.getFullYear() === weekSat.getFullYear()
      ? `${fShort(weekStart)} – ${fFull(weekSat)}`
      : `${fFull(weekStart)} – ${fFull(weekSat)}`;

    // The same path handles empty and nonempty weeks. Failed provider calls
    // are never cached, so a temporary outage does not stick for the week.
    // Only notes created by this privacy-limited protocol can be carried
    // forward. Older notes may contain private journal text. Look back past
    // last week if an outage prevented a newer focus from being saved.
    const previous = await Memory.findOne({
      userId, asset: 'Weekly Report', weeklyProtocol: 'v8', createdAt: { $lt: weekStart },
      weeklyFocus: { $exists: true, $nin: ['', null] }, weeklyNote: { $exists: true, $nin: ['', null] }
    }).sort({ createdAt: -1 }).lean();
    const performanceStats = await require('../services/performanceStats').loadJournalPerformance(userId, { now, weekStart });
    const letterArgs = { performanceStats, user, weekSessions, lastWeekSessions, snapshots: snapshotsAsc, goals, weekStart, weekEnd, now,
      lastFocus: previous ? { text: previous.weeklyFocus, set_on: previous.createdAt } : null,
      lastNote: previous ? previous.weeklyNote : null };
    // Fingerprint the actual bounded model context, not merely record count:
    // changes to included counts, goal titles, scores or the previous note invalidate it.
    const content = aiCoach.buildWeeklyLetterContent(letterArgs);
    const fingerprint = createHash('sha256').update(content).digest('hex').slice(0, 24);
    const cacheKey = `weekOf|${weekStart.toISOString().slice(0, 10)}|context|${fingerprint}|prompt-v10`;
    const cached = goals ? await Memory.findOne({ userId, asset: 'Weekly Report', sessionData: cacheKey }).sort({ createdAt: -1 }).lean() : null;
    let letter, letterSource = 'ai';
    if (cached) {
      letter = cached.response;
    } else {
      let weeklyNote = '', weeklyFocus = '';
      letter = await aiCoach.writeWeeklyLetter({ ...letterArgs,
        onFocus(focus) { weeklyFocus = focus; },
        onNote(note) { weeklyNote = note; },
        onResult(result) { letterSource = result.source; }
      });
      if (letterSource === 'ai' && weeklyFocus && weeklyNote) {
        try {
          await Memory.create({ userId, type: 'journal', asset: 'Weekly Report',
            sessionData: cacheKey, response: letter, sessionScore: stats.total, weeklyFocus, weeklyNote, weeklyProtocol: 'v8' });
        } catch (memErr) { console.error('Weekly letter archive error:', memErr.message); }
      }
    }

    res.render('weekly-summary', {
      user: req.session.user,
      stats,
      reviewTier: weekly.reviewTier(weekly.recordedSessions(weekSessions).length),
      move,
      letter,
      letterSource,
      performanceStats,
      earned,
      themes: (mindState && mindState.themes) || [],
      dateRange,
      weekStart,
      dimensionLabels: {
        process: 'Process', risk: 'Risk', execution: 'Execution',
        behavior: 'Behavior', learning: 'Learning & Consistency'
      },
      title: 'Weekly Review'
    });
  } catch (error) {
    console.error('Weekly report error:', error.message);
    res.redirect('/dashboard');
  }
}

module.exports = { getWeekly };
