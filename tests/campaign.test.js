const assert = require('assert');
process.env.JWT_ACCESS_SECRET = 's';
const express = require('express');
const mingo = require('mingo');
const Student = require('../src/models/Student');
const MailOptOut = require('../src/models/MailOptOut');
const MailCampaign = require('../src/models/MailCampaign');
const mail = require('../src/services/mail');
const { processCampaigns } = require('../src/services/campaign.service');
const { checkAccess } = require('../src/utils/adminAccess');

const yes = new Date();
const mk = (matric, more) => ({ matric, name: `${matric} Test`, active: true, email: `${matric.toLowerCase()}@x.com`, emailVerifiedAt: yes, promoOptInAt: yes, ...more });
const students = [mk('A', { name: '<b>Ada</b>' }), mk('B'), mk('NOTOPTED', { promoOptInAt: null }), mk('UNVERIFIED', { emailVerifiedAt: null }), mk('UNSUB')];
const optouts = [{ email: 'unsub@x.com', category: 'promo' }];
const match = (row, f) => new mingo.Query(f, { useStrictMode: false }).test(row);
const chain = (v) => ({ sort() { return this; }, select() { return this; }, lean: async () => v });
Student.find = (f) => chain(students.filter((s) => match(s, f)));
Student.findOne = (f) => chain(students.find((s) => match(s, f)) || null);
MailOptOut.distinct = async () => optouts.map((o) => o.email);

let campaign = null;
MailCampaign.create = async (d) => {
  if (campaign) throw Object.assign(new Error('dup'), { code: 11000 });
  campaign = { _id: 'c1', status: 'sending', sent: 0, skipped: 0, failed: 0, ...d };
};
MailCampaign.findOne = () => chain(campaign && campaign.status === 'sending' ? campaign : null);
MailCampaign.findOneAndUpdate = () => ({ lean: async () => (campaign.status === 'sending' && campaign.pending.length ? { pending: [campaign.pending.shift()] } : null) });
MailCampaign.updateOne = async (f, u) => {
  for (const k in u.$inc || {}) campaign[k] += u.$inc[k];
  if (u.$push && u.$push.pending) campaign.pending.unshift(...u.$push.pending.$each);
  if (u.$push && u.$push.failures) campaign.failures = [...(campaign.failures || []), ...u.$push.failures.$each];
  if (u.status && (!f.pending || !campaign.pending.length)) campaign.status = u.status;
  return { modifiedCount: 1 };
};

let room = 100;
const sent = [];
const realSend = mail.sendEmail;
mail.sendEmail = async (m) => (room-- > 0 ? (sent.push(m), { ok: true }) : { ok: false, error: 'Daily email limit reached' });

const app = express();
app.use(express.json());
app.use('/api/admin', (req, res, next) => { req.admin = { sub: 'boss' }; next(); }, require('../src/routes/admin/admin.email.routes'));

(async () => {
  const limited = (p) => ({ full: false, permissions: p });
  assert.ok(!checkAccess(limited(['students']), 'GET', '/email/students'));
  assert.ok(checkAccess(limited(['email:view']), 'GET', '/email/campaigns'));
  assert.ok(!checkAccess(limited(['email:view']), 'POST', '/email/send'));

  const server = app.listen(0);
  const call = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/email/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  assert.strictEqual((await call('audiences')).body.find((a) => a.key === 'all').count, 2);   // only A and B consented

  const draft = { subject: 'Offer', message: 'Hi {name}\n<script>x</script>', audience: 'all' };
  assert.strictEqual((await call('send', { ...draft, count: 2 })).status, 409);               // no test yet
  const { token } = (await call('test', { ...draft, to: 'me@x.com' })).body;
  assert.strictEqual((await call('send', { ...draft, subject: 'Changed', token, count: 2 })).status, 409);
  assert.strictEqual((await call('send', { ...draft, token, count: 99 })).status, 409);

  sent.length = 0; room = 1;
  assert.strictEqual((await call('send', { ...draft, token, count: 2 })).status, 202);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual([campaign.sent, campaign.pending, campaign.status], [1, ['B'], 'sending']); // limit: B waits
  assert.strictEqual(sent[0].category, 'promo');
  assert.ok(sent[0].html.includes('&lt;b&gt;Ada') && !sent[0].html.includes('<script>'));     // escaped
  assert.strictEqual((await call('send', { ...draft, token, count: 2 })).status, 409);       // no double send

  students[1].promoOptInAt = null; room = 100;                                               // B opts out while queued
  await processCampaigns();
  assert.deepStrictEqual([sent.length, campaign.skipped, campaign.status], [1, 1, 'done']);

  assert.strictEqual((await call('send', { ...draft, audience: 'university', token: (await call('test', { ...draft, audience: 'university', to: 'me@x.com' })).body.token, count: 1 })).status, 409); // same email, other audience

  // a rejected address is recorded; a restart does not resend anyone
  Object.assign(campaign, { status: 'sending', pending: ['A'] });
  mail.sendEmail = async () => ({ ok: false, error: 'Brevo 400: bad address' });
  await processCampaigns();
  assert.deepStrictEqual([campaign.failed, campaign.failures[0].matric, campaign.pending.length], [1, 'A', 0]);
  await processCampaigns();
  assert.strictEqual(campaign.failed, 1);

  // a provider that doesn't answer is not followed by a second provider
  Object.assign(process.env, { BREVO_API_KEY: 'k', MAILJET_API_KEY: 'k', MAILJET_SECRET_KEY: 'k', MAIL_FROM_AUTH: 'a@x.com', APP_URL: 'https://x.com' });
  require('../src/services/mail/optout').isOptedOut = async () => false;
  const realFetch = global.fetch;
  let tries = 0;
  global.fetch = async () => { tries++; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  console.error = () => {};
  assert.match((await realSend({ to: 'a@x.com', subject: 's', text: 't', category: 'promo' })).error, /may have been delivered/);
  assert.strictEqual(tries, 1);
  global.fetch = realFetch;

  server.close();
  console.log('campaign email ok');
  process.exit(0);
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
