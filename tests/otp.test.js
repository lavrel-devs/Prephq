const assert = require('assert');
const EmailOtp = require('../src/models/EmailOtp');
const mail = require('../src/services/mail');
const otp = require('../src/services/otp.service');
const mingo = require('mingo');

// tiny in-memory stand-in for the collection
const rows = new Map();
const match = (r, f) => !!r && new mingo.Query(f).test(r);
const apply = (r, u) => { Object.assign(r, u.$set); for (const k in u.$inc || {}) r[k] += u.$inc[k]; };
const lean = (v) => ({ lean: async () => (v ? { ...v } : null) });
EmailOtp.findById = (id) => lean(rows.get(id));
EmailOtp.updateOne = async (f, u, o = {}) => {
  let r = rows.get(f._id);
  if (!match(r, f)) { if (!o.upsert) return { modifiedCount: 0 }; r = { _id: f._id }; rows.set(f._id, r); }
  apply(r, u); return { modifiedCount: 1 };
};
EmailOtp.findOneAndUpdate = (f, u) => { const r = rows.get(f._id); if (!match(r, f)) return lean(null); apply(r, u); return lean(r); };

let code;
mail.sendEmail = async (m) => { code = m.text.match(/\d{6}/)[0]; return { ok: true }; };
process.env.JWT_ACCESS_SECRET = 's';
const q = { email: ' A@B.com ', purpose: 'signup' };
const age = () => { rows.get('signup:a@b.com').lastSentAt = new Date(0); };
const wrong = () => (code === '000000' ? '111111' : '000000');

(async () => {
  assert.ok((await otp.requestOtp(q)).ok);
  assert.ok((await otp.requestOtp(q)).retryAfter > 0);                        // cooldown
  assert.ok(!(await otp.verifyOtp({ ...q, code: wrong() })).ok);
  assert.ok(!(await otp.verifyOtp({ ...q, purpose: 'reset', code })).ok);     // other purpose
  assert.ok(!(await otp.verifyOtp({ ...q, subject: 'X', code })).ok);         // other account
  assert.ok((await otp.verifyOtp({ ...q, code })).ok);
  assert.ok(!(await otp.verifyOtp({ ...q, code })).ok);                       // single use

  age(); await otp.requestOtp(q);
  for (let i = 0; i < 5; i++) await otp.verifyOtp({ ...q, code: wrong() });
  assert.ok(!(await otp.verifyOtp({ ...q, code })).ok);                       // locked

  for (let i = 0; i < 3; i++) { age(); await otp.requestOtp(q); }
  age(); assert.match((await otp.requestOtp(q)).error, /Too many/);            // 5 per hour
  console.log('otp ok');
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
