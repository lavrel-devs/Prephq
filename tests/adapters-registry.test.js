const assert = require('assert');
const { defineKind, getKind } = require('../src/adapters/registry');

const mail = defineKind('mail-test', ['send']);
// the providers already in the app fit the contract unchanged
for (const p of ['resend', 'brevo', 'mailjet']) mail.register(require(`../src/services/mail/providers/${p}`));
assert.deepStrictEqual(mail.list().map(a => a.name), ['resend', 'brevo', 'mailjet']);
assert.strictEqual(getKind('mail-test'), mail);

const ok = { name: 'x', isConfigured: () => false, send() {} };
mail.register(ok);
assert.strictEqual(mail.get('x'), ok);
assert.ok(!mail.configured().includes(ok), 'unconfigured adapters are left out');
assert.throws(() => mail.register(ok), /already registered/);
assert.throws(() => mail.register({ name: 'y', isConfigured: () => true }), /missing: send/);
assert.throws(() => mail.register({ isConfigured: () => true, send() {} }), /non-empty name/);
assert.strictEqual(mail.remove('x'), true);
assert.strictEqual(mail.get('x'), null);
assert.throws(() => defineKind('mail-test'), /already defined/);
assert.throws(() => getKind('nope'), /Unknown adapter kind/);
console.log('adapter registry OK');
