const assert = require('assert');
process.env.JWT_ACCESS_SECRET = 's';
const express = require('express');
const mingo = require('mingo');
const Student = require('../src/models/Student');
const Session = require('../src/models/Session');
const MailOptOut = require('../src/models/MailOptOut');
const mail = require('../src/services/mail');
const { sendStudyReminders } = require('../src/services/reminder.service');
const { signAccessToken } = require('../src/utils/jwt');

const NOW = Date.parse('2027-03-10T10:00:00+01:00');
const ago = (days) => new Date(NOW - days * 86400000);
const mk = (matric, more) => ({ matric, name: matric, active: true, email: `${matric.toLowerCase()}@x.com`, emailVerifiedAt: ago(30), promoOptInAt: null, lastActiveAt: ago(3), lastReminderAt: null, ...more });
let students = [
  mk('A', { rankPoints: 110, rankDay: '2027-03-08', rankDecayed: 0, track: 'university' }),
  mk('B', { rankPoints: 300, rankDay: '2027-03-09', rankDecayed: 0 }),
  mk('RECENT', { lastActiveAt: ago(1), rankPoints: 200, rankDay: '2027-03-10' }),
  mk('UNVERIFIED', { emailVerifiedAt: null }),
];
const match = (row, f) => new mingo.Query(f, { useStrictMode: false }).test(row);
const chain = (v) => ({ sort() { return this; }, limit() { return this; }, select() { return this; }, lean: async () => v });
Student.find = (f) => chain(students.filter((s) => match(s, { ...f, email: { $exists: true } })).map((s) => ({ ...s })));
Student.findOne = ({ matric }) => chain(students.find((s) => s.matric === matric));
Student.updateOne = async (f, u) => {
  const s = students.find((x) => match(x, f));
  if (s) Object.assign(s, u);
  return { modifiedCount: s ? 1 : 0 };
};
Session.updateOne = async () => ({});
let optouts = [];
MailOptOut.find = (f) => chain(optouts.filter((o) => match(o, f)));
MailOptOut.deleteOne = async (f) => { optouts = optouts.filter((o) => !match(o, f)); };
MailOptOut.updateOne = async (f) => { if (!optouts.some((o) => match(o, f))) optouts.push({ ...f }); };

let room = 1;
const sent = [];
mail.sendEmail = async (m) => (room-- > 0 ? (sent.push(m), { ok: true }) : { ok: false, error: 'Daily email limit reached' });

const { requireStudent } = require('../src/middleware/auth');
const app = express();
app.use(express.json());
app.use('/api', require('../src/routes/student.routes'));

(async () => {
  // limit reached after one email: the second student keeps their turn
  assert.deepStrictEqual(await sendStudyReminders(NOW), { sent: 1, stopped: 'Daily email limit reached' });
  assert.strictEqual(sent[0].category, 'reminder');
  assert.ok(sent[0].text.includes('Rank snapshot: 2027-03-10 WAT. This email may arrive late.'));
  assert.ok(sent[0].text.includes('Practising on 2027-03-10 WAT would prevent the next 15-point missed-day deduction. Skipping that day would lower your rank from Contender to Rookie.'));
  assert.strictEqual(students[1].lastReminderAt, null);
  room = 10;
  assert.strictEqual((await sendStudyReminders(NOW)).sent, 2);                 // B and RECENT
  assert.ok(sent[1].text.includes('You could skip 2027-03-10 WAT without losing points, but doing so would use your one free missed day.'));
  assert.ok(!sent[2].text.includes('Rank snapshot:'), 'a student who practised today gets no rank warning');
  assert.strictEqual((await sendStudyReminders(NOW + 3600000)).sent, 0);       // once a day
  assert.strictEqual((await sendStudyReminders(NOW + 14 * 3600000)).sent, 0);  // not at night
  assert.deepStrictEqual(sent.map((m) => m.to), ['a@x.com', 'b@x.com', 'recent@x.com']);

  const server = app.listen(0);
  const call = async (body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/email-preferences`, {
      method: body ? 'PUT' : 'GET', body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${signAccessToken({ sub: 'A', role: 'student' })}`, 'Content-Type': 'application/json' },
    });
    return r.json();
  };
  const state = async (body) => { const p = await call(body); return [p.reminder, p.promo]; };

  assert.deepStrictEqual(await state(), [true, false]);                        // defaults
  assert.deepStrictEqual(await state({ category: 'promo', on: true }), [true, true]);
  optouts.push({ email: 'a@x.com', category: 'promo' });                       // unsubscribe link used
  assert.deepStrictEqual(await state(), [true, false]);
  assert.deepStrictEqual(await state({ category: 'promo', on: true }), [true, true]);
  assert.strictEqual(optouts.length, 0);
  assert.deepStrictEqual(await state({ category: 'reminder', on: false }), [false, true]);
  assert.deepStrictEqual(await state({ category: 'promo', on: false }), [false, false]);
  assert.strictEqual(students[0].promoOptInAt, null);

  server.close();
  console.log('reminders and preferences ok');
  process.exit(0);
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
