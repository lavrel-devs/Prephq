// One-off: starting points from the last 30 days of correct answers (max 50 a day).
// Preview: node scripts/backfill-ranks.js      Save: node scripts/backfill-ranks.js --apply
require('dotenv').config();
require('node:dns').setServers(['1.1.1.1', '8.8.8.8']);
const mongoose = require('mongoose');
const Student = require('../src/models/Student');
const QuestionAttempt = require('../src/models/QuestionAttempt');
const { DAILY_ANSWER_CAP, watDay, rankInfo } = require('../src/services/rank.logic');

(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in .env');
  await mongoose.connect(process.env.MONGODB_URI);
  const apply = process.argv.includes('--apply');
  const rows = await QuestionAttempt.aggregate([
    { $match: { correct: true, ts: { $gte: new Date(Date.now() - 30 * 86400000) } } },
    { $group: { _id: { matric: '$matric', day: { $dateToString: { format: '%Y-%m-%d', date: '$ts', timezone: 'Africa/Lagos' } } }, n: { $sum: 1 } } },
    { $group: { _id: '$_id.matric', points: { $sum: { $min: ['$n', DAILY_ANSWER_CAP] } } } },
  ]);
  const yesterday = watDay(Date.now() - 86400000); // everyone starts with their free day
  const tally = {};
  for (const { _id: matric, points } of rows) {
    const { rank } = rankInfo(points);
    tally[rank] = (tally[rank] || 0) + 1;
    if (!apply) continue;
    await Student.updateOne({ matric }, { $max: { rankPoints: points } });
    await Student.updateOne({ matric, rankDay: null }, { rankDay: yesterday });
  }
  console.log(apply ? 'Saved.' : 'Preview only, nothing saved.', rows.length, 'students', tally);
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
