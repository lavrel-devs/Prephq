const crypto = require('crypto');
const EmailOtp = require('../models/EmailOtp');
const mail = require('./mail');

const TTL_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_SENDS = 5;     // per address per hour
const MAX_ATTEMPTS = 5;  // wrong guesses per code

const SUBJECTS = {
  signup: 'Your Wreddi sign-up code',
  verify: 'Verify your Wreddi email',
  reset: 'Reset your Wreddi password',
};

const normalizeEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 254);
const keyFor = (purpose, email) => `${purpose}:${email}`;
const hash = (id, subject, code) => {
  if (!process.env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET is required');
  return crypto.createHmac('sha256', `otp:${process.env.JWT_ACCESS_SECRET}`).update(`${id}|${subject}|${code}`).digest('hex');
};

/** Creates and emails a 6-digit code. Returns { ok } or { ok:false, error, retryAfter? }. */
async function requestOtp({ email, purpose, subject = '' }) {
  if (!SUBJECTS[purpose]) throw new Error('Unknown OTP purpose');
  email = normalizeEmail(email);
  const id = keyFor(purpose, email);
  const now = Date.now();

  const row = await EmailOtp.findById(id).lean();
  const freshWindow = !row || now - row.windowStart.getTime() >= HOUR_MS;
  const wait = row ? row.lastSentAt.getTime() + COOLDOWN_MS - now : 0;
  if (wait > 0) return { ok: false, error: 'Please wait before asking for another code', retryAfter: Math.ceil(wait / 1000) };
  if (!freshWindow && row.sends >= MAX_SENDS) return { ok: false, error: 'Too many codes requested. Try again in an hour.', retryAfter: Math.ceil((row.windowStart.getTime() + HOUR_MS - now) / 1000) };

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  try {
    // Matching on the old lastSentAt means two taps at once can't send two codes.
    await EmailOtp.updateOne(
      row ? { _id: id, lastSentAt: row.lastSentAt } : { _id: id },
      { $set: {
        subject, codeHash: hash(id, subject, code), attempts: 0, expiresAt: new Date(now + TTL_MS), lastSentAt: new Date(now),
        sends: freshWindow ? 1 : row.sends + 1, windowStart: freshWindow ? new Date(now) : row.windowStart, purgeAt: new Date(now + HOUR_MS),
      } },
      { upsert: true },
    );
  } catch (err) {
    if (err.code === 11000) return { ok: false, error: 'A code was just sent', retryAfter: 60 };
    throw err;
  }

  const text = `Your Wreddi code is ${code}\n\nIt expires in 10 minutes. If you didn't ask for it, ignore this email.`;
  const sent = await mail.sendEmail({ to: email, subject: SUBJECTS[purpose], text, category: 'auth' });
  if (!sent.ok) {
    await EmailOtp.updateOne({ _id: id }, { $set: { lastSentAt: new Date(0) } }); // let them retry at once
    return { ok: false, error: "We couldn't send the email. Please try again." };
  }
  return { ok: true };
}

/** Checks a code. A correct code works once. */
async function verifyOtp({ email, purpose, code, subject = '' }) {
  const bad = { ok: false, error: 'Wrong or expired code' };
  if (!SUBJECTS[purpose] || !/^\d{6}$/.test(String(code))) return bad;
  const id = keyFor(purpose, normalizeEmail(email));

  // Count the attempt before comparing, so parallel guesses can't beat the limit.
  const row = await EmailOtp.findOneAndUpdate(
    { _id: id, attempts: { $lt: MAX_ATTEMPTS }, expiresAt: { $gt: new Date() } },
    { $inc: { attempts: 1 } },
    { new: true },
  ).lean();
  if (!row || row.subject !== subject || !row.codeHash) return bad;

  const a = Buffer.from(row.codeHash), b = Buffer.from(hash(id, subject, String(code)));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return bad;

  // Use up the code but keep the row, so the send limit still counts.
  const used = await EmailOtp.updateOne({ _id: id, codeHash: row.codeHash }, { $set: { codeHash: '' } });
  return used.modifiedCount === 1 ? { ok: true } : bad;
}

module.exports = { requestOtp, verifyOtp, normalizeEmail };
