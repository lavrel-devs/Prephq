const mongoose = require('mongoose');

// Persistent overnight question-generation job. It survives a closed admin tab and server restart.
const QuestionJobSchema = new mongoose.Schema({
  scope: { type: String, enum: ['course', 'all'], default: 'course' },
  status: { type: String, enum: ['queued', 'running', 'done', 'cancelled', 'failed'], default: 'queued', index: true },
  message: { type: String, default: '' },
  current: { type: String, default: '' },
  waitUntil: { type: Date, default: null },
  items: [{
    courseKey: String, code: String, topic: String,
    target: { type: Number, default: 10 },
    status: { type: String, default: 'pending' }, // pending | running | done | skipped | failed
    generated: { type: Number, default: 0 }, queued: { type: Number, default: 0 }, duplicates: { type: Number, default: 0 },
    error: { type: String, default: '' },
  }],
  counts: { total: { type: Number, default: 0 }, done: { type: Number, default: 0 }, skipped: { type: Number, default: 0 }, failed: { type: Number, default: 0 } },
  createdBy: { type: String, default: '' },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
}, { timestamps: true });

QuestionJobSchema.index({ status: 1, createdAt: -1 });
module.exports = mongoose.model('QuestionJob', QuestionJobSchema);
