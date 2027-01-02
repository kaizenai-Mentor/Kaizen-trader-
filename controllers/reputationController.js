/**
 * Shared Mantle data for the reputation page (reads only — no private key
 * needed). Includes recent on-chain records and merges verified KAIZEN
 * session/milestone records so logged sessions and milestones always count.
 */
async function fetchMantleProfile(userId, localContext = {}) {
  const mantle = require('../config/mantle');
  const localUser = localContext.user || null;
  const localSessions = Array.isArray(localContext.recentSessions) ? localContext.recentSessions : [];
  const recordedCount = typeof localContext.recordedCount === 'number'
    ? localContext.recordedCount
    : localSessions.length;
  const badgeList = (localUser && Array.isArray(localUser.badges)) ? localUser.badges : [];
  const localScore = (localUser && typeof localUser.disciplineScore === 'number') ? localUser.disciplineScore : 0;

  const profile = {
    events: recordedCount + badgeList.length,
    userStats: {
      currentScore: localScore,
      sessionCount: recordedCount,
      milestoneCount: badgeList.length
    },
    recent: [],
    note: null,
    network: null,
    explorer: mantle.explorerBase()
  };
  try {
    const [totals, userStats, recent, status] = await Promise.all([
      mantle.getTotalEvents(),
      mantle.getUserStats(userId),
      mantle.getRecentEvents({ userId, limit: 8 }),
      mantle.getStatus()
    ]);
    const onChainScore = (userStats && userStats.currentScore) || 0;
    const onChainSessions = (userStats && userStats.sessionCount) || 0;
    const onChainMilestones = (userStats && userStats.milestoneCount) || 0;
    const localTotalEvents = recordedCount + badgeList.length;

    profile.userStats = {
      currentScore: localScore > 0 ? localScore : onChainScore,
      sessionCount: Math.max(onChainSessions, recordedCount),
      milestoneCount: Math.max(onChainMilestones, badgeList.length)
    };
    profile.events = Math.max(totals.total || 0, onChainSessions + onChainMilestones, localTotalEvents);
    profile.recent = Array.isArray(recent) && recent.length ? recent : [];
    profile.network = status.network || 'Mantle Sepolia (testnet)';

    // If the user has logged V2 sessions or earned badges that aren't in the recent RPC log window,
    // surface them in the Recent Records feed so every session and milestone is visibly counted.
    if (profile.recent.length === 0 && (localSessions.length > 0 || badgeList.length > 0)) {
      const synthesized = [];
      for (const s of localSessions.slice(0, 6)) {
        const sc = (typeof s.sessionScore === 'number' && s.sessionScore > 0) ? s.sessionScore : localScore;
        const reason = s.ruleCompliance === false ? 'Rule violation' : 'Compliant session';
        const pairLabel = s.asset ? `${s.asset} · ${reason}` : reason;
        synthesized.push({
          type: 'Score',
          label: `${sc}% — ${pairLabel}`,
          ts: s.createdAt ? new Date(s.createdAt).getTime() : Date.now(),
          txHash: null
        });
      }
      for (const b of badgeList.slice(0, 3)) {
        const badgeName = typeof b === 'string' ? b : (b && (b.name || b.id)) || 'Milestone';
        synthesized.push({
          type: 'Milestone',
          label: `${String(badgeName).replace(/_/g, ' ')} at ${localScore}%`,
          ts: (b && b.earnedAt) ? new Date(b.earnedAt).getTime() : Date.now(),
          txHash: null
        });
      }
      profile.recent = synthesized.slice(0, 8);
    }

    // Trigger non-blocking on-chain catch-up if user has local sessions not yet reflected on-chain
    if (recordedCount > onChainSessions && localScore > 0) {
      Promise.resolve().then(async () => {
        try {
          await mantle.recordScoreChange(userId, onChainScore || 50, localScore, 'Verified session sync');
        } catch (_) {}
      });
    }

    if (profile.events === 0) {
      // Explain the zero honestly (server-side issue strings stay in logs;
      // the user-facing note stays plain, no blockchain jargon).
      if (!status.contractAddress) {
        profile.note = 'On-chain recording is not connected yet.';
      } else if (status.contractHasCode === false) {
        profile.note = 'On-chain recording points at a contract this network cannot find — the address and the network do not match.';
      } else if (status.chainId === 5003 || status.chainId === 5000) {
        profile.note = 'No records on-chain yet. Records appear here as they are earned and recorded.';
      } else {
        profile.note = 'On-chain recording is not connected right now.';
      }
    }
  } catch (mErr) {
    console.error('Mantle fetch error:', mErr.message);
    if (profile.events === 0) {
      profile.note = 'On-chain records could not be read right now.';
    }
  }
  return profile;
}

