const express = require('express');
const Student = require('../models/Student');
const { requireStudent } = require('../middleware/auth');
const CosmeticItem = require('../models/CosmeticItem');
const { BY_KEY } = require('../services/achievements.service');
const { unlocked } = require('../services/rewards.service');
const { rankInfo, standings, placeOf, rankView } = require('../services/rank.logic');

const router = express.Router();

const FIELDS = 'matric username displayName equippedBadge equippedFrame ownedCosmetics equippedAchievement rankPoints rankDay rankDecayed publicLeaderboardOptIn';

// GET /api/leaderboard?limit=50 — top students by rank points, plus where you stand.
// Only students who opted in are listed; everyone can see their own place.
router.get('/leaderboard', requireStudent, async (req, res) => {
  try {
    const meId = req.student.sub;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const [listed, me] = await Promise.all([
      Student.find({ publicLeaderboardOptIn: true, active: { $ne: false }, track: { $ne: 'secondary' }, rankPoints: { $gt: 0 } }).select(FIELDS).lean(),
      Student.findOne({ matric: meId }).select(FIELDS).lean(),
    ]);
    if (!me) return res.status(404).json({ error: 'Student not found' });

    const { top, all } = standings(listed, meId, limit);
    const badgeIds = [...new Set(top.flatMap(r => [r.student.equippedBadge, r.student.equippedFrame]).filter(Boolean).map(String))];
    const badges = badgeIds.length ? await CosmeticItem.find({ _id: { $in: badgeIds } }).lean() : [];
    const byId = Object.fromEntries(badges.map(b => [String(b._id), b]));
    // only what their rank still unlocks
    const worn = (id, s, points) => { const item = id && byId[String(id)]; return item && unlocked(item, rankInfo(points).level, s) ? item.value : null; };

    const mine = rankView(me);
    const optedIn = !!me.publicLeaderboardOptIn;
    res.json({
      top: top.map(({ student: s, position, points, rank, isMe }) => ({
        position, points, rank, isMe,
        username: s.username || null,
        displayName: s.displayName || s.username || 'Student',
        badge: (s.equippedAchievement && BY_KEY[s.equippedAchievement] ? BY_KEY[s.equippedAchievement].icon : null)
          || worn(s.equippedBadge, s, points),
        frame: worn(s.equippedFrame, s, points),
      })),
      me: { ...placeOf(all, mine.points), points: mine.points, rank: mine.rank, listed: optedIn },
      total: all.length,
    });
  } catch (e) {
    console.error('[leaderboard]', e.message);
    res.status(500).json({ error: 'Could not load the leaderboard' });
  }
});

module.exports = router;
