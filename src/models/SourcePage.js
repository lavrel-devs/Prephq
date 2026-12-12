const mongoose = require('mongoose');

// v1.21. One approved page of text from a source document (a textbook, handout or past paper PDF).
// The PDF itself is never stored, only the text the admin checked and approved. Notes and questions are generated
// from these pages in later steps. `method` says how the text was read: 'digital' (free, read from the PDF's own text),
// 'ocr' (read from a scanned page by an AI model, `model` records which) or 'manual' (typed in).
const SourcePageSchema = new mongoose.Schema({
  courseKey:  { type: String, required: true, index: true },    // canonical Course.key, e.g. "chm102"
  topic:      { type: String, default: '' },
  sourceName: { type: String, required: true },
  pageNumber: { type: Number, required: true },
  text:       { type: String, required: true },
  method:     { type: String, enum: ['digital', 'ocr', 'manual'], default: 'digital' },
  model:      { type: String, default: '' },
  hash:       { type: String, default: '' },
  approvedBy: { type: String, default: '' },
}, { timestamps: true });

SourcePageSchema.index({ courseKey: 1, sourceName: 1, pageNumber: 1 }, { unique: true });

module.exports = mongoose.model('SourcePage', SourcePageSchema);
