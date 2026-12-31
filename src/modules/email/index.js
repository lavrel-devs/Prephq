const registry = require('./email.registry');
const DefaultEmailProvider = require('./providers/default');
registry.register('default', DefaultEmailProvider);
module.exports = registry;
