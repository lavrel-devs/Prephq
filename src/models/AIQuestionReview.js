const mongoose = require('mongoose');

// The admin's review queue for AI-written questions. Nothing here is shown to students until approved.
const AIQuestionReviewSchema = new mongoose.Schema({
  kind:       { type: String, enum: ['mcq', 'written'], required: true, index: true },
  course:     { type: String, required: true },
  courseKey:  { type: String, required: true, index: true },
  tag:        { type: String, default: '' },
  difficulty: { type: String, default: 'medium' },
  q:          { type: String, required: true },
  opts: { type: [String], default: undefined },
  ans:  { type: Number },
  exp:  { type: String, default: '' },
  rubric: { type: [{ _id: false, point: String, marks: Number }], default: undefined },
  model:  { type: String, default: '' },
  source:      { type: String, enum: ['student-ai', 'admin-ai'], required: true, index: true },
  submittedBy: { type: String, default: '' },
  grounded:    { type: Boolean, default: false },
  status:      { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  norm:        { type: String, required: true },
  createdAt:   { type: Date, default: Date.now, index: true },
  reviewedAt:  { type: Date, default: null },
  reviewedBy:  { type: String, default: '' },
  addedId:     { type: String, default: '' },
  note:        { type: String, default: '' },
}, { versionKey: false });

AIQuestionReviewSchema.index({ courseKey: 1, kind: 1, norm: 1 }, { unique: true });
AIQuestionReviewSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('AIQuestionReview', AIQuestionReviewSchema);
