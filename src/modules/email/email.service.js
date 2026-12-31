const registry = require('./email.registry');
async function sendEmail(input) {
  const name = input.provider || process.env.EMAIL_PROVIDER || 'default';
  const provider = registry.resolve(name);
  return provider.send(input);
}
module.exports = { sendEmail };
module.exports.default = module.exports;
