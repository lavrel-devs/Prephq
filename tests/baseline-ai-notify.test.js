// Behaviour the adapter refactor must keep: AI error handling and the notification record shape.
process.env.GROQ_API_KEY = 'g'; process.env.GEMINI_API_KEY = 'm'; process.env.OPENROUTER_API_KEY = ''; process.env.GROQ_MIN_GAP_MS = '0';
const assert = require('assert');
const routing = require('../src/services/aiRouting.service');
const groq = require('../src/services/groq.service');
const Notification = require('../src/models/Notification');
const { notify } = require('../src/services/notification.service');
routing.get = async () => ({});

const seen = [];
global.fetch = async url => {
  const p = String(url).includes('groq.com') ? 'groq' : 'gemini';
  seen.push(p);
  return { ok: false, status: 500, headers: { get: () => null }, text: async () => `${p} down`, json: async () => ({}) };
};
const ask = () => groq.chatReply([{ role: 'user', content: 'hi' }]);

(async () => {
  // every provider fails: each is tried once, and the FIRST provider's error is the one reported
  await assert.rejects(ask(), e => e.code === 'GROQ_REQUEST_FAILED' && /groq down/.test(e.message));
  assert.deepStrictEqual(seen, ['groq', 'gemini']);

  process.env.GROQ_API_KEY = ''; process.env.GEMINI_API_KEY = '';
  await assert.rejects(ask(), e => e.code === 'GROQ_NOT_CONFIGURED');

  let saved;
  Notification.create = async d => (saved = d);
  await notify({ matric: 'sci/1', type: 't', title: 'Hi' });
  assert.deepStrictEqual(saved, { matric: 'SCI/1', type: 't', title: 'Hi', message: '', relatedId: null, relatedType: '' });
  console.log('AI errors and notification shape locked');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
