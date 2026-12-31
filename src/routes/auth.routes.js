const events = require('../addons/events');
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');

const Student = require('../models/Student');
const Admin = require('../models/Admin');
const Session = require('../models/Session');

const { signAccessToken, signRefreshToken, verifyRefreshToken, hashToken } = require('../utils/jwt');
const { getClientIp, isNewDevice } = require('../utils/fingerprint');
const { applyCreditDelta } = require('../utils/credits');
const { activateNewStudent } = require('../services/credit.service');
const { checkAvailability, normalizeUsername, isValidFormat } = require('../utils/username');
const { LEGAL_VERSION } = require('../utils/legal');
const { usernameCheckLimiter } = require('../middleware/rateLimit');
const { cleanMatric, cleanName, cleanPhone } = require('../utils/validate');
const SupportRequest = require('../models/SupportRequest');
const Settings = require('../models/Settings');
const { requireStudent, forgetSubject } = require('../middleware/auth');
const { uniqueCode, pickAdminContact, waUrl } = require('../services/support.service');

const router = express.Router();
const otp = require('../services/otp.service');

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
// Generous per-IP cap (a whole hostel can share one address); otp.service also limits each email.
const signupCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many code requests from this network. Try again in a few minutes.' },
});

const SESSION_INACTIVITY_MIN = parseInt(process.env.SESSION_INACTIVITY_MIN || '180', 10);

// Brute-force protection on login. Keyed by IP *and* the account being
// tried: students routinely share one campus/hostel NAT address, and a
// plain per-IP cap of 30 would lock a whole hall out of the app.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}|${String(req.body?.identifier || req.body?.matric || req.body?.username || '').toLowerCase().replace(/^@/, '').slice(0, 40)}`,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

// Silent token refresh runs in the background for every open tab, so it
// must NOT share the (much tighter) login bucket — hitting the login
// cap used to make refresh 429 and the client would log the student out.
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many refresh attempts. Try again shortly.', code: 'RATE_LIMITED' },
});

// ── helpers ──────────────────────────────────────────────────
function sessionExpiry() {
  return new Date(Date.now() + SESSION_INACTIVITY_MIN * 60 * 1000);
}

async function issueSession({ subjectId, role, req, deviceFingerprint, flaggedNewDevice }) {
  const accessToken = signAccessToken({ sub: subjectId, role });
  const refreshToken = signRefreshToken({ sub: subjectId, role });

  const session = await Session.create({
    subjectId,
    role,
    refreshHash: hashToken(refreshToken),
    ip: getClientIp(req),
    userAgent: req.headers['user-agent'] || '',
    deviceFingerprint: deviceFingerprint || '',
    isNewDevice: !!flaggedNewDevice,
    expiresAt: sessionExpiry(),
  });

  // attach session id into the tokens by re-signing with sid included
  const accessTokenWithSid = signAccessToken({ sub: subjectId, role, sid: session._id.toString() });
  const refreshTokenWithSid = signRefreshToken({ sub: subjectId, role, sid: session._id.toString() });
  session.refreshHash = hashToken(refreshTokenWithSid);
  await session.save();

  return { accessToken: accessTokenWithSid, refreshToken: refreshTokenWithSid, session };
}

// ══════════════════════════════════════════════════════════════
//  STUDENT AUTH
// ══════════════════════════════════════════════════════════════

// POST /api/auth/signup-code  { email } — emails the 6-digit code needed to register.
router.post('/signup-code', signupCodeLimiter, async (req, res) => {
  try {
    const email = otp.normalizeEmail(req.body.email);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (await Student.exists({ email })) return res.status(409).json({ error: 'This email is already registered' });
    const r = await otp.requestOtp({ email, purpose: 'signup' });
    if (!r.ok) return res.status(r.retryAfter ? 429 : 502).json({ error: r.error, retryAfter: r.retryAfter });
    res.json({ message: 'Code sent' });
  } catch (e) { console.error('[auth] signup-code', e); res.status(500).json({ error: 'Could not send the code. Please try again.' }); }
});

