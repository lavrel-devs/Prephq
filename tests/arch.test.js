const assert = require('assert');
const { processPayment, verifyPayment } = require('../src/modules/payments/public');
const { sendEmail } = require('../src/modules/email/public');

(async () => {
  const r = await processPayment({ amount: 5000, currency: 'NGN', customer: { id: 1 } });
  assert.strictEqual(r.success, true);
  assert.strictEqual(r.provider, 'mock');
  assert.ok(r.authorizationUrl);
  const v = await verifyPayment({ reference: r.reference });
  assert.strictEqual(v.status, 'success');
  console.log('arch payment ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
