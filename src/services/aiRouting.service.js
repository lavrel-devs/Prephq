'use strict';
// v1.20 — reads/saves the admin's per-job AI choice. Reads are cached for a few seconds because every AI call asks.
// If the database is slow or down, the last known choice (or "auto") is used: AI features never wait on this.
const R = require('./aiRouting.logic');

let cache = { at: 0, value: R.defaults() };
let loading = null;
const TTL = 5000;

function model() { return require('../models/AiRouting'); }

async function load() {
  try {
    const doc = await model().findOne({ key: 'global' }).lean();
    cache = { at: Date.now(), value: { ...R.defaults(), ...R.clean(doc || {}) } };
  } catch (e) {
    cache = { at: Date.now(), value: cache.value };   // keep what we had
  }
  return cache.value;
}

// Never throws, never blocks for long: stale value is returned while a refresh runs.
async function get() {
  if (Date.now() - cache.at < TTL) return cache.value;
  if (!loading) loading = load().finally(() => { loading = null; });
  if (cache.at === 0) await loading;
  return cache.value;
}

async function save(input, by = '') {
  const doc = await model().findOne({ key: 'global' }).lean();
  const next = R.sanitize(input, R.clean(doc || {}));
  await model().findOneAndUpdate({ key: 'global' }, { $set: { ...next, updatedAt: new Date(), updatedBy: String(by).slice(0, 80) }, $setOnInsert: { key: 'global' } }, { upsert: true, new: true });
  cache = { at: Date.now(), value: next };
  return next;
}

module.exports = { get, save, _reset() { cache = { at: 0, value: R.defaults() }; loading = null; } };
