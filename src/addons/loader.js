// Loads every folder in src/addons that has an index.js. Folders starting with "_" are ignored.
// Turn one off without deleting it: ADDONS_DISABLED=name1,name2
const fs = require('fs'), path = require('path'), express = require('express');
const events = require('./events');
const { getKind } = require('../adapters/registry');
require('../adapters/ai'); require('../adapters/mail'); require('../adapters/notify');   // so the kinds exist
const { addDailyJob } = require('../services/scheduler.service');
const { requireStudent } = require('../middleware/auth');

function loadAddons(dir = process.env.ADDONS_DIR || __dirname) {
  const off = String(process.env.ADDONS_DISABLED || '').split(',').map(s => s.trim()).filter(Boolean);
  const result = { loaded: [], failed: [], admin: express.Router(), api: express.Router() };
  if (!fs.existsSync(dir)) return result;

  for (const name of fs.readdirSync(dir).sort()) {
    const entry = path.join(dir, name, 'index.js');
    if (name.startsWith('_') || off.includes(name) || !fs.existsSync(entry)) continue;
    // Everything is collected first and applied only if register() finishes, so a broken add-on adds nothing.
    const staged = [];
    const ctx = {
      on: (event, fn) => staged.push(() => events.on(event, fn)),
      adapter: (kind, adapter) => staged.push(() => { getKind(kind).register(adapter); return () => getKind(kind).remove(adapter.name); }),
      dailyJob: (job, at, fn) => staged.push(() => addDailyJob(`${name}:${job}`, at, fn)),
      // auth is required: 'public' | 'student' -> /api/addons/<name>, 'admin' -> /api/admin/addons/<name> (full admins only)
      router(auth, router) {
        if (!['public', 'student', 'admin'].includes(auth)) throw new Error(`router auth must be public, student or admin`);
        if (typeof router !== 'function') throw new Error('router must be an express.Router()');
        staged.push(() => {
          if (auth === 'admin') result.admin.use(`/${name}`, router);
          else result.api.use(`/${name}`, ...(auth === 'student' ? [requireStudent] : []), router);
        });
      },
    };
    const undo = [];
    try {
      if (!/^[a-z0-9-]+$/.test(name)) throw new Error('folder names use a-z, 0-9 and -');
      const out = require(entry).register(ctx);
      if (out && typeof out.then === 'function') { out.catch(() => {}); throw new Error('register() must not be async'); }
      for (const apply of staged) { const u = apply(); if (typeof u === 'function') undo.push(u); }
      result.loaded.push(name);
    } catch (e) {
      undo.forEach(u => u());
      result.failed.push(name);
      console.error(`[addons] ${name} skipped: ${e.message}`);
    }
  }
  if (result.loaded.length) console.log(`[addons] Loaded: ${result.loaded.join(', ')}`);
  return result;
}

module.exports = { loadAddons };
