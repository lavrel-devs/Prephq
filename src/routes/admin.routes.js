const events = require('../addons/events');
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const Student = require('../models/Student');
const Score = require('../models/Score');
const Payment = require('../models/Payment');
const Question = require('../models/Question');
const Admin = require('../models/Admin');
const CreditTransaction = require('../models/CreditTransaction');
const Course = require('../models/Course');

const { requireAdmin } = require('../middleware/auth');
const { applyCreditDelta } = require('../utils/credits');
const { checkAvailability, adminSetUsername } = require('../utils/username');
const { cleanMatric, cleanName, cleanPhone, isObjectId, escapeRegex } = require('../utils/validate');
const Session = require('../models/Session');
const QuestionAttempt = require('../models/QuestionAttempt');
const ChatMessage = require('../models/ChatMessage');
const StudentBackup = require('../models/StudentBackup');
const Notification = require('../models/Notification');
const FlashcardProgress = require('../models/FlashcardProgress');
const GeneratedQuestion = require('../models/GeneratedQuestion');
const StudyGuide = require('../models/StudyGuide');
const { forgetSubject } = require('../middleware/auth');
const { canChange } = require('../utils/adminAccess');
const SupportRequest = require('../models/SupportRequest');
const { planBulk, dupeKey, rankQuality, invalidateCounts, secondaryMeta } = require('../services/questionBank.service');

const router = express.Router();
router.use(requireAdmin);