// POST /api/auth/register — free, open signup. Every new account starts on the free tier.
router.post('/register', async (req, res) => {
  try {
    const { password, referralCode, username } = req.body;
    // v1.12: the account type is chosen once, at signup, and never changes. University and Secondary / JAMB are separate accounts.
    const track = req.body.track === 'secondary' ? 'secondary' : 'university';
    const university = typeof req.body.university === 'string' ? req.body.university.trim().slice(0, 120) : '';
    const department = typeof req.body.department === 'string' ? req.body.department.trim().slice(0, 120) : '';

    const matric = cleanMatric(req.body.matric);
    const name = cleanName(req.body.name);
    const phone = cleanPhone(req.body.phone);
    const whatsapp = cleanPhone(req.body.whatsapp);

    if (!req.body.matric || !req.body.name)
      return res.status(400).json({ error: 'Matric number and name are required' });
    if (!matric)
      return res.status(400).json({ error: 'Matric number can only contain letters, numbers, spaces and / - _ . (3–30 characters)' });
    if (!name)
      return res.status(400).json({ error: 'Please enter your name (2–80 characters, no < or > symbols)' });
    if (phone === null || whatsapp === null)
      return res.status(400).json({ error: 'Phone numbers can only contain digits, +, -, ( ) and spaces' });
    // Self-registration requires the student to choose their own password (the old default
    // "your matric is your password" was guessable by anyone who knew a matric number).
    if (typeof password !== 'string' || password.length < 8 || password.length > 72)
      return res.status(400).json({ error: 'Choose a password of 8–72 characters' });
    if (password.trim().toUpperCase() === matric)
      return res.status(400).json({ error: "Your password can't be the same as your matric number" });

    // v1.3: username is now required at signup. Validate format and
    // availability BEFORE creating the
    // account, so a taken/invalid username fails fast with a clear
    // message instead of a half-finished registration.
    if (typeof username !== 'string' || !username.trim())
      return res.status(400).json({ error: 'Please choose a username' });

    const usernameCheck = await checkAvailability(username);
    if (!usernameCheck.ok)
      return res.status(409).json({ error: usernameCheck.reason === 'That username is already taken'
        ? 'Username already taken'
        : usernameCheck.reason });

    const exists = await Student.findOne({ matric });
    if (exists)
      return res.status(409).json({ error: 'This matric number is already registered' });

    const email = otp.normalizeEmail(req.body.email);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (await Student.exists({ email })) return res.status(409).json({ error: 'This email is already registered' });

    const passwordHash = await bcrypt.hash(password, 10); // bcrypt only — the plaintext is never stored or returned

    // Checked last, so a mistake elsewhere on the form doesn't use up the code.
    const codeCheck = await otp.verifyOtp({ email, purpose: 'signup', code: String(req.body.emailCode || '').trim() });
    if (!codeCheck.ok) return res.status(400).json({ error: codeCheck.error });

    let student;
    try {
      student = await Student.create({
        matric,
        passwordHash,
        email,
        emailVerifiedAt:   new Date(),
        promoOptInAt:      req.body.promo === true ? new Date() : null,
        name,
        university,
        department,
        phone,
        whatsapp,
        credits:           0,
        tier:              'free',
        track,
        // A Secondary account never fills the university profile (university / department / courses); its own exam setup is inside /secondary.
        ...(track === 'secondary' ? { profileCompleted: true } : {}),
        username:          usernameCheck.username,
        usernameChangedAt: new Date(),
        // The signup page tells people that creating an account means accepting the Terms and Privacy Policy.
        termsAcceptedAt:   new Date(),
        termsVersion:      LEGAL_VERSION,
      });
      events.emit('student.registered', { matric: student.matric, source: 'signup' });
    } catch (e) {
      // Two signups racing for the same matric/username slip past the
      // pre-checks above; the unique indexes catch them here.
      if (e.code === 11000) {
        const dupUser = e.keyPattern && e.keyPattern.username;
        if (e.keyPattern && e.keyPattern.email) return res.status(409).json({ error: 'This email is already registered' });
        return res.status(409).json({ error: dupUser ? 'Username already taken' : 'This matric number is already registered' });
      }
      throw e;
    }

    // v1.2: welcome bonus + referral payout. Assigns the student their
    // own referralCode, credits the welcome bonus (stacked with the
    // referee bonus if they signed up via a valid referral link), and
    // pays the referrer's reward — all amounts driven by Settings.
    await activateNewStudent(student, referralCode);

    res.status(201).json({
      matric:   student.matric,
      name:     student.name,
      track:    student.track,
      message:  'Account created successfully',
    });
  } catch (e) { console.error('[auth] register', e); res.status(500).json({ error: 'Could not create the account. Please try again.' }); }
});

