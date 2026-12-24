require('dotenv').config();
const express  = require('express');
const http     = require('http');
const { Server: SocketIOServer } = require('socket.io');
const cors     = require('cors');
const helmet   = require('helmet');
const bcrypt   = require('bcryptjs');
const path     = require('path');
require('node:dns').setServers(['1.1.1.1', '8.8.8.8']);


const { connectDB } = require('./src/config/db');
const Admin = require('./src/models/Admin');
const Course = require('./src/models/Course');
const { initStudyRoomSockets } = require('./src/realtime/studyRoom.socket');
const { activityMiddleware, flushActivity } = require('./src/services/activity.service');
const { startTelegramBot, stopTelegramBot } = require('./src/services/telegramBot.service');

const app  = express();
const PORT = process.env.PORT || 3000;

// ══════════════════════════════════════════════════════════════
//  REQUIRED SECRETS GUARD
// ══════════════════════════════════════════════════════════════
const REQUIRED = ['MONGODB_URI', 'ADMIN_KEY', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
const missing = REQUIRED.filter(k => !process.env[k] || process.env[k].startsWith('REPLACE_WITH'));
if (missing.length) {
  console.error('\n╔══════════════════════════════════════════════════╗');
  console.error('║  Missing required .env values:                    ║');
  missing.forEach(k => console.error(`║   - ${k}`));
  console.error('║  Generate secrets with:                           ║');
  console.error("║  node -e \"console.log(require('crypto')           ║");
  console.error("║    .randomBytes(32).toString('hex'))\"             ║");
  console.error('╚══════════════════════════════════════════════════╝\n');
  process.exit(1);
}

// ══════════════════════════════════════════════════════════════
//  MIDDLEWARE
// ══════════════════════════════════════════════════════════════
// CSP is left off deliberately: every page in this app (login,
// dashboard, admin) relies heavily on inline <script>/<style> blocks
// by design (single-file vanilla pages, no build step). A strict CSP
// would break all of them. Everything else Helmet provides
// (X-Content-Type-Options, X-Frame-Options / frameguard, HSTS,
// referrer-policy, etc.) is still active.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] }));
app.set('trust proxy', 1); // set BEFORE any middleware so req.ip / rate limiting see the real client behind Render's proxy
// 1mb: the default 100kb made PUT /api/student-data (notes/bookmarks backup) fail for heavy users.
// gzip for HTML/JS/CSS/JSON. The dashboard used to download whole question banks and a 230 KB admin page
// uncompressed; this typically shrinks them 5-8x. Optional on purpose: if `npm install` hasn't been run
// after updating, the server still starts (just without compression) instead of crashing.
try { app.use(require('compression')()); }
catch (e) { console.warn('compression not installed — run `npm install` to enable gzip (' + e.code + ')'); }

app.use(express.json({ limit: '1mb' }));
app.use(require('./src/middleware/blockGate'));   // v1.15 blocked IP addresses (admin pages are never blocked)
app.use(activityMiddleware); // logs every API request + page view (see services/activity.service.js)
// v1.14: live monitoring, then the admin's maintenance mode / feature switches / public status notice.
const monitor = require('./src/services/monitor.service');
app.use(monitor.middleware);
app.get('/api/platform/status', async (req, res) => {
  try { const cfgSvc = require('./src/services/platformConfig.service'); res.set('Cache-Control', 'no-store'); res.json(cfgSvc.publicStatus(await cfgSvc.get(), req.query.track)); }
  catch (e) { res.json({ maintenance: null, banner: null, secondary: { enabled: true, signupsOpen: true, motd: '' }, signupsOpen: true }); }
});
app.use('/api/email', require('./src/routes/email.routes')); // unsubscribe links work even in maintenance
app.use('/api', require('./src/middleware/platformGate').platformGate);

// ══════════════════════════════════════════════════════════════
//  DATABASE
// ══════════════════════════════════════════════════════════════
connectDB().then(async () => {
  await bootstrapAdmin();
  await require('./src/utils/migratePlans').migratePlans();
  await require('./src/services/rewards.service').seedRewards();
  await ensureOwnerAdmin();
  await bootstrapCourses();
  await require('./src/utils/secondarySeed').bootstrapSecondaryCourses(Course);   // v1.11
  require('./src/services/scheduler.service').startScheduler();
  monitor.start();   // v1.14
  startTelegramBot();
  // Pick up a bulk note-writing job that was running when the server last restarted.
  require('./src/services/noteJob.service').resumeInterrupted().then(n => n && console.log(`Resumed ${n} interrupted note job(s).`)).catch(e => console.error('Note job resume failed:', e.message));
  require('./src/services/questionJob.service').resumeInterrupted().then(n => n && console.log(`Resumed ${n} interrupted question job(s).`)).catch(e => console.error('Question job resume failed:', e.message));
}).catch(e => console.error('Startup tasks failed:', e));

// One stray rejected promise must not take the whole server down.
// Don't lose the last couple of seconds of log rows on a restart/deploy.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => { try { await flushActivity(); } finally { process.exit(0); } });
}
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, stopTelegramBot);
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

