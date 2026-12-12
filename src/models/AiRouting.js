const mongoose = require('mongoose');

// ── AiRouting ─────────────────────────────────────────────────
// v1.20. One document (key: 'global'): which AI provider/model the admin chose for each job (chat, questions, notes, ocr).
// Validated by services/aiRouting.logic.js before it is saved. No document = everything on "auto" (the old behaviour).
const Route = { _id: false, provider: { type: String, default: 'auto' }, model: { type: String, default: '' }, fallback: { type: Boolean, default: true } };

const AiRoutingSchema = new mongoose.Schema({
  key: { type: String, unique: true, default: 'global' },
  chat: Route, questions: Route, notes: Route, ocr: Route,
  updatedAt: { type: Date, default: Date.now },
  updatedBy: { type: String, default: '' },
}, { minimize: false });

module.exports = mongoose.model('AiRouting', AiRoutingSchema);
