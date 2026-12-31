// Gemini adapter (the HTTP code stays in services/gemini.service.js).
const gemini = require('../../services/gemini.service');
module.exports = { name: 'gemini', isConfigured: gemini.isConfigured, call: gemini.call, defaultModel: () => gemini.config().model };
