/**
 * Weekly report computations (spec §4.2) — pure functions, no DB, no clock.
 *
 * "Your week in one honest page": sessions by type, loop completion,
 * journal entry counts, and the honest empty state. Score movement
 * reuses services/progress.js movement() with a 7-day window.
 */

const DIMENSIONS = ['process', 'risk', 'execution', 'behavior', 'learning'];

/** Counts journal records created in the window, including planned records.
 * No rule-following aggregate: legacy ruleCompliance can default to true. */
function weekStats(sessions) {
  const byType = { LIVE: 0, BACKTEST: 0, STUDY: 0, UNKNOWN: 0 };
  const states = { PLANNED: 0, RECORDED: 0, REFLECTED: 0, ANALYZED: 0 };
  const records = Array.isArray(sessions) ? sessions.filter(Boolean) : [];
  for (const s of records) {
    const type = ['LIVE', 'BACKTEST', 'STUDY'].includes(s.sessionType) ? s.sessionType : 'UNKNOWN';
    byType[type] += 1;
    if (states[s.state] !== undefined) states[s.state] += 1;
  }
  return { total: records.length, byType, states, loopCompleted: states.ANALYZED,
    loopOpen: states.PLANNED + states.RECORDED + states.REFLECTED };
}

/** Tiers use only journal records with a recognized recorded state. */
function recordedSessions(sessions) {
  const allowed = require('../config/weeklyReview').recordedStates;
  return (Array.isArray(sessions) ? sessions : []).filter(s => s && allowed.includes(s.state));
}
function reviewTier(count) {
  const t = require('../config/weeklyReview').thresholds;
  if (!Number.isSafeInteger(count) || count < t.none) throw new RangeError('Invalid recorded session count');
  return count >= t.full ? 'full' : count >= t.two ? 'two' : count >= t.one ? 'one' : 'none';
}
function reportedCheckCounts(sessions) {
  const counts = {};
  for (const key of ['followedPlan', 'withinEntryCriteria', 'respectedRisk']) {
    let yes = 0, no = 0;
    for (const s of recordedSessions(sessions)) {
      if (s.sessionType === 'STUDY') continue;
      const answer = s.reportedChecks && s.reportedChecks[key];
      if (answer === 'YES') yes++;
      else if (answer === 'NO') no++;
    }
    if (yes + no) counts[key] = { yes, no };
  }
  return counts;
}

/** Only actual snapshots in each of four calendar windows; never fill gaps. */
function weeklyScores(snapshots, weekStart, now) {
  const start = new Date(weekStart), endNow = new Date(now);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(endNow.getTime())) return {};
  const windows = Array.from({ length: 4 }, (_, i) => {
    const lo = new Date(start); lo.setDate(lo.getDate() - 7 * (3 - i));
    const hi = new Date(lo); hi.setDate(hi.getDate() + 7);
    const last = (snapshots || []).filter(s => {
      const time = new Date(s && (s.computedAt || s.createdAt)).getTime();
      return Number.isFinite(time) && time >= lo.getTime() && time < hi.getTime() && time <= endNow.getTime();
    }).sort((a, b) => new Date(b.computedAt || b.createdAt) - new Date(a.computedAt || a.createdAt))[0];
    if (!last) return null;
    const dims = {};
    for (const k of ['behavior', 'execution', 'risk', 'learning', 'process']) {
      const value = last.dimensions && last.dimensions[k] && last.dimensions[k].score;
      if (Number.isFinite(value)) dims[k === 'behavior' ? 'behaviour' : k] = value;
    }
    return Object.keys(dims).length ? { at: last.computedAt || last.createdAt, dimensions: dims } : null;
  });
  const out = {};
  if (windows[3]) out.scores_this_week = windows[3];
  if (windows[2]) out.scores_last_week = windows[2];
  const trend = {};
  for (const k of ['behaviour', 'execution', 'risk', 'learning', 'process']) {
    const values = windows.map(w => w && w.dimensions[k]);
    if (!values.every(Number.isFinite)) continue;
    const diffs = values.slice(1).map((v, i) => v - values[i]);
    trend[k] = diffs.every(x => x === 0) ? 'flat' : diffs.every(x => x >= 0) ? 'rising' : diffs.every(x => x <= 0) ? 'falling' : 'mixed';
  }
  if (Object.keys(trend).length) out.scores_trend_4_weeks = trend;
  if (Object.keys(out).length) out.score_coverage = 'App-computed estimates, not verified rule-following, trade performance or goal achievement. Snapshots may incorporate inferred/defaulted checks. Week boundaries use server time.';
  return out;
}

/**
 * Badges earned inside the window (milestone movement this week).
 */
function badgesThisWeek(badges, weekStart) {
  return (badges || []).filter(b => b.earnedAt && new Date(b.earnedAt) >= weekStart);
}

module.exports = { DIMENSIONS, weekStats, recordedSessions, reviewTier, reportedCheckCounts, weeklyScores, badgesThisWeek };