// ── Account recovery (no email, no automated reset) ───────────
// POST /api/auth/recovery  { matric, name }
// Files a request and returns a WhatsApp link to one of the admins, who verifies the student and issues a
// temporary password from the Support inbox. The response is IDENTICAL whether or not the matric exists, so
// this can't be used to find out who has an account.
const recoveryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests from this device. Please try again in a while.' },
});
router.post('/recovery', recoveryLimiter, async (req, res) => {
  try {
    const matric = cleanMatric(req.body.matric);
    const name = cleanName(req.body.name) || '';
    if (!matric) return res.status(400).json({ error: 'Enter your matric number exactly as you registered it' });

    const student = await Student.findOne({ matric }).select('name').lean();
    let reqDoc = await SupportRequest.findOne({ type: 'recovery', matric, status: 'open', createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
    let contact = await pickAdminContact();
    if (!reqDoc) {
      reqDoc = await SupportRequest.create({
        type: 'recovery', code: await uniqueCode(), matric, name, studentFound: !!student,
        assignedAdmin: contact ? contact.username : '',
      });
    }
    const msg = `Hi Wreddi support, I can't log in and need help with my password.\nRequest: ${reqDoc.code}\nMatric: ${matric}${name ? '\nName: ' + name : ''}`;
    res.status(201).json({
      code: reqDoc.code,
      whatsappUrl: contact ? waUrl(contact.number, msg) : '',
      hasContact: !!contact,
      message: msg,
    });
  } catch (e) { res.status(500).json({ error: 'Could not send your request. Please try again.' }); }
});

// ── Forgot password by email code. The WhatsApp route above stays as the fallback. ──
const resetLimiter = (max) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts from this network. Try again in a few minutes.' },
});
// Only an active account with a verified email can be reset this way.
async function resettable(matric) {
  const s = await Student.findOne({ matric }).select('email emailVerifiedAt active').lean();
  return s && s.active !== false && s.email && s.emailVerifiedAt ? s : null;
}

// POST /api/auth/forgot-code  { matric }
router.post('/forgot-code', resetLimiter(20), (req, res) => {
  const matric = cleanMatric(req.body.matric);
  if (!matric) return res.status(400).json({ error: 'Enter your matric number exactly as you registered it' });
  // Answer BEFORE looking the account up, so neither the reply nor its timing shows whether it exists.
  res.json({ message: 'If that account has a verified email, we have sent a code to it.' });
  resettable(matric)
    .then((s) => s && otp.requestOtp({ email: s.email, purpose: 'reset', subject: matric }))
    .catch((e) => console.error('[auth] forgot-code', e.message));
});

