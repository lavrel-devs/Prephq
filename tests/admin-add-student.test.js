// Admin-created accounts: random temporary password, emailed; address capped per day.
const assert = require('assert');
const express = require('express');
process.env.JWT_ACCESS_SECRET = 's'; process.env.JWT_REFRESH_SECRET = 'r';
const Student = require('../src/models/Student');
const mail = require('../src/services/mail');
const usage = require('../src/services/mail/usage');
const username = require('../src/utils/username');

let made, sent, ok = true;
Student.findOne = async () => null; Student.exists = async () => null; Student.create = async (d) => (made = d);
username.checkAvailability = async () => ({ ok: true, username: 'ada' });
const realSend = mail.sendEmail;
mail.sendEmail = async (m) => { sent = m; return { ok }; };

const app = express();
app.use(express.json(), (req, res, next) => { req.admin = { sub: 'a', access: [] }; next(); });
const router = require('../src/routes/admin.routes');
// call the handler directly, past the admin login guard
const handler = router.stack.find((l) => l.route && l.route.path === '/students' && l.route.methods.post).route.stack.slice(-1)[0].handle;
app.post('/s', handler);

const server = app.listen(0, async () => {
  const post = async (b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/s`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  const b = { matric: 'PSC25CHM001', name: 'Ada', username: 'ada', email: 'A@b.com' };
  assert.strictEqual((await post({ ...b, email: '' }))[0], 400);
  let [status, body] = await post(b);
  assert.strictEqual(status, 201);
  assert.strictEqual(body.password, undefined);
  assert.strictEqual(made.mustChangePassword, true);
  assert.ok(sent.text.includes('Temporary password') && !sent.text.includes('Temporary password: PSC25CHM001'));
  ok = false;
  [, body] = await post(b);
  assert.ok(body.password.length >= 12);

  process.env.RESEND_API_KEY = 'k'; process.env.MAIL_FROM_AUTH = 'a@x.com';
  usage.reserve = async (name) => !name.startsWith('to-');
  assert.strictEqual((await realSend({ to: 'a@b.com', subject: 's', text: 't' })).error, 'Daily email limit reached');
  console.log('admin add ok'); process.exit(0);
});
