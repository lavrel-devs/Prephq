// The readiness test a visitor can take before signing up. Each course's set changes once a day,
// so repeated requests cannot be used to copy the question bank.
// The public only ever sees questions from a small fixed pool. (The one-course-a-day limit is in public/try.html.)
const express = require('express');
const rateLimit = require('express-rate-limit');
const Question = require('../models/Question');
const Course = require('../models/Course');

const router = express.Router();
const SIZE = 10;
const POOL = 30;   // the most questions per course the public can ever see
const cache = new Map();   // "course:day" -> questions
let courseList = { at: 0, list: [] };

// same questions for everyone on a given day
function pickDaily(ids, day, n = SIZE) {
  if (!ids.length) return [];
  const start = (day * n) % ids.length;
  return Array.from({ length: Math.min(n, ids.length) }, (_, i) => ids[(start + i) % ids.length]);
}

// university courses with enough questions to give a fair score
async function testable() {
  if (Date.now() - courseList.at < 600000) return courseList.list;
  const [courses, counts] = await Promise.all([
    Course.find({ track: { $ne: 'secondary' } }).select('key courseCode courseTitle').lean(),
    Question.aggregate([{ $group: { _id: '$course', n: { $sum: 1 } } }]),
  ]);
  const have = new Map(counts.map(c => [c._id, c.n]));
  const list = courses.filter(c => have.get(c.key) >= SIZE).map(c => ({ key: c.key, code: c.courseCode || c.key.toUpperCase(), title: c.courseTitle || '' }))
    .sort((a, b) => a.code.localeCompare(b.code));
  courseList = { at: Date.now(), list };
  return list;
}

router.use(rateLimit({ windowMs: 60000, max: 60, standardHeaders: true, legacyHeaders: false }));

router.get('/courses', async (req, res) => {
  try { res.json({ courses: await testable() }); }
  catch (e) { res.status(500).json({ error: 'Could not load courses. Try again.' }); }
});

router.get('/questions', async (req, res) => {
  try {
    const course = (await testable()).find(c => c.key === String(req.query.course || ''));
    if (!course) return res.status(404).json({ error: 'That course has no test yet.' });
    const day = Math.floor((Date.now() + 3600000) / 86400000);   // Nigerian date
    const key = `${course.key}:${day}`;
    if (!cache.has(key)) {
      const ids = (await Question.find({ course: course.key }).select('_id').sort({ _id: 1 }).limit(POOL).lean()).map(x => x._id);
      const list = await Question.find({ _id: { $in: pickDaily(ids, day) } }).select('q opts ans tag').lean();
      if (cache.size > 200) cache.clear();
      cache.set(key, list.map(x => ({ id: String(x._id), q: x.q, opts: x.opts, ans: x.ans, tag: x.tag || '' })));
    }
    res.json({ course, questions: cache.get(key) });
  } catch (e) { res.status(500).json({ error: 'Could not load questions. Try again.' }); }
});

module.exports = router;
module.exports.pickDaily = pickDaily;
