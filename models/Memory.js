const mongoose = require('mongoose');

const MemorySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  sessionData: {
    type: String,
    default: ''
  },
  response: {
    type: String,
    required: true
  },
  asset: {
    type: String,
    default: ''
  },
  // Internal note from a generated weekly review, used only for next week's review.
  weeklyNote: { type: String, default: '', maxlength: 500 },
  weeklyFocus: { type: String, default: '', maxlength: 240 },
  // Older notes may contain session excerpts; only this protocol is safe
  // to feed back into privacy-limited weekly reviews.
  weeklyProtocol: { type: String, default: '' },
  sessionScore: {
    type: Number,
    default: 0
  },
  type: {
    type: String,
    default: 'journal',
    enum: ['journal', 'psychology', 'trading']
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Memory', MemorySchema);
