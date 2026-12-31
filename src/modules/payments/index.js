const registry = require('./payment.registry');
const MockPaymentProvider = require('./providers/mock');
registry.register('mock', MockPaymentProvider, { capabilities: ['initializePayment', 'verifyPayment'] });
module.exports = registry;
