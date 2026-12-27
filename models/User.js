const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const UserSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    minlength: 6,
    default: null
  },
  googleId: {
    type: String,
    default: null
  },
  authMethod: {
    type: String,
    enum: ['password', 'google', 'email-link'],
    default: 'password'
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  termsAcceptedAt: {
    type: Date,
    default: null
  },
  otp: {
    code: { type: String, default: null },
    expiresAt: { type: Date, default: null }
  },
  // Optional, trader-provided coaching profile. Unknown is null/empty, not zero.
  method: { type: String, default: '', maxlength: 160 },
  // Trader-selected self-assessment, not a score or automatic classification.
  traderStage: { type: String, enum: ['', 'starting', 'learning', 'disciplined', 'consistent', 'developed'], default: '' },
  methodDetails: {
    timeZone: { type: String, default: '', maxlength: 120 },
    stopRule: { type: String, default: '', maxlength: 2000 },
    maxTradesPerSession: { type: Number, default: null, min: 1, validate: v => v == null || Number.isInteger(v) }
  },
  country: { type: String, default: '', enum: ['', 'NG'] },
  limits: {
    maxTradesPerDay: { type: Number, default: null, min: 1, validate: v => v == null || Number.isInteger(v) },
    maxLossesPerDay: { type: Number, default: null, min: 1, validate: v => v == null || Number.isInteger(v) },
    dailyLossLimit: { type: Number, default: null, min: 0.01, max: 100 },
    maxDrawdown: { type: Number, default: null, min: 0.01, max: 100 },
    riskPerTrade: { type: Number, default: null, min: 0.01, max: 100 }
  },
  tradingStyle: {
    riskPerTrade: { type: String, default: '' },
    dailyDrawdown: { type: String, default: '' },
    tradingEdge: { type: String, default: '' },
    entryRule: { type: String, default: '' },
    stopLossRule: { type: String, default: '' },
    takeProfitRule: { type: String, default: '' },
    emotionalTriggers: { type: String, default: '' },
    maxDailyTrades: { type: String, default: '' },
    markets: { type: String, default: '' },
    maxPositionSize: { type: String, default: '' }
  },
  rules: [
    {
      name: String,
      value: String,
      active: { type: Boolean, default: true }
    }
  ],
  disciplineScore: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  streak: {
    type: Number,
    default: 0
  },
  streakFreezeAvailable: {
    type: Boolean,
    default: true
  },
  streakFreezeUsedAt: {
    type: Date,
    default: null
  },
  // ── V2 fields (additive; config/App.js B6 transition mechanics) ──
  v1CutoverAt: {
    type: Date,
    default: null
  },
  v1ExtractedAt: {
    type: Date,
    default: null
  },
  v1Evidence: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  scoreCutoverShownAt: {
    type: Date,
    default: null
  },
  // D1: one-time "How your KAIZEN Score works" intro for V2-era accounts
  scoreIntroShownAt: {
    type: Date,
    default: null
  },
  zaUserId: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  referredBy: {
    type: String,
    default: null
  },
  referralCount: {
    type: Number,
    default: 0
  },
  referralCode: {
    type: String,
    default: null
  },
  badges: [{
    id: { type: String },
    name: { type: String },
    description: { type: String },
    earnedAt: { type: Date, default: Date.now }
  }],
  // One-time Read-Only Broker Connection (MT4/MT5 Investor Password or Read-Only API Key):
  // Stores only read-only connection metadata + hashed token so KAIZEN can auto-skim
  // trade executions whenever the trader logs a new LIVE session.
  brokerConnection: {
    active: { type: Boolean, default: false },
    platform: { type: String, default: '' }, // e.g. 'MT5 Investor (Read-Only)', 'MT4 Investor (Read-Only)', 'Read-Only Broker API'
    server: { type: String, default: '' },   // e.g. 'FTMO-Server', 'Exness-MT5Real'
    maskedAccount: { type: String, default: '' }, // e.g. '****837'
    credentialHash: { type: String, default: '' },
    connectedAt: { type: Date, default: null },
    lastSkimmedAt: { type: Date, default: null }
  },
  // Privacy-first broker trade history (MT4/MT5/cTrader/TradingView import):
  // Never stores account numbers, logins, bank info, dollar balances, or lot sizes.
  brokerTrades: [{
    tradeHash: { type: String },
    instrument: { type: String },
    direction: { type: String },
    openTime: { type: Date, default: null },
    closeTime: { type: Date, default: null },
    entryPrice: { type: String, default: '' },
    stopLoss: { type: String, default: '' },
    takeProfit: { type: String, default: '' },
    exitPrice: { type: String, default: '' },
    outcome: { type: String, default: 'No Trade' },
    rrAchieved: { type: String, default: '' },
    matchedSessionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    importedAt: { type: Date, default: Date.now }
  }],
  tradingStyleHistory: [{
    riskPerTrade: String,
    dailyDrawdown: String,
    tradingEdge: String,
    entryRule: String,
    stopLossRule: String,
    emotionalTriggers: String,
    maxDailyTrades: String,
    markets: String,
    maxPositionSize: String,
    savedAt: Date
  }]
}, { timestamps: true });

UserSchema.pre('save', async function(next) {
  if (!this.isModified('password') || !this.password) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

UserSchema.methods.comparePassword = async function(candidatePassword) {
  if (!this.password) return false;
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', UserSchema);
