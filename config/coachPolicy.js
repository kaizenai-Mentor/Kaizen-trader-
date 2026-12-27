'use strict';
// Thresholds are product decisions, not medical or trading advice.
module.exports = Object.freeze({
  repeatedMistakes30d: 3,
  scoreFallingWeeks: 2,
  daysSinceLastJournal: 3,
  highDrawdownUsedPercent: 70,
  consecutiveMaxLossDays: 3,
  newTraderSessions: 5,
  recentSessions: 5,
  patternWindowDays: 30,
  scoreHistoryDays: 28
});
