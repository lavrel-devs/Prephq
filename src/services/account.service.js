const Student = require('../models/Student');
const Settings = require('../models/Settings');
const { generateUniqueReferralCode } = require('../utils/referral');
const { notify } = require('./notification.service');
const { awardPoints } = require('./rank.service');

// Called once, right after a new Student is created: gives them a referral code and pays referral rank points.
async function activateNewStudent(student, referralCodeUsed) {
  const settings = await Settings.getGlobal();

  // Assign a permanent referral code for this student's own future referrals.
  student.referralCode = await generateUniqueReferralCode();

  let referrer = null;
  if (typeof referralCodeUsed === 'string' && referralCodeUsed.trim()) {
    referrer = await Student.findOne({ referralCode: referralCodeUsed.trim().toUpperCase() });
    if (referrer && referrer.matric === student.matric) referrer = null; // can't refer yourself
    if (referrer) student.referredBy = referrer._id;
  }

  await student.save();

  // Referral rewards are rank points, for both sides.
  if (referrer && settings.referral.enabled) {
    await rewardPoints(referrer.matric, settings.referral.referrerReward, 'A friend joined with your link');
    await rewardPoints(student.matric, settings.referral.refereeBonus, 'Welcome, thanks for joining through a friend');
  }

  return { referrer };
}

async function rewardPoints(matric, amount, title) {
  if (!(amount > 0) || !(await awardPoints(matric, amount))) return;
  await notify({ matric, type: 'rank_points', title, message: `+${amount} rank points` }).catch(() => {});
}

// Calendar day in Nigeria (WAT = UTC+1, no daylight saving).
function watDateString(d = new Date()) {
  // WAT = UTC+1, no DST. Shift by 1hr then take the UTC date string.
  const shifted = new Date(d.getTime() + 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10); // YYYY-MM-DD in WAT
}

// ── Login streak (the flame on the dashboard) ────────────────────
// Called from GET /api/me. WAT calendar days, idempotent per day. It pays nothing: streak
// points come from practising days in a row (see earn() in rank.logic.js).
async function updateStreak(student) {
  const today = watDateString();

  if (student.streakLastDate === today) {
    return { count: student.streakCount };
  }

  const yesterday = watDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const nextCount = student.streakLastDate === yesterday ? student.streakCount + 1 : 1;

  // Claim today atomically (two overlapping /api/me calls could
  // otherwise both count the day).
  const claimed = await Student.findOneAndUpdate(
    { _id: student._id, streakLastDate: { $ne: today } },
    { $set: { streakLastDate: today, streakCount: nextCount } },
    { new: true, projection: { streakCount: 1 } },
  );
  if (!claimed) {
    const fresh = await Student.findById(student._id).select('streakCount streakLastDate').lean();
    return { count: fresh ? fresh.streakCount : student.streakCount };
  }
  student.set('streakLastDate', today);
  student.set('streakCount', nextCount);
  student.unmarkModified('streakLastDate');
  student.unmarkModified('streakCount');

  return { count: nextCount };
}

module.exports = { activateNewStudent, updateStreak, watDateString };
