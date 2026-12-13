const express = require('express');
const SourcePage = require('../../models/SourcePage');
const Course = require('../../models/Course');
const Question = require('../../models/Question');
const CourseNote = require('../../models/CourseNote');
const AIQuestionReview = require('../../models/AIQuestionReview');
const { requireAdmin } = require('../../middleware/auth');
const { isObjectId, normCourseKey } = require('../../utils/validate');
const { courseMatchFilter } = require('../../utils/courseMatch');
const L = require('../../services/sourcePages.logic');
const { ocrPage } = require('../../services/groq.service');

const router = express.Router();
router.use(requireAdmin);
// "courses" area - enforced by adminGate (utils/adminAccess.js).

// POST /source-pages/ocr  { image: data:image/...;base64,... }
// Legacy explicit AI fallback. The normal admin source UI uses bundled local Tesseract.js instead, so scanned pages
// do not consume provider credits or leave the browser. The page image is transient and is never persisted here either.
router.post('/source-pages/ocr', async (req, res) => {
  try {
    const image = req.body && req.body.image;
    if (typeof image !== 'string' || image.length > 30 * 1024 * 1024) return res.status(400).json({ error: 'That scanned page image is too large' });
    const out = await ocrPage({ image });
    res.json({ text: out.text, provider: out.provider, model: out.model });
  } catch (e) {
    const status = e.code === 'OCR_INVALID_IMAGE' ? 400 : 502;
    res.status(status).json({ error: e.message || 'Could not read the scanned page', code: e.code || 'OCR_FAILED' });
  }
});

