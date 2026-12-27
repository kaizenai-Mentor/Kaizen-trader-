'use strict';
// Values are optional. Strict parsing prevents a malformed limit from
// silently becoming zero or an apparently valid, less restrictive limit.
function numberField(value, label, { integer = false, percent = false } = {}) {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (!(percent ? /^\d+(?:\.\d+)?%?$/ : /^\d+$/).test(text)) throw new Error(label + ' must be ' + (percent ? 'a number from 0.01 to 100' : 'a positive whole number') + '.');
  const n = Number(text.replace(/%$/, ''));
  if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isSafeInteger(n)) || (percent && (n < 0.01 || n > 100)) || (integer && n > 10000)) throw new Error(label + ' is outside the allowed range.');
  return n;
}
const STAGES = Object.freeze(['starting', 'learning', 'disciplined', 'consistent', 'developed']);
function selectedStage(value) {
  const stage = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return STAGES.includes(stage) ? stage : '';
}
function fromForm(body = {}) {
  const t = (key, max) => String(body[key] || '').trim().slice(0, max);
  const country = t('coachCountry', 8).toUpperCase();
  if (country && country !== 'NG') throw new Error('Choose a supported country or leave it blank.');
  const hasStage = Object.prototype.hasOwnProperty.call(body, 'traderStage');
  const stage = selectedStage(body.traderStage);
  if (hasStage && body.traderStage && !stage) throw new Error('Choose a listed trading stage or leave it blank.');
  return {
    ...(hasStage ? { traderStage: stage } : {}),
    method: t('method', 160),
    country,
    methodDetails: {
      timeZone: t('methodTimeZone', 120),
      stopRule: t('methodStopRule', 2000),
      maxTradesPerSession: numberField(body.maxTradesPerSession, 'Max trades per session', { integer: true })
    },
    limits: {
      maxTradesPerDay: numberField(body.maxDailyTrades, 'Max trades per day', { integer: true }),
      maxLossesPerDay: numberField(body.maxLossesPerDay, 'Max losses per day', { integer: true }),
      dailyLossLimit: numberField(body.dailyDrawdown, 'Daily loss limit', { percent: true }),
      maxDrawdown: numberField(body.maxDrawdown, 'Maximum drawdown', { percent: true }),
      riskPerTrade: numberField(body.riskPerTrade, 'Risk per trade', { percent: true })
    }
  };
}
module.exports = { STAGES, selectedStage, numberField, fromForm };
