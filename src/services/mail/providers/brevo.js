const { parseFrom } = require('./from');
module.exports = {
  name: 'brevo',
  dailyLimit: 300,
  isConfigured: () => !!process.env.BREVO_API_KEY,
  async send({ from, to, subject, html, text, headers }) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: parseFrom(from), to: [{ email: to }], subject, htmlContent: html, textContent: text, headers }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${data.message || 'request failed'}`);
    return { id: data.messageId };
  },
};
