const { EventEmitter } = require('events');
const bus = new EventEmitter();
bus.setMaxListeners(100);
function emit(event, payload) { try { bus.emit(event, payload); } catch (e) { console.error('[events]', event, e.message); } }
function on(event, handler) { bus.on(event, handler); return () => bus.off(event, handler); }
module.exports = { emit, on, bus };