// POST /api/auth/forgot-reset  { matric, otp, newPassword }  ("otp" so the activity log redacts it)
router.post('/forgot-reset', resetLimiter(30), async (req, res) => {
  try {
    const matric = cleanMatric(req.body.matric);
    const { newPassword } = req.body;
    if (!matric) return res.status(400).json({ error: 'Enter your matric number exactly as you registered it' });
    // Checked before the code, so a rejected password doesn't use the code up.
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72)
      return res.status(400).json({ error: 'Choose a password of 8–72 characters' });
    if (newPassword.trim().toUpperCase() === matric)
      return res.status(400).json({ error: "Your password can't be the same as your matric number" });

    const s = await resettable(matric);
    const check = await otp.verifyOtp({ email: s ? s.email : '', purpose: 'reset', code: String(req.body.otp || '').trim(), subject: matric });
    if (!s || !check.ok) return res.status(400).json({ error: 'Wrong or expired code' });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await Student.updateOne({ matric }, { passwordHash, password: '', mustChangePassword: false });
    await Session.updateMany({ subjectId: matric, role: 'student', revoked: { $ne: true } }, { revoked: true, revokedAt: new Date() });
    forgetSubject('student', matric);
    res.json({ success: true });
  } catch (e) { console.error('[auth] forgot-reset', e.message); res.status(500).json({ error: 'Could not reset your password. Please try again.' }); }
});

// POST /api/auth/change-password  { currentPassword, newPassword }
// Used for the forced change after an admin-issued temporary password, and for changing it any time.
router.post('/change-password', requireStudent, rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again in a few minutes.' } }), async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') return res.status(400).json({ error: 'Enter your current and new password' });
    if (newPassword.length < 8 || newPassword.length > 72) return res.status(400).json({ error: 'Choose a password of 8–72 characters' });

    const student = await Student.findOne({ matric: req.student.sub });
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!student.passwordHash || !(await bcrypt.compare(currentPassword, student.passwordHash)))
      return res.status(401).json({ error: 'Your current password is incorrect' });
    if (newPassword === currentPassword) return res.status(400).json({ error: 'Your new password must be different from the current one' });
    if (newPassword.trim().toUpperCase() === student.matric) return res.status(400).json({ error: "Your password can't be the same as your matric number" });

    student.passwordHash = await bcrypt.hash(newPassword, 10);
    student.password = '';
    student.mustChangePassword = false;
    await student.save();
    // Every other device is signed out; this one stays.
    await Session.updateMany({ subjectId: student.matric, role: 'student', _id: { $ne: req.student.sid }, revoked: { $ne: true } }, { revoked: true, revokedAt: new Date() });
    forgetSubject('student', student.matric);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: 'Could not change your password. Please try again.' }); }
});

// GET /api/auth/username-check/:username — public availability check for
// the signup form and the admin "Add Student" form, both of which run
// before any login session exists. Read-only, rate-limited; same check
// the logged-in dashboard modal uses (src/routes/student.routes.js),
// just without requiring a session.
router.get('/username-check/:username', usernameCheckLimiter, async (req, res) => {
  try {
    const result = await checkAvailability(req.params.username);
    res.json(result);
  } catch (e) { res.status(500).json({ error: 'Could not check that username right now' }); }
});

// v1.7.7: students may sign in with their matric number OR their username (a leading @ is fine). In the real data
// 59% of failed logins were someone typing a name/username where a matric goes. The matric is tried first, so a
// username that happens to look like someone's matric can never take over that matric's login.
async function findStudentForLogin(raw) {
  const id = String(raw).trim().replace(/\s+/g, ' ');
  if (!id) return null;
  const byMatric = await Student.findOne({ matric: id.toUpperCase() });
  if (byMatric) return byMatric;
  const username = normalizeUsername(id.replace(/^@/, ''));
  return isValidFormat(username) ? Student.findOne({ username }) : null;
}

