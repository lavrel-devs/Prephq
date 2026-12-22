// Study reminder email for students away 2+ days. Safe to run as often as you like: each student is claimed for the
// day (Nigerian time) before sending, so restarts and overlapping runs can't email anyone twice.
const Student = require('../models/Student');
const mail = require('./mail');

const DAY = 24 * 60 * 60 * 1000, WAT = 60 * 60 * 1000;
const INACTIVE_MS = 2 * DAY;
const BATCH = 1000;          // more than one day's provider limits
const MAX_FAILURES = 3;      // in a row: something is wrong, stop until the next run
// Errors that mean no provider was asked to send, so the student's slot for today is handed back.
const NOT_SENT = /Daily email limit reached|not configured|APP_URL is required/;

const dayStart = (now) => new Date(Math.floor((now + WAT) / DAY) * DAY - WAT);
const inSendingHours = (now) => { const h = new Date(now + WAT).getUTCHours(); return h >= 9 && h < 20; };

let running = false;
async function sendStudyReminders(now = Date.now()) {
  const result = { sent: 0, stopped: '' };
  if (running || !inSendingHours(now)) return result;
  running = true;
  try {
    const notToday = { $or: [{ lastReminderAt: null }, { lastReminderAt: { $lt: dayStart(now) } }] };
    const cut = new Date(now - INACTIVE_MS);
    const students = await Student.find({
      active: { $ne: false },
      email: { $type: 'string' },
      emailVerifiedAt: { $ne: null },
      $and: [notToday, { $or: [{ lastActiveAt: { $lte: cut } }, { lastActiveAt: null }] }],
    }).sort({ lastReminderAt: 1 }).limit(BATCH).select('matric name email lastReminderAt').lean(); // longest-waiting first

    const app = (process.env.APP_URL || process.env.SELF_URL || '').replace(/\/+$/, '');
    let failures = 0;
    for (const s of students) {
      const claim = await Student.updateOne({ matric: s.matric, ...notToday }, { lastReminderAt: new Date(now) });
      if (!claim.modifiedCount) continue;
      const r = await mail.sendEmail({
        to: s.email, category: 'reminder', subject: 'A few questions today?',
        text: `Hi ${String(s.name || '').split(' ')[0] || 'there'},\n\nIt's been a couple of days since you practised on Wreddi. A short quiz today keeps it fresh.\n\n${app}/dashboard`,
      });
      if (r.ok) { result.sent++; failures = 0; continue; }
      if (r.skipped) continue; // opted out
      if (NOT_SENT.test(r.error)) {
        await Student.updateOne({ matric: s.matric }, { lastReminderAt: s.lastReminderAt || null });
        result.stopped = r.error;
        break;
      }
      if (++failures >= MAX_FAILURES) { result.stopped = r.error; break; }
    }
    return result;
  } finally { running = false; }
}

module.exports = { sendStudyReminders };
