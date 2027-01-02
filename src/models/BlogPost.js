const mongoose = require('mongoose');

// Public blog posts, written in the admin panel. `slug` is the shareable address: /blog/<slug>.
const BlogPostSchema = new mongoose.Schema({
  slug:        { type: String, required: true, unique: true },
  title:       { type: String, required: true, maxlength: 120 },
  summary:     { type: String, default: '', maxlength: 200 },
  body:        { type: String, required: true, maxlength: 40000 },
  author:      { type: String, default: 'Wreddi', maxlength: 60 },
  cover:       { type: String, default: '' },        // base64 image, resized in the browser before upload
  coverType:   { type: String, default: '' },
  hasCover:    { type: Boolean, default: false },
  published:   { type: Boolean, default: false },
  publishedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('BlogPost', BlogPostSchema);
