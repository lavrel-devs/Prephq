const express = require('express');
const Student = require('../models/Student');
const Question = require('../models/Question');
const FlashcardProgress = require('../models/FlashcardProgress');
const { requireStudent } = require('../middleware/auth');
const { generateQuiz } = require('../services/groq.service');
const { checkDailyLimit, incrementDailyUsage, usageSnapshot } = require('../services/tier.service');
const { requireFeature } = require('../services/entitlements.service');
const FlashcardSet = require('../models/FlashcardSet');
const Course = require('../models/Course');
const { courseMatchFilter } = require('../utils/courseMatch');
const { isObjectId } = require('../utils/validate');
const { withLock } = require('../utils/lock');

const FLASHCARD_GEN_COUNT = 10;

const router = express.Router();
// Mounted at its own dedicated '/api/flashcards' prefix in server.js
// (not the shared '/api' prefix), so a blanket requireStudent here is
// safe — there are no public routes sharing this prefix to shadow.
router.use(requireStudent);

// Access is decided by the central entitlement rules (Premium, or the Free-plan
// "Flashcards" switch) — enforced here on every data route, not just by hiding the tab.
const gate = requireFeature('flashcards');
async function loadStudent(req, res, next) {
  try {
    const student = await Student.findOne({ matric: req.student.sub });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    req._student = student;
    next();
  } catch (e) { res.status(500).json({ error: e.message }); }
}
const requirePaidTier = [gate, loadStudent];

// A course can be written as key ("chm102") or code ("CHM102") depending on which
// screen/tool wrote a record. Return every spelling so lookups can't silently miss.
const spellings = (list) => [...new Set(list.flatMap(c => {
  const t = String(c).trim();
  return [t, t.toLowerCase().replace(/[^a-z0-9]/g, ''), t.toUpperCase()];
}))];

