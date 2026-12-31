// Every AI provider the app can call. An add-on registers more with ai.register(...):
//   { name, isConfigured(), defaultModel(), call(body, timeoutMs, opts) }   body and reply use the Groq/OpenAI shape;
//   on a rate limit throw err.code = 'GROQ_RATE_LIMITED' (with err.retryAfterMs) so the queue retries.
const { defineKind } = require('../registry');
const { PROVIDERS } = require('../../services/aiRouting.logic');

const ai = defineKind('ai', ['call', 'defaultModel']);
const add = ai.register;
ai.register = adapter => {
  add(adapter);
  if (!PROVIDERS.includes(adapter.name)) PROVIDERS.push(adapter.name);   // so admin routing accepts it
  return adapter;
};
['groq', 'gemini', 'openrouter'].forEach(n => ai.register(require(`./${n}`)));

module.exports = ai;
