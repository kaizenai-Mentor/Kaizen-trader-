'use strict';
// Local-only, fixed-vocabulary keyword summaries. They never include journal
// text and do NOT establish what happened, whether rules were followed, or
// why the trader acted. Hypotheticals and negations can match too.
const TOPICS = Object.freeze([
  ['plan_or_rules', /\b(?:plan(?:s|ned|ning)?|rules?|checklists?|criteria)\b/i],
  ['risk_or_limits', /\b(?:risk|drawdown|limits?|position\s+siz(?:e|ing)|lot\s+size|stop[ -]?loss)\b/i],
  ['entry_or_exit', /\b(?:entr(?:y|ies)|entered|exits?|exited|trigger(?:s|ed)?)\b/i],
  ['timing_or_waiting', /\b(?:wait(?:s|ed|ing)?|patien(?:t|ce)|rushed?|rushing|hurried|early|late)\b/i],
  ['learning_or_review', /\b(?:learn(?:ed|ing)?|lesson(?:s)?|review(?:ed|ing)?|reflect(?:ed|ion)?)\b/i]
]);
function sessionTopics(session) {
  if (!session) return [];
  const reflection = session.reflection || {};
  const text = [session.notes, reflection.whatHappened, reflection.followedProcess, reflection.learned, reflection.wouldChange]
    .filter(v => typeof v === 'string').join('\n');
  return TOPICS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}
function topicCounts(sessions) {
  const counts = {};
  for (const session of sessions || []) for (const name of sessionTopics(session)) counts[name] = (counts[name] || 0) + 1;
  return counts;
}
module.exports = { sessionTopics, topicCounts };
