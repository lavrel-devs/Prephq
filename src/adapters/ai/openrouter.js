// OpenRouter adapter (the HTTP code stays in services/openrouter.service.js).
const openrouter = require('../../services/openrouter.service');
module.exports = { name: 'openrouter', isConfigured: openrouter.isConfigured, call: openrouter.call, defaultModel: () => openrouter.config().model || '' };
