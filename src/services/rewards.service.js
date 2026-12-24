// Which cosmetics a student may use. Unlocked by the rank they hold now, so a demotion locks them
// again until they climb back. Items bought with credits before this stay theirs for good.
const CosmeticItem = require('../models/CosmeticItem');

const DEFAULT_MIN_RANK = 2; // .lean() reads skip schema defaults

const owns = (student, item) => (student.ownedCosmetics || []).some((id) => String(id) === String(item._id));
const unlocked = (item, level, student) => owns(student, item) || (item.active !== false && level >= (item.minRank || DEFAULT_MIN_RANK));

const badge = (minRank, name, value) => ({ type: 'badge', minRank, name, value, builtIn: true });
const frame = (minRank, name, value) => ({ type: 'frame', minRank, name, value, builtIn: true });
const BUILT_IN = [
  badge(1, 'Sprout', '🌱'), badge(2, 'Challenger', '⚔️'), badge(3, 'Bookworm', '📚'),
  badge(4, 'Honour roll', '🎓'), badge(5, 'Gold medal', '🥇'), badge(6, 'Crown', '👑'),
  frame(2, 'Slate', '#64748b'), frame(3, 'Ocean', '#2563eb'), frame(4, 'Emerald', '#059669'),
  frame(5, 'Sunset', 'linear-gradient(135deg,#f97316,#db2777)'), frame(6, 'Royal', 'linear-gradient(135deg,#f5b301,#7c3aed)'),
];

/** Adds the starting set once. Editing or hiding them afterwards sticks. */
async function seedRewards() {
  try {
    if (await CosmeticItem.exists({ builtIn: true })) return;
    await CosmeticItem.insertMany(BUILT_IN);
    console.log(`[rewards] added ${BUILT_IN.length} rank rewards`);
  } catch (e) { console.error('[rewards] could not add the starting rewards:', e.message); }
}

module.exports = { BUILT_IN, DEFAULT_MIN_RANK, unlocked, seedRewards };
