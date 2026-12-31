const registry = require('./payment.registry');
const { ValidationError, ProviderError } = require('../../core/errors');
const { emit } = require('../../core/events');

function resolveProvider(name) {
  const n = name || process.env.PAYMENT_PROVIDER || 'mock';
  return registry.resolve(n);
}

async function processPayment(input) {
  if (!input || !input.amount) throw new ValidationError('amount is required');
  const providerName = input.provider || process.env.PAYMENT_PROVIDER || 'mock';
  const provider = registry.resolve(providerName);
  const start = Date.now();
  try {
    const raw = await provider.initializePayment(input);
    const result = normalizeResult(providerName, raw);
    emit('payment.initialized', { provider: providerName, reference: result.reference, amount: input.amount });
    return result;
  } catch (e) {
    throw new ProviderError(e.message, { provider: providerName, duration: Date.now() - start });
  }
}

function normalizeResult(provider, raw) {
  return {
    success: !!raw.success,
    provider,
    reference: raw.reference,
    transactionId: raw.transactionId,
    authorizationUrl: raw.authorizationUrl,
    status: raw.status
  };
}

async function verifyPayment(input) {
  const providerName = input.provider || process.env.PAYMENT_PROVIDER || 'mock';
  const provider = registry.resolve(providerName);
  const raw = await provider.verifyPayment(input);
  const result = normalizeResult(providerName, raw);
  if (result.status === 'success') emit('payment.completed', { provider: providerName, reference: result.reference });
  return result;
}

module.exports = { processPayment, verifyPayment, resolveProvider, registry };
module.exports.default = module.exports;
