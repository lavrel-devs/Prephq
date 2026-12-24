const assert = require('assert');
const { rankInfo, applyPoints, earn, decay, rankView } = require('../src/services/rank.logic');

assert.strictEqual(rankInfo(undefined).rank, 'Rookie');
assert.strictEqual(rankInfo(99).rank, 'Rookie');
assert.strictEqual(rankInfo(100).rank, 'Contender');
assert.deepStrictEqual(rankInfo(200), { points: 200, rank: 'Contender', level: 2, next: 'Scholar', toNext: 100, progress: 50, spare: 100 });
assert.strictEqual(rankInfo(5000).rank, 'Valedictorian');
assert.strictEqual(rankInfo(5000).next, null);
assert.deepStrictEqual(applyPoints(95, 10), { points: 105, change: 'up', rank: 'Contender' });
assert.deepStrictEqual(applyPoints(310, -15), { points: 295, change: 'down', rank: 'Contender' });
assert.deepStrictEqual(applyPoints(5, -15), { points: 0, change: null, rank: 'Rookie' });
const D = '2027-01-10';
let r = earn({}, { answered: 10, correct: 8 }, D);
assert.strictEqual(r.result.gained, 8);
r = earn(r.set, { answered: 10, correct: 10 }, D);       // reaches 20 answered: goal bonus
assert.strictEqual(r.result.gained, 20);
r = earn(r.set, { answered: 100, correct: 100 }, D);     // answer cap, bonus only once
assert.strictEqual(r.result.gained, 32);
assert.strictEqual(r.set.rankPoints, 60);
assert.strictEqual(earn(r.set, { answered: 5, correct: 5 }, '2027-01-11').result.gained, 5); // new day

const idle = { rankPoints: 110, rankDay: '2027-01-10', rankDecayed: 0 };
assert.strictEqual(decay(idle, '2027-01-12').rankPoints, 110);          // the free day
assert.strictEqual(decay(idle, '2027-01-13').rankPoints, 95);           // one day charged
const once = { ...idle, ...decay(idle, '2027-01-14') };
assert.strictEqual(once.rankPoints, 80);
assert.strictEqual(decay(once, '2027-01-14').rankPoints, 80);           // never charged twice
assert.strictEqual(rankView(idle, '2027-01-12').status, 'risk');
assert.strictEqual(earn(once, { answered: 5, correct: 5 }, '2027-01-14').set.rankPoints, 85);

// the service: a clash on the first write is retried and the points are counted once
const Student = require('../src/models/Student');
const { awardQuiz } = require('../src/services/rank.service');
require('../src/models/Settings').getGlobal = async () => ({ streakBonus: { enabled: false } });
const row = { rankPoints: 95 };
let clash = true;
Student.findOne = () => ({ select() { return this; }, lean: async () => ({ ...row }) });
Student.updateOne = async (f, set) => {
  if (clash) { clash = false; row.rankPoints = 98; return { matchedCount: 0 }; }
  Object.assign(row, set); return { matchedCount: 1 };
};
awardQuiz('A1', { answered: 5, correct: 4 }).then((res) => {
  assert.strictEqual(row.rankPoints, 102);
  assert.strictEqual(res.change, 'up');
  console.log('ranks ok');
});