// ══════════════════════════════════════════════════════════════
//  DASHBOARD STATS
// ══════════════════════════════════════════════════════════════
router.get('/stats', async (req, res) => {
  try {
    const [totalStudents, totalPayments, avgAgg] =
      await Promise.all([
        Student.countDocuments(),
        Payment.countDocuments({ status: 'confirmed' }),
        Score.aggregate([{ $group: { _id: null, avg: { $avg: { $ifNull: ['$pct', 0] } } } }]),
      ]);

    const revenueAgg = await Payment.aggregate([
      { $match: { status: 'confirmed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);

    const avgScore = avgAgg[0] ? Math.round(avgAgg[0].avg) : 0;

    // v1.4 fix: "top scorers" used to be a lifetime average, which meant
    // a rough start months ago permanently buried anyone who's actively
    // improving now. Now it's each student's best recent streak: their
    // highest average over any 5 consecutive quizzes, considering only
    // quizzes from the last RECENCY_WINDOW_DAYS. Only that window is
    // loaded (this used to pull every Score and every Student into memory).
    const RECENCY_WINDOW_DAYS = 14;
    const STREAK_LEN = 5;
    const cutoff = new Date(Date.now() - RECENCY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const recentScores = await Score.find({ ts: { $gte: cutoff } }).select('matric pct ts').lean();

    const scoresByMatric = {};
    recentScores.forEach(s => {
      if (!scoresByMatric[s.matric]) scoresByMatric[s.matric] = [];
      scoresByMatric[s.matric].push(s);
    });

    const ranked = Object.entries(scoresByMatric)
      .map(([m, scores]) => {
        const sorted = scores.sort((a, b) => new Date(a.ts) - new Date(b.ts));
        let bestStreakAvg = 0;
        for (let i = 0; i + STREAK_LEN <= sorted.length; i++) {
          const window = sorted.slice(i, i + STREAK_LEN);
          const windowAvg = window.reduce((a, s) => a + (s.pct || 0), 0) / window.length;
          if (windowAvg > bestStreakAvg) bestStreakAvg = windowAvg;
        }
        // Fewer than STREAK_LEN recent quizzes: use their average of
        // whatever recent quizzes they do have.
        if (!bestStreakAvg) bestStreakAvg = sorted.reduce((a, s) => a + (s.pct || 0), 0) / sorted.length;
        return { matric: m, avg: Math.round(bestStreakAvg), quizzes: sorted.length };
      })
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 5);

    const topDocs = await Student.find({ matric: { $in: ranked.map(r => r.matric) } }).select('matric name').lean();
    const nameOf = Object.fromEntries(topDocs.map(d => [d.matric, d.name]));
    const topStudents = ranked.map(r => ({ ...r, name: nameOf[r.matric] || r.matric }));

    // Never ship credentials (hash or legacy plaintext) to the browser.
    const recent = await Student.find().sort({ createdAt: -1 }).limit(5)
      .select('-password -passwordHash -devices').lean();
    const totalCreditsIssuedAgg = await CreditTransaction.aggregate([
      { $match: { delta: { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: '$delta' } } },
    ]);

    res.json({
      totalStudents,
      totalPayments,
      totalRevenue: revenueAgg[0]?.total || 0,
      avgScore,
      topStudents,
      recentStudents: recent,
      totalCreditsIssued: totalCreditsIssuedAgg[0]?.total || 0,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ══════════════════════════════════════════════════════════════
//  STUDENTS
// ══════════════════════════════════════════════════════════════
router.get('/students', async (req, res) => {
  try {
    // One aggregate for everyone's quiz stats instead of a query per student.
    const [students, statsAgg] = await Promise.all([
      Student.find().sort({ createdAt: -1 }).select('-password -passwordHash -devices').lean(),
      Score.aggregate([{ $group: { _id: '$matric', n: { $sum: 1 }, best: { $max: { $ifNull: ['$pct', 0] } }, avg: { $avg: { $ifNull: ['$pct', 0] } } } }]),
    ]);
    const stats = Object.fromEntries(statsAgg.map(r => [r._id, r]));
    res.json(students.map(s => {
      const st = stats[s.matric];
      return { ...s, quizCount: st ? st.n : 0, best: st ? st.best : 0, avg: st ? Math.round(st.avg) : 0 };
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/students', async (req, res) => {
  try {
    const { password, amount, method, reference, note, credits, username } = req.body;
    const matric = cleanMatric(req.body.matric);
    const name = cleanName(req.body.name);
    const phone = cleanPhone(req.body.phone);
    const whatsapp = cleanPhone(req.body.whatsapp);
    if (!req.body.matric || !req.body.name)
      return res.status(400).json({ error: 'Matric and name required' });
    if (!matric) return res.status(400).json({ error: 'Matric can only contain letters, numbers, spaces and / - _ . (3–30 characters)' });
    if (!name) return res.status(400).json({ error: 'Name must be 2–80 characters with no < or >' });
    if (phone === null || whatsapp === null) return res.status(400).json({ error: 'Phone numbers can only contain digits, +, -, ( ) and spaces' });
    const email = String(req.body.email || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email))
      return res.status(400).json({ error: 'Enter a valid email address' });
    if (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8 || password.length > 72))
      return res.status(400).json({ error: 'Password must be 8–72 characters' });

    // v1.3: username required here too, same rules as self-registration.
    if (typeof username !== 'string' || !username.trim())
      return res.status(400).json({ error: 'Please choose a username' });

    const usernameCheck = await checkAvailability(username);
    if (!usernameCheck.ok)
      return res.status(409).json({ error: usernameCheck.reason === 'That username is already taken'
        ? 'Username already taken'
        : usernameCheck.reason });

    const exists = await Student.findOne({ matric });
    if (exists) return res.status(409).json({ error: 'Matric already exists' });
    if (await Student.exists({ email })) return res.status(409).json({ error: 'This email is already registered' });

    // Temporary either way: the student must change it at first login.
    const pw = (typeof password === 'string' && password) ? password : crypto.randomBytes(9).toString('base64url');
    const passwordHash = await bcrypt.hash(pw, 10);
    let student;
    try {
      student = await Student.create({
        matric,
        passwordHash,
        mustChangePassword: true,
        email,             // unverified until the student confirms a code
        name,
        phone,
        whatsapp,
        credits:           0,
        username:          usernameCheck.username,
        usernameChangedAt: new Date(),
      });
      events.emit('student.registered', { matric: student.matric, source: 'admin' });
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'Matric, username or email already exists' });
      throw e;
    }

    // A students-only admin may create accounts but not hand out money: starting
    // credits need the Credits permission, a logged payment needs Payments.
    const payAmount = parseFloat(amount);
    if (payAmount > 0 && canChange(req.admin.access, 'payments')) {
      await Payment.create({
        matric: student.matric,
        name:   student.name,
        amount: payAmount,
        method: method || 'cash',
        reference: String(reference || ''),
        note:   String(note || ''),
        status: 'confirmed',
      });
    }

    if (parseInt(credits) > 0 && canChange(req.admin.access, 'credits')) {
      await applyCreditDelta({
        matric: student.matric,
        delta: parseInt(credits),
        reason: 'admin_credit',
        note: 'Initial credits on account creation',
        actor: req.admin.sub,
      });
    }

    const site = (process.env.APP_URL || process.env.SELF_URL || '').replace(/\/+$/, '');
    const sent = await require('../services/mail').sendEmail({
      to: email,
      category: 'auth',
      subject: 'Your Wreddi account',
      text: `An account has been created for you on Wreddi.\n\nMatric number: ${student.matric}\nTemporary password: ${pw}\n${site ? `Sign in: ${site}\n` : ''}\nYou will be asked to choose your own password when you first sign in.`,
    });

    // The password reaches the admin only if the email could not be sent.
    res.status(201).json({ matric: student.matric, name: student.name, emailed: sent.ok, password: sent.ok ? undefined : pw });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/students/:matric', async (req, res) => {
  try {
    const { password, active } = req.body;
    const update = {};
    if (req.body.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name) return res.status(400).json({ error: 'Name must be 2–80 characters with no < or >' });
      update.name = name;
    }
    if (password !== undefined && password !== '') {
      if (typeof password !== 'string' || password.length < 4 || password.length > 72)
        return res.status(400).json({ error: 'Password must be 4–72 characters' });
      update.passwordHash = await bcrypt.hash(password, 10);
      update.password = ''; // drop any legacy plaintext copy
    }
    for (const f of ['phone', 'whatsapp']) {
      if (req.body[f] === undefined) continue;
      const v = cleanPhone(req.body[f]);
      if (v === null) return res.status(400).json({ error: 'Phone numbers can only contain digits, +, -, ( ) and spaces' });
      update[f] = v;
    }
    if (active !== undefined) {
      if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be a boolean' });
      update.active = active;
    }
    // v1.12: students can't switch apps themselves; an admin can move an account that was created in the wrong one.
    if (req.body.track !== undefined) {
      if (!['university', 'secondary'].includes(req.body.track)) return res.status(400).json({ error: 'track must be university or secondary' });
      update.track = req.body.track;
      if (req.body.track === 'secondary') update.profileCompleted = true;
    }

    const matric = req.params.matric.toUpperCase();

    // Correcting an email leaves it unverified, and consent does not carry over: the student verifies again.
    let emailChanged = false;
    if (req.body.email !== undefined) {
      const email = String(req.body.email || '').trim().toLowerCase();
      if (email && (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)))
        return res.status(400).json({ error: 'Enter a valid email address' });
      const current = await Student.findOne({ matric }).select('email').lean();
      if (!current) return res.status(404).json({ error: 'Student not found' });
      if (email !== (current.email || '')) {
        if (email && await Student.exists({ email, matric: { $ne: matric } }))
          return res.status(409).json({ error: 'This email is already registered' });
        emailChanged = true;
        if (email) update.email = email; else update.$unset = { email: 1 };
        update.emailVerifiedAt = null;
        update.promoOptInAt = null;
      }
    }

    const r = await Student.updateOne({ matric }, update);
    if (!r.matchedCount) return res.status(404).json({ error: 'Student not found' });

    // Suspending here must cut off live sessions too (the dedicated
    // /users/:matric/status endpoint already did; this one didn't).
    // A changed password also signs out existing devices.
    if (update.track || emailChanged) forgetSubject('student', matric);
    if (update.active === false || update.passwordHash) {
      await Session.updateMany({ subjectId: matric, role: 'student', revoked: { $ne: true } }, { revoked: true, revokedAt: new Date() });
      forgetSubject('student', matric);
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/students/:matric', async (req, res) => {
  try {
    const matric = req.params.matric.toUpperCase();
    await Student.deleteOne({ matric });
    // Cascade: this used to leave sessions (still able to act until the
    // token expired) and all of the student's other data orphaned.
    // The credit ledger, transfers and contest history are kept on purpose (audit trail).
    await Promise.all([
      Score.deleteMany({ matric }),
      Session.deleteMany({ subjectId: matric, role: 'student' }),
      QuestionAttempt.deleteMany({ matric }),
      ChatMessage.deleteMany({ matric }),
      StudentBackup.deleteMany({ matric }),
      Notification.deleteMany({ matric }),
      FlashcardProgress.deleteMany({ matric }),
      GeneratedQuestion.deleteMany({ matric }),
      StudyGuide.deleteMany({ matric }),
      require('../models/MistakeNote').deleteMany({ matric }),   // v1.9.2
      require('../models/SponsorLink').deleteMany({ matric }),   // v1.9.2: the public sponsor page must stop working too
    ]);
    forgetSubject('student', matric);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── CREDITS ──────────────────────────────────────────────────
// POST /api/admin/students/:matric/credits  { amount, note }
// amount can be positive (credit) or negative (debit). This is the
// endpoint the admin dashboard's "Credit a student" panel calls.
router.post('/students/:matric/credits', async (req, res) => {
  try {
    const amount = parseInt(req.body.amount, 10);
    if (!amount || isNaN(amount) || Math.abs(amount) > 1000000) return res.status(400).json({ error: 'A non-zero integer amount is required' });

    const result = await applyCreditDelta({
      matric: req.params.matric,
      delta: amount,
      reason: amount > 0 ? 'admin_credit' : 'admin_debit',
      note: String(req.body.note || '').slice(0, 300),
      actor: req.admin.sub,
      allowNegative: false,
    });

    res.json({ success: true, matric: req.params.matric.toUpperCase(), balance: result.balance });
  } catch (e) {
    if (e.message === 'Student not found') return res.status(404).json({ error: e.message });
    if (e.code === 'INSUFFICIENT_CREDITS') return res.status(400).json({ error: 'That would take the student below 0 credits' });
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/students/:matric/debit  { amount, note }
// Records a debit (money taken out) against a student's credit balance.
// amount is a positive whole number; the balance must cover it.
router.post('/students/:matric/debit', async (req, res) => {
  try {
    if (!canChange(req.admin.access, 'credits')) return res.status(403).json({ error: 'This needs change access to "credits"', code: 'FORBIDDEN_AREA' });
    const amount = parseInt(req.body.amount, 10);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 1000000) return res.status(400).json({ error: 'Amount must be a positive whole number (up to 1,000,000)' });

    const result = await applyCreditDelta({
      matric: req.params.matric,
      delta: -amount,
      reason: 'admin_debit',
      note: String(req.body.note || '').slice(0, 300),
      actor: req.admin.sub,
      allowNegative: false,
    });

    res.json({ success: true, matric: req.params.matric.toUpperCase(), balance: result.balance, debited: amount });
  } catch (e) {
    if (e.message === 'Student not found') return res.status(404).json({ error: e.message });
    if (e.code === 'INSUFFICIENT_CREDITS') return res.status(400).json({ error: 'That would take the student below 0 credits' });
    res.status(500).json({ error: e.message });
  }
});

// GET /api/admin/students/:matric/credits/history
router.get('/students/:matric/credits/history', async (req, res) => {
  try {
    const history = await CreditTransaction.find({ matric: req.params.matric.toUpperCase() })
      .sort({ createdAt: -1 }).limit(100).lean();
    res.json(history);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/admin/students/:matric/username — v1.2. Force-set or reset a
// student's username. Bypasses the 30-day change cooldown (that's the
// point of an admin override). Pass { username: null } or omit to just
// clear it back to unset, forcing the student through the setup modal
// again on next login.
router.put('/students/:matric/username', async (req, res) => {
  try {
    const student = await Student.findOne({ matric: req.params.matric.toUpperCase() });
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const { username } = req.body;
    if (username === null || username === undefined || username === '') {
      // $unset (not null): an explicit null is indexed by the sparse unique
      // index, so clearing a second student's username would collide with the first.
      student.username = undefined;
      student.usernameChangedAt = null;
      await student.save();
      return res.json({ success: true, username: null, cleared: true });
    }

    const finalUsername = await adminSetUsername(student, username);
    res.json({ success: true, username: finalUsername });
  } catch (e) {
    const status = { INVALID_FORMAT: 400, TAKEN: 409 }[e.code] || 500;
    res.status(status).json({ error: e.message, code: e.code || 'SERVER_ERROR' });
  }
});

// ══════════════════════════════════════════════════════════════
//  PAYMENTS
// ══════════════════════════════════════════════════════════════
// Detailed validation helper: returns { ok, errors } or { ok: true, data }
function validatePaymentInput(b) {
  const errors = [];
  const name = String(b.name || '').trim();
  const matric = String(b.matric || '').trim().toUpperCase();
  const amt = parseFloat(b.amount);
  const method = b.method || 'cash';
  const VALID_METHODS = ['cash', 'bank_transfer', 'opay', 'palmpay', 'other'];

  if (!name) errors.push({ field: 'name', message: 'Student name is required', code: 'MISSING_NAME', detail: 'Enter the student\'s full name so the payment can be attributed.' });
  if (name && name.length > 120) errors.push({ field: 'name', message: 'Name too long', code: 'NAME_TOO_LONG', detail: 'Name must be 120 characters or fewer.' });
  if (matric && matric.length > 30) errors.push({ field: 'matric', message: 'Matric too long', code: 'MATRIC_TOO_LONG', detail: 'Matric number must be 30 characters or fewer.' });
  if (!(amt > 0) || !Number.isFinite(amt)) errors.push({ field: 'amount', message: 'A positive amount is required', code: 'INVALID_AMOUNT', detail: 'Enter a numeric amount greater than 0 (e.g. 2000).' });
  if (amt > 10000000) errors.push({ field: 'amount', message: 'Amount too large', code: 'AMOUNT_TOO_LARGE', detail: 'Single payment cannot exceed ₦10,000,000. Split it into multiple records instead.' });
  if (!VALID_METHODS.includes(method)) errors.push({ field: 'method', message: 'Invalid payment method', code: 'INVALID_METHOD', detail: 'Choose from: cash, bank_transfer, opay, palmPay, other.' });
  if (b.reference && String(b.reference).length > 100) errors.push({ field: 'reference', message: 'Reference too long', code: 'REFERENCE_TOO_LONG', detail: 'Reference must be 100 characters or fewer.' });
  if (b.note && String(b.note).length > 500) errors.push({ field: 'note', message: 'Note too long', code: 'NOTE_TOO_LONG', detail: 'Note must be 500 characters or fewer.' });

  if (errors.length) return { ok: false, errors };
  return { ok: true, data: { matric, name, amount: amt, method, reference: String(b.reference || ''), note: String(b.note || '') } };
}

router.get('/payments', async (req, res) => {
  try {
    const payments = await Payment.find().sort({ createdAt: -1 }).lean();
    res.json(payments);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/payments', async (req, res) => {
  try {
    const check = validatePaymentInput(req.body);
    if (!check.ok) return res.status(400).json({ error: 'Validation failed', code: 'VALIDATION_ERROR', errors: check.errors });
    const { matric, name, amount, method, reference, note } = check.data;
    const payment = await Payment.create({ matric, name, amount, method, reference, note });
    res.status(201).json({ ...payment.toObject(), _kind: 'credit' });
  } catch (e) { res.status(500).json({ error: 'Could not record payment', code: 'SERVER_ERROR', detail: e.message }); }
});

// POST /api/admin/payments/debit — record a debit (money charged to / taken from a student)
router.post('/payments/debit', async (req, res) => {
  try {
    const check = validatePaymentInput(req.body);
    if (!check.ok) return res.status(400).json({ error: 'Validation failed', code: 'VALIDATION_ERROR', errors: check.errors });
    const { matric, name, amount, method, reference, note } = check.data;
    const payment = await Payment.create({
      matric, name, amount: -Math.abs(amount),
      method, reference,
      note: note ? `DEBIT — ${note}` : 'DEBIT',
    });
    res.status(201).json({ ...payment.toObject(), _kind: 'debit' });
  } catch (e) { res.status(500).json({ error: 'Could not record debit', code: 'SERVER_ERROR', detail: e.message }); }
});

// POST /api/admin/payments/bulk-debit — record multiple debits at once
router.post('/payments/bulk-debit', async (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'items must be a non-empty array', code: 'INVALID_ITEMS', detail: 'Provide an array of debit records under the "items" key.' });
    if (items.length > 100) return res.status(400).json({ error: 'Too many items', code: 'TOO_MANY_ITEMS', detail: 'Maximum 100 debits per bulk request. Split into smaller batches.' });

    const results = [];
    for (const [i, item] of items.entries()) {
      const check = validatePaymentInput(item);
      if (!check.ok) {
        results.push({ index: i, success: false, errors: check.errors });
        continue;
      }
      try {
        const { matric, name, amount, method, reference, note } = check.data;
        const payment = await Payment.create({
          matric, name, amount: -Math.abs(amount),
          method, reference,
          note: note ? `BULK DEBIT — ${note}` : 'BULK DEBIT',
        });
        results.push({ index: i, success: true, payment: { ...payment.toObject(), _kind: 'debit' } });
      } catch (e) {
        results.push({ index: i, success: false, error: e.message, code: 'SERVER_ERROR', detail: e.message });
      }
    }
    const failed = results.filter(r => !r.success).length;
    res.json({ success: failed === 0, total: items.length, succeeded: items.length - failed, failed, results });
  } catch (e) { res.status(500).json({ error: 'Bulk debit failed', code: 'SERVER_ERROR', detail: e.message }); }
});

router.delete('/payments/:id', async (req, res) => {
  try {
    await Payment.deleteOne({ _id: req.params.id });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: 'Could not delete payment', code: 'SERVER_ERROR', detail: e.message }); }
});

// ══════════════════════════════════════════════════════════════
//  COURSES  (v1.1.5)
// ══════════════════════════════════════════════════════════════
router.get('/courses', async (req, res) => {
  try {
    const courses = await Course.find().sort({ courseCode: 1 }).lean();
    res.json(courses);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/courses', async (req, res) => {
  try {
    const { courseCode, courseTitle, department, level, topics, color, icon, track } = req.body;
    if (typeof courseCode !== 'string' || typeof courseTitle !== 'string' || !courseCode.trim() || !courseTitle.trim())
      return res.status(400).json({ error: 'Course code and title are required' });

    const key = courseCode.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const exists = await Course.findOne({ $or: [{ courseCode: courseCode.toUpperCase().trim() }, { key }] });
    if (exists) return res.status(409).json({ error: 'That course code already exists' });

    const course = await Course.create({
      courseCode: courseCode.toUpperCase().trim(),
      key,
      courseTitle: courseTitle.trim(),
      department: department?.trim() || '',
      level: level?.trim() || '',
      topics: Array.isArray(topics) ? topics : (topics ? String(topics).split(',').map(t => t.trim()).filter(Boolean) : []),
      color: color || '#3E5C8A',
      icon: icon || 'star',
      track: track === 'secondary' ? 'secondary' : 'university',
    });
    res.status(201).json(course);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/courses/:id', async (req, res) => {
  try {
    const { courseTitle, department, level, topics, color, icon, track } = req.body;
    const update = {};
    if (track === 'secondary' || track === 'university') update.track = track;
    if (courseTitle !== undefined) update.courseTitle = courseTitle.trim();
    if (department  !== undefined) update.department  = department.trim();
    if (level       !== undefined) update.level       = level.trim();
    if (topics      !== undefined) update.topics = Array.isArray(topics) ? topics : String(topics).split(',').map(t => t.trim()).filter(Boolean);
    if (color       !== undefined) update.color = color;
    if (icon        !== undefined) update.icon  = icon;
    await Course.updateOne({ _id: req.params.id }, update);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/courses/:id', async (req, res) => {
  try {
    await Course.deleteOne({ _id: req.params.id });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ══════════════════════════════════════════════════════════════
//  QUESTIONS
// ══════════════════════════════════════════════════════════════
router.get('/questions', async (req, res) => {
  try {
    let filter = {};
    if (typeof req.query.course === 'string' && req.query.course) {
      // Same normalization as the public /api/questions/:course route —
      // admin-added questions are stored under the lowercase key, but
      // older bank data may still use a raw uppercase code. Match both
      // so the admin panel's filter never silently hides questions.
      const normalizedKey = req.query.course.toLowerCase().replace(/[^a-z0-9]/g, '');
      const courseDoc = await Course.findOne({ key: normalizedKey });
      const candidates = new Set([req.query.course, normalizedKey]);
      if (courseDoc) { candidates.add(courseDoc.key); candidates.add(courseDoc.courseCode); }
      filter = { $or: [...candidates].map(c => ({ course: { $regex: new RegExp(`^${escapeRegex(c)}$`, 'i') } })) };
    }
    const questions = await Question.find(filter).sort({ createdAt: -1 }).lean();
    res.json(questions);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

function validOpts(opts) {
  return Array.isArray(opts) && opts.length >= 2 && opts.length <= 10 && opts.every(o => typeof o === 'string' && o.trim());
}

router.post('/questions', async (req, res) => {
  try {
    const { course, q, opts, ans, tag, exp, exam, year, classLevel } = req.body;
    if (typeof course !== 'string' || typeof q !== 'string' || !q.trim() || !validOpts(opts) || ans === undefined)
      return res.status(400).json({ error: 'course, question, options (2–10 non-empty strings) and answer index required' });

    const ansIdx = parseInt(ans);
    if (Number.isNaN(ansIdx) || ansIdx < 0 || ansIdx >= opts.length)
      return res.status(400).json({ error: 'Correct answer must point to one of the supplied options' });

    // Normalized like every other course lookup ("CHM 142" → "chm142"), and stored
    // under the canonical key so the bank stops accumulating mixed formats.
    const normalizedKey = course.toLowerCase().replace(/[^a-z0-9]/g, '');
    const courseExists = await Course.findOne({ key: normalizedKey });
    if (!courseExists)
      return res.status(400).json({ error: `Unknown course "${course}" — add it under Course Management first` });

    const question = await Question.create({
      course: courseExists.key, q: q.trim(), opts: opts.map(o => o.trim()), ans: ansIdx,
      tag: typeof tag === 'string' ? tag : '', exp: typeof exp === 'string' ? exp : '',
      ...secondaryMeta({ exam, year, classLevel }),
      createdBy: req.admin.sub || '',
    });
    res.status(201).json(question);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Any successful change under /questions (add, edit, delete, bulk, undo) clears the cached course counts.
router.use('/questions', (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) invalidateCounts(); });
  next();
});

// ── Bulk upload ──────────────────────────────────────────────
// POST /api/admin/questions/bulk { items:[{course,q,opts,ans,tag?,exp?}] } — up to 500 at once.
// Skips duplicates (same course + same question text, ignoring case/punctuation) and tags everything it
// adds with a batchId so the whole upload can be reviewed or undone.
router.post('/questions/bulk', async (req, res) => {
  try {
    const items = req.body && req.body.items;
    if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'items must be a non-empty array' });
    if (items.length > 500) return res.status(400).json({ error: 'Upload at most 500 questions at a time' });

    const courses = await Course.find().select('key').lean();
    const courseKeys = new Set(courses.map(c => c.key));
    const involved = [...new Set(items.map(i => String((i && i.course) || '').toLowerCase().replace(/[^a-z0-9]/g, '')))].filter(k => courseKeys.has(k));
    const existing = involved.length ? await Question.find({ course: { $in: involved } }).select('course q').lean() : [];
    const existingKeys = new Set(existing.map(e => dupeKey(String(e.course).toLowerCase().replace(/[^a-z0-9]/g, ''), e.q)));

    const { accepted, rejected } = planBulk(items, courseKeys, existingKeys);
    const batchId = `b_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (accepted.length) {
      await Question.insertMany(accepted.map(d => ({ ...d, createdBy: (req.admin && req.admin.sub) || '', batchId })), { ordered: false });
    }
    res.status(201).json({ batchId: accepted.length ? batchId : null, added: accepted.length, rejected, total: items.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/questions/batches — recent bulk uploads, newest first.
router.get('/questions/batches', async (req, res) => {
  try {
    const rows = await Question.aggregate([
      { $match: { batchId: { $ne: '' } } },
      { $group: { _id: '$batchId', count: { $sum: 1 }, courses: { $addToSet: '$course' }, by: { $first: '$createdBy' }, at: { $min: '$createdAt' } } },
      { $sort: { at: -1 } }, { $limit: 30 },
    ]);
    res.json(rows.map(r => ({ batchId: r._id, count: r.count, courses: r.courses.sort(), by: r.by, at: r.at })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/questions/batch/:batchId — undo one bulk upload.
router.delete('/questions/batch/:batchId', async (req, res) => {
  try {
    if (!/^b_[a-z0-9]{6,30}$/.test(req.params.batchId)) return res.status(400).json({ error: 'Invalid batch id' });
    const r = await Question.deleteMany({ batchId: req.params.batchId });
    res.json({ success: true, deleted: r.deletedCount });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/questions/quality — questions most worth fixing: open student reports first, then lowest accuracy.
router.get('/questions/quality', async (req, res) => {
  try {
    const [rows, repRows] = await Promise.all([
      QuestionAttempt.aggregate([
        { $match: { qid: { $ne: null } } },
        { $group: { _id: '$qid', attempts: { $sum: 1 }, correct: { $sum: { $cond: ['$correct', 1, 0] } } } },
      ]),
      SupportRequest.aggregate([
        { $match: { type: 'question_report', status: 'open', 'report.questionId': { $ne: null } } },
        { $group: { _id: '$report.questionId', n: { $sum: 1 } } },
      ]),
    ]);
    const reports = new Map(repRows.map(r => [String(r._id), r.n]));
    const byId = new Map(rows.map(r => [String(r._id), { _id: String(r._id), attempts: r.attempts, correct: r.correct }]));
    for (const id of reports.keys()) if (!byId.has(id)) byId.set(id, { _id: id, attempts: 0, correct: 0 });

    const ranked = rankQuality([...byId.values()], reports).slice(0, 30);
    const docs = await Question.find({ _id: { $in: ranked.map(r => r._id) } }).select('course q opts ans tag').lean();
    const docMap = new Map(docs.map(d => [String(d._id), d]));
    res.json(ranked.filter(r => docMap.has(r._id)).map(r => {
      const d = docMap.get(r._id);
      return { id: r._id, course: d.course, q: d.q, opts: d.opts, ans: d.ans, tag: d.tag, attempts: r.attempts, accuracy: r.accuracy, reports: r.reports };
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/questions/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(404).json({ error: 'Question not found' });
    const existing = await Question.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Question not found' });

    // Only touch fields that were actually sent — this used to write
    // `ans: NaN` whenever `ans` was omitted, failing the whole edit.
    const { q, opts, ans, tag, exp } = req.body;
    if (q !== undefined) {
      if (typeof q !== 'string' || !q.trim()) return res.status(400).json({ error: 'Question text cannot be empty' });
      existing.q = q.trim();
    }
    if (opts !== undefined) {
      if (!validOpts(opts)) return res.status(400).json({ error: 'Options must be 2–10 non-empty strings' });
      existing.opts = opts.map(o => o.trim());
    }
    if (ans !== undefined) {
      const idx = parseInt(ans);
      if (Number.isNaN(idx)) return res.status(400).json({ error: 'Answer must be a number' });
      existing.ans = idx;
    }
    if (existing.ans < 0 || existing.ans >= existing.opts.length)
      return res.status(400).json({ error: 'Correct answer must point to one of the options' });
    if (tag !== undefined) existing.tag = String(tag);
    if (exp !== undefined) existing.exp = String(exp);
    await existing.save();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/questions/:id', async (req, res) => {
  try {
    await Question.deleteOne({ _id: req.params.id });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ══════════════════════════════════════════════════════════════
//  ADMIN ACCOUNT MANAGEMENT
// ══════════════════════════════════════════════════════════════
// (Creating / editing / removing admins now lives in admin/admin.admins.routes.js.)

// PUT /api/admin/admins/me/password — change your own password
router.put('/admins/me/password', async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72)
      return res.status(400).json({ error: 'Password must be 8–72 characters' });
    // The legacy ADMIN_KEY has no Admin row, so there is nothing to update (it used to say "success").
    if (req.admin.sub === 'legacy-key') return res.status(400).json({ error: 'Log in with an admin account to change a password' });
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await Admin.updateOne({ username: req.admin.sub }, { passwordHash });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
