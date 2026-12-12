// v1.20 Admin picks which AI does which job: validation and ordering.
const assert = require('assert'), path = require('path');
const R = require(path.join(__dirname, '..', 'src', 'services', 'aiRouting.logic.js'));

// defaults: every job present and on "auto"
const d = R.defaults();
assert.deepStrictEqual(Object.keys(d).sort(), ['chat', 'notes', 'ocr', 'questions']);
assert.ok(Object.values(d).every(r => r.provider === 'auto' && r.model === '' && r.fallback === true));

// a save that mentions one job leaves the others alone
let s = R.sanitize({ notes: { provider: 'gemini', model: 'gemini-3.8-flash' } });
assert.strictEqual(s.notes.provider, 'gemini'); assert.strictEqual(s.notes.model, 'gemini-3.8-flash'); assert.strictEqual(s.chat.provider, 'auto');
s = R.sanitize({ chat: { provider: 'groq' } }, s);
assert.strictEqual(s.notes.provider, 'gemini', 'earlier choice kept'); assert.strictEqual(s.chat.provider, 'groq');

// bad input is refused with a readable message
assert.throws(() => R.sanitize({ nope: { provider: 'groq' } }), /Unknown job/);
assert.throws(() => R.sanitize({ chat: { provider: 'chatgpt' } }), /provider must be one of/);
assert.throws(() => R.sanitize({ chat: { provider: 'groq', model: 'bad model!' } }), /model name/);
assert.throws(() => R.sanitize({ chat: { fallback: 'yes' } }), /on or off/);
assert.throws(() => R.sanitize({ chat: 'groq' }), /invalid/);

// a model is meaningless on "auto", so it is cleared; openrouter-style ids are fine
assert.strictEqual(R.sanitize({ chat: { provider: 'auto', model: 'x' } }).chat.model, '');
assert.strictEqual(R.sanitize({ chat: { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' } }).chat.model, 'meta-llama/llama-3.3-70b-instruct:free');

// reading junk from the database never throws
const c = R.clean({ chat: { provider: 'zzz', model: 'ok' }, notes: { provider: 'gemini', model: 'a b' }, extra: 1 });
assert.strictEqual(c.chat.provider, 'auto'); assert.strictEqual(c.notes.model, ''); assert.strictEqual(c.extra, undefined);

// ordering
const cfg = { groq: true, gemini: true, openrouter: false };
const auto = ['groq', 'gemini'];
let p = R.planRoute({ configured: cfg, route: R.DEFAULT_ROUTE, autoOrder: auto });
assert.deepStrictEqual(p.order, ['groq', 'gemini']); assert.strictEqual(p.usedChoice, false);
p = R.planRoute({ configured: cfg, route: { provider: 'gemini', model: 'm1', fallback: true }, autoOrder: auto });
assert.deepStrictEqual(p.order, ['gemini', 'groq']); assert.strictEqual(p.model, 'm1'); assert.strictEqual(p.usedChoice, true);
p = R.planRoute({ configured: cfg, route: { provider: 'gemini', model: '', fallback: false }, autoOrder: auto });
assert.deepStrictEqual(p.order, ['gemini'], 'fallback off = only the chosen one');
p = R.planRoute({ configured: { ...cfg, openrouter: true }, route: { provider: 'groq', model: '', fallback: true }, autoOrder: auto });
assert.deepStrictEqual(p.order, ['groq', 'gemini', 'openrouter'], 'openrouter is a last backup');
// chosen provider has no key here: act like auto and say so
p = R.planRoute({ configured: cfg, route: { provider: 'openrouter', model: 'x', fallback: true }, autoOrder: auto });
assert.deepStrictEqual(p.order, ['groq', 'gemini']); assert.strictEqual(p.missing, 'openrouter'); assert.strictEqual(p.model, '');
// a cooling provider goes to the back, but a chosen one with fallback off still waits for itself
p = R.planRoute({ configured: cfg, route: { provider: 'gemini', model: '', fallback: true }, autoOrder: auto, cooling: { gemini: 5000 }, now: 1000 });
assert.deepStrictEqual(p.order, ['groq', 'gemini']);
p = R.planRoute({ configured: cfg, route: { provider: 'gemini', model: '', fallback: false }, autoOrder: auto, cooling: { gemini: 5000 }, now: 1000 });
assert.deepStrictEqual(p.order, ['gemini']);
console.log('ok');
