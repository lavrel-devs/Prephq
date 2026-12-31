const { createRegistry } = require('../../core/registry');
const registry = createRegistry();
class EmailProvider {
  async send(input) { throw new Error('not implemented'); }
  isConfigured() { return false; }
}
module.exports = { registry, EmailProvider };
