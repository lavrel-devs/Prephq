// Saves rank points. The update only applies if nothing changed since the read, so two quizzes
// finishing together can't both claim the same cap space or the goal bonus.
const Student = require('../models/Student');
const { earn, decay } = require('./rank.logic');

const FIELDS = ['rankPoints', 'rankDay', 'rankDayPoints', 'rankDayAnswered', 'rankDecayed'];
const unchanged = (s) => Object.fromEntries(FIELDS.map((f) => [f, s[f] ?? null]));

async function awardQuiz(matric, quiz) {
  if (!(quiz.answered > 0)) return null; // an empty quiz doesn't count as showing up
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const s = await Student.findOne({ matric }).select(FIELDS.join(' ')).lean();
      if (!s) return null;
      const { set, result } = earn(s, quiz);
      const r = await Student.updateOne({ matric, ...unchanged(s) }, set);
      if (r.modifiedCount || r.matchedCount) return result;
    }
    console.error('[rank] gave up after repeated clashes for', matric);
  } catch (e) { console.error('[rank] award failed:', e.message); }
  return null;
}

/** Nightly: saves the points lost by slackers, so leaderboards stay honest. */
async function runRankDecay() {
  let lost = 0;
  const cursor = Student.find({ rankPoints: { $gt: 0 } }).select(['matric', ...FIELDS].join(' ')).lean().cursor();
  for await (const s of cursor) {
    const next = decay(s);
    if (next.rankPoints === s.rankPoints) continue;
    const r = await Student.updateOne({ matric: s.matric, ...unchanged(s) }, next);
    if (r.modifiedCount) lost++;
  }
  return lost;
}

module.exports = { awardQuiz, runRankDecay };
