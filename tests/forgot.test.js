const assert = require('assert');
process.env.JWT_ACCESS_SECRET = 's';
process.env.JWT_REFRESH_SECRET = 'r';
const express = require('express');
const bcrypt = require('bcryptjs');
const Student = require('../src/models/Student');
const Session = require('../src/models/Session');
const otp = require('../src/services/otp.service');

const students = {
  OK1: { email: 'a@b.com', emailVerifiedAt: new Date(), active: true },
  NOVERIFY: { email: 'c@d.com', emailVerifiedAt: null, active: true },
};
Student.findOne = ({ matric }) => ({ select() { return this; }, lean: async () => students[matric] || null });
const writes = [], revoked = [], sent = [];
Student.updateOne = async (f, u) => { writes.push({ f, u }); };
Session.updateMany = async (f) => { revoked.push(f); };
otp.requestOtp = async (a) => { sent.push(a); return { ok: true }; };
otp.verifyOtp = async (a) => ({ ok: a.purpose === 'reset' && a.code === '123456' });

const app = express();
app.use(express.json());
app.use('/api/auth', require('../src/routes/auth.routes'));

(async () => {
  const server = app.listen(0);
  const post = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };

  const real = await post('forgot-code', { matric: 'ok1' });
  assert.deepStrictEqual(await post('forgot-code', { matric: 'NOBODY' }), real);      // same answer
  assert.deepStrictEqual(await post('forgot-code', { matric: 'NOVERIFY' }), real);
  assert.deepStrictEqual(sent, [{ email: 'a@b.com', purpose: 'reset', subject: 'OK1' }]);

  const body = { matric: 'OK1', otp: '123456', newPassword: 'brand-new-pass' };
  assert.strictEqual((await post('forgot-reset', { ...body, newPassword: 'short' })).status, 400);
  const wrong = await post('forgot-reset', { ...body, otp: '000000' });
  for (const matric of ['NOBODY', 'NOVERIFY']) assert.deepStrictEqual(await post('forgot-reset', { ...body, matric }), wrong);
  assert.strictEqual(writes.length + revoked.length, 0);

  assert.strictEqual((await post('forgot-reset', body)).status, 200);
  assert.ok(await bcrypt.compare('brand-new-pass', writes[0].u.passwordHash));
  assert.deepStrictEqual(revoked, [{ subjectId: 'OK1', role: 'student', revoked: { $ne: true } }]);   // every session

  let last;
  for (let i = 0; i < 20; i++) last = await post('forgot-code', { matric: 'NOBODY' });
  assert.strictEqual(last.status, 429);                                                // limited by IP

  server.close();
  console.log('forgot password ok');
  process.exit(0);
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
