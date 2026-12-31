const channels = require('../adapters/notify');

// In-app is the record of truth: it is awaited and its errors reach the caller, as before.
// Extra channels (add-ons) run afterwards and can never break or slow the request.
async function notify({ matric, type, title, message = '', relatedId = null, relatedType = '' }) {
  const record = { matric: matric.toUpperCase(), type, title, message, relatedId, relatedType };
  const saved = await channels.get('inapp').send(record);
  for (const c of channels.configured()) {
    if (c.name === 'inapp') continue;
    Promise.resolve().then(() => c.send(record)).catch(e => console.error(`[notify] ${c.name}:`, e.message));
  }
  return saved;
}

module.exports = { notify };
