const mongoose = require('mongoose');

const JournalSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  asset: {
    type: String,
    required: true,
    default: 'General'
  },
  timeframe: {
    type: String,
    default: 'N/A'
  },
  notes: {
    // Two-stage document: the PLAN stage saves the doc before any notes
    // exist — notes are enforced at the RECORD stage (controller), not here.
    type: String,
    default: ''
  },
  emotion: {
    type: String,
    default: 'Neutral'
  },
  ruleCompliance: {
    type: Boolean,
    default: true
  },
  violations: [{
    type: String
  }],
  sessionScore: {
    type: Number,
    default: 50,
    min: 0,
    max: 100
  },
  direction: {
    type: String,
    default: 'Live Trade'
  },
  outcome: {
    type: String,
    default: 'No Trade',
    enum: ['Win', 'Loss', 'Breakeven', 'No Trade', 'Pending']
  },
  rrAchieved: {
    type: String,
    default: null
  },
  pipsGained: {
    type: String,
    default: null
  },
  hasChartImage: {
    type: Boolean,
    default: false
  },
  // Owner-only screenshot ("THE CHART — AS RECORDED"): bytes live inside the
  // session document and are served only through the owner-gated route —
  // never via the public static dir.
  chartImage: {
    data: { type: Buffer, default: null },
    contentType: { type: String, default: null }
  },
  chartImages: [{
    data: { type: Buffer, default: null },
    contentType: { type: String, default: null }
  }],

  // ── V2 SESSION EXTENSION (config/App.js B5) ─────────────────────
  // All fields optional: legacy journal entries remain valid Sessions
  // with the plan stage empty ("no plan" = reduced Process evidence,
  // never a punishment).
  sessionType: {
    type: String,
    enum: ['LIVE', 'BACKTEST', 'STUDY'],
    default: 'LIVE'
  },
  state: {
    type: String,
    enum: ['PLANNED', 'RECORDED', 'REFLECTED', 'ANALYZED'],
    default: 'RECORDED'
  },
  plan: {
    setup: { type: String, default: '' },
    entryCondition: { type: String, default: '' },
    invalidation: { type: String, default: '' },
    predefinedRisk: { type: String, default: '' },
    emotionalState: { type: String, default: '' },
    confidence: { type: Number, default: null, min: 1, max: 10 },
    skipped: { type: Boolean, default: false },
    systemVersion: { type: Number, default: null },
    createdAt: { type: Date, default: null }
  },
  quickChecks: {
    followedPlan: {
      type: String,
      enum: ['YES', 'NO', 'NO_PLAN', 'NOT_MENTIONED'],
      default: 'NOT_MENTIONED'
    },
    withinEntryCriteria: {
      type: String,
      enum: ['YES', 'NO', 'NOT_MENTIONED'],
      default: 'NOT_MENTIONED'
    },
    respectedRisk: {
      type: String,
      enum: ['YES', 'NO', 'NOT_MENTIONED'],
      default: 'NOT_MENTIONED'
    }
  },
  // Raw answers, kept distinct from checks inferred by the scoring pipeline.
  reportedChecks: {
    followedPlan: { type: String, default: 'NOT_MENTIONED' },
    withinEntryCriteria: { type: String, default: 'NOT_MENTIONED' },
    respectedRisk: { type: String, default: 'NOT_MENTIONED' }
  },
  reflection: {
    whatHappened: { type: String, default: '' },
    followedProcess: { type: String, default: '' },
    learned: { type: String, default: '' },
    wouldChange: { type: String, default: '' },
    completedAt: { type: Date, default: null }
  },
  evidenceFlags: {
    // Session Integrity Layer (config/App.js B6b)
    beyondCadence: { type: Boolean, default: false },
    duplicateOf: { type: mongoose.Schema.Types.ObjectId, default: null },
    lowSignal: { type: Boolean, default: false },
    extracted: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  brokerVerification: {
    status: {
      type: String,
      enum: ['VERIFIED', 'REPORT_MATCHED', 'UNVERIFIED', 'STUDY_EXEMPT'],
      default: 'UNVERIFIED'
    },
    tradeHash: { type: String, default: '' },
    matchedInstrument: { type: String, default: '' },
    matchedDirection: { type: String, default: '' },
    entryPrice: { type: String, default: '' },
    exitPrice: { type: String, default: '' },
    openTime: { type: Date, default: null },
    closeTime: { type: Date, default: null },
    verifiedAt: { type: Date, default: null }
  },
  // Explicit individual closed-trade entries. These are trader
  // statements, not broker verification; never infer them from session checks.
  performanceTrades: [{
    instrument: { type: String, default: '', maxlength: 40 },
    environment: { type: String, enum: ['live', 'demo'], required: true },
    closedAt: { type: Date, required: true },
    utcOffsetMinutes: { type: Number, required: true },
    currency: { type: String, required: true },
    pnlMinor: { type: Number, required: true },
    riskMinor: { type: Number, default: null },
    ruleTag: { type: String, enum: ['followed', 'broke', 'unknown'], default: 'unknown' }
  }],

  // ── END V2 EXTENSION ────────────────────────────────────────────

  aiAnalysis: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Journal', JournalSchema);
