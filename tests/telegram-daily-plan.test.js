const assert = require('assert');
const Student = require('../src/models/Student');

process.env.TELEGRAM_BOT_TOKEN = 'phase9-test-token';
const oldFetch = global.fetch;
const posted = [];
global.fetch = async (_url, options) => {
  posted.push(JSON.parse(options.body));
  return { ok: true, json: async () => ({ ok: true, result: { message_id: posted.length } }) };
};

const { processDailyPlans } = require('../src/services/telegramBot.service');
const DAY = '2027-03-10';
const rows = [
  { _id: 'risk', matric: 'RISK', name: 'Risk Student', telegramChatId: 'test-chat-risk', rankPoints: 110, rankDay: '2027-03-08', rankDecayed: 0, track: 'university', active: true, telegramLastPlanDate: '' },
  { _id: 'free', matric: 'FREE', name: 'Free Student', telegramChatId: 'test-chat-free', rankPoints: 300, rankDay: '2027-03-09', rankDecayed: 0, track: 'university', active: true, telegramLastPlanDate: '' },
  { _id: 'practised', matric: 'DONE', name: 'Practised Student', telegramChatId: 'test-chat-done', rankPoints: 200, rankDay: DAY, rankDecayed: 0, track: 'university', active: true, telegramLastPlanDate: '' },
  { _id: 'zero', matric: 'ZERO', name: 'Zero Student', telegramChatId: 'test-chat-zero', rankPoints: 0, rankDay: '2027-03-08', rankDecayed: 0, track: 'university', active: true, telegramLastPlanDate: '' },
  { _id: 'secondary', matric: 'SEC', name: 'Secondary Student', telegramChatId: 'test-chat-secondary', rankPoints: 200, rankDay: '2027-03-08', rankDecayed: 0, track: 'secondary', active: true, telegramLastPlanDate: '' },
];
let findCalls = 0;
let requestedLimit = null;
Student.find = (filter) => {
  findCalls++;
  const date = filter.telegramLastPlanDate.$ne;
  return { limit(n) { requestedLimit = n; return rows.filter(s => s.telegramLastPlanDate !== date); } };
};
Student.findOneAndUpdate = async (filter, update) => {
  const row = rows.find(s => s._id === filter._id && s.telegramLastPlanDate !== filter.telegramLastPlanDate.$ne);
  if (!row) return null;
  row.telegramLastPlanDate = update.$set.telegramLastPlanDate;
  return row;
};

(async () => {
  const atSevenWat = new Date('2027-03-10T06:00:00.000Z');
  await processDailyPlans(atSevenWat);
  assert.strictEqual(requestedLimit, 100, 'the existing per-run batch limit is preserved');
  assert.strictEqual(posted.length, rows.length, 'each claimed account receives one existing daily-plan message');
  const byChat = Object.fromEntries(posted.map(message => [message.chat_id, message.text]));
  assert.ok(byChat['test-chat-risk'].includes('Practising on 2027-03-10 WAT prevents the next 15-point missed-day deduction.'));
  assert.ok(byChat['test-chat-risk'].includes('lower your rank from Contender to Rookie'));
  assert.ok(byChat['test-chat-free'].includes('You can skip 2027-03-10 WAT without losing points, but doing so uses your one free missed day.'));
  for (const chat of ['test-chat-done', 'test-chat-zero', 'test-chat-secondary']) {
    assert.ok(!byChat[chat].includes('Rank warning') && !byChat[chat].includes('Rank check'), `${chat} receives no rank warning`);
  }

  await processDailyPlans(atSevenWat);
  assert.strictEqual(posted.length, rows.length, 'the date claim prevents a second daily-plan send');
  const before = findCalls;
  await processDailyPlans(new Date('2027-03-10T05:00:00.000Z'));
  assert.strictEqual(findCalls, before, 'the worker does not query before 7am WAT');

  global.fetch = oldFetch;
  console.log('Telegram daily-plan rank warnings and safeguards ok');
})().catch(error => {
  global.fetch = oldFetch;
  process.stderr.write(error.stack);
  process.exit(1);
});
