// Admin > Platform > Email. Permission area "email" (utils/adminAccess.js). Nothing here can change a student's consent.
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const Student = require('../../models/Student');
const MailOptOut = require('../../models/MailOptOut');
const MailCampaign = require('../../models/MailCampaign');
const mail = require('../../services/mail');
const { AUDIENCES, recipients, render, processCampaigns } = require('../../services/campaign.service');
const { escapeRegex, isObjectId } = require('../../utils/validate');
const usage = require('../../services/mail/usage');
const PROVIDERS = ['resend', 'brevo', 'mailjet'].map((n) => require(`../../services/mail/providers/${n}`));

const router = express.Router();
const TOKEN_MS = 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function compose(body) {
  const subject = String(body.subject || '').replace(/[\r\n]+/g, ' ').trim();
  const message = String(body.message || '').trim();
  const audience = String(body.audience || '');
  if (!subject || subject.length > 150) return { error: 'Enter a subject of up to 150 characters' };
  if (!message || message.length > 5000) return { error: 'Enter a message of up to 5,000 characters' };
  if (!Object.hasOwn(AUDIENCES, audience)) return { error: 'Choose an audience' };
  return { subject, message, audience };
}
// Proof that this admin tested exactly this email, for this audience, in the last hour.
const sign = (admin, c, exp) => `${exp}.${crypto.createHmac('sha256', `campaign:${process.env.JWT_ACCESS_SECRET}`)
  .update(JSON.stringify([admin, c.subject, c.message, c.audience, exp])).digest('hex')}`;
function tested(token, admin, c) {
  const exp = Number(String(token || '').split('.')[0]);
  if (!(exp > Date.now())) return false;
  const a = Buffer.from(String(token)), b = Buffer.from(sign(admin, c, exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const run = () => processCampaigns().catch((e) => console.error('[campaign]', e.message));
const fail = (res, e) => { console.error('[admin email]', e.message); res.status(500).json({ error: 'Server error' }); };

router.get('/email/audiences', async (req, res) => {
  try {
    res.json(await Promise.all(Object.entries(AUDIENCES).map(async ([key, a]) => ({ key, label: a.label, count: (await recipients(key)).length }))));
  } catch (e) { fail(res, e); }
});

router.post('/email/test', rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many test emails. Try again in a few minutes.' } }), async (req, res) => {
  try {
    const c = compose(req.body);
    if (c.error) return res.status(400).json({ error: c.error });
    const to = String(req.body.to || '').trim().toLowerCase();
    if (!EMAIL_RE.test(to)) return res.status(400).json({ error: 'Enter your own email address for the test' });
    const r = await mail.sendEmail({ to, category: 'promo', subject: `[Test] ${c.subject}`, ...render(c.message, req.admin.sub) });
    if (!r.ok) return res.status(502).json({ error: r.skipped ? 'That address has unsubscribed from offers, so the test was not sent' : `Test not sent: ${r.error}` });
    res.json({ token: sign(req.admin.sub, c, Date.now() + TOKEN_MS) });
  } catch (e) { fail(res, e); }
});

router.post('/email/send', async (req, res) => {
  try {
    const c = compose(req.body);
    if (c.error) return res.status(400).json({ error: c.error });
    if (!tested(req.body.token, req.admin.sub, c)) return res.status(409).json({ error: 'Send yourself a test of this exact email first' });
    const pending = await recipients(c.audience);
    if (!pending.length) return res.status(400).json({ error: 'Nobody in this audience has opted in' });
    // The admin confirmed a number. If it has changed, ask again.
    if (pending.length !== req.body.count) return res.status(409).json({ error: `The audience is now ${pending.length}. Please confirm again.`, count: pending.length });
    // Not tied to audience or date: audiences overlap, so the same email again could reach someone twice.
    const key = crypto.createHash('sha256').update(JSON.stringify([c.subject, c.message])).digest('hex');
    try { await MailCampaign.create({ ...c, key, pending, total: pending.length, createdBy: req.admin.sub }); }
    catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'This exact email has already been sent. Change the subject or message to send a new one.' });
      throw e;
    }
    run(); // carries on after the response
    res.status(202).json({ total: pending.length });
  } catch (e) { fail(res, e); }
});

router.get('/email/campaigns', async (req, res) => {
  try {
    const size = 10, total = await MailCampaign.countDocuments();
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    const rows = await MailCampaign.aggregate([
      { $sort: { createdAt: -1 } }, { $skip: (page - 1) * size }, { $limit: size },
      { $project: { subject: 1, audience: 1, createdBy: 1, createdAt: 1, status: 1, total: 1, sent: 1, skipped: 1, failed: 1, cancelled: 1, lastError: 1, waiting: { $size: '$pending' } } },
    ]);
    res.json({ rows, page, pages, total });
  } catch (e) { fail(res, e); }
});

router.get('/email/campaigns/:id/failures', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const c = await MailCampaign.findById(req.params.id).select('failures').lean();
    if (!c) return res.status(404).json({ error: 'Not found' });
    res.json([...(c.failures || [])].reverse());
  } catch (e) { fail(res, e); }
});

router.post('/email/campaigns/:id/stop', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Not found' });
    // Returns the queue as it was, so the number cancelled is exact.
    const before = await MailCampaign.findOneAndUpdate({ _id: req.params.id, status: 'sending' }, { status: 'stopped', pending: [] }).select('pending').lean();
    if (!before) return res.status(409).json({ error: 'That email is no longer sending' });
    await MailCampaign.updateOne({ _id: req.params.id }, { cancelled: before.pending.length });
    res.json({ success: true });
  } catch (e) { fail(res, e); }
});

// Counts this app's sends today (UTC day, resets 1am Lagos time), not the provider's own dashboard.
router.get('/email/quota', async (req, res) => {
  try {
    res.json(await Promise.all(PROVIDERS.map(async (p) => {
      const used = await usage.used(p.name);
      return { name: p.name, configured: p.isConfigured(), used, limit: p.dailyLimit, remaining: Math.max(0, p.dailyLimit - used), campaigns: p.name !== 'resend' };
    })));
  } catch (e) { fail(res, e); }
});

// Read-only: who has opted in.
router.get('/email/students', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 60);
    const rx = q && new RegExp(escapeRegex(q), 'i');
    const students = await Student.find({ email: { $type: 'string' }, ...(rx ? { $or: [{ name: rx }, { matric: rx }, { email: rx }] } : {}) })
      .sort({ createdAt: -1 }).limit(50).select('matric name email emailVerifiedAt promoOptInAt').lean();
    const outs = await MailOptOut.find({ email: { $in: students.map((s) => s.email) } }).select('email category').lean();
    const out = new Set(outs.map((o) => `${o.email}|${o.category}`));
    res.json(students.map((s) => ({
      matric: s.matric, name: s.name, email: s.email, verified: !!s.emailVerifiedAt,
      offers: !!(s.emailVerifiedAt && s.promoOptInAt && !out.has(`${s.email}|promo`)),
      reminders: !!(s.emailVerifiedAt && !out.has(`${s.email}|reminder`)),
    })));
  } catch (e) { fail(res, e); }
});

module.exports = router;
