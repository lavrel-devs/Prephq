// v1.20 The admin's per-job choice really changes which provider and model a call uses (network stubbed).
process.env.GROQ_API_KEY = 'g'; process.env.GEMINI_API_KEY = 'm'; process.env.OPENROUTER_API_KEY = 'o';
const assert = require('assert'), path = require('path');
const abs = p => path.join(__dirname, '..', 'src', p);
const routing = require(abs('services/aiRouting.service.js'));
const groq = require(abs('services/groq.service.js'));

let seen = [];
let failFor = null;   // provider name to answer 429
global.fetch = async (url, init) => {
  const u = String(url), body = JSON.parse(init.body);
  const prov = u.includes('groq.com') ? 'groq' : u.includes('googleapis') ? 'gemini' : 'openrouter';
  seen.push({ prov, url: u, model: body.model });
  if (failFor === prov) return { ok: false, status: 429, headers: { get: () => '1' }, text: async () => 'busy' };
  const reply = prov === 'gemini'
    ? { candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }] }
    : { choices: [{ message: { role: 'assistant', content: 'hello' } }] };
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => reply, text: async () => '' };
};
const setRoute = r => { routing.get = async () => ({ chat: { provider: 'auto', model: '', fallback: true }, questions: { provider: 'auto', model: '', fallback: true }, notes: { provider: 'auto', model: '', fallback: true }, ocr: { provider: 'auto', model: '', fallback: true }, ...r }); };
const ask = () => groq.chatReply([{ role: 'user', content: 'hi' }]);

(async () => {
  // nothing chosen: students go to Groq first, as before
  setRoute({}); seen = []; await ask();
  assert.strictEqual(seen[0].prov, 'groq');

  // chat sent to Gemini with an exact model
  setRoute({ chat: { provider: 'gemini', model: 'gemini-test-model', fallback: true } }); seen = []; await ask();
  assert.strictEqual(seen[0].prov, 'gemini'); assert.ok(seen[0].url.includes('gemini-test-model'), 'chosen model is used');

  // chat sent to OpenRouter: the picked model goes in the request
  setRoute({ chat: { provider: 'openrouter', model: 'meta-llama/test:free', fallback: true } }); seen = []; await ask();
  assert.strictEqual(seen[0].prov, 'openrouter'); assert.strictEqual(seen[0].model, 'meta-llama/test:free');

  // chosen provider rate-limited + backup on: the next provider answers, and does NOT get the chosen model
  failFor = 'openrouter'; setRoute({ chat: { provider: 'openrouter', model: 'meta-llama/test:free', fallback: true } }); seen = []; await ask();
  assert.strictEqual(seen[0].prov, 'openrouter'); assert.ok(seen.length >= 2 && seen[1].prov !== 'openrouter');
  assert.notStrictEqual(seen[1].model, 'meta-llama/test:free', 'backup providers use their own defaults');
  failFor = null;

  // a different job is unaffected by the chat choice
  setRoute({ chat: { provider: 'gemini', model: 'x', fallback: true } });
  seen = []; await groq.generateStudyGuide({ currentGPA: 3, targetGPA: 4, gpaScale: 5, department: 'Chem', courses: [{ code: 'CHM 101', title: 'Intro' }] }).catch(() => {});
  assert.ok(seen.length && seen[0].prov === 'groq', 'notes job still on automatic');
  console.log('ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
