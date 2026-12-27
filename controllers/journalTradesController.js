'use strict';

const Journal = require('../models/Journal');
const mongoose = require('mongoose');
function offsetLabel(minutes) {
  const sign = minutes < 0 ? '−' : '+';
  const n = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}
function displayTrade(t) {
  const date = new Date(t.closedAt);
  const offset = Number(t.utcOffsetMinutes);
  const local = new Date(date.getTime() + offset * 60000).toISOString().slice(0, 16);
  return { instrument: t.instrument || '', environment: t.environment, currency: t.currency,
    closedLocal: local, utcOffset: String(offset), offsetLabel: offsetLabel(offset),
    pnl: (t.pnlMinor / 100).toFixed(2), risk: t.riskMinor == null ? '' : (t.riskMinor / 100).toFixed(2), ruleTag: t.ruleTag, netConfirmed: '1' };
}
async function owned(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(404).send('Session not found.'); return null; }
  const session = await Journal.findOne({ _id: req.params.id, userId: req.session.user.id });
  if (!session) { res.status(404).send('Session not found.'); return null; }
  return session;
}
function findTrade(session, id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return session.performanceTrades.id(id);
}
async function getTrades(req, res) {
  const session = await owned(req, res); if (!session) return;
  const trades = Array.from(session.performanceTrades || []).map(t => ({ id: String(t._id), ...displayTrade(t) }));
  return res.render('session-trades', { user: req.session.user, session, trades, title: 'Journal trade results' });
}
async function deleteTrade(req, res) {
  const session = await owned(req, res); if (!session) return;
  const trade = findTrade(session, req.params.tradeId);
  if (!trade) return res.status(404).send('Trade not found.');
  // Replace the array so both MongoDB and the local compatibility server
  // persist the removal; Mongoose applies array version checks.
  session.performanceTrades = session.performanceTrades.filter(t => String(t._id) !== String(trade._id));
  try { await session.save(); }
  catch (e) {
    if (e && e.name === 'VersionError') return res.status(409).send('This session changed in another tab. Reload it before trying again.');
    throw e;
  }
  return res.redirect(`/dashboard/sessions/${session._id}/trades`);
}
module.exports = { getTrades, deleteTrade, displayTrade };