// GET /api/admin/source-pages?course=<key|code>
// One row per source: page count, characters, how it was read, last saved.
router.get('/source-pages', async (req, res) => {
  try {
    const match = req.query.course ? { courseKey: normCourseKey(req.query.course) } : {};
    const rows = await SourcePage.aggregate([
      { $match: match },
      { $group: { _id: { courseKey: '$courseKey', sourceName: '$sourceName' },
          pages: { $sum: 1 }, chars: { $sum: { $strLenCP: '$text' } }, topic: { $last: '$topic' },
          digital: { $sum: { $cond: [{ $eq: ['$method', 'digital'] }, 1, 0] } },
          ocr: { $sum: { $cond: [{ $eq: ['$method', 'ocr'] }, 1, 0] } },
          manual: { $sum: { $cond: [{ $eq: ['$method', 'manual'] }, 1, 0] } },
          firstPage: { $min: '$pageNumber' }, lastPage: { $max: '$pageNumber' }, updatedAt: { $max: '$updatedAt' } } },
      { $sort: { updatedAt: -1 } }, { $limit: 500 },
    ]);
    res.json(rows.map(r => ({ courseKey: r._id.courseKey, sourceName: r._id.sourceName, topic: r.topic || '', pages: r.pages, chars: r.chars,
      digital: r.digital, ocr: r.ocr, manual: r.manual, firstPage: r.firstPage, lastPage: r.lastPage, updatedAt: r.updatedAt })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/source-pages/pages?course=&source=  - the pages of one source, in order
router.get('/source-pages/pages', async (req, res) => {
  try {
    const courseKey = normCourseKey(req.query.course), sourceName = L.cleanName(req.query.source, 120);
    if (!courseKey || !sourceName) return res.status(400).json({ error: 'Course and source are required' });
    res.json(await SourcePage.find({ courseKey, sourceName }).sort({ pageNumber: 1 }).select('-hash').lean());
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/source-pages/export?course=<key|code> — restore-friendly course backup.
// Theory questions are intentionally excluded from this workflow.
router.get('/source-pages/export', async (req, res) => {
  try {
    const courseKey = normCourseKey(req.query.course);
    const course = await Course.findOne({ key: courseKey }).select('-__v').lean();
    if (!course) return res.status(400).json({ error: 'Pick an existing course' });
    const [sourcePages, questions, notes, reviewDrafts] = await Promise.all([
      SourcePage.find({ courseKey, approvedBy: { $nin: ['', null] } }).sort({ sourceName: 1, pageNumber: 1 }).select('-hash -__v').lean(),
      Question.find(await courseMatchFilter(courseKey)).sort({ createdAt: 1 }).select('-__v').lean(),
      CourseNote.find({ courseKey }).sort({ order: 1, createdAt: 1 }).select('-__v').lean(),
      AIQuestionReview.find({ courseKey, kind: 'mcq' }).sort({ createdAt: 1 }).select('-__v').lean(),
    ]);
    const bundle = { format: 'wreddi-course-backup', version: 1, exportedAt: new Date().toISOString(), includes: ['approved-source-pages', 'mcq-question-bank', 'course-notes', 'mcq-ai-review-drafts'], excludes: ['theory-questions'], course, sourcePages, questions, notes, reviewDrafts };
    const name = `${course.courseCode || courseKey}-wreddi-backup-${new Date().toISOString().slice(0, 10)}.json`.replace(/[^A-Za-z0-9._-]/g, '_');
    res.set('Content-Type', 'application/json; charset=utf-8').set('Content-Disposition', `attachment; filename="${name}"`).send(JSON.stringify(bundle, null, 2));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/source-pages  { course, sourceName, topic, pages:[{ pageNumber, text, method }] }
// Saves approved pages. A page that is already saved is replaced (so re-uploading a corrected PDF updates it); one whose
// text is unchanged is counted as unchanged and left alone.
router.post('/source-pages', async (req, res) => {
  try {
    const courseKey = normCourseKey(req.body && req.body.course);
    if (!courseKey || !(await Course.exists({ key: courseKey }))) return res.status(400).json({ error: 'Pick an existing course' });
    const v = L.validateSave(req.body); if (v.error) return res.status(400).json({ error: v.error });
    const { sourceName, topic, pages } = v.value;
    const existing = await SourcePage.find({ courseKey, sourceName, pageNumber: { $in: pages.map(p => p.pageNumber) } }).select('pageNumber hash').lean();
    const have = new Map(existing.map(e => [e.pageNumber, e.hash]));
    let added = 0, updated = 0, unchanged = 0; const ops = [];
    for (const p of pages) {
      const hash = L.textHash(p.text);
      if (have.has(p.pageNumber) && have.get(p.pageNumber) === hash) { unchanged++; continue; }
      have.has(p.pageNumber) ? updated++ : added++;
      ops.push({ updateOne: {
        filter: { courseKey, sourceName, pageNumber: p.pageNumber },
        update: { $set: { text: p.text, method: p.method, model: p.model || '', hash, topic, approvedBy: String(req.admin && req.admin.sub || '').slice(0, 80) },
                  $setOnInsert: { courseKey, sourceName, pageNumber: p.pageNumber } },
        upsert: true } });
    }
    if (ops.length) await SourcePage.bulkWrite(ops, { ordered: false });
    res.status(201).json({ added, updated, unchanged });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/admin/source-pages/:id  { text, topic? }  - fix a saved page
router.put('/source-pages/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Page not found' });
    const text = L.cleanText(req.body && req.body.text);
    if (!text) return res.status(400).json({ error: 'The page needs some text' });
    if (text.length > L.MAX_PAGE_CHARS) return res.status(400).json({ error: 'That page is too long' });
    const set = { text, hash: L.textHash(text), method: 'manual', approvedBy: String(req.admin && req.admin.sub || '').slice(0, 80) };
    if (req.body && typeof req.body.topic === 'string') set.topic = L.cleanName(req.body.topic, 100);
    const p = await SourcePage.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).select('-hash');
    if (!p) return res.status(404).json({ error: 'Page not found' });
    res.json(p);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/source-pages/:id
router.delete('/source-pages/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Page not found' });
    const r = await SourcePage.findByIdAndDelete(req.params.id);
    if (!r) return res.status(404).json({ error: 'Page not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/source-pages?course=&source=  - remove a whole source
router.delete('/source-pages', async (req, res) => {
  try {
    const courseKey = normCourseKey(req.query.course), sourceName = L.cleanName(req.query.source, 120);
    if (!courseKey || !sourceName) return res.status(400).json({ error: 'Course and source are required' });
    const r = await SourcePage.deleteMany({ courseKey, sourceName });
    res.json({ ok: true, deleted: r.deletedCount || 0 });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
