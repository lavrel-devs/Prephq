// An admin email to many students. `pending` is the queue, so a send can continue after the daily limit or a restart.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  key:      { type: String, required: true, unique: true },  // the same subject + message can never be queued again
  subject:  String,
  message:  String,
  audience: String,
  createdBy: String,
  status:   { type: String, enum: ['sending', 'done', 'stopped'], default: 'sending' },
  pending:  { type: [String], default: [] },                 // matric numbers still to send
  total:    { type: Number, default: 0 },
  sent:     { type: Number, default: 0 },
  skipped:  { type: Number, default: 0 },                    // no longer allowed by the time their turn came
  failed:   { type: Number, default: 0 },
  lastError: { type: String, default: '' },
  cancelled: { type: Number, default: 0 },                   // still waiting when an admin pressed Stop
  failures: { type: [{ _id: false, matric: String, error: String, at: Date }], default: [] }, // newest 500
  createdAt: { type: Date, default: Date.now },
});
module.exports = mongoose.model('MailCampaign', schema);
