// The one adapter contract. A "kind" (ai, mail, notify...) declares the methods its adapters must have.
// Every adapter also needs a unique `name` and an `isConfigured()`. A broken adapter throws at registration,
// so it fails when the server starts and not in the middle of a student's request.
const kinds = new Map();

function defineKind(kind, methods = []) {
  if (kinds.has(kind)) throw new Error(`Adapter kind "${kind}" is already defined`);
  const items = new Map();   // insertion order = default order
  const fail = msg => { throw new Error(`[adapters:${kind}] ${msg}`); };

  const registry = {
    kind,
    register(adapter) {
      const name = adapter && adapter.name;
      if (typeof name !== 'string' || !name.trim()) fail('adapter needs a non-empty name');
      if (items.has(name)) fail(`"${name}" is already registered`);
      const missing = ['isConfigured', ...methods].filter(m => typeof adapter[m] !== 'function');
      if (missing.length) fail(`"${name}" is missing: ${missing.join(', ')}`);
      items.set(name, adapter);
      return adapter;
    },
    get: name => items.get(name) || null,
    remove: name => items.delete(name),
    list: () => [...items.values()],
    configured: () => [...items.values()].filter(a => a.isConfigured()),
  };
  kinds.set(kind, registry);
  return registry;
}

function getKind(kind) {
  const r = kinds.get(kind);
  if (!r) throw new Error(`Unknown adapter kind "${kind}"`);
  return r;
}

module.exports = { defineKind, getKind };
