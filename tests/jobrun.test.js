const assert = require('assert');
const mingo = require('mingo');
const JobRun = require('../src/models/JobRun');
const { runOnce } = require('../src/services/jobRun.service');

const rows = new Map();
JobRun.updateOne = async (f, u, o = {}) => {
  const r = rows.get(f._id);
  if (r && new mingo.Query(f).test(r)) return Object.assign(r, u.$set);
  if (!o.upsert) return;
  if (r) throw Object.assign(new Error('dup'), { code: 11000 });
  rows.set(f._id, { _id: f._id, doneAt: null, ...u.$set });
};
JobRun.deleteOne = async (f) => { rows.delete(f._id); };

(async () => {
  const at = (hhmm, day = '10') => Date.parse(`2027-03-${day}T${hhmm}:00+01:00`);
  let runs = 0;
  const job = async () => { runs++; };
  assert.strictEqual(await runOnce('j', '03:30', job, at('02:00')), false);        // too early
  assert.strictEqual(await runOnce('j', '03:30', job, at('09:00')), true);         // missed slot, runs late
  assert.strictEqual(await runOnce('j', '03:30', job, at('14:00')), false);        // already recorded
  assert.strictEqual(await runOnce('j', '03:30', job, at('04:00', '11')), true);   // new day
  await assert.rejects(runOnce('f', '00:00', async () => { throw new Error('boom'); }, at('01:00')));
  assert.strictEqual(await runOnce('f', '00:00', job, at('01:30')), true);         // a failure is retried
  rows.set('c:2027-03-10', { _id: 'c:2027-03-10', doneAt: null, startedAt: new Date(at('01:00')) }); // server died mid-run
  assert.strictEqual(await runOnce('c', '00:00', job, at('01:10')), false);
  assert.strictEqual(await runOnce('c', '00:00', job, at('02:30')), true);
  assert.strictEqual(runs, 4);
  console.log('job log ok');
})().catch((e) => { process.stderr.write(e.stack); process.exit(1); });
