const { parseFrom } = require('./from');
module.exports = {
  name: 'mailjet',
  dailyLimit: 200,
  isConfigured: () => !!(process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY),
  async send({ from, to, subject, html, text, headers }) {
    const { name, email } = parseFrom(from);
    const auth = Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64');
    const res = await fetch('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ Messages: [{ From: { Email: email, Name: name }, To: [{ Email: to }], Subject: subject, HTMLPart: html, TextPart: text, Headers: headers }] }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    const msg = data.Messages?.[0];
    if (!res.ok || msg?.Status !== 'success') throw new Error(`Mailjet ${res.status}: ${msg?.Errors?.[0]?.ErrorMessage || data.ErrorMessage || 'request failed'}`);
    return { id: String(msg.To?.[0]?.MessageID || '') };
  },
};
