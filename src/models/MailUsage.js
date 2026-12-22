// One row per provider per day: how many emails were sent.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String,                 // "resend:2026-12-22" (UTC day)
  count: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
});
module.exports = mongoose.model('MailUsage', schema);
