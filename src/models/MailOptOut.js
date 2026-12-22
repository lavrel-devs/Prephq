// Addresses that opted out, per category. Checked before every non-essential email.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  category: { type: String, enum: ['reminder', 'promo'], required: true },
  createdAt: { type: Date, default: Date.now },
});
schema.index({ email: 1, category: 1 }, { unique: true });
module.exports = mongoose.model('MailOptOut', schema);
