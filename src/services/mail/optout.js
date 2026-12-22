const crypto = require('crypto');
const mongoose = require('mongoose');
const MailOptOut = require('../../models/MailOptOut');

const sign = (email, category) => crypto.createHmac('sha256', `mail-optout:${process.env.JWT_ACCESS_SECRET}`)
  .update(`${email.toLowerCase()}|${category}`).digest('hex');

function unsubscribeUrl(email, category) {
  const base = (process.env.APP_URL || process.env.SELF_URL || '').replace(/\/+$/, '');
  if (!base || !process.env.JWT_ACCESS_SECRET) return null;
  return `${base}/api/email/unsubscribe?${new URLSearchParams({ e: email.toLowerCase(), c: category, t: sign(email, category) })}`;
}

function verify(email, category, token) {
  if (!['reminder', 'promo'].includes(category) || typeof email !== 'string' || typeof token !== 'string') return false;
  const a = Buffer.from(token), b = Buffer.from(sign(email, category));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function isOptedOut(email, category) {
  if (mongoose.connection.readyState !== 1) throw new Error('Cannot check opt-outs: database not connected');
  return !!(await MailOptOut.exists({ email: email.toLowerCase(), category }));
}

module.exports = { unsubscribeUrl, verify, isOptedOut };
