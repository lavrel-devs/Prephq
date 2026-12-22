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
/** How many of today's (UTC) slots a provider has used, as counted by this app. */
async function used(name) {
  const row = await MailUsage.findById(`${name}:${new Date().toISOString().slice(0, 10)}`).lean();
  return row ? row.count : 0;
}
module.exports = { reserve, used };