// GET /reputation/:userId
const getReputation = async (req, res) => {
  try {
    const User = require('../models/User');
    const Journal = require('../models/Journal');
    const user = await User.findById(req.params.userId);

    if (!user) return res.redirect('/dashboard');

    const totalSessions = await Journal.countDocuments({ userId: user._id });
    let recentSessions = [];
    let system = null;
    let dossier = null;

    // Award any newly-earned badges and sync KAIZEN Score before rendering so
    // Reputation and Mantle counters stay in sync with Dashboard and My Progress.
    try {
      const TradingSystem = require('../models/TradingSystem');
      const ScoreSnapshot = require('../models/ScoreSnapshot');
      const Memory = require('../models/Memory');
      const MindState = require('../models/MindState');
      const { computeScore } = require('../services/scoreEngine');
      const { runV1Extraction } = require('../services/extraction');
      const { buildAutoTraderDossier } = require('../services/brokerVerify');
      system = await TradingSystem.ensureForUser(user);
      let extracted = user.v1Evidence || null;
      if (!extracted) {
        extracted = await runV1Extraction(user, Journal) || null;
      }
      recentSessions = await Journal.find({ userId: user._id, state: { $ne: 'PLANNED' } })
        .sort({ createdAt: -1 }).limit(60).lean();
      const computed = computeScore(recentSessions, system, extracted);
      if (computed.overall !== null && computed.overall !== undefined && user.disciplineScore !== computed.overall) {
        user.disciplineScore = computed.overall;
        await user.save();
        await ScoreSnapshot.create({
          userId: user._id,
          formulaVersion: computed.formulaVersion,
          overall: computed.overall,
          overallState: computed.overallState,
          dimensions: computed.dimensions,
          evidenceMix: computed.evidenceMix,
          sessionsConsidered: computed.sessionsConsidered
        }).catch(() => {});
      }
      const checkBadges = require('../config/checkBadges');
      await checkBadges(user._id);
      const fresh = await User.findById(user._id);
      if (fresh) {
        user.badges = fresh.badges;
        user.disciplineScore = fresh.disciplineScore;
        user.streak = fresh.streak;
        user.brokerTrades = fresh.brokerTrades;
        user.brokerConnection = fresh.brokerConnection;
      }

      const [memories, mindState] = await Promise.all([
        Memory.find({ userId: user._id }).sort({ createdAt: -1 }).limit(15).lean().catch(() => []),
        MindState.findOne({ userId: user._id }).lean().catch(() => null)
      ]);
      dossier = buildAutoTraderDossier({
        user,
        system,
        sessions: recentSessions,
        totalSessionsCount: totalSessions,
        memories,
        mindState,
        score: computed
      });
    } catch (bErr) { console.error('Badge/score check error on reputation:', bErr.message); }

    const mantleProfile = await fetchMantleProfile(user._id, {
      user,
      recordedCount: recentSessions.length || totalSessions,
      recentSessions
    });

    return res.render('reputation', {
      user: req.session.user,
      profileUser: user,
      disciplineScore: user.disciplineScore || 0,
      totalSessions,
      streak: user.streak || 0,
      mantleEvents: mantleProfile.events,
      mantleUserStats: mantleProfile.userStats,
      mantleRecent: mantleProfile.recent,
      mantleNote: mantleProfile.note,
      mantleNetwork: mantleProfile.network,
      mantleExplorer: mantleProfile.explorer,
      dossier,
      importedCount: req.query.imported !== undefined ? Number(req.query.imported) : null,
    });
  } catch (error) {
    console.error('Reputation page error:', error.message);
    return res.redirect('/dashboard');
  }
};

// GET /reputation/:userId/dossier.pdf
const downloadDossierPdf = async (req, res) => {
  if (!req.session.user || String(req.session.user.id || req.session.user._id) !== String(req.params.userId)) {
    return res.status(404).send('Trader not found');
  }
  try {
    const User = require('../models/User');
    const Journal = require('../models/Journal');
    const TradingSystem = require('../models/TradingSystem');
    const Memory = require('../models/Memory');
    const MindState = require('../models/MindState');
    const { computeScore } = require('../services/scoreEngine');
    const { runV1Extraction } = require('../services/extraction');
    const { buildAutoTraderDossier } = require('../services/brokerVerify');
    const { generateDossierPdfBuffer } = require('../services/pdfDossier');

    const user = await User.findById(req.params.userId);
    if (!user) return res.status(404).send('Trader not found');

    const system = await TradingSystem.ensureForUser(user);
    let extracted = user.v1Evidence || null;
    if (!extracted) {
      extracted = await runV1Extraction(user, Journal) || null;
    }
    const [recentSessions, totalSessionsCount, memories, mindState] = await Promise.all([
      Journal.find({ userId: user._id, state: { $ne: 'PLANNED' } }).sort({ createdAt: -1 }).limit(60).lean(),
      Journal.countDocuments({ userId: user._id, state: { $ne: 'PLANNED' } }),
      Memory.find({ userId: user._id }).sort({ createdAt: -1 }).limit(15).lean().catch(() => []),
      MindState.findOne({ userId: user._id }).lean().catch(() => null)
    ]);
    const computed = computeScore(recentSessions, system, extracted);
    const dossier = buildAutoTraderDossier({
      user,
      system,
      sessions: recentSessions,
      totalSessionsCount,
      memories,
      mindState,
      score: computed
    });

    // Enforce minimum 10-15 logged sessions gate before allowing PDF Certificate & Dossier generation
    if (!dossier.dossierUnlocked) {
      return res.redirect('/reputation/' + req.params.userId + '?dossierLocked=1#traders-card');
    }

    const pdfBuf = generateDossierPdfBuffer(dossier, {
      redactPairs: req.query.redactPairs === '1',
      redactDates: req.query.redactDates === '1',
      redactPnl: req.query.redactPnl === '1',
      hideQuotes: req.query.hideQuotes === '1'
    });

    const safeName = String(user.username || 'Trader').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="KAIZEN-Trader-Certificate-${safeName}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuf.length));
    return res.send(pdfBuf);
  } catch (err) {
    console.error('downloadDossierPdf error:', err.message);
    return res.redirect('/reputation/' + req.params.userId);
  }
};

module.exports = { getReputation, downloadDossierPdf };
