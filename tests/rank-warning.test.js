const assert = require('assert');
const { rankWarningFor, formatEmailRankWarning, formatTelegramRankWarning } = require('../src/services/rank-warning.service');
const { watDay } = require('../src/services/rank.logic');

const day = '2027-03-10';
const student = (more = {}) => ({ rankPoints: 200, rankDay: '2027-03-08', rankDecayed: 0, track: 'university', ...more });

assert.strictEqual(watDay(Date.parse('2027-03-09T23:30:00Z')), day, 'rank warning day follows WAT across UTC midnight');

const risk = rankWarningFor(student({ rankPoints: 110 }), day);
assert.deepStrictEqual(risk, {
  kind: 'risk', day, rank: 'Contender', points: 110, cost: 15,
  demotion: true, destinationRank: 'Rookie',
});
const riskEmail = formatEmailRankWarning(risk);
assert.ok(riskEmail.includes('This email may arrive late.'));
assert.ok(riskEmail.includes('Practising on 2027-03-10 WAT would prevent the next 15-point missed-day deduction.'));
assert.ok(riskEmail.includes('lower your rank from Contender to Rookie'));
assert.ok(formatTelegramRankWarning(risk).includes('Contender to Rookie'));

const noDemotion = rankWarningFor(student({ rankPoints: 200 }), day);
assert.strictEqual(noDemotion.kind, 'risk');
assert.strictEqual(noDemotion.demotion, false);
assert.strictEqual(noDemotion.destinationRank, null);
assert.ok(!formatEmailRankWarning(noDemotion).includes('lower your rank'));

const free = rankWarningFor(student({ rankDay: '2027-03-09', rankPoints: 300 }), day);
assert.deepStrictEqual(free, { kind: 'free', day, rank: 'Scholar', points: 300 });
assert.ok(formatEmailRankWarning(free).includes('without losing points, but doing so would use your one free missed day'));
assert.ok(formatTelegramRankWarning(free).includes('uses your one free missed day'));

assert.strictEqual(rankWarningFor(student({ rankDay: day }), day), null, 'practising today suppresses warnings');
assert.strictEqual(rankWarningFor(student({ rankPoints: 0 }), day), null, 'zero-point students are excluded');
assert.strictEqual(rankWarningFor(student({ rankPoints: 15, rankDay: '2027-03-07' }), day), null, 'students decayed to zero are excluded');
assert.strictEqual(rankWarningFor(student({ track: 'secondary' }), day), null, 'Secondary accounts are excluded');
assert.strictEqual(rankWarningFor({ rankPoints: 200 }, day), null, 'new accounts without rank history have no missed-day warning');

console.log('rank warning eligibility and wording ok');
