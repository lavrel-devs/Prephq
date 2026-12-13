const QuestionJob = require('../models/QuestionJob');
const Course = require('../models/Course');
const SourcePage = require('../models/SourcePage');
const aiQueue = require('./aiQueue.service');
const { generateForAdminFromSource } = require('./questionReview.service');

const running = new Set();
const cancelled = new Set();

async function activeJob() { return QuestionJob.findOne({ status: { $in: ['queued', 'running'] } }).sort({ createdAt: -1 }); }

async function startJob({ courseKey, all, perTopic = 10, admin }) {
  const existing = await activeJob();
  if (existing) return { job: existing, already: true };
  const target = Math.min(Math.max(Number(perTopic) || 10, 1), 10);
  let courses;
  if (all) courses = await Course.find({ track: { $ne: 'secondary' } }).select('key courseCode').sort({ courseCode: 1 }).lean();
  else { const c = await Course.findOne({ key: courseKey }).select('key courseCode').lean(); courses = c ? [c] : []; }
  if (!courses.length) { const e = new Error('Pick an existing course'); e.status = 400; throw e; }

  const items = [];
  for (const c of courses) {
    const rows = await SourcePage.aggregate([
      { $match: { courseKey: c.key, approvedBy: { $nin: ['', null] } } },
      { $group: { _id: '$topic', pages: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    if (!rows.length) continue;
    rows.forEach(r => items.push({ courseKey: c.key, code: c.courseCode, topic: String(r._id || ''), target }));
  }
  if (!items.length) { const e = new Error('No approved OCR/source pages were found for the selected course(s)'); e.status = 400; throw e; }
  const job = await QuestionJob.create({ scope: all ? 'all' : 'course', status: 'queued', createdBy: admin || '', message: 'Queued…', items, counts: { total: items.length, done: 0, skipped: 0, failed: 0 } });
  launch(job._id);
  return { job, already: false };
}

function launch(id) {
  const key = String(id); if (running.has(key)) return;
  running.add(key);
  work(key).catch(async e => {
    console.error('[questionJob] crashed:', e);
    await QuestionJob.updateOne({ _id: key }, { status: 'failed', message: `Stopped: ${e.message}`, current: '', waitUntil: null, finishedAt: new Date() }).catch(() => {});
  }).finally(() => { running.delete(key); cancelled.delete(key); });
}

async function shouldStop(id) {
  if (cancelled.has(id)) return true;
  const j = await QuestionJob.findById(id).select('status').lean();
  return !j || j.status === 'cancelled';
}

async function work(id) {
  await QuestionJob.updateOne({ _id: id }, { status: 'running', startedAt: new Date(), finishedAt: null });
  let job = await QuestionJob.findById(id).lean(); if (!job) return;
  for (let i = 0; i < job.items.length; i++) {
    const it = job.items[i];
    if (!['pending', 'running'].includes(it.status)) continue;
    if (await shouldStop(id)) return finish(id, 'cancelled', 'Stopped by admin.');
    await QuestionJob.updateOne({ _id: id }, { [`items.${i}.status`]: 'running', message: 'Generating review drafts…', current: `${it.code} — ${it.topic || 'whole source'}` });
    const tick = setInterval(() => {
      const s = aiQueue.status();
      QuestionJob.updateOne({ _id: id }, { waitUntil: s.pausedUntil ? new Date(s.pausedUntil) : null }).catch(() => {});
    }, 3000);
    try {
      // Automatic routing is restricted to Groq and Gemini. Each provider can hand over to the other;
      // if both are cooling down, aiQueue's low-priority lane waits and retries automatically.
      const r = await generateForAdminFromSource({ course: it.courseKey, topic: it.topic, count: it.target, difficulty: 'medium', admin: job.createdBy || 'admin', routeOverride: { provider: 'auto', fallback: true }, priority: 'low', allowedProviders: ['groq', 'gemini'] });
      const state = r.queued ? 'done' : 'skipped';
      await QuestionJob.updateOne({ _id: id }, { [`items.${i}.status`]: state, [`items.${i}.generated`]: r.generated, [`items.${i}.queued`]: r.queued, [`items.${i}.duplicates`]: r.duplicates, $inc: { [`counts.${state}`]: 1 }, waitUntil: null });
    } catch (e) {
      await QuestionJob.updateOne({ _id: id }, { [`items.${i}.status`]: 'failed', [`items.${i}.error`]: String(e.message).slice(0, 240), $inc: { 'counts.failed': 1 }, waitUntil: null });
    } finally { clearInterval(tick); }
  }
  const j = await QuestionJob.findById(id).select('counts').lean();
  await finish(id, 'done', `Finished: ${j.counts.done} source batch${j.counts.done === 1 ? '' : 'es'} completed${j.counts.failed ? `, ${j.counts.failed} failed` : ''}.`);
}

async function finish(id, status, message) { await QuestionJob.updateOne({ _id: id }, { status, message, current: '', waitUntil: null, finishedAt: new Date() }); }
async function cancelJob(id) { cancelled.add(String(id)); const r = await QuestionJob.updateOne({ _id: id, status: { $in: ['queued', 'running'] } }, { status: 'cancelled', message: 'Stopped by admin.', current: '', waitUntil: null, finishedAt: new Date() }); return r.modifiedCount > 0; }

async function retryFailed(id) {
  if (await activeJob()) { const e = new Error('A question job is already running.'); e.status = 409; throw e; }
  const job = await QuestionJob.findById(id); if (!job) { const e = new Error('Job not found'); e.status = 404; throw e; }
  let n = 0; job.items.forEach(it => { if (it.status === 'failed') { it.status = 'pending'; it.error = ''; n++; } });
  if (!n) { const e = new Error('Nothing to retry.'); e.status = 400; throw e; }
  job.counts.failed = 0; job.status = 'queued'; job.message = 'Retrying failed batches…'; job.finishedAt = null; await job.save(); launch(job._id); return job;
}
async function resumeInterrupted() { const jobs = await QuestionJob.find({ status: { $in: ['queued', 'running'] } }).select('_id').lean(); jobs.forEach(j => launch(j._id)); return jobs.length; }

const summary = j => j && ({ id: j._id, scope: j.scope, status: j.status, message: j.message, current: j.current, waitUntil: j.waitUntil, counts: j.counts, failed: (j.items || []).filter(i => i.status === 'failed').slice(0, 20).map(i => ({ code: i.code, topic: i.topic, error: i.error })), createdBy: j.createdBy, startedAt: j.startedAt, finishedAt: j.finishedAt });
module.exports = { startJob, cancelJob, retryFailed, resumeInterrupted, activeJob, summary };
