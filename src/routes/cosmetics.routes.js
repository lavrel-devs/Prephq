const express = require('express');
const CosmeticItem = require('../models/CosmeticItem');
const Student = require('../models/Student');
const { requireStudent } = require('../middleware/auth');
const { unlocked, DEFAULT_MIN_RANK } = require('../services/rewards.service');
const { RANKS, rankView } = require('../services/rank.logic');
const { isObjectId } = require('../utils/validate');

const router = express.Router();

// GET /api/cosmetics — every reward, with whether this student's rank unlocks it.
router.get('/cosmetics', requireStudent, async (req, res) => {
  try {
    const [items, student] = await Promise.all([
      CosmeticItem.find().lean(),
      Student.findOne({ matric: req.student.sub }).lean(),
    ]);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const { level } = rankView(student);
    const equipped = [String(student.equippedBadge), String(student.equippedFrame)];
    res.json(items
      .map((item) => ({ item, open: unlocked(item, level, student), min: item.minRank || DEFAULT_MIN_RANK }))
      .filter(({ item, open }) => item.active !== false || open)
      .sort((a, b) => a.min - b.min)
      .map(({ item, open, min }) => ({
        _id: item._id, name: item.name, type: item.type, value: item.value,
        unlocksAt: RANKS[min - 1].name, unlocked: open, equipped: open && equipped.includes(String(item._id)),
      })));
  } catch (e) { res.status(500).json({ error: 'Could not load your rewards' }); }
});

// PUT /api/cosmetics/equip — body: { badgeId?: id|null, frameId?: id|null }
// Either field may be omitted (leave as-is), or set to null (unequip).
router.put('/cosmetics/equip', requireStudent, async (req, res) => {
  try {
    const student = await Student.findOne({ matric: req.student.sub });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const { level } = rankView(student);

    for (const [key, field, type] of [['badgeId', 'equippedBadge', 'badge'], ['frameId', 'equippedFrame', 'frame']]) {
      const id = req.body[key];
      if (id === undefined) continue;
      if (id !== null) {
        const item = isObjectId(String(id)) ? await CosmeticItem.findById(id).lean() : null;
        if (!item) return res.status(404).json({ error: 'Reward not found' });
        if (item.type !== type) return res.status(400).json({ error: `That reward is not a ${type}` });
        if (!unlocked(item, level, student)) return res.status(403).json({ error: 'Your rank has not unlocked that yet' });
        if (type === 'badge') student.equippedAchievement = ''; // one badge shows beside your name
      }
      student[field] = id;
    }
    await student.save();
    res.json({ success: true, equippedBadge: student.equippedBadge, equippedFrame: student.equippedFrame });
  } catch (e) { res.status(500).json({ error: 'Could not save that' }); }
});

module.exports = router;
