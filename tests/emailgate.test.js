const assert = require('assert');
process.env.JWT_ACCESS_SECRET = 's';
process.env.ADMIN_KEY = 'k';
process.env.EMAIL_GATE_LAUNCH_DATE = '2020-01-01';
const express = require('express');
const Student = require('../src/models/Student');
const Session = require('../src/models/Session');
const MailOptOut = require('../src/models/MailOptOut');
const otp = require('../src/services/otp.service');
const { signAccessToken } = require('../src/utils/jwt');
const gate = require('../src/utils/emailGate');

const me = { matric: 'A1', active: true };
const q = (v) => ({ select() { return this; }, lean: async () => v });
const writes = [], removed = [];
Student.findOne = () => q({ ...me });
Student.exists = async () => null;
Student.updateOne = async (f, u) => { if (!u.lastActiveAt) writes.push(u); Object.assign(me, u); return { matchedCount: 1 }; };
Session.updateOne = async () => ({});
MailOptOut.deleteOne = async (f) => { removed.push(f); };
otp.verifyOtp = async (a) => ({ ok: a.purpose === 'verify' && a.subject === 'A1' && a.code === '123456', error: 'Wrong or expired code' });
const { requireStudent, forgetSubject } = require('../src/middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/email-gate', require('../src/routes/emailGate.routes'));
app.use('/api/admin', require('../src/routes/admin.routes'));
app.all('/api/*', requireStudent, (req, res) => res.json({ ok: true }));

(async () => {
  assert.strictEqual(gate.deadline('2027-01-01').toISOString(), '2027-01-14T23:00:00.000Z');
  assert.strictEqual(gate.deadline(''), null);

  const server = app.listen(0);
  const token = signAccessToken({ sub: 'A1', role: 'student' });
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(path.startsWith('/api/admin') ? { 'x-admin-key': 'k' } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };

  assert.strictEqual((await call('POST', '/api/quiz/generate')).code, 'EMAIL_REQUIRED');   // starting is blocked
  assert.strictEqual((await call('POST', '/api/contests/x/join')).status, 403);
  for (const [m, p] of [['POST', '/api/scores/A1'], ['POST', '/api/contests/x/submit-quiz'], ['POST', '/api/written/x/submit']])
    assert.strictEqual((await call(m, p)).status, 200, p);                                  // finishing is not
  assert.strictEqual((await call('GET', '/api/email-gate')).required, true);

  process.env.EMAIL_GATE_LAUNCH_DATE = '2999-01-01';                                        // still in the skip period
  assert.strictEqual((await call('POST', '/api/quiz/generate')).status, 200);
  process.env.EMAIL_GATE_LAUNCH_DATE = '2020-01-01';

  assert.strictEqual((await call('POST', '/api/email-gate/verify', { email: 'a@b.com', code: '000000' })).status, 400);
  assert.strictEqual(writes.length, 0);                                                     // nothing saved unverified
  assert.strictEqual((await call('POST', '/api/email-gate/verify', { email: 'a@b.com', code: '123456', promo: 'true' })).status, 200);
  assert.strictEqual(writes[0].promoOptInAt, null);                                         // only a real tick counts
  assert.strictEqual(removed.length, 0);
  assert.strictEqual((await call('POST', '/api/quiz/generate')).status, 200);
  assert.strictEqual((await call('POST', '/api/email-gate/verify', { email: 'a@b.com', code: '123456' })).status, 409);

  me.emailVerifiedAt = null; forgetSubject('student', 'A1');                                // as after an admin correction
  assert.strictEqual((await call('POST', '/api/quiz/generate')).status, 403);
  await call('POST', '/api/email-gate/verify', { email: 'a@b.com', code: '123456', promo: true });
  assert.ok(writes[1].promoOptInAt);
  assert.deepStrictEqual(removed, [{ email: 'a@b.com', category: 'promo' }]);

  const put = await call('PUT', '/api/admin/students/A1', { email: 'New@B.com', promoOptInAt: new Date() }); // admin correction
  assert.strictEqual(put.status, 200, put.error);
  assert.deepStrictEqual(writes[2], { email: 'new@b.com', emailVerifiedAt: null, promoOptInAt: null });
  assert.strictEqual((await call('POST', '/api/quiz/generate')).status, 403);

  server.close();
  console.log('email gate ok');
  process.exit(0);
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
