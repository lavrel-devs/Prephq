// Free contests, point prizes, practice-streak and referral points, rank-locked cosmetics.
const assert = require('assert');
const { earn, grant, rankView } = require('../src/services/rank.logic');
const { unlocked, BUILT_IN } = require('../src/services/rewards.service');

const bonus = { enabled: true, milestoneDays: 3, amount: 15 };
let state = {}, res;
for (const day of ['2027-01-01', '2027-01-02', '2027-01-03']) ({ set: state, result: res } = earn(state, { answered: 5, correct: 5 }, day, bonus));
assert.strictEqual(res.streakPoints, 15);
assert.strictEqual(res.gained, 20);
assert.strictEqual(earn(state, { answered: 5, correct: 5 }, '2027-01-03', bonus).result.streakPoints, 0); // once a day
assert.strictEqual(earn(state, { answered: 5, correct: 5 }, '2027-01-05', bonus).result.streakDays, 1);   // a gap restarts it

// points from outside practice: missed days are charged once, and it isn't counted as showing up
const idle = { rankPoints: 110, rankDay: '2027-01-10', rankDecayed: 0 };
const given = grant(idle, 50, '2027-01-14');
assert.deepStrictEqual(given.set, { rankPoints: 130, rankDecayed: 2 });
assert.strictEqual(rankView({ ...idle, ...given.set }, '2027-01-14').points, 130);

const item = { _id: 'i1', minRank: 3, active: true };
assert.strictEqual(unlocked(item, 2, {}), false);
assert.strictEqual(unlocked(item, 3, {}), true);
assert.strictEqual(unlocked(item, 1, { ownedCosmetics: ['i1'] }), true); // bought earlier, kept
assert.strictEqual(unlocked({ ...item, active: false }, 6, {}), false);
assert.strictEqual(BUILT_IN.length, 11);

// services, with the database stubbed
const M = (n) => require(`../src/models/${n}`);
const stub = (mod, exports) => { const id = require.resolve(mod); require.cache[id] = { id, filename: id, loaded: true, exports }; };
stub('../src/utils/credits', { applyCreditDelta: async (a) => { credits.push(a); return { balance: 0 }; } });
const credits = [], students = {};
M('Student').findOne = ({ matric, referralCode }) => {
  const s = referralCode ? (referralCode === 'CODE' ? students.REF : null) : students[matric];
  return Object.assign(Promise.resolve(s), { select() { return this; }, lean: async () => (s ? { ...s } : null) });
};
M('Student').updateOne = async ({ matric }, set) => { Object.assign(students[matric], set); return { matchedCount: 1 }; };
M('Student').exists = async () => false;
M('Notification').create = async () => ({});
M('ActivityLog').create = async () => ({});
M('Settings').getGlobal = async () => ({ welcomeBonus: 20, referral: { enabled: true, referrerReward: 15, refereeBonus: 10 } });

(async () => {
  const { activateNewStudent } = require('../src/services/credit.service');
  students.REF = { _id: 'r', matric: 'REF', rankPoints: 0 };
  students.NEW = { _id: 'n', matric: 'NEW', rankPoints: 0, save: async () => {} };
  await activateNewStudent(students.NEW, 'CODE');
  assert.deepStrictEqual([students.REF.rankPoints, students.NEW.rankPoints], [15, 10]);
  assert.deepStrictEqual(credits.map((c) => c.delta), [20]); // welcome credits only

  const contests = require('../src/services/contest.service');
  const contest = { _id: 'c', title: 'T', status: 'live', type: 'quiz', entryFee: 50, participants: [], teams: [],
    prizeDistribution: [{ rank: 1, amount: 40 }], save: async () => {} };
  M('Contest').findById = async () => contest;
  M('Contest').findOneAndUpdate = async () => contest;
  await contests.joinContest(contest, students.NEW);
  assert.strictEqual(contest.participants[0].entryFeePaid, 0);
  await contests.settleContest(contest);
  assert.strictEqual(students.NEW.rankPoints, 50);
  assert.strictEqual(contest.participants[0].prizeAwarded, 40);
  assert.strictEqual(contest.prizeUnit, 'points');
  assert.strictEqual(credits.length, 1); // neither entry nor prize touched credits
  console.log('rewards ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
