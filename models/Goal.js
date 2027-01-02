/**
 * models/Goal.js — improvement goals (owner directive 19 Oct 2026).
 *
 * Goals are trader-owned, including outcome aspirations. Historical metric
 * fields and progress entries remain for compatibility; they are not proof
 * of achievement. Journal context can update an existing session entry.
 */
const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const goalSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true },
  metric: {
    type: String,
    enum: ['RULE_COMPLIANCE', 'SESSIONS_PER_WEEK', 'RISK_LIMIT', 'JOURNAL_STREAK', 'PROP_FIRM', 'CUSTOM'],
    default: 'CUSTOM'
  },
  target: { type: Number, default: null },
  unit: { type: String, default: '' },
  cadence: { type: String, enum: ['WEEKLY', 'MONTHLY'], default: 'WEEKLY' },
  status: {
    type: String,
    enum: ['ACTIVE', 'PAUSED', 'ACHIEVED', 'ARCHIVED'],
    default: 'ACTIVE'
  },
  rationale: { type: String, default: '' },
  progressLog: [{
    at: { type: Date, default: Date.now },
    value: { type: Number, default: null },
    note: { type: String, default: '' },
    source: { type: String, enum: ['MANUAL', 'SESSION'], default: 'MANUAL' },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Journal', default: null },
    asset: { type: String, default: '' },
    setup: { type: String, default: '' },
    compliant: { type: Boolean, default: null },
    phase: { type: String, enum: ['RECORDED', 'REFLECTED'], default: 'RECORDED' }
  }],
  // Structured guidance cache is separate from the historical guidance text.
  guidanceCache: { type: Schema.Types.Mixed, default: null },
  guidance: { type: String, default: '' },
  guidanceAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('Goal', goalSchema);
