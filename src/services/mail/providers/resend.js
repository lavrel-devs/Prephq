// Resend adapter (HTTPS API, so no SMTP ports are needed).
module.exports = {
  name: 'resend',
  dailyLimit: 100,
  isConfigured: () => !!process.env.RESEND_API_KEY,
  async send({ from, to, subject, html, text, headers, idempotencyKey }) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify({ from, to: [to], subject, html, text, headers }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Resend ${res.status}: ${data.message || 'request failed'}`);
    return { id: data.id };
  },
};
