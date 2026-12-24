// Saves rank points. The update only applies if nothing changed since the read, so two quizzes
// finishing together can't both claim the same cap space or the goal bonus.
const Student = require('../models/Student');
const Settings = require('../models/Settings');
const { earn, decay, grant, watDay } = require('./rank.logic');
const { notify } = require('./notification.service');

const FIELDS = ['rankPoints', 'rankDay', 'rankDayPoints', 'rankDayAnswered', 'rankDecayed', 'rankStreak'];
const unchanged = (s) => Object.fromEntries(FIELDS.map((f) => [f, s[f] ?? null]));

// Read, work out the change, write only if nothing moved in between.
async function update(matric, work) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const s = await Student.findOne({ matric }).select(FIELDS.join(' ')).lean();
    if (!s) return null;
    const out = work(s);
    const r = await Student.updateOne({ matric, ...unchanged(s) }, out.set);
    if (r.modifiedCount || r.matchedCount) return out;
  }
  console.error('[rank] gave up after repeated clashes for', matric);
  return null;
}

async function awardQuiz(matric, quiz) {
  if (!(quiz.answered > 0)) return null; // an empty quiz doesn't count as showing up
  try {
    const settings = await Settings.getGlobal().catch(() => null); // no settings: points still count, just no streak bonus
    const out = await update(matric, (s) => earn(s, quiz, watDay(), settings && settings.streakBonus));
    if (out && out.result.streakPoints) {
      await notify({ matric, type: 'rank_points', title: `${out.result.streakDays} days of practice in a row`, message: `+${out.result.streakPoints} rank points` }).catch(() => {});
    }
    return out && out.result;
  } catch (e) { console.error('[rank] award failed:', e.message); }
  return null;
}

/** Contest prizes and referral rewards. Returns null if the points could not be saved. */
async function awardPoints(matric, amount) {
  if (!Number.isFinite(amount) || !amount) return null;
  try { return await update(matric, (s) => grant(s, amount)); }
  catch (e) { console.error('[rank] points failed for', matric, e.message); return null; }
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

module.exports = { awardQuiz, awardPoints, runRankDecay };
