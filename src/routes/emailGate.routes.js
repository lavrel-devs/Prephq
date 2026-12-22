// The "add your email" screen for existing accounts. Email is saved only after the emailed code is confirmed.
const express = require('express');
const rateLimit = require('express-rate-limit');
const Student = require('../models/Student');
const MailOptOut = require('../models/MailOptOut');
const otp = require('../services/otp.service');
const gate = require('../utils/emailGate');
const { requireStudent, forgetSubject } = require('../middleware/auth');

const router = express.Router();
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
// otp.service limits each address; this stops one account from mailing many different addresses.
const codeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.student.sub,
  message: { error: 'Too many codes requested. Try again in an hour.' },
});
const taken = (email, matric) => Student.exists({ email, matric: { $ne: matric } });
const TAKEN = 'This email is already registered';

router.use(requireStudent);

router.get('/', async (req, res) => {
  try {
    const s = await Student.findOne({ matric: req.student.sub }).select('matric email emailVerifiedAt track').lean();
    if (!s) return res.status(404).json({ error: 'Student not found' });
    const needsEmail = !gate.isVerified(s);
    res.set('Cache-Control', 'no-store').json({
      needsEmail, required: needsEmail && gate.enforced(), deadline: gate.deadline(),
      email: s.email || '', matric: s.matric, track: s.track === 'secondary' ? 'secondary' : 'university',
    });
  } catch (e) { console.error('[email-gate]', e); res.status(500).json({ error: 'Server error' }); }
});

router.post('/code', codeLimiter, async (req, res) => {
  try {
    const email = otp.normalizeEmail(req.body.email);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (await taken(email, req.student.sub)) return res.status(409).json({ error: TAKEN });
    const r = await otp.requestOtp({ email, purpose: 'verify', subject: req.student.sub });
    if (!r.ok) return res.status(r.retryAfter ? 429 : 502).json({ error: r.error, retryAfter: r.retryAfter });
    res.json({ message: 'Code sent' });
  } catch (e) { console.error('[email-gate] code', e); res.status(500).json({ error: 'Could not send the code. Please try again.' }); }
});

router.post('/verify', async (req, res) => {
  try {
    const matric = req.student.sub;
    const email = otp.normalizeEmail(req.body.email);
    const s = await Student.findOne({ matric }).select('email emailVerifiedAt').lean();
    if (!s) return res.status(404).json({ error: 'Student not found' });
    // Without this, a repeat call with the box unticked would wipe an earlier opt-in.
    if (gate.isVerified(s)) return res.status(409).json({ error: 'Your email is already verified' });
    if (await taken(email, matric)) return res.status(409).json({ error: TAKEN });

    const check = await otp.verifyOtp({ email, purpose: 'verify', code: String(req.body.code || '').trim(), subject: matric });
    if (!check.ok) return res.status(400).json({ error: check.error });

    const promo = req.body.promo === true; // only the student's own tick
    try {
      await Student.updateOne({ matric }, { email, emailVerifiedAt: new Date(), promoOptInAt: promo ? new Date() : null });
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: TAKEN });
      throw e;
    }
    // Ticking the box turns offers back on for an address that had unsubscribed.
    if (promo) await MailOptOut.deleteOne({ email, category: 'promo' });
    forgetSubject('student', matric);
    res.json({ success: true });
  } catch (e) { console.error('[email-gate] verify', e); res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