// POST /api/auth/login — student login, issues JWT access + refresh tokens
//   body: { matric, password }  — `matric` carries a matric number or a username (`identifier` is accepted too)
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { password, deviceFingerprint } = req.body;
    const matric = req.body.identifier !== undefined ? req.body.identifier : req.body.matric;
    if (!matric || !password)
      return res.status(400).json({ error: 'Matric number (or username) and password required' });
    // A JSON body can carry objects/arrays here; only plain strings are
    // valid credentials (and keep objects out of the Mongo query).
    if (typeof matric !== 'string' || typeof password !== 'string')
      return res.status(400).json({ error: 'Matric number (or username) and password required' });

    const student = await findStudentForLogin(matric);
    // Same message whether the account exists or not, so this can't be used to probe for accounts.
    if (!student) return res.status(401).json({ error: 'Incorrect matric number, username or password' });

    let valid = false;
    if (student.passwordHash) {
      valid = await bcrypt.compare(password, student.passwordHash);
    } else if (student.password) {
      // Legacy plaintext account (pre-v1.1.0). Verify against the old
      // field, then transparently migrate to a proper hash so this
      // branch is never hit again for this student.
      valid = password === student.password;
      if (valid) {
        student.passwordHash = await bcrypt.hash(password, 10);
        student.password = '';
      }
    }

    if (!valid) return res.status(401).json({ error: 'Incorrect matric number, username or password' });
    if (!student.active) return res.status(403).json({ error: 'Account suspended. Contact admin.' });

    // v1.12: one account, one app. The password is checked first, so this message can't be used to find out who has an account.
    const accountTrack = student.track === 'secondary' ? 'secondary' : 'university';
    const wanted = req.body.audience === 'secondary' ? 'secondary' : req.body.audience === 'university' ? 'university' : accountTrack;
    if (wanted !== accountTrack) {
      return res.status(403).json({
        code: 'WRONG_TRACK', track: accountTrack,
        error: wanted === 'secondary'
          ? 'These details belong to a university account. Sign in from the University student tab, or create a separate Secondary / JAMB account.'
          : 'These details belong to a Secondary / JAMB account. Sign in from the Secondary / JAMB tab.',
      });
    }

    const fp = typeof deviceFingerprint === 'string' ? deviceFingerprint.slice(0, 128) : '';
    const flaggedNewDevice = isNewDevice(student.devices, fp);
    if (fp) {
      const known = student.devices.find(d => d.fingerprint === fp);
      if (known) known.lastSeenAt = new Date();
      else {
        student.devices.push({ fingerprint: fp });
        if (student.devices.length > 20) student.devices.splice(0, student.devices.length - 20); // don't let the list grow forever
      }
    }
    // The sign-in page tells people that logging in means accepting the Terms and Privacy Policy, so record that
    // they did — and which version — whenever it isn't the current one (older accounts, or after the policies change).
    if (student.termsVersion !== LEGAL_VERSION) { student.termsAcceptedAt = new Date(); student.termsVersion = LEGAL_VERSION; }
    await student.save();

    const { accessToken, refreshToken } = await issueSession({
      subjectId: student.matric,
      role: 'student',
      req,
      deviceFingerprint: fp,
      flaggedNewDevice,
    });

    res.json({
      mustChangePassword: !!student.mustChangePassword,
      matric: student.matric,
      name: student.name,
      role: student.role,
      track: accountTrack,
      credits: student.credits,
      accessToken,
      refreshToken,
      expiresInMin: parseInt(process.env.JWT_ACCESS_TTL_MIN || '15', 10),
      newDeviceFlagged: flaggedNewDevice,
      // v1.4: false for every pre-v1.4 account by default, and for new
      // signups until they fill university/department/selectedCourses —
      // dashboard.html reads this to show the blocking completion modal.
      profileCompleted: student.profileCompleted,
    });
  } catch (e) { console.error('[auth]', e); res.status(500).json({ error: 'Server error' }); }
});

// POST /api/auth/refresh — silently rotate a student's access token
router.post('/refresh', refreshLimiter, async (req, res) => {
  await handleRefresh(req, res, 'student');
});

// POST /api/auth/logout
router.post('/logout', async (req, res) => {
  await handleLogout(req, res);
});

// ══════════════════════════════════════════════════════════════
//  ADMIN AUTH (JWT)
// ══════════════════════════════════════════════════════════════

