const mongoose = require('mongoose');

// ── CosmeticItem ──────────────────────────────────────────────
// Profile cosmetics, unlocked by rank (see services/rewards.service.js). No image uploads:
// a badge is an emoji shown next to the student's name, a frame is a CSS color or gradient
// drawn around their avatar.
const CosmeticItemSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  type:        { type: String, enum: ['badge', 'frame'], required: true },
  value:       { type: String, required: true }, // badge: emoji/glyph; frame: CSS gradient/color string
  minRank:     { type: Number, default: 2, min: 1, max: 6 }, // rank level that unlocks it (1 = Rookie)
  price:       { type: Number, default: 0, min: 0 },         // unused; kept for items bought before rank unlocks
  builtIn:     { type: Boolean, default: false },
  description: { type: String, default: '' },
  active:      { type: Boolean, default: true }, // inactive items stay usable by anyone who bought them

  createdBy: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('CosmeticItem', CosmeticItemSchema);
