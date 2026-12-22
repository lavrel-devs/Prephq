// One row per daily job per Nigerian day, so a restart or redeploy knows what has already been done.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String,                             // "daily-refresh:2027-01-05"
  startedAt: Date,
  doneAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
});
module.exports = mongoose.model('JobRun', schema);
