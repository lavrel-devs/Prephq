// One live code per purpose + address. Only a hash of the code is stored.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String,                          // "signup:someone@x.com"
  subject: { type: String, default: '' }, // matric the code belongs to ('' at signup)
  codeHash: String,
  expiresAt: Date,
  attempts: { type: Number, default: 0 },
  sends: { type: Number, default: 0 },
  windowStart: Date,
  lastSentAt: Date,
  purgeAt: { type: Date, expires: 0 },  // row outlives the code so the hourly limit holds
});
module.exports = mongoose.model('EmailOtp', schema);
