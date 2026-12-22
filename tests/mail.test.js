const assert = require('assert');
const mongoose = require('mongoose');
const usage = require('../src/services/mail/usage');
const optout = require('../src/services/mail/optout');
const { sendEmail } = require('../src/services/mail');

(async () => {
  for (const k of ['RESEND_API_KEY', 'BREVO_API_KEY', 'MAILJET_API_KEY', 'MAILJET_SECRET_KEY', 'MAIL_FROM_NEWS']) delete process.env[k];
  const msg = { to: 'a@b.com', subject: 's', text: 't' };
  assert.strictEqual((await sendEmail(msg)).error, 'Email is not configured');

  Object.assign(process.env, { RESEND_API_KEY: 'k', BREVO_API_KEY: 'k', MAIL_FROM_AUTH: 'Wreddi <a@example.com>', APP_URL: 'https://example.com', JWT_ACCESS_SECRET: 's' });
  console.error = () => {};

  // failover: Resend rejects, Brevo delivers
  global.fetch = async (url) => (url.includes('resend')
    ? { ok: false, status: 429, json: async () => ({ message: 'limit' }) }
    : { ok: true, json: async () => ({ messageId: 'b1' }) });
  assert.deepStrictEqual(await sendEmail(msg), { ok: true, provider: 'brevo', id: 'b1' });

  usage.reserve = async () => false;
  assert.strictEqual((await sendEmail(msg)).error, 'Daily email limit reached');
  usage.reserve = async () => true;

  // opt-out
  optout.isOptedOut = async () => true;
  assert.strictEqual((await sendEmail({ ...msg, category: 'promo' })).skipped, true);
  optout.isOptedOut = async () => false;
  let sent;
  global.fetch = async (url, o) => { sent = JSON.parse(o.body); return { ok: true, json: async () => ({ messageId: 'b2' }) }; };
  assert.strictEqual((await sendEmail({ ...msg, category: 'reminder' })).ok, true);
  assert.ok(sent.textContent.includes('/api/email/unsubscribe?') && sent.headers['List-Unsubscribe']);

  const q = new URL(optout.unsubscribeUrl('a@b.com', 'promo')).searchParams;
  assert.ok(optout.verify(q.get('e'), 'promo', q.get('t')));
  assert.ok(!optout.verify('x@b.com', 'promo', q.get('t')));
  console.log('mail ok');
  await mongoose.disconnect();
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
