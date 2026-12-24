const assert = require('assert');
const { standings, placeOf } = require('../src/services/rank.logic');

const D = '2027-01-10';
const s = (matric, rankPoints, rankDay = D) => ({ matric, rankPoints, rankDay, rankDecayed: 0 });
const list = [s('C', 300), s('A', 500), s('B', 300), s('Z', 0), s('D', 100), s('IDLE', 400, '2027-01-02')];

const { top, all } = standings(list, 'D', 3, D);
assert.deepStrictEqual(top.map((r) => [r.student.matric, r.position, r.points]), [['A', 1, 500], ['IDLE', 2, 310], ['B', 3, 300]]);
assert.strictEqual(all.length, 5);                                   // no points, not listed
assert.strictEqual(all.find((r) => r.student.matric === 'IDLE').points, 310); // missed days count even before the nightly job
assert.deepStrictEqual(placeOf(all, 100), { position: 5, toPass: 201 });
assert.deepStrictEqual(placeOf(all, 500), { position: 1, toPass: null });
assert.deepStrictEqual(placeOf(all, 0), { position: null, toPass: null });
console.log('leaderboard ok');
assert.deepStrictEqual(all.map((r) => r.position), [1, 2, 3, 3, 5]);  // equal points share a place
