const mongoose = require('mongoose');

// One code that several students can each redeem once, for a few days of Premium.
const GiveawaySchema = new mongoose.Schema({
  code:       { type: String, required: true, unique: true, uppercase: true },
  days:       { type: Number, required: true },
  maxUses:    { type: Number, required: true },
  used:       { type: Number, default: 0 },
  redeemedBy: { type: [String], default: [] },
  expiresAt:  { type: Date, required: true },
  note:       { type: String, default: '' },
  revoked:    { type: Boolean, default: false },
  createdBy:  { type: String, default: '' },
  createdAt:  { type: Date, default: Date.now },
}, { versionKey: false });

module.exports = mongoose.model('Giveaway', GiveawaySchema);
