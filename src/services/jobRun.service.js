const JobRun = require('../models/JobRun');

const WAT = 60 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000; // an unfinished run this old died with the server

/**
 * Runs fn unless this job is already done (or running) for today. Returns true if it ran.
 * A failed or interrupted run is tried again, so fn must be safe to repeat.
 */
async function runOnce(name, at, fn, now = Date.now()) {
  const wat = new Date(now + WAT).toISOString();
  if (wat.slice(11, 16) < at) return false; // not due yet today
  const _id = `${name}:${wat.slice(0, 10)}`;
  try {
    await JobRun.updateOne({ _id, doneAt: null, startedAt: { $lt: new Date(now - STALE_MS) } }, { $set: { startedAt: new Date(now) } }, { upsert: true });
  } catch (e) {
    if (e.code === 11000) return false; // the row exists and is done or still running
    throw e;
  }
  try { await fn(); }
  catch (e) { await JobRun.deleteOne({ _id }); throw e; }
  await JobRun.updateOne({ _id }, { $set: { doneAt: new Date() } });
  return true;
}

module.exports = { runOnce };
