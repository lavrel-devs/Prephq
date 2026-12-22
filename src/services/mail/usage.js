const mongoose = require('mongoose');
const MailUsage = require('../../models/MailUsage');

/** Takes one slot from today's limit. false = provider is full. */
async function reserve(name, limit) {
  if (mongoose.connection.readyState !== 1) return true; // no database (tests): don't count
  const _id = `${name}:${new Date().toISOString().slice(0, 10)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await MailUsage.updateOne({ _id, count: { $lt: limit } }, { $inc: { count: 1 } }, { upsert: true });
      return true;
    } catch (err) {
      if (err.code !== 11000) throw err; // duplicate key = row exists and is full (or a first-insert race)
    }
  }
  return false;
}
module.exports = { reserve };
