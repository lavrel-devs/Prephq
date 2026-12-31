const cron = require('node-cron');
const { runBulkDailyRefresh } = require('./credit.service');
const { transitionContestStates, spawnRecurringContests } = require('./contest.service');
const { logActivity, purgeOldActivity } = require('./activity.service');
const { runNightly: runAutopilotNightly } = require('./autopilot.service');
const { sendStudyReminders } = require('./reminder.service');
const { runOnce } = require('./jobRun.service');
const { runRankDecay } = require('./rank.service');
const { processCampaigns } = require('./campaign.service');

// ── Scheduler ─────────────────────────────────────────────────
// New in v1.2. Two jobs:
//   1. Daily credit refresh — midnight WAT (UTC+1), i.e. 23:00 UTC.
//      node-cron expressions are evaluated in server time, so we run
//      it in the 'Africa/Lagos' timezone (WAT, no DST) rather than
//      doing manual UTC math — clearer and correct even if the host
//      machine's local TZ differs.
//   2. Contest state transitions — every minute, moves contests
//      between upcoming -> live -> ended based on startTime/endTime
//      and settles prizes when a contest ends. v1.3: the same tick
//      also checks recurring contest templates and spawns a fresh
//      Contest the moment one's scheduled slot arrives.
let contestTickRunning = false; // a slow tick must not overlap the next one (double settlement risk)
let dailyRunning = false;

// Daily jobs, in order, with their Nigerian start time. Each is recorded per day (models/JobRun.js).
const DAILY_JOBS = [
  ['daily-refresh', '00:00', async () => {
    const { applied } = await runBulkDailyRefresh();
    console.log(`[scheduler] Daily credit refresh applied to ${applied} students`);
    logActivity({ actor: 'scheduler', action: 'system.daily_refresh', detail: { applied } });
  }],
  ['rank-decay', '00:15', async () => {
    const n = await runRankDecay();
    if (n) console.log(`[scheduler] ${n} students lost rank points for missed days`);
  }],
  // v1.9.0 Weakness Autopilot: builds every active student's plan for the new day, after the credit refresh.
  ['autopilot', '00:30', async () => {
    const r = await runAutopilotNightly();
    console.log(`[scheduler] Autopilot plans for ${r.day}: ${r.built} built, ${r.skipped} skipped, ${r.failed} failed`);
    logActivity({ actor: 'scheduler', action: 'system.autopilot_nightly', detail: r });
  }],
  // Old activity-log rows are dropped after ACTIVITY_LOG_RETENTION_DAYS (default 365, 0 = keep forever).
  ['activity-purge', '03:30', async () => {
    const n = await purgeOldActivity();
    if (n) console.log(`[scheduler] Purged ${n} old activity-log rows`);
  }],
];

// Add-ons add a daily job here. `at` is Lagos time, "HH:MM".
function addDailyJob(name, at, fn) {
  if (!name || DAILY_JOBS.some(j => j[0] === name)) throw new Error(`Daily job "${name}" needs a unique name`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at) || typeof fn !== 'function') throw new Error(`Daily job "${name}" needs a time like "04:00" and a function`);
  DAILY_JOBS.push([name, at, fn]);
}

async function runDueJobs() {
  if (dailyRunning) return;
  dailyRunning = true;
  try {
    for (const [name, at, fn] of DAILY_JOBS) {
      try { await runOnce(name, at, fn); }
      catch (e) { console.error(`[scheduler] ${name} failed:`, e.message); }
    }
  } finally { dailyRunning = false; }
}

function startScheduler() {
  // Daily jobs: checked every half hour and at startup, so one missed while the server was down runs when it is back.
  cron.schedule('*/30 * * * *', runDueJobs);
  runDueJobs();

  cron.schedule('* * * * *', async () => {
    if (contestTickRunning) return;
    contestTickRunning = true;
    try {
      await transitionContestStates();
      await spawnRecurringContests();
    } catch (e) {
      console.error('[scheduler] Contest tick failed:', e.message);
    } finally { contestTickRunning = false; }
  });

  // Study reminders: from 7am, then every 30 minutes in the daytime, plus once at startup, so a sleeping or restarted server catches up.
  // Only on Render unless REMINDERS_ENABLED=true, so a local dev server never emails real students.
  if (process.env.RENDER || process.env.REMINDERS_ENABLED === 'true') {
    const remind = async () => {
      try {
        const r = await sendStudyReminders();
        if (r.sent || r.stopped) console.log(`[scheduler] Study reminders: ${r.sent} sent${r.stopped ? `, stopped: ${r.stopped}` : ''}`);
      } catch (e) { console.error('[scheduler] Study reminders failed:', e.message); }
    };
    cron.schedule('*/30 7-19 * * *', remind, { timezone: 'Africa/Lagos' });
    remind();

    // Admin emails still queued (daily limit reached, or the server restarted) carry on here.
    const campaigns = () => processCampaigns().catch((e) => console.error('[scheduler] Campaign send failed:', e.message));
    // From 10am, so the morning's study reminders get the new day's quota first.
    cron.schedule('*/30 10-19 * * *', campaigns, { timezone: 'Africa/Lagos' });
    const hour = new Date(Date.now() + 60 * 60 * 1000).getUTCHours(); // Lagos
    if (hour >= 10 && hour < 20) campaigns();
  }

  console.log('[scheduler] Started: daily credit refresh (00:00 WAT), contest transitions + recurring spawns (every minute), Autopilot plans (00:30 WAT)');
}

module.exports = { startScheduler, addDailyJob };
