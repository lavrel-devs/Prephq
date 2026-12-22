// Promotional email from the admin panel. Consent is checked when counting, when queuing AND again before each send.
const Student = require('../models/Student');
const MailOptOut = require('../models/MailOptOut');
const MailCampaign = require('../models/MailCampaign');
const mail = require('./mail');

const DAY = 24 * 60 * 60 * 1000;
const MAX_FAILURES = 3;
// The provider certainly did not send (limit, bad key, not set up), so the student goes back in the queue.
const NOT_SENT = /Daily email limit reached|not configured|APP_URL is required| (401|403|429):/;

const paid = (now) => ({ tier: 'premium', $or: [{ premiumPlan: 'lifetime' }, { tierExpiresAt: null }, { tierExpiresAt: { $gt: new Date(now) } }] });
const AUDIENCES = {
  all:        { label: 'Everyone who opted in', where: () => ({}) },
  university: { label: 'University students', where: () => ({ track: { $ne: 'secondary' } }) },
  secondary:  { label: 'Secondary / JAMB students', where: () => ({ track: 'secondary' }) },
  free:       { label: 'Free plan', where: (now) => ({ $nor: [paid(now)] }) },
  premium:    { label: 'Premium', where: paid },
  inactive:   { label: 'Away for 7 days or more', where: (now) => ({ lastActiveAt: { $lte: new Date(now - 7 * DAY) } }) },
};

// The consent rules. The third (no 'promo' opt-out record) is applied by email address in recipients() and by sendEmail.
const consent = () => ({ active: { $ne: false }, emailVerifiedAt: { $ne: null }, promoOptInAt: { $ne: null } });

async function recipients(audience, now = Date.now()) {
  const out = await MailOptOut.distinct('email', { category: 'promo' });
  const rows = await Student.find({ $and: [consent(), { email: { $type: 'string', $nin: out } }, AUDIENCES[audience].where(now)] }).select('matric').lean();
  return rows.map((s) => s.matric);
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** {name} becomes the student's first name. Everything is escaped in the HTML version. */
function render(message, name) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return {
    text: message.replace(/\{name\}/g, () => first),
    html: `<p>${esc(message).replace(/\{name\}/g, () => esc(first)).replace(/\r?\n/g, '<br>')}</p>`,
  };
}

let running = false;
async function processCampaigns() {
  if (running) return;
  running = true;
  try {
    // Re-read after each campaign, so one queued during a long send is picked up too.
    for (let c; (c = await MailCampaign.findOne({ status: 'sending' }).sort({ createdAt: 1 }).select('subject message').lean());) {
      let failures = 0;
      for (;;) {
        // Taken off the queue before sending, so a crash can't email someone twice.
        const before = await MailCampaign.findOneAndUpdate(
          { _id: c._id, status: 'sending', 'pending.0': { $exists: true } },
          { $pop: { pending: -1 } },
          { projection: { pending: { $slice: 1 } } },
        ).lean();
        if (!before) { await MailCampaign.updateOne({ _id: c._id, status: 'sending', pending: { $size: 0 } }, { status: 'done' }); break; }
        const matric = before.pending[0];
        const s = await Student.findOne({ ...consent(), matric, email: { $type: 'string' } }).select('name email').lean();
        const r = s ? await mail.sendEmail({ to: s.email, category: 'promo', subject: c.subject, ...render(c.message, s.name) }) : { skipped: true };
        if (r.ok) { failures = 0; await MailCampaign.updateOne({ _id: c._id }, { $inc: { sent: 1 }, lastError: '' }); continue; }
        if (r.skipped) { await MailCampaign.updateOne({ _id: c._id }, { $inc: { skipped: 1 } }); continue; }
        if (NOT_SENT.test(r.error)) { // put them back and try again on a later run
          await MailCampaign.updateOne({ _id: c._id }, { $push: { pending: { $each: [matric], $position: 0 } }, lastError: r.error });
          return;
        }
        const error = String(r.error).slice(0, 200);
        await MailCampaign.updateOne({ _id: c._id }, { $inc: { failed: 1 }, lastError: error, $push: { failures: { $each: [{ matric, error, at: new Date() }], $slice: -500 } } });
        if (++failures >= MAX_FAILURES) return;
      }
    }
  } finally { running = false; }
}

module.exports = { AUDIENCES, recipients, render, processCampaigns };