// Auto-creates the first admin account from ADMIN_KEY if none exist yet,
// so there's always a way into /login.html on a fresh deploy.
async function bootstrapAdmin() {
  try {
    const count = await Admin.countDocuments();
    if (count > 0) return;
    const username = (process.env.ADMIN_BOOTSTRAP_USERNAME || 'admin').toLowerCase().trim();
    const passwordHash = await bcrypt.hash(process.env.ADMIN_KEY, 10);
    await Admin.create({ username, passwordHash, isOwner: true });
    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log('║  First-run: admin account created                 ║');
    console.log(`║  username: ${username}`);
    console.log('║  password: your ADMIN_KEY value from .env         ║');
    console.log('║  Log in at /login, then change your password      ║');
    console.log('║  from the admin panel.                            ║');
    console.log('╚══════════════════════════════════════════════════╝\n');
  } catch (e) {
    console.error('Admin bootstrap failed:', e.message);
  }
}

// The "owner" is the main admin: the only one who can open/download the Activity Log and
// who can't be demoted or removed. If none is marked yet (existing deployments), the
// oldest active admin — the one bootstrapped from ADMIN_KEY — becomes the owner.
async function ensureOwnerAdmin() {
  try {
    if (await Admin.exists({ isOwner: true })) return;
    const first = await Admin.findOneAndUpdate(
      { active: { $ne: false } },
      { $set: { isOwner: true, fullAccess: true } },
      { sort: { createdAt: 1 }, new: true },
    );
    if (first) console.log(`Owner admin set to "${first.username}"`);
  } catch (e) {
    console.error('Owner bootstrap failed:', e.message);
  }
}

