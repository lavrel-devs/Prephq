// Blog editor API. Area: "blog" (see utils/adminAccess.js). Sign-in and permissions are applied in routes/manifest.js.
const express = require('express');
const BlogPost = require('../../models/BlogPost');
const { isObjectId } = require('../../utils/validate');
const { preview } = require('../blog.public');

const router = express.Router();
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const slugify = t => str(t, 120).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 70).replace(/^-+|-+$/g, '') || 'post';
const fail = res => res.status(500).json({ error: 'Something went wrong. Try again.' });

function fields(b) {
  const out = { title: str(b.title, 120), summary: str(b.summary, 200), body: str(b.body, 40000), author: str(b.author, 60) || 'Wreddi', published: b.published === true };
  if (b.removeCover) Object.assign(out, { cover: '', coverType: '', hasCover: false });
  const img = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(b.cover || '');
  if (img) Object.assign(out, { coverType: img[1], cover: img[2], hasCover: true });
  return out;
}

router.get('/blog', async (req, res) => {
  try { res.json({ posts: await BlogPost.find({}).select('slug title published publishedAt updatedAt').sort({ updatedAt: -1 }).lean() }); }
  catch (e) { fail(res); }
});
router.get('/blog/:id', async (req, res) => {
  try {
    const p = isObjectId(req.params.id) && await BlogPost.findById(req.params.id).select('-cover').lean();
    if (!p) return res.status(404).json({ error: 'Post not found' });
    res.json({ post: p });
  } catch (e) { fail(res); }
});

// Renders what is in the editor right now. Nothing is saved.
router.post('/blog/preview', async (req, res) => {
  try {
    const b = req.body || {}, data = fields(b);
    const saved = isObjectId(b.id) ? await BlogPost.findById(b.id).select('slug publishedAt cover coverType').lean() : null;
    let cover = '';
    if (data.cover) cover = `data:${data.coverType};base64,${data.cover}`;
    else if (!b.removeCover && saved && saved.cover) cover = `data:${saved.coverType};base64,${saved.cover}`;
    res.json({ html: preview({ ...data, slug: saved && saved.slug, publishedAt: saved && saved.publishedAt }, cover) });
  } catch (e) { fail(res); }
});

async function save(req, res) {
  try {
    const data = fields(req.body || {});
    if (!data.title || !data.body) return res.status(400).json({ error: 'A post needs a title and some text.' });
    let post = null;
    if (req.params.id) {
      post = isObjectId(req.params.id) && await BlogPost.findById(req.params.id);
      if (!post) return res.status(404).json({ error: 'Post not found' });
      post.set(data);                                   // the slug never changes, so shared links keep working
    } else {
      const base = slugify(data.title);
      let slug = base;
      for (let i = 2; await BlogPost.exists({ slug }); i++) slug = `${base}-${i}`;
      post = new BlogPost({ ...data, slug });
    }
    if (post.published && !post.publishedAt) post.publishedAt = new Date();
    await post.save();
    res.json({ id: String(post._id), slug: post.slug });
  } catch (e) { fail(res); }
}
router.post('/blog', save);
router.put('/blog/:id', save);
router.delete('/blog/:id', async (req, res) => {
  try { if (isObjectId(req.params.id)) await BlogPost.deleteOne({ _id: req.params.id }); res.json({ success: true }); }
  catch (e) { fail(res); }
});

module.exports = router;
module.exports.slugify = slugify;
