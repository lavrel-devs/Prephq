// App events add-ons can listen to. emit() never blocks or breaks the caller.
//   student.registered { matric, source }          source: signup | admin | telegram
//   quiz.completed     { matric, correct, total, pct, mode }
//   plan.granted       { matric, plan, expiresAt, source }   source: admin | admin-bulk | support | code
const listeners = new Map();

function on(name, fn) {
  if (typeof fn !== 'function') throw new Error(`Listener for "${name}" must be a function`);
  if (!listeners.has(name)) listeners.set(name, []);
  listeners.get(name).push(fn);
  return () => listeners.set(name, listeners.get(name).filter(f => f !== fn));
}

function emit(name, payload) {
  for (const fn of listeners.get(name) || []) {
    Promise.resolve().then(() => fn({ ...payload })).catch(e => console.error(`[event ${name}]`, e.message));
  }
}

module.exports = { on, emit };
