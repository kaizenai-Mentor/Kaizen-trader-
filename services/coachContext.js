'use strict';
const cfg = require('../config/coachPolicy');

// These keyword checks are limited safeguards, not diagnoses or complete
// detection. A missing match does not mean a person is safe.
const HEAVY_STRESS = /\ball[ -]?in\b|doubl(?:e|ing) (?:my )?(?:size|risk)|rent money|borrow(?:ed|ing) money|(?:can(?:not|'t|’t) stop (?:myself )?trading)|chasing losses|hiding (?:my )?trading|(?:haven(?:'|’)t|no) slept|no sleep/i;

function distressLevel(t = {}) {
  if (Number.isFinite(t.drawdownUsedPct) && t.drawdownUsedPct >= cfg.highDrawdownUsedPercent) return 2;
  if (Number.isFinite(t.maxLossDaysInRow) && t.maxLossDaysInRow >= cfg.consecutiveMaxLossDays) return 2;
  return HEAVY_STRESS.test(String(t.message || '')) ? 2 : 1;
}

function decideMode(t = {}) {
  const reasons = [];
  if (Number.isFinite(t.sameMistakeCount30d) && t.sameMistakeCount30d >= cfg.repeatedMistakes30d) reasons.push('repeated_mistake');
  if (t.recentSeriousRiskBreak === true) reasons.push('serious_risk_break');
  if (Number.isFinite(t.scoreFallingWeeks) && t.scoreFallingWeeks >= cfg.scoreFallingWeeks) reasons.push('score_falling');
  if (Number.isFinite(t.daysSinceLastJournal) && t.daysSinceLastJournal >= cfg.daysSinceLastJournal) reasons.push('skipped_journaling');
  const override = !Number.isFinite(t.historyCount) || t.historyCount < cfg.newTraderSessions || t.distress >= 2;
  return { mode: reasons.length && !override ? 'strict' : 'gentle', reasons, override: override ? 'new_trader_or_distress' : null };
}

function scoreHistory(snapshots, now = new Date()) {
  const day = 86400000;
  const slots = Array(4).fill(null);
  for (const s of snapshots || []) {
    const when = new Date(s.computedAt || s.createdAt).getTime();
    const age = now.getTime() - when;
    if (!Number.isFinite(when) || age < 0 || age >= cfg.scoreHistoryDays * day) continue;
    const slot = Math.floor(age / (7 * day));
    if (slots[slot] && slots[slot].at >= when) continue;
    const dimensions = {};
    for (const k of ['behavior', 'execution', 'risk', 'learning', 'process']) {
      const d = s.dimensions && s.dimensions[k];
      dimensions[k] = d ? { score: d.score == null ? null : d.score, state: d.state || null, reasons: Array.isArray(d.reasons) ? d.reasons.slice(0, 3) : [] } : null;
    }
    slots[slot] = { at: when, computedAt: new Date(when).toISOString(), overall: typeof s.overall === 'number' ? s.overall : null, dimensions };
  }
  // Do not fill missing weeks or call a single snapshot a trend.
  let fallingWeeks = null;
  if (slots.slice(0, cfg.scoreFallingWeeks + 1).every(s => s && Number.isFinite(s.overall))) {
    fallingWeeks = 0;
    for (let i = 0; i < slots.length - 1; i++) {
      if (!slots[i] || !slots[i + 1] || !Number.isFinite(slots[i].overall) || !Number.isFinite(slots[i + 1].overall)) break;
      if (slots[i].overall < slots[i + 1].overall) fallingWeeks++; else break;
    }
  }
  return { weeks: slots.map(s => s && ({ computedAt: s.computedAt, overall: s.overall, dimensions: s.dimensions })), fallingWeeks };
}

function repeatedMistakes(sessions, now = new Date()) {
  const start = now.getTime() - cfg.patternWindowDays * 86400000;
  const counts = new Map();
  for (const s of sessions || []) {
    const when = new Date(s.createdAt).getTime();
    if (!Number.isFinite(when) || when < start || when > now.getTime() || s.state === 'PLANNED') continue;
    const names = [...new Set((Array.isArray(s.violations) ? s.violations : []).filter(x => typeof x === 'string').map(x => x.trim().toLowerCase().slice(0, 120)).filter(Boolean))];
    for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function summarize({ user, sessions, recentViolations, snapshots, historyCount, message, now = new Date() }) {
  const scores = scoreHistory(snapshots, now);
  const mistakes = repeatedMistakes(recentViolations, now);
  const level = distressLevel({ message }); // account-level drawdown is not verified here
  // The schema lacks a reliable last-edit timestamp for every journal action.
  // Do not infer inactivity or a "skipped journaling" reason from createdAt.
  const days = null;
  const mode = decideMode({ sameMistakeCount30d: mistakes.length ? mistakes[0].count : null, scoreFallingWeeks: scores.fallingWeeks, daysSinceLastJournal: days, historyCount, distress: level });
  return {
    scores,
    mistakes,
    mistakesCoverage: !Array.isArray(recentViolations) ? 'Unavailable.' : recentViolations.length >= 500 ? 'At least these counts; sample capped at 500 records.' : 'Explicit recorded violation labels only; not all trading activity.',
    historyCount: Number.isSafeInteger(historyCount) && historyCount >= 0 ? historyCount : null,
    mode,
    distress: { level, source: 'limited keyword check; not a diagnosis or comprehensive safety assessment', drawdownUsedPct: null, maxLossDaysInRow: null },
    limitsStatus: 'Broker-verified live account status is unavailable. Use the trader’s own recent journal and conversation as self-reported evidence where relevant; journals are not a complete live trade ledger, and record-creation dates are not necessarily trade dates. Do not invent totals or treat unknown values as zero.',
    country: user && user.country || ''
  };
}
module.exports = { HEAVY_STRESS, distressLevel, decideMode, scoreHistory, repeatedMistakes, summarize };
