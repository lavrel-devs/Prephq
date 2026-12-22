// Usage: node scripts/test-mail.js you@example.com [auth|reminder|promo]
require('dotenv').config();
require('node:dns').setServers(['1.1.1.1', '8.8.8.8']);
const mongoose = require('mongoose');
const { sendEmail } = require('../src/services/mail');

(async () => {
  if (process.env.MONGODB_URI) await mongoose.connect(process.env.MONGODB_URI);
  const r = await sendEmail({ to: process.argv[2], category: process.argv[3] || 'auth', subject: 'Wreddi mail test', text: 'Your Wreddi mail service works.' });
  console.log(r);
  await mongoose.disconnect();
  process.exit(r.ok ? 0 : 1);
})().catch((e) => { console.error(e.message); process.exit(1); });