// Seeds the Courses collection from the original hardcoded course list
// (v1.1.0 and earlier had these baked into dashboard.html) if the
// collection is empty, so a fresh deploy doesn't come up with an empty
// course grid. Once courses exist, this never runs again — all further
// course management happens from the admin panel.
async function bootstrapCourses() {
  try {
    const count = await Course.countDocuments({ track: { $ne: 'secondary' } });   // secondary subjects never count as university courses
    if (count > 0) return;
    const defaults = [
      { courseCode: 'GST101', key: 'gst101', courseTitle: 'Use of English',    department: 'GST', level: '100', color: '#3E5C8A', icon: 'translate' },
      { courseCode: 'GST102', key: 'gst102', courseTitle: 'Communication',     department: 'GST', level: '100', color: '#2E8B6A', icon: 'edit' },
      { courseCode: 'GST103', key: 'gst103', courseTitle: 'Peoples & Culture', department: 'GST', level: '100', color: '#B98A2E', icon: 'globe' },
      { courseCode: 'STA111', key: 'sta111', courseTitle: 'Statistics',        department: 'STA', level: '100', color: '#5D7FB0', icon: 'bar' },
      { courseCode: 'PHY101', key: 'phy101', courseTitle: 'Mechanics',         department: 'PHY', level: '100', color: '#3A8FB0', icon: 'lightning' },
      { courseCode: 'PHY107', key: 'phy107', courseTitle: 'Lab Measurements',  department: 'PHY', level: '100', color: '#2E8B6A', icon: 'flask' },
      { courseCode: 'MTH101', key: 'mth101', courseTitle: 'Mathematics I',     department: 'MTH', level: '100', color: '#B5654A', icon: 'calc' },
      { courseCode: 'MTH103', key: 'mth103', courseTitle: 'Mathematics III',   department: 'MTH', level: '100', color: '#B98A2E', icon: 'math' },
      { courseCode: 'CHM141', key: 'chm141', courseTitle: 'Chemistry',         department: 'CHM', level: '100', color: '#2E8B6A', icon: 'atom' },
      { courseCode: 'BIO101', key: 'bio101', courseTitle: 'Biology',           department: 'BIO', level: '100', color: '#3E5C8A', icon: 'dna' },
      { courseCode: 'CSC101', key: 'csc101', courseTitle: 'Computer Science',  department: 'CSC', level: '100', color: '#3A8FB0', icon: 'code' },
      { courseCode: 'COS101', key: 'cos101', courseTitle: 'Computer Systems',  department: 'COS', level: '100', color: '#6B7089', icon: 'laptop' },
      { courseCode: 'BONUS',  key: 'extra',  courseTitle: 'Grammar & Study',   department: 'GST', level: '100', color: '#B98A2E', icon: 'star' },
    ];
    await Course.insertMany(defaults);
    console.log(`Course bootstrap: seeded ${defaults.length} default courses.`);
  } catch (e) {
    console.error('Course bootstrap failed:', e.message);
  }
}

// ══════════════════════════════════════════════════════════════
//  API ROUTES
// ══════════════════════════════════════════════════════════════
app.use('/api/auth', require('./src/routes/auth.routes'));
// Every /api/admin request is authenticated and then checked against the admin's
// permissions (utils/adminAccess.js) before reaching any admin router.
const { requireAdmin, adminGate } = require('./src/middleware/auth');
app.use('/api/admin', requireAdmin, adminGate);
app.use('/api/admin', require('./src/routes/admin/admin.admins.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.activity.routes'));
app.use('/api/admin', require('./src/routes/admin.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.credits.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.contests.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.users.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.announcements.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.contest-templates.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.analytics.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.support.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.plancodes.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.aireview.routes'));   // v1.8.1 AI question review queue
app.use('/api/admin', require('./src/routes/admin/admin.coursetopics.routes'));   // v1.8.5 AI course topic outline
app.use('/api/admin', require('./src/routes/admin/admin.aistatus.routes'));   // v1.8.7 AI provider status/test
app.use('/api', require('./src/routes/invite.routes'));   // v1.7.5 public invite preview (no login)
app.use('/api/admin', require('./src/routes/admin/admin.followups.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.notes.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.sources.routes'));   // v1.21 PDF source pages
app.use('/api/admin', require('./src/routes/admin/admin.platform.routes'));   // v1.12 Secondary overview, security, search, health
app.use('/api/admin', require('./src/routes/admin/admin.secondary.routes'));   // v1.14 Secondary control centre
app.use('/api/admin', require('./src/routes/admin/admin.system.routes'));   // v1.14 monitoring, controls, database tools
app.use('/api/admin', require('./src/routes/admin/admin.command.routes'));   // v1.15-v1.17 Command centre: insights, bulk, notes, data, access
app.use('/api/admin', require('./src/routes/admin/admin.links.routes'));   // v1.18 short links (admin)
app.use('/api/admin', require('./src/routes/admin/admin.email.routes'));   // promotional email
app.use('/api/admin', require('./src/routes/admin/admin.sites.routes'));   // v1.19 web pages (admin)
// v1.13.1: Secondary / JAMB accounts can only reach what utils/secondaryFence.js lists, on every student API below.
app.use('/api', require('./src/middleware/auth').secondaryFence);
app.use('/api/email-gate', require('./src/routes/emailGate.routes'));   // add-your-email screen
app.use('/api/quiz', require('./src/routes/quiz.routes'));
app.use('/api/written', require('./src/routes/written.routes'));   // v1.8.0 written (theory) exams
app.use('/api/flashcards', require('./src/routes/flashcards.routes'));
app.use('/api', require('./src/routes/contest.routes'));
app.use('/api', require('./src/routes/leaderboard.routes'));
app.use('/api', require('./src/routes/studyRoom.routes'));
app.use('/api', require('./src/routes/chat.routes'));
app.use('/api', require('./src/routes/brainiac.routes'));   // v1.8.3 Brainiac floating companion
app.use('/api/sponsor', require('./src/routes/sponsor.routes'));   // v1.9.2 sponsor progress link (public view + student controls)
app.use('/api/wrapped', require('./src/routes/wrapped.routes'));   // v1.9.2 semester recap
app.use('/api/mistakes', require('./src/routes/mistakes.routes'));   // v1.9.2 why-I-got-it-wrong notebook
app.use('/api', require('./src/routes/guess.routes'));   // v1.8.6 "I guessed" question flags
app.use('/api/scores', require('./src/routes/scores.routes'));
app.use('/api', require('./src/routes/studyguide.routes'));
app.use('/api', require('./src/routes/cosmetics.routes'));
app.use('/api', require('./src/routes/support.routes'));   // upgrade requests + question reports
app.use('/api', require('./src/routes/study.routes'));     // study plan, exam overview, achievements
app.use('/api', require('./src/routes/autopilot.routes')); // v1.9.0 Weakness Autopilot (today's 15-minute plan)
app.use('/api', require('./src/routes/notes.routes'));     // course notes
app.use('/api', require('./src/routes/secondary.routes')); // v1.11 Wreddi Secondary: JAMB / WAEC / NECO / school
app.use('/api/admin', require('./src/routes/admin/admin.cosmetics.routes'));
app.use('/api', require('./src/routes/student.routes')); // /api/questions/:course, /api/me

