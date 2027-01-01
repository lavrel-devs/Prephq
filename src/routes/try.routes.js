// Five questions a visitor can answer before signing up. The set only changes once a day,
// so repeated requests cannot be used to copy the question bank.
const express = require('express');
const rateLimit = require('express-rate-limit');
const Question = require('../models/Question');

const router = express.Router();
const COURSE = () => process.env.TRY_COURSE || 'gst101';
let cache = { key: '', list: [] };

// same five for everyone on a given day
function pickDaily(ids, day, n = 5) {
  if (!ids.length) return [];
  const start = (day * n) % ids.length;
  return Array.from({ length: Math.min(n, ids.length) }, (_, i) => ids[(start + i) % ids.length]);
}

router.get('/questions', rateLimit({ windowMs: 60000, max: 20, standardHeaders: true, legacyHeaders: false }), async (req, res) => {
  try {
    const day = Math.floor((Date.now() + 3600000) / 86400000);   // Nigerian date
    const key = `${COURSE()}:${day}`;
    if (cache.key !== key) {
      const ids = (await Question.find({ course: COURSE() }).select('_id').sort({ _id: 1 }).lean()).map(x => x._id);
      const chosen = pickDaily(ids, day);
      const list = await Question.find({ _id: { $in: chosen } }).select('q opts ans exp').lean();
      if (list.length) cache = { key, list: list.map(x => ({ q: x.q, opts: x.opts, ans: x.ans, exp: x.exp || '' })) };
      else return res.json({ course: COURSE(), questions: [] });
    }
    res.json({ course: COURSE(), questions: cache.list });
  } catch (e) { res.status(500).json({ error: 'Could not load questions. Try again.' }); }
});

module.exports = router;
module.exports.pickDaily = pickDaily;
