const assert = require('assert');
const { applyReview } = require('../src/utils/schedule');

const now = new Date('2027-01-02T12:00:00Z');
const fresh = () => ({ interval: 0, repetitions: 0, lapses: 0, dueDate: now, lastReviewed: null });

const again = applyReview(fresh(), 0, now), easy = applyReview(fresh(), 3, now);
assert.ok(again.dueDate - now < 86400000, 'Again comes back the same day');
assert.ok(easy.dueDate - now >= 86400000, 'Easy waits at least a day');

const old = { interval: 20, repetitions: 4, lapses: 0, dueDate: now, lastReviewed: new Date(now - 20 * 86400000) };
assert.ok(applyReview(old, 2, now).interval > 20, 'an old card keeps growing after the switch');
console.log('schedule: FSRS new cards and migrated cards OK');
