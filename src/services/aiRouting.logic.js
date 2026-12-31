'use strict';
// v1.20 — Admin "which AI for which job". Pure parts (no network, no database) so they can be tested on their own.
// Each job can be sent to one provider (and optionally one exact model). Everything else stays as before.
//   auto  = the old behaviour (students: Groq first, bulk: Gemini first)
//   other = that provider goes first, with the chosen model; the rest stay as backups unless fallback is off.

const PROVIDERS = ['groq', 'gemini', 'openrouter'];
const TASKS = {
  chat:      { label: 'Chat and explanations', hint: 'Study Assistant, Brainiac, "explain this answer"' },
  questions: { label: 'Questions',             hint: 'AI quizzes and theory questions' },
  notes:     { label: 'Notes and outlines',    hint: 'Course notes, student notes, topic outlines, study guides' },
  ocr:       { label: 'AI OCR fallback',       hint: 'Legacy provider OCR endpoint; normal scanned-page OCR runs locally in the browser with no AI credits' },
};

const DEFAULT_ROUTE = Object.freeze({ provider: 'auto', model: '', fallback: true });
const defaults = () => Object.fromEntries(Object.keys(TASKS).map(t => [t, { ...DEFAULT_ROUTE }]));

// Model ids look like "gemini-3.8-flash", "openai/gpt-oss-120b", "meta-llama/llama-3.3-70b-instruct:free".
const MODEL_RE = /^[A-Za-z0-9._:\/@+-]{1,120}$/;

// Returns the full validated routing (every task present). Throws Error(message) on a bad value.
// `current` is what is stored now, so a save that mentions only one task leaves the others alone.
function sanitize(input, current) {
  const out = { ...defaults(), ...(current && typeof current === 'object' ? clean(current) : {}) };
  const i = input && typeof input === 'object' ? input : {};
  for (const task of Object.keys(i)) {
    if (!TASKS[task]) throw new Error(`Unknown job: ${task}`);
    const r = i[task]; if (!r || typeof r !== 'object') throw new Error(`${TASKS[task].label}: invalid setting`);
    const next = { ...out[task] };
    if ('provider' in r) {
      if (r.provider !== 'auto' && !PROVIDERS.includes(r.provider)) throw new Error(`${TASKS[task].label}: provider must be one of auto, ${PROVIDERS.join(', ')}`);
      next.provider = r.provider;
    }
    if ('model' in r) {
      const m = String(r.model == null ? '' : r.model).trim();
      if (m && !MODEL_RE.test(m)) throw new Error(`${TASKS[task].label}: that model name has characters a model id never has`);
      next.model = m;
    }
    if ('fallback' in r) {
      if (typeof r.fallback !== 'boolean') throw new Error(`${TASKS[task].label}: fallback must be on or off`);
      next.fallback = r.fallback;
    }
    if (next.provider === 'auto') next.model = '';   // a model only means something once a provider is chosen
    out[task] = next;
  }
  return out;
}

// Tolerant read of whatever is stored (never throws): unknown tasks/providers fall back to defaults.
function clean(stored) {
  const out = {};
  for (const t of Object.keys(TASKS)) {
    const r = stored && stored[t] || {};
    const provider = r.provider === 'auto' || PROVIDERS.includes(r.provider) ? r.provider : 'auto';
    const model = provider !== 'auto' && typeof r.model === 'string' && MODEL_RE.test(r.model.trim()) ? r.model.trim() : '';
    out[t] = { provider, model, fallback: r.fallback !== false };
  }
  return out;
}

// Which providers to try, in order, and which model to force on the first one.
//   configured: { groq, gemini, openrouter } booleans      route: one task's setting      autoOrder: the old plan (array)
//   cooling: { provider: untilMs }                          now: ms
// A provider that just hit a rate limit goes to the back, same as before. If the chosen provider is the one cooling and
// fallback is off, it still waits (the queue retries) rather than silently using a different model.
function planRoute({ configured, route, autoOrder, cooling = {}, now = Date.now() }) {
  const r = route && route.provider ? route : DEFAULT_ROUTE;
  const have = p => !!configured[p];
  if (r.provider === 'auto' || !have(r.provider)) {
    // auto, or the chosen provider has no key on this server: behave exactly as before (openrouter only as a last backup)
    const order = [...autoOrder];
    for (const p of PROVIDERS.slice(2)) if (have(p) && !order.includes(p)) order.push(p);   // openrouter, then add-ons
    return { order, model: '', usedChoice: false, missing: r.provider !== 'auto' && !have(r.provider) ? r.provider : '' };
  }
  let order = [r.provider];
  if (r.fallback !== false) {
    for (const p of [...autoOrder, ...PROVIDERS.slice(2)]) if (p !== r.provider && have(p) && !order.includes(p)) order.push(p);
  }
  const hot = order.filter(p => !(cooling[p] > now)), cold = order.filter(p => cooling[p] > now);
  return { order: [...hot, ...cold], model: r.model || '', usedChoice: true, missing: '' };
}

module.exports = { PROVIDERS, TASKS, DEFAULT_ROUTE, MODEL_RE, defaults, sanitize, clean, planRoute };