// POST /api/auth/admin/login — username + password
router.post('/admin/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: 'Username and password required' });
    if (typeof username !== 'string' || typeof password !== 'string')
      return res.status(400).json({ error: 'Username and password required' });

    const admin = await Admin.findOne({ username: username.toLowerCase().trim() });
    if (!admin || !admin.active)
      return res.status(401).json({ error: 'Invalid username or password' });

    const valid = await bcrypt.compare(password, admin.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid username or password' });

    const { accessToken, refreshToken } = await issueSession({
      subjectId: admin.username,
      role: 'admin',
      req,
      deviceFingerprint: typeof req.body.deviceFingerprint === 'string' ? req.body.deviceFingerprint.slice(0, 128) : '',
      flaggedNewDevice: false,
    });

    res.json({
      username: admin.username,
      fullAccess: admin.fullAccess !== false,
      permissions: admin.fullAccess !== false ? [] : (admin.permissions || []),
      accessToken,
      refreshToken,
      expiresInMin: parseInt(process.env.JWT_ACCESS_TTL_MIN || '15', 10),
    });
  } catch (e) { console.error('[auth]', e); res.status(500).json({ error: 'Server error' }); }
});

// POST /api/auth/admin/refresh
router.post('/admin/refresh', refreshLimiter, async (req, res) => {
  await handleRefresh(req, res, 'admin');
});

// POST /api/auth/admin/logout
router.post('/admin/logout', async (req, res) => {
  await handleLogout(req, res);
});

// ── shared refresh/logout logic ─────────────────────────────
async function handleRefresh(req, res, expectedRole) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken || typeof refreshToken !== 'string') return res.status(400).json({ error: 'Refresh token required' });

    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch (e) {
      return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'REFRESH_INVALID' });
    }

    if (payload.role !== expectedRole) return res.status(403).json({ error: 'Forbidden' });

    const session = await Session.findById(payload.sid);
    if (!session || session.revoked) {
      return res.status(401).json({ error: 'Session no longer valid', code: 'SESSION_REVOKED' });
    }
    if (session.refreshHash !== hashToken(refreshToken)) {
      return res.status(401).json({ error: 'Token mismatch', code: 'REFRESH_INVALID' });
    }
    if (session.expiresAt < new Date()) {
      session.revoked = true;
      session.revokedAt = new Date();
      await session.save();
      return res.status(401).json({ error: 'Session expired from inactivity. Please log in again.', code: 'SESSION_EXPIRED' });
    }

    // A suspended student / deactivated admin must not be able to keep a
    // session alive just by refreshing it (the sliding window would
    // otherwise let them stay signed in for up to 30 days).
    const subject = expectedRole === 'admin'
      ? await Admin.findOne({ username: payload.sub }).select('active').lean()
      : await Student.findOne({ matric: payload.sub }).select('active').lean();
    if (!subject || subject.active === false) {
      session.revoked = true;
      session.revokedAt = new Date();
      await session.save();
      return res.status(401).json({ error: 'This account is no longer active', code: 'SESSION_REVOKED' });
    }

    // Sliding window: still active, so extend the session and rotate tokens.
    const newAccessToken = signAccessToken({ sub: payload.sub, role: payload.role, sid: session._id.toString() });
    const newRefreshToken = signRefreshToken({ sub: payload.sub, role: payload.role, sid: session._id.toString() });

    session.refreshHash = hashToken(newRefreshToken);
    session.lastActiveAt = new Date();
    session.expiresAt = sessionExpiry();
    session.ip = getClientIp(req);
    await session.save();

    res.json({
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      expiresInMin: parseInt(process.env.JWT_ACCESS_TTL_MIN || '15', 10),
    });
  } catch (e) { console.error('[auth]', e); res.status(500).json({ error: 'Server error' }); }
}

async function handleLogout(req, res) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken || typeof refreshToken !== 'string') return res.json({ success: true });
    try {
      const payload = verifyRefreshToken(refreshToken);
      await Session.updateOne({ _id: payload.sid }, { revoked: true, revokedAt: new Date() });
    } catch (e) { /* token already invalid — nothing to revoke */ }
    res.json({ success: true });
  } catch (e) { console.error('[auth]', e); res.status(500).json({ error: 'Server error' }); }
}

module.exports = router;
