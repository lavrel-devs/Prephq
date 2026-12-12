// v1.20 OpenRouter as a third AI provider: one key, many models (including some free ones). Same contract as
// gemini.service: pass the Groq-style body, get a Groq-style response, errors carry the codes the queue already understands.
// The model comes from the admin's picker (opts.modelOverride) or OPENROUTER_MODEL; there is deliberately no built-in default,
// because the list of free models changes often and a retired id would silently break things.
const URL = 'https://openrouter.ai/api/v1/chat/completions';

const key = () => { const k = String(process.env.OPENROUTER_API_KEY || '').trim(); return k && !/^REPLACE/i.test(k) ? k : ''; };
const isConfigured = () => !!key();
const config = () => ({ model: String(process.env.OPENROUTER_MODEL || '').trim() });

async function post(payload, k, timeoutMs) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k}`, 'X-Title': 'Wreddi' },
      body: JSON.stringify(payload), signal: controller.signal,
    });
  } catch (e) {
    const err = new Error(e.name === 'AbortError' ? 'The AI took too long to respond. Please try again.' : `Could not reach the AI service: ${e.message}`);
    err.code = e.name === 'AbortError' ? 'GROQ_TIMEOUT' : 'GROQ_UNREACHABLE';
    throw err;
  } finally { clearTimeout(timer); }
}

// How long to wait after a 429: Retry-After (seconds) or X-RateLimit-Reset (epoch ms), capped so one daily-cap hit
// cools this provider for a while without freezing everything.
function retryMs(headers) {
  const ra = Number(headers && headers.get && headers.get('retry-after'));
  if (Number.isFinite(ra) && ra > 0) return Math.min(600000, Math.round(ra * 1000));
  const reset = Number(headers && headers.get && headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > Date.now()) return Math.min(600000, reset - Date.now() + 500);
  return 8000;
}

async function call(body, timeoutMs = 30000, opts = {}) {
  const k = key();
  if (!k) { const e = new Error('OPENROUTER_API_KEY is not configured'); e.code = 'GROQ_NOT_CONFIGURED'; throw e; }
  const model = opts.modelOverride || config().model;
  if (!model) { const e = new Error('No OpenRouter model chosen. Pick one in Admin → AI providers → "Which AI for which job".'); e.code = 'GROQ_REQUEST_FAILED'; throw e; }
  const payload = { ...body, model };
  delete payload.reasoning_effort;   // Groq/gpt-oss only; OpenRouter models differ, so don't send it

  let res = await post(payload, k, timeoutMs);
  // Some models don't support JSON mode and answer 400: try once more without it (the callers already parse tolerantly).
  if (res.status === 400 && payload.response_format) {
    const t = await res.text().catch(() => '');
    if (/response_format|json/i.test(t)) { delete payload.response_format; res = await post(payload, k, timeoutMs); }
    else { const e = new Error(`OpenRouter error (400): ${t.slice(0, 300)}`); e.code = 'GROQ_REQUEST_FAILED'; throw e; }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 429 || res.status === 503 || res.status === 502) {
      const err = new Error('The AI is busy for a moment.'); err.code = 'GROQ_RATE_LIMITED'; err.retryAfterMs = retryMs(res.headers); throw err;
    }
    const err = new Error(res.status === 404 || res.status === 400
      ? `OpenRouter model "${model}" was not accepted (${res.status}). Check the exact id on openrouter.ai/models.`
      : `OpenRouter error (${res.status}): ${text.slice(0, 300)}`);
    err.code = 'GROQ_REQUEST_FAILED';
    throw err;
  }
  const json = await res.json();
  const msg = json && json.choices && json.choices[0] && json.choices[0].message;
  const text = msg && typeof msg.content === 'string' ? msg.content.trim() : '';
  if (!text) { const e = new Error('OpenRouter returned no text.'); e.code = 'GROQ_EMPTY_RESPONSE'; throw e; }
  json.provider = 'openrouter';
  return json;
}

module.exports = { call, isConfigured, config, retryMs };
