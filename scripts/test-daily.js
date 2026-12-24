// Usage: node scripts/test-daily.js you@example.com
// Runs the real daily reminder as if it were 7am, but ONLY to the address you give. No student is emailed or changed.
require('dotenv').config();
require('node:dns').setServers(['1.1.1.1', '8.8.8.8']);
const mongoose = require('mongoose');
const Student = require('../src/models/Student');
const { sendStudyReminders } = require('../src/services/reminder.service');

(async () => {
  const email = process.argv[2];
  if (!email || !process.env.MONGODB_URI) throw new Error('Give an email address, and set MONGODB_URI in .env');
  await mongoose.connect(process.env.MONGODB_URI);

  const me = { matric: 'TEST', name: 'Test', email };
  Student.find = () => ({ sort() { return this; }, limit() { return this; }, select() { return this; }, lean: async () => [me] });
  Student.updateOne = async () => ({ modifiedCount: 1 });

  const sevenAm = Date.parse(`${new Date().toISOString().slice(0, 10)}T07:00:00+01:00`);
  const r = await sendStudyReminders(sevenAm);
  console.log(r.sent ? 'PASS: sent. Check your inbox and Spam.' : `FAIL: ${r.stopped || 'see the [mail] line above, or this address unsubscribed'}`);
  await mongoose.disconnect();
  process.exit(r.sent ? 0 : 1);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