// GET /api/flashcards/due?courses=CHM142,PHY102 — cards due for review
// right now across the student's selected courses, oldest-due first,
// topped up with never-reviewed cards from the bank so the deck never
// runs dry just because nothing has technically come "due" yet.
router.get('/due', ...requirePaidTier, async (req, res) => {
  try {
    const matric = req.student.sub;
    const courses = String(req.query.courses || '').split(',').map(c => c.trim()).filter(Boolean);
    if (!courses.length) return res.status(400).json({ error: 'courses query param is required' });

    if (courses.length > 20) return res.status(400).json({ error: 'Too many courses' });
    const courseVariants = spellings(courses);

    const progressDue = await FlashcardProgress.find({
      matric, course: { $in: courseVariants }, dueDate: { $lte: new Date() },
    }).sort({ dueDate: 1 }).limit(40).lean();

    const seenIds = progressDue.map(p => p.questionId);
    const dueQuestions = await Question.find({ _id: { $in: seenIds } }).lean();
    const dueMap = new Map(dueQuestions.map(q => [String(q._id), q]));

    const cards = progressDue
      .map(p => dueMap.get(String(p.questionId)))
      .filter(Boolean)
      .map(q => ({ id: q._id, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, tag: q.tag, course: q.course, isNew: false }));

    // Top up with fresh (never-reviewed) cards if the due pile is thin.
    if (cards.length < 15) {
      const excludeIds = await FlashcardProgress.find({ matric, course: { $in: courseVariants } }).distinct('questionId');
      // Questions store the course as key or code depending on who wrote them — match both.
      const filters = await Promise.all(courses.slice(0, 20).map(c => courseMatchFilter(c)));
      const fresh = await Question.find({ $or: filters.flatMap(f => f.$or), _id: { $nin: excludeIds } })
        .limit(15 - cards.length).lean();
      cards.push(...fresh.map(q => ({ id: q._id, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, tag: q.tag, course: q.course, isNew: true })));
    }

    // No automatic AI generation here on purpose — if the bank is dry,
    // the student sees an honest "all caught up" state and chooses for
    // themselves whether to generate more, via
    // POST /api/flashcards/generate. Never triggered for them based on
    // performance, wrong answers, or anything else — it's their call.
    // `courses` is echoed back so the client can verify the deck belongs to the course it asked for.
    res.json({ cards, dueCount: progressDue.length, courses });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/flashcards/generate  { course, count? }
// Student-initiated, on demand, for any course they choose — never
// triggered automatically by the app (not tied to weak topics, wrong
// answers, or a dry deck). No credit cost: each plan has its own daily
// limit on generations (tiers.*.dailyFlashcards). Saved straight into the real Question bank, so it
// also benefits future quizzes for every student on that course.
router.post('/generate', ...requirePaidTier, (req, res) =>
  withLock(`quizgen:${req.student.sub}`, () => generateHandler(req, res)));

async function generateHandler(req, res) {
  try {
    const matric = req.student.sub;
    const student = req._student;
    const rawCourse = String(req.body.course || '').trim();
    if (!rawCourse) return res.status(400).json({ error: 'course is required' });
    // Generated cards go into the SHARED question bank, so the course must be a real one
    // (previously any typed string created a junk course visible to everyone).
    const courseDoc = await Course.findOne({ key: rawCourse.toLowerCase().replace(/[^a-z0-9]/g, '') }).lean();
    if (!courseDoc) return res.status(400).json({ error: `Unknown course "${rawCourse.slice(0, 40)}"` });
    const course = courseDoc.key;
    const count = Math.min(Math.max(parseInt(req.body.count) || FLASHCARD_GEN_COUNT, 5), 20);
    const topic = typeof req.body.topic === 'string' ? req.body.topic.trim().slice(0, 80) : '';

    try {
      await checkDailyLimit(student, 'flashcards');
    } catch (e) {
      if (e.code === 'LIMIT_REACHED') {
        return res.status(403).json({ error: e.message, code: 'LIMIT_REACHED' });
      }
      throw e;
    }

    let generated;
    try {
      generated = await generateQuiz({ course: courseDoc.courseCode, difficulty: 'medium', count, ...(topic ? { studyMaterial: `Focus on the topic: ${topic}` } : {}) });
    } catch (e) {
      const status = e.code === 'GROQ_NOT_CONFIGURED' ? 503 : 502;
      return res.status(status).json({ error: e.message, code: e.code || 'GROQ_ERROR' });
    }
    if (!generated.questions || !generated.questions.length) {
      return res.status(502).json({ error: 'AI did not return any usable questions. Try again.', code: 'GROQ_EMPTY' });
    }

    const created = await Question.insertMany(generated.questions.map(q => ({
      course, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, tag: 'AI Generated',
    })));
    // Counted only once the cards exist, so a failed attempt doesn't use up the day's allowance.
    await incrementDailyUsage(student, 'flashcards');
    const usage = (await usageSnapshot(student)).flashcards;

    // Permanent record tying this generated set to the student AND the course it was requested for.
    let set = null;
    try {
      set = await FlashcardSet.create({
        matric, courseKey: courseDoc.key, courseCode: courseDoc.courseCode, courseTitle: courseDoc.courseTitle || '',
        topic, questionIds: created.map(q => q._id), model: generated.model || '',
      });
    } catch (e) { console.error('[flashcards] set record failed:', e.message); }

    const cards = created.map(q => ({
      id: q._id, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, tag: q.tag,
      course: q.course, courseCode: courseDoc.courseCode, isNew: true, aiGenerated: true,
    }));
    res.status(201).json({
      cards, usage,
      // The client checks this against the course it asked for before showing anything.
      set: { id: set ? set._id : null, courseKey: courseDoc.key, courseCode: courseDoc.courseCode, courseTitle: courseDoc.courseTitle || '', topic, createdAt: set ? set.createdAt : new Date() },
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
}

// POST /api/flashcards/review  { questionId, course, quality }
// quality: 0 = Again, 1 = Hard, 2 = Good, 3 = Easy — drives a simple
// SM-2-style schedule. "Again" always resets the card to be seen
// again within the same day; everything else grows the interval.
router.post('/review', requirePaidTier, async (req, res) => {
  try {
    const matric = req.student.sub;
    const { questionId, course, quality } = req.body;
    if (!isObjectId(questionId) || typeof course !== 'string' || !course.trim() || ![0, 1, 2, 3].includes(quality))
      return res.status(400).json({ error: 'questionId, course, and quality (0-3) are required' });

    // Upsert: two rapid first reviews of one card used to collide on the unique index (500).
    const p = await FlashcardProgress.findOneAndUpdate(
      { matric, questionId },
      { $setOnInsert: { course: course.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30) } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (quality === 0) {
      p.repetitions = 0;
      p.interval = 0;
      p.easeFactor = Math.max(1.3, p.easeFactor - 0.2);
      p.dueDate = new Date(Date.now() + 10 * 60 * 1000); // resurface in 10 minutes
    } else {
      p.repetitions += 1;
      p.easeFactor = Math.max(1.3, p.easeFactor + (0.1 - (3 - quality) * (0.08 + (3 - quality) * 0.02)));
      if (p.repetitions === 1) p.interval = quality === 1 ? 1 : quality === 2 ? 2 : 4;
      else p.interval = Math.max(p.interval + 1, Math.round(p.interval * p.easeFactor)); // always grows — rounding used to freeze 1-day cards at 1 day forever
      p.dueDate = new Date(Date.now() + p.interval * 24 * 60 * 60 * 1000);
    }
    p.lastReviewed = new Date();
    p.lastQuality = quality;
    await p.save();

    res.json({ interval: p.interval, dueDate: p.dueDate, easeFactor: p.easeFactor });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/flashcards/stats?courses=... — quick counts for a summary
// badge (how many cards are due today per course), used on the home
// screen entry point into the flashcards feature.
router.get('/stats', ...requirePaidTier, async (req, res) => {
  try {
    const matric = req.student.sub;
    const courses = String(req.query.courses || '').split(',').map(c => c.trim()).filter(Boolean);
    const dueCount = !courses.length ? 0 : await FlashcardProgress.countDocuments({
      matric, course: { $in: spellings(courses) }, dueDate: { $lte: new Date() },
    });
    res.json({ dueCount, courses });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
