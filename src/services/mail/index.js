// The one place the app sends email from.
const crypto = require('crypto');
const resend = require('./providers/resend');
const brevo = require('./providers/brevo');
const mailjet = require('./providers/mailjet');
const usage = require('./usage');
const optout = require('./optout');

// Who sends what, in failover order. Reminders and promos never use Resend, so codes keep their quota.
const ROUTES = {
  auth: [resend, brevo, mailjet],
  reminder: [brevo, mailjet],
  promo: [mailjet, brevo],
};
// Stops anyone flooding one inbox or draining the daily quota, whichever screen they use.
const AUTH_PER_ADDRESS_PER_DAY = 10;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/**
 * Sends one email to one person. Never throws.
 * category: 'auth' (codes, always sent) | 'reminder' | 'promo' (both respect opt-out).
 */
async function sendEmail({ to, subject, html, text, category = 'auth', idempotencyKey } = {}) {
  if (typeof to !== 'string' || !EMAIL_RE.test(to)) return { ok: false, error: 'Invalid recipient' };
  if (!subject || !(html || text)) return { ok: false, error: 'Subject and a body are required' };
  if (!ROUTES[category]) return { ok: false, error: 'Unknown category' };

  const from = (category !== 'auth' && process.env.MAIL_FROM_NEWS) || process.env.MAIL_FROM_AUTH;
  const providers = ROUTES[category].filter((p) => p.isConfigured());
  if (!providers.length || !from) return { ok: false, error: 'Email is not configured' };

  try {
    let headers;
    if (category !== 'auth') {
      if (await optout.isOptedOut(to, category)) return { ok: false, skipped: true, error: 'Opted out' };
      const url = optout.unsubscribeUrl(to, category);
      if (!url) return { ok: false, error: 'APP_URL is required for reminder and promo email' };
      headers = { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
      if (html) html += `<p style="font-size:12px;color:#666">Don't want these? <a href="${url.replace(/&/g, '&amp;')}">Unsubscribe</a></p>`;
      if (text) text += `\n\nUnsubscribe: ${url}`;
    }

    let error = 'Daily email limit reached';
    if (category === 'auth') {
      const who = crypto.createHash('sha256').update(to.toLowerCase()).digest('hex').slice(0, 24);
      if (!(await usage.reserve(`to-${who}`, AUTH_PER_ADDRESS_PER_DAY))) return { ok: false, error };
    }
    for (const p of providers) {
      if (!(await usage.reserve(p.name, p.dailyLimit))) continue;
      try {
        const { id } = await p.send({ from, to, subject, html, text, headers, idempotencyKey });
        return { ok: true, provider: p.name, id };
      } catch (err) {
        // Log the reason only, never the body: it may contain a one-time code.
        console.error('[mail]', p.name, err.message);
        error = err.message;
        // No answer from the provider: it may have accepted the message. Another provider could send a second copy,
        // which is harmless for a code but not for bulk mail.
        if (category !== 'auth' && ['TimeoutError', 'AbortError', 'TypeError'].includes(err.name)) {
          return { ok: false, error: `No reply from ${p.name}, may have been delivered` };
        }
      }
    }
    return { ok: false, error };
  } catch (err) {
    console.error('[mail]', err.message);
    return { ok: false, error: err.message };
  }
}

module.exports = { sendEmail };