// Which backend is actually running? (Handy when the browser has newer files than the server process.)
app.get('/api/version', (req, res) => res.json({ version: require('./package.json').version }));

// Unknown /api paths must answer JSON, not the HTML login page.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// v1.18 short links: GET /l/<code> redirects (public, no login). Kept above the clean routes / static / catch-all.
app.use('/l', require('./src/routes/shortlink.public'));
app.use('/w', require('./src/routes/embed.public'));   // v1.19 web pages: GET /w/<name> shows another site under our domain

// v1.20 SEO: robots.txt, sitemap.xml and the public /jamb /waec /neco /pricing /faq pages. Registered here — after /api and
// before the clean routes, express.static and the catch-all below — so the catch-all can never shadow them.
// privateNoindex adds `X-Robots-Tag: noindex` to the signed-in / account routes (dashboard, profile, login, ...).
app.use(require('./src/services/seo.service').privateNoindex);
app.use(require('./src/routes/seo.public')({ Course }));

// ══════════════════════════════════════════════════════════════
//  CLEAN ROUTES (v1.2)
// ══════════════════════════════════════════════════════════════
// The spec asks for clean paths (/dashboard instead of /dashboard.html,
// etc). Old .html URLs are left working via the static middleware below
// — nothing that already links to *.html breaks — these are additive
// aliases, checked first.
const PAGE_ROUTES = {
  '/':          'landing.html',
  '/login':     'login.html',
  '/register':  'register.html',
  '/dashboard': 'dashboard.html',
  '/admin':     'admin.html',
  '/forgot-password': 'forgot-password.html',
  '/change-password': 'change-password.html',
  // v1.8.2 legal pages (Terms, Privacy, ...) — static files in public/legal/
  '/legal':            'legal/index.html',
  '/terms':            'legal/terms.html',
  '/privacy':          'legal/privacy.html',
  '/cookies':          'legal/cookies.html',
  '/acceptable-use':   'legal/acceptable-use.html',
  '/payments-refunds': 'legal/payments-refunds.html',
  '/ai-disclaimer':    'legal/ai-disclaimer.html',
};
app.get(['/question-uploader', '/question-uploader.html'], (req, res) => res.redirect(301, '/admin'));
app.get('/landing.html', (req, res) => res.redirect(301, '/'));

