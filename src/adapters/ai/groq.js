// Groq adapter.
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const aiQueue = require('../../services/aiQueue.service');

// Shared fetch wrapper for every Groq call in this file. Centralizes
// the 30s hard timeout — without it, a slow/unreachable Groq endpoint
// (or a flaky outbound connection from a free-tier host) can hang a
// request indefinitely, leaving the student staring at a spinner with
// no error to act on.
async function callGroqOnce(body, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      const err = new Error('The AI took too long to respond. Please try again.');
      err.code = 'GROQ_TIMEOUT';
      throw err;
    }
    const err = new Error(`Could not reach the AI service: ${e.message}`);
    err.code = 'GROQ_UNREACHABLE';
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    // A model name in .env that Groq no longer serves (e.g. a retired llama model) shouldn't break every
    // AI feature: retry once with the default model, and say what to fix in the log.
    if (res.status === 404 && /model_not_found/.test(text) && body.model !== DEFAULT_MODEL) {
      console.error(`[groq] Model "${body.model}" is not available — falling back to ${DEFAULT_MODEL}. Set GROQ_MODEL=${DEFAULT_MODEL} in your .env.`);
      return callGroqOnce({ ...body, model: DEFAULT_MODEL }, timeoutMs);
    }
    if (res.status === 429 || res.status === 503) {
      // Rate limited / overloaded: the queue (aiQueue.service) pauses and retries this automatically.
      const err = new Error('The AI is busy for a moment.');
      err.code = 'GROQ_RATE_LIMITED';
      err.retryAfterMs = res.status === 503 ? 4000 : aiQueue.parseRetryAfter(res.headers, text);
      throw err;
    }
    const err = new Error(`Groq API error (${res.status}): ${text.slice(0, 300)}`);
    err.code = 'GROQ_REQUEST_FAILED';
    throw err;
  }
  return res.json();
}

const isConfigured = () => { const k = process.env.GROQ_API_KEY; return !!k && k !== 'REPLACE_WITH_YOUR_GROQ_KEY'; };
const defaultModel = () => process.env.GROQ_MODEL || DEFAULT_MODEL;
const call = (body, timeoutMs, opts = {}) => callGroqOnce(opts.modelOverride ? { ...body, model: opts.modelOverride } : body, timeoutMs);

module.exports = { name: 'groq', isConfigured, defaultModel, call, callGroqOnce, DEFAULT_MODEL };
