'use strict';

// No journal session is assumed to be a trade. This calculator accepts only
// an explicitly complete, trader-confirmed, single-currency closed-trade ledger.
// Journal entries additionally support explicitly recorded partial samples.
// No journal text or individual trade records are sent in output.
const LIMIT = 10000;
function instant(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(v)) return NaN;
  return Date.parse(v);
}
function round(n) { return Number(n.toFixed(6)); }
function emptyStats(reason) {
  return { status: 'unavailable', source: 'No complete trader-confirmed trade ledger', reason,
    today: null, week: null, month: null, last_30_days: null, max_drawdown_so_far: null };
}
function sumSafe(nums) {
  let total = 0;
  for (const n of nums) { total += n; if (!Number.isSafeInteger(total)) throw Error('Amount exceeds safe range'); }
  return total;
}
function statsFor(trades, ledger) {
  const unit = 10 ** ledger.minorUnit;
  const amount = t => t.pnlMinor;
  const wins = trades.filter(t => amount(t) > 0), losses = trades.filter(t => amount(t) < 0);
  const total = sumSafe(trades.map(amount));
  const grossWin = sumSafe(wins.map(amount));
  const grossLoss = -sumSafe(losses.map(amount));
  const riskKnown = trades.length > 0 && trades.every(t => Number.isSafeInteger(t.riskMinor) && t.riskMinor > 0);
  const rTotal = group => group.length && group.every(t => Number.isSafeInteger(t.riskMinor) && t.riskMinor > 0)
    ? round(group.reduce((n, t) => n + t.pnlMinor / t.riskMinor, 0)) : null;
  const classified = trades.length > 0 && trades.every(t => t.tagSource === 'trader_confirmed' && ['followed', 'broke'].includes(t.ruleTag));
  const groups = classified ? Object.fromEntries(['followed', 'broke'].map(key => {
    const group = trades.filter(t => t.ruleTag === key);
    return [key, { trade_count: group.length, pnl: { currency: ledger.currency, amount: sumSafe(group.map(amount)) / unit }, pnl_r: rTotal(group) }];
  })) : null;
  return {
    sample_size: trades.length,
    wins: wins.length, losses: losses.length, breakeven: trades.length - wins.length - losses.length,
    pnl: { currency: ledger.currency, amount: total / unit },
    pnl_r: riskKnown ? rTotal(trades) : null,
    win_rate: trades.length ? round(wins.length / trades.length) : null,
    win_rate_percent: trades.length ? round(100 * wins.length / trades.length) : null,
    average_win: wins.length ? round(grossWin / wins.length / unit) : null,
    average_loss: losses.length ? round(grossLoss / losses.length / unit) : null,
    risk_reward_achieved: wins.length && losses.length ? round((grossWin / wins.length) / (grossLoss / losses.length)) : null,
    expectancy: trades.length ? round(total / trades.length / unit) : null,
    profit_factor: grossLoss ? round(grossWin / grossLoss) : null,
    cost_of_rule_breaks: groups,
    unclassified_trades: trades.filter(t => t.tagSource !== 'trader_confirmed' || !['followed', 'broke'].includes(t.ruleTag)).length
  };
}
// Closed-trade equity only: external flows or overlapping close timestamps
// prevent a defensible reconstruction. Open-position drawdown is not captured.
function closedDrawdown(ledger, time) {
  if (ledger.noExternalCashFlows !== true || !Number.isSafeInteger(ledger.openingEquityMinor) || ledger.openingEquityMinor <= 0) return null;
  const trades = ledger.trades.filter(t => instant(t.closedAt) <= time).sort((a, b) => instant(a.closedAt) - instant(b.closedAt));
  if (trades.some((t, i) => i > 0 && instant(t.closedAt) === instant(trades[i - 1].closedAt))) return null;
  let equity = ledger.openingEquityMinor, peak = equity, maxAmount = 0, maxFraction = 0;
  for (const trade of trades) {
    equity = sumSafe([equity, trade.pnlMinor]);
    if (equity > peak) peak = equity;
    const fall = peak - equity;
    if (!Number.isSafeInteger(fall)) throw Error('Drawdown exceeds safe range');
    maxAmount = Math.max(maxAmount, fall);
    maxFraction = Math.max(maxFraction, fall / peak);
  }
  return { basis: 'closed-trade equity since coverage start, no external cash flows; excludes open positions',
    currency: ledger.currency, max_amount: maxAmount / (10 ** ledger.minorUnit), max_percent: round(maxFraction * 100) };
}
function validate(ledger) {
  if (!ledger || ledger.source !== 'trader_confirmed' || ledger.complete !== true || ledger.pnlBasis !== 'net_of_costs' || !Array.isArray(ledger.trades) || ledger.trades.length > LIMIT) return false;
  if (!/^[A-Z]{3}$/.test(ledger.currency || '') || !Number.isInteger(ledger.minorUnit) || ledger.minorUnit < 0 || ledger.minorUnit > 4) return false;
  const start = instant(ledger.coverageStart), end = instant(ledger.coverageEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return false;
  const ids = new Set();
  for (const t of ledger.trades) {
    if (!t || typeof t.id !== 'string' || !t.id.trim() || t.id !== t.id.trim() || ids.has(t.id) || t.status !== 'closed' || !Number.isSafeInteger(t.pnlMinor)) return false;
    ids.add(t.id);
    const date = instant(t.closedAt);
    if (!Number.isFinite(date) || date < start || date >= end) return false;
    if (t.riskMinor != null && (!Number.isSafeInteger(t.riskMinor) || t.riskMinor <= 0)) return false;
  }
  return true;
}
function buildPerformanceStats({ ledger, now = new Date(), weekStart } = {}) {
  if (!validate(ledger)) return emptyStats('Existing journal sessions do not supply a complete set of confirmed individual trade results and classifications.');
  const current = new Date(now), time = current.getTime();
  if (!Number.isFinite(time)) return emptyStats('The reporting time is unavailable.');
  const day = new Date(current); day.setHours(0, 0, 0, 0);
  const month = new Date(current); month.setDate(1); month.setHours(0, 0, 0, 0);
  const week = weekStart ? new Date(weekStart) : new Date(day);
  if (!weekStart) week.setDate(week.getDate() - week.getDay());
  const starts = { today: day.getTime(), week: week.getTime(), month: month.getTime(), last_30_days: time - 30 * 86400000 };
  const start = instant(ledger.coverageStart), end = instant(ledger.coverageEnd);
  // Do not treat an uncovered interval as no activity. Days/months use server
  // time; the rolling window is exactly 30 * 24 hours ending at `now`.
  const output = { status: 'available', source: 'Trader-confirmed, self-reported trade ledger; not independently verified',
    currency: ledger.currency, pnl_basis: 'net of reported costs', calendar: 'Server-local calendar; last 30 days is rolling', coverage_start: ledger.coverageStart,
    coverage_end_exclusive: ledger.coverageEnd, as_of: current.toISOString(), max_drawdown_so_far: null };
  try {
    for (const [key, lo] of Object.entries(starts)) {
      output[key] = Number.isFinite(lo) && lo <= time && start <= lo && end > time
        ? statsFor(ledger.trades.filter(t => { const at = instant(t.closedAt); return at >= lo && at <= time; }), ledger)
        : null;
    }
    output.max_drawdown_so_far = start <= time && end > time ? closedDrawdown(ledger, time) : null;
    return output;
  } catch (_) { return emptyStats('The supplied amounts could not be safely calculated.'); }
}
// Summaries of explicitly entered LIVE trades, not claims of complete trading
// activity. An empty period is unknown, never a zero-trade account statement.
function buildJournalPerformanceStats({ sessions, now = new Date(), weekStart, truncated = false } = {}) {
  if (!Array.isArray(sessions)) return emptyStats('Journal trade records could not be loaded.');
  if (truncated) return emptyStats('Too many journal sessions to calculate a reliable bounded sample.');
  const time = new Date(now).getTime();
  if (!Number.isFinite(time)) return emptyStats('The reporting time is unavailable.');
  const trades = [];
  let currency = null;
  for (const session of sessions) {
    if (!session || session.sessionType !== 'LIVE' || session.state === 'PLANNED') continue;
    for (const t of session.performanceTrades || []) {
      if (t.environment === 'demo') continue;
      if (t.environment !== 'live' || !/^[A-Z]{3}$/.test(t.currency || '') || !Number.isSafeInteger(t.pnlMinor) ||
          (t.riskMinor != null && (!Number.isSafeInteger(t.riskMinor) || t.riskMinor <= 0)) ||
          !['followed', 'broke', 'unknown'].includes(t.ruleTag) || t.closedAt == null || !Number.isFinite(new Date(t.closedAt).getTime())) {
        return emptyStats('A journal trade contains invalid or incomplete data.');
      }
      if (currency && currency !== t.currency) return emptyStats('Journaled live trades contain more than one currency; amounts are not combined.');
      currency = t.currency;
      if (new Date(t.closedAt).getTime() > time) continue;
      trades.push({ pnlMinor: t.pnlMinor, riskMinor: t.riskMinor, closedAt: new Date(t.closedAt).toISOString(), ruleTag: t.ruleTag,
        tagSource: t.ruleTag === 'unknown' ? 'unknown' : 'trader_confirmed' });
      if (trades.length > LIMIT) return emptyStats('Too many journaled trades to calculate a reliable bounded sample.');
    }
  }
  if (!trades.length) return emptyStats('No individual live trades have been recorded in the journal.');
  const day = new Date(time); day.setHours(0, 0, 0, 0);
  const month = new Date(day); month.setDate(1);
  const week = weekStart ? new Date(weekStart) : new Date(day);
  if (!weekStart) week.setDate(week.getDate() - week.getDay());
  const starts = { today: day.getTime(), week: week.getTime(), month: month.getTime(), last_30_days: time - 30 * 86400000 };
  const result = { status: 'partial', source: 'Trader-entered live journal trades; not broker-verified',
    coverage: 'Recorded trades only; may omit trading or contain duplicates. Windows use close time, not entry time. Empty periods are unknown, not zero. Demo trades are excluded.',
    currency, pnl_basis: 'net of trader-reported costs', calendar: 'Server-local calendar; last 30 days is rolling',
    metric_conventions: 'Win rate is a fraction; win_rate_percent is the percentage. Average loss is a positive magnitude. Expectancy is net currency per recorded trade. Reward/risk compares average win with average loss.', max_drawdown_so_far: null };
  try {
    for (const [key, lo] of Object.entries(starts)) {
      if (!Number.isFinite(lo) || lo > time) { result[key] = null; continue; }
      const group = trades.filter(t => { const at = instant(t.closedAt); return at >= lo && at <= time; });
      result[key] = group.length ? statsFor(group, { currency, minorUnit: 2 }) : null;
    }
    return result;
  } catch (_) { return emptyStats('The supplied journal amounts could not be safely calculated.'); }
}

// Fetch bounded owner-only structured data, never journal notes or images.
async function loadJournalPerformance(userId, { now = new Date(), weekStart } = {}) {
  try {
    const Journal = require('../models/Journal');
    const sessions = await Journal.find({ userId, state: { $ne: 'PLANNED' }, sessionType: 'LIVE', 'performanceTrades.0': { $exists: true } })
      .select('state sessionType performanceTrades').sort({ createdAt: -1 }).limit(1001).lean();
    return buildJournalPerformanceStats({ sessions: sessions.slice(0, 1000), truncated: sessions.length > 1000, now, weekStart });
  } catch (_) { return emptyStats('Journal trade records could not be loaded.'); }
}
module.exports = { buildPerformanceStats, buildJournalPerformanceStats, loadJournalPerformance };