// The signed-in tabs are one single-page app: every one of these URLs serves the dashboard (the shell), and
// js/shell.js opens the matching view from the path. Old .html links keep working.
const SHELL_ROUTES = ['/contests', '/study-rooms', '/chat', '/profile', '/leaderboard', '/written', '/cheatsheet', '/focus', '/mistakes', '/wrapped', '/secondary'];
SHELL_ROUTES.forEach(r => {
  app.get(r, (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
  app.get(r + '.html', (req, res) => res.redirect(301, r + req.url.slice(req.path.length)));
});
// v1.7.1: shared quiz links (/q/<token>) also open the shell; the dashboard reads the token from the path.
app.get('/q/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/s/:token', (req, res) => { res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }); res.sendFile(path.join(__dirname, 'public', 'sponsor.html')); });   // v1.9.2 sponsor page, no login
app.get('/invite/:kind/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'invite.html')));   // v1.7.5 logged-out landing for shared links
app.get('/c/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));   // v1.7.4 challenge links
Object.entries(PAGE_ROUTES).forEach(([route, file]) => {
  app.get(route, (req, res) => res.sendFile(path.join(__dirname, 'public', file)));
});

// ══════════════════════════════════════════════════════════════
//  STATIC FILES
// ══════════════════════════════════════════════════════════════
// dashboard.html is served as a static file, but it can't render
// anything meaningful without a valid token — auth-guard.js (loaded
// first thing in <head>) checks localStorage for a token before the
// page body ever renders, and hard-redirects to /login if it's
// missing/expired. True enforcement (a logged-out user can't fetch
// so much as a name or a score) happens at the API layer above, since
// every data-bearing route requires a verified JWT — the static HTML
// shell itself has no secrets in it.
app.use(express.static(path.join(__dirname, 'public'), {
  // Third-party libraries and icons never change under the same URL, so let browsers keep them for a week.
  // Everything else (our own pages and scripts) keeps the default revalidate-every-time behaviour.
  setHeaders(res, filePath) {
    if (/[\\/]public[\\/](vendor|icons)[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.get('*', (req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', 'login.html'));
});

// ══════════════════════════════════════════════════════════════
//  KEEP-ALIVE (Render free tier)
// ══════════════════════════════════════════════════════════════
// Only runs on Render (RENDER=true) or when SELF_URL is set, so local dev
// no longer pings the production site.
const YOUR_URL = process.env.SELF_URL || (process.env.RENDER ? 'https://prephq.onrender.com' : '');
function keepAlive() {
  const randomMinutes = Math.floor(Math.random() * 5) + 10; // 10-14 min
  setTimeout(() => {
    fetch(`${YOUR_URL.replace(/\/$/, '')}/healthz`).catch(() => {}).finally(keepAlive);
  }, randomMinutes * 60 * 1000);
}
if (YOUR_URL) keepAlive();

// Global error handler (malformed JSON bodies etc.) — JSON, never a stack trace.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  console.error('[error]', err);
  monitor.recordError(err, req, res);
  res.status(500).json({ error: 'Server error' });
});

// ══════════════════════════════════════════════════════════════
//  SOCKET.IO (v1.3 — real-time study rooms)
// ══════════════════════════════════════════════════════════════
// app.listen() (used pre-v1.3) doesn't give access to the underlying
// HTTP server instance that Socket.io needs to attach to, so this is
// now built explicitly and the socket layer piggybacks on the exact
// same server/port — no separate process or port to manage.
const httpServer = http.createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});
initStudyRoomSockets(io);

// ══════════════════════════════════════════════════════════════
//  START
// ══════════════════════════════════════════════════════════════
httpServer.listen(PORT, () => {
  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log(`║  Wreddi v1.9.0 running on http://localhost:${PORT}   ║`);
  console.log(`║  Student login: http://localhost:${PORT}/login       ║`);
  console.log(`║  Admin:         http://localhost:${PORT}/login       ║`);
  console.log('╚══════════════════════════════════════════════════╝\n');
});
