class ProviderRegistry {
  constructor() { this.providers = new Map(); }
  register(name, adapter, { capabilities = [] } = {}) {
    if (!name || typeof adapter !== 'function') throw new Error('Invalid provider registration');
    this.providers.set(name, { adapter, capabilities });
  }
  resolve(name) {
    const entry = this.providers.get(name);
    if (!entry) throw new Error(`Unknown provider: ${name}`);
    return new entry.adapter();
  }
  has(name) { return this.providers.has(name); }
  list() { return [...this.providers.keys()]; }
}
module.exports = { ProviderRegistry, createRegistry: () => new ProviderRegistry() };
