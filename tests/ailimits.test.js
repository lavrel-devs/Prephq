// Notes and flashcards: a daily allowance, no credits.
const assert = require('assert');
const stub = (mod, exports) => { const id = require.resolve(mod); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let aiFails = false;
stub('express-rate-limit', () => (req, res, next) => next()); // the per-minute limiter isn't under test
stub('../src/middleware/auth', { requireStudent: (req, res, next) => { req.student = { sub: 'A1' }; next(); } });
stub('../src/services/groq.service', {
  generateStudentNote: async () => { if (aiFails) throw new Error('AI down.'); return { body: 'words', model: 'm' }; },
  generateQuiz: async () => ({ questions: [{ q: 'q', opts: ['a', 'b'], ans: 0, exp: '' }] }),
});
stub('../src/utils/credits', { applyCreditDelta: async () => { throw new Error('credits must not be touched'); } });

const express = require('express');
const M = (n) => require(`../src/models/${n}`);
const row = { _id: 'u1', matric: 'A1', tier: 'free', credits: 0, set(k, v) { this[k] = v; }, unmarkModified() {} };
const chain = (v) => ({ select() { return this; }, limit() { return this; }, lean: async () => v });
const settings = { notes: { enabled: true }, tiers: { free: { dailyNotes: 2, dailyFlashcards: 1, features: { flashcards: true, courseNotes: true } }, premium: {} } };
M('Settings').getGlobal = async () => settings;
M('Student').findOne = () => Object.assign(Promise.resolve(row), chain(row));
M('Student').findOneAndUpdate = async (f, u) => {
  if (Object.keys(f).some((k) => k !== '_id' && row[k] !== f[k])) return null;
  Object.assign(row, u.$set || {});
  for (const [k, v] of Object.entries(u.$inc || {})) row[k] += v;
  return row;
};
M('Course').findOne = () => chain({ key: 'chm102', courseCode: 'CHM102' });
M('CourseNote').exists = async () => null;
M('PersonalNote').findOne = async () => null;
M('PersonalNote').findOneAndUpdate = async (f, u) => ({ _id: 'n', ...f, ...u.$set });
M('Question').find = () => chain([]);
M('Question').insertMany = async (qs) => qs.map((q, i) => ({ _id: i, ...q }));
M('FlashcardSet').create = async (d) => d;

const app = express();
app.use(express.json());
app.use('/api/flashcards', require('../src/routes/flashcards.routes'));
app.use('/api', require('../src/routes/notes.routes'));
const server = app.listen(0, async () => {
  const post = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const note = (topic) => post('/my-notes/generate', { course: 'chm102', topic });
  try {
    aiFails = true;
    assert.strictEqual((await note('alkanes')).status, 502);
    aiFails = false;                                         // the failure above cost nothing
    assert.deepStrictEqual((await note('alkanes')).usage, { used: 1, limit: 2 });
    assert.strictEqual((await note('alkenes')).status, 201);
    assert.strictEqual((await note('alkynes')).code, 'LIMIT_REACHED');

    const cards = await post('/flashcards/generate', { course: 'chm102' }); // separate allowance from notes
    assert.strictEqual(cards.status, 201);
    assert.deepStrictEqual(cards.usage, { used: 1, limit: 1 });
    assert.strictEqual((await post('/flashcards/generate', { course: 'chm102' })).code, 'LIMIT_REACHED');

    row.dailyNoteDate = '2000-01-01';                        // a new day resets it
    assert.deepStrictEqual((await note('arenes')).usage, { used: 1, limit: 2 });
    console.log('ai limits ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  server.close();
});
