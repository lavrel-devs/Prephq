
require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server: SocketIOServer } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const path = require('path');

require('node:dns').setServers(['1.1.1.1', '8.8.8.8']);

const { connectDB } = require('./src/config/db');
const Admin = require('./src/models/Admin');
const Course = require('./src/models/Course');
const { initStudyRoomSockets } = require('./src/realtime/studyRoom.socket');
const { activityMiddleware, flushActivity } = require('./src/services/activity.service');
const { startTelegramBot, stopTelegramBot } = require('./src/services/telegramBot.service');

// Wreddi branded terminal
const log = require('./src/utils/terminal');

const app = express();
const PORT = process.env.PORT || 3000;

// ══════════════════════════════════════════════════════════════
// REQUIRED SECRETS GUARD
// ══════════════════════════════════════════════════════════════

const REQUIRED = [
  'MONGODB_URI',
  'ADMIN_KEY',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET'
];

const missing = REQUIRED.filter(
  k => !process.env[k] || process.env[k].startsWith('REPLACE_WITH')
);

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
// MIDDLEWARE
// ══════════════════════════════════════════════════════════════

// CSP is deliberately disabled because the app relies heavily on
// inline scripts and styles. Other Helmet protections remain active.

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}));

app.set('trust proxy', 1);

// Optional gzip compression
try {
  app.use(require('compression')());
} catch (e) {
  console.warn(
    'compression not installed — run `npm install` to enable gzip (' +
    e.code + ')'
  );
}

app.use(express.json({ limit: '1mb' }));

app.use(require('./src/middleware/blockGate'));

app.use(activityMiddleware);

// Platform monitoring
const monitor = require('./src/services/monitor.service');

app.use(monitor.middleware);

app.get('/api/platform/status', async (req, res) => {
  try {
    const cfgSvc = require('./src/services/platformConfig.service');

    res.set('Cache-Control', 'no-store');

    res.json(
      cfgSvc.publicStatus(await cfgSvc.get(), req.query.track)
    );
  } catch (e) {
    res.json({
      maintenance: null,
      banner: null,
      secondary: {
        enabled: true,
        signupsOpen: true,
        motd: ''
      },
      signupsOpen: true
    });
  }
});

app.use('/api/email', require('./src/routes/email.routes'));

app.use('/api', require('./src/middleware/platformGate').platformGate);

// ══════════════════════════════════════════════════════════════
// DATABASE INITIALIZATION
// ══════════════════════════════════════════════════════════════

connectDB().then(async () => {
  await bootstrapAdmin();

  await require('./src/utils/migratePlans').migratePlans();

  await require('./src/services/rewards.service').seedRewards();

  await ensureOwnerAdmin();

  await bootstrapCourses();

  await require('./src/utils/secondarySeed')
    .bootstrapSecondaryCourses(Course);

  require('./src/services/scheduler.service').startScheduler();

  monitor.start();

  startTelegramBot();

  // Resume interrupted jobs after server restart.
  require('./src/services/noteJob.service')
    .resumeInterrupted()
    .then(n => n && console.log(`Resumed ${n} interrupted note job(s).`))
    .catch(e => console.error('Note job resume failed:', e.message));

  require('./src/services/questionJob.service')
    .resumeInterrupted()
    .then(n => n && console.log(`Resumed ${n} interrupted question job(s).`))
    .catch(e => console.error('Question job resume failed:', e.message));

}).catch(e => console.error('Startup tasks failed:', e));

// ══════════════════════════════════════════════════════════════
// GRACEFUL SHUTDOWN
// ══════════════════════════════════════════════════════════════

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    try {
      await flushActivity();
    } finally {
      process.exit(0);
    }
  });
}

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, stopTelegramBot);
}

process.on('unhandledRejection', err => {
  console.error('[unhandledRejection]', err);
});

process.on('uncaughtException', err => {
  console.error('[uncaughtException]', err);
});

// ══════════════════════════════════════════════════════════════
// ADMIN BOOTSTRAP
// ══════════════════════════════════════════════════════════════

async function bootstrapAdmin() {
  try {
    const count = await Admin.countDocuments();

    if (count > 0) return;

    const username = (
      process.env.ADMIN_BOOTSTRAP_USERNAME || 'admin'
    ).toLowerCase().trim();

    const passwordHash = await bcrypt.hash(process.env.ADMIN_KEY, 10);

    await Admin.create({
      username,
      passwordHash,
      isOwner: true
    });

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

// ══════════════════════════════════════════════════════════════
// OWNER ADMIN
// ══════════════════════════════════════════════════════════════

async function ensureOwnerAdmin() {
  try {
    if (await Admin.exists({ isOwner: true })) return;

    const first = await Admin.findOneAndUpdate(
      { active: { $ne: false } },
      { $set: { isOwner: true, fullAccess: true } },
      { sort: { createdAt: 1 }, new: true }
    );

    if (first) {
      console.log(`Owner admin set to "${first.username}"`);
    }

  } catch (e) {
    console.error('Owner bootstrap failed:', e.message);
  }
}

// ══════════════════════════════════════════════════════════════
// COURSE BOOTSTRAP
// ══════════════════════════════════════════════════════════════

async function bootstrapCourses() {
  try {
    const count = await Course.countDocuments({
      track: { $ne: 'secondary' }
    });

    if (count > 0) return;

    const defaults = [
      {
        courseCode: 'GST101',
        key: 'gst101',
        courseTitle: 'Use of English',
        department: 'GST',
        level: '100',
        color: '#3E5C8A',
        icon: 'translate'
      },
      {
        courseCode: 'GST102',
        key: 'gst102',
        courseTitle: 'Communication',
        department: 'GST',
        level: '100',
        color: '#2E8B6A',
        icon: 'edit'
      },
      {
        courseCode: 'GST103',
        key: 'gst103',
        courseTitle: 'Peoples & Culture',
        department: 'GST',
        level: '100',
        color: '#B98A2E',
        icon: 'globe'
      },
      {
        courseCode: 'STA111',
        key: 'sta111',
        courseTitle: 'Statistics',
        department: 'STA',
        level: '100',
        color: '#5D7FB0',
        icon: 'bar'
      },
      {
        courseCode: 'PHY101',
        key: 'phy101',
        courseTitle: 'Mechanics',
        department: 'PHY',
        level: '100',
        color: '#3A8FB0',
        icon: 'lightning'
      },
      {
        courseCode: 'PHY107',
        key: 'phy107',
        courseTitle: 'Lab Measurements',
        department: 'PHY',
        level: '100',
        color: '#2E8B6A',
        icon: 'flask'
      },
      {
        courseCode: 'MTH101',
        key: 'mth101',
        courseTitle: 'Mathematics I',
        department: 'MTH',
        level: '100',
        color: '#B5654A',
        icon: 'calc'
      },
      {
        courseCode: 'MTH103',
        key: 'mth103',
        courseTitle: 'Mathematics III',
        department: 'MTH',
        level: '100',
        color: '#B98A2E',
        icon: 'math'
      },
      {
        courseCode: 'CHM141',
        key: 'chm141',
        courseTitle: 'Chemistry',
        department: 'CHM',
        level: '100',
        color: '#2E8B6A',
        icon: 'atom'
      },
      {
        courseCode: 'BIO101',
        key: 'bio101',
        courseTitle: 'Biology',
        department: 'BIO',
        level: '100',
        color: '#3E5C8A',
        icon: 'dna'
      },
      {
        courseCode: 'CSC101',
        key: 'csc101',
        courseTitle: 'Computer Science',
        department: 'CSC',
        level: '100',
        color: '#3A8FB0',
        icon: 'code'
      },
      {
        courseCode: 'COS101',
        key: 'cos101',
        courseTitle: 'Computer Systems',
        department: 'COS',
        level: '100',
        color: '#6B7089',
        icon: 'laptop'
      },
      {
        courseCode: 'BONUS',
        key: 'extra',
        courseTitle: 'Grammar & Study',
        department: 'GST',
        level: '100',
        color: '#B98A2E',
        icon: 'star'
      }
    ];

    await Course.insertMany(defaults);

    console.log(
      `Course bootstrap: seeded ${defaults.length} default courses.`
    );

  } catch (e) {
    console.error('Course bootstrap failed:', e.message);
  }
}

// ══════════════════════════════════════════════════════════════
// API ROUTES
// ══════════════════════════════════════════════════════════════

app.use('/api/auth', require('./src/routes/auth.routes'));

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
app.use('/api/admin', require('./src/routes/admin/admin.aireview.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.coursetopics.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.aistatus.routes'));
app.use('/api', require('./src/routes/invite.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.followups.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.notes.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.sources.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.platform.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.secondary.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.system.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.command.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.links.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.email.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.sites.routes'));

app.use('/api', require('./src/middleware/auth').secondaryFence);

app.use('/api/email-gate', require('./src/routes/emailGate.routes'));
app.use('/api/quiz', require('./src/routes/quiz.routes'));
app.use('/api/written', require('./src/routes/written.routes'));
app.use('/api/flashcards', require('./src/routes/flashcards.routes'));
app.use('/api', require('./src/routes/contest.routes'));
app.use('/api', require('./src/routes/leaderboard.routes'));
app.use('/api', require('./src/routes/studyRoom.routes'));
app.use('/api', require('./src/routes/chat.routes'));
app.use('/api', require('./src/routes/brainiac.routes'));
app.use('/api/sponsor', require('./src/routes/sponsor.routes'));
app.use('/api/wrapped', require('./src/routes/wrapped.routes'));
app.use('/api/mistakes', require('./src/routes/mistakes.routes'));
app.use('/api', require('./src/routes/guess.routes'));
app.use('/api/scores', require('./src/routes/scores.routes'));
app.use('/api', require('./src/routes/studyguide.routes'));
app.use('/api', require('./src/routes/cosmetics.routes'));
app.use('/api', require('./src/routes/support.routes'));
app.use('/api', require('./src/routes/study.routes'));
app.use('/api', require('./src/routes/autopilot.routes'));
app.use('/api', require('./src/routes/notes.routes'));
app.use('/api', require('./src/routes/secondary.routes'));
app.use('/api/admin', require('./src/routes/admin/admin.cosmetics.routes'));
app.use('/api', require('./src/routes/student.routes'));

// ══════════════════════════════════════════════════════════════
// API VERSION
// ══════════════════════════════════════════════════════════════

app.get('/api/version', (req, res) => {
  res.json({
    version: require('./package.json').version
  });
});

// Unknown API paths return JSON.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ══════════════════════════════════════════════════════════════
// PUBLIC SHORT LINKS
// ══════════════════════════════════════════════════════════════

app.use('/l', require('./src/routes/shortlink.public'));
app.use('/w', require('./src/routes/embed.public'));

// ══════════════════════════════════════════════════════════════
// WREDDI AI VISIBILITY & ROBOTS.TXT
// ══════════════════════════════════════════════════════════════

// Dynamically serves robots.txt.
// No physical robots.txt file is required.

const ROBOTS_TXT = [
  'User-agent: *',
  'Content-Signal: search=yes, ai-input=yes, ai-train=no',
  'Allow: /',
  'Disallow: /dashboard',
  'Disallow: /profile',
  'Disallow: /api/',
  'Disallow: /login',
  '',
  'Sitemap: https://wreddi.com.ng/sitemap.xml'
].join('\n');

app.get('/robots.txt', (req, res) => {
  res.status(200);
  res.type('text/plain');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(ROBOTS_TXT);
});

// ══════════════════════════════════════════════════════════════
// SEO ROUTES
// ══════════════════════════════════════════════════════════════

app.use(require('./src/services/seo.service').privateNoindex);

app.use(require('./src/routes/seo.public')({ Course }));

// ══════════════════════════════════════════════════════════════
// CLEAN ROUTES
// ══════════════════════════════════════════════════════════════

const PAGE_ROUTES = {
  '/': 'landing.html',
  '/login': 'login.html',
  '/register': 'register.html',
  '/dashboard': 'dashboard.html',
  '/admin': 'admin.html',
  '/forgot-password': 'forgot-password.html',
  '/change-password': 'change-password.html',

  '/legal': 'legal/index.html',
  '/terms': 'legal/terms.html',
  '/privacy': 'legal/privacy.html',
  '/cookies': 'legal/cookies.html',
  '/acceptable-use': 'legal/acceptable-use.html',
  '/payments-refunds': 'legal/payments-refunds.html',
  '/ai-disclaimer': 'legal/ai-disclaimer.html'
};

app.get(
  ['/question-uploader', '/question-uploader.html'],
  (req, res) => res.redirect(301, '/admin')
);

app.get('/landing.html', (req, res) => res.redirect(301, '/'));

// Student shell routes
const SHELL_ROUTES = [
  '/contests',
  '/study-rooms',
  '/chat',
  '/profile',
  '/leaderboard',
  '/written',
  '/cheatsheet',
  '/focus',
  '/mistakes',
  '/wrapped',
  '/secondary'
];

SHELL_ROUTES.forEach(r => {
  app.get(r, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
  });

  app.get(r + '.html', (req, res) => {
    res.redirect(301, r + req.url.slice(req.path.length));
  });
});

app.get('/q/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/s/:token', (req, res) => {
  res.set({
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store'
  });

  res.sendFile(path.join(__dirname, 'public', 'sponsor.html'));
});

app.get('/invite/:kind/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'invite.html'));
});

app.get('/c/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

Object.entries(PAGE_ROUTES).forEach(([route, file]) => {
  app.get(route, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', file));
  });
});

// ══════════════════════════════════════════════════════════════
// STATIC FILES
// ══════════════════════════════════════════════════════════════

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (/[\\/]public[\\/](vendor|icons)[\\/]/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800');
    }
  }
}));

// ══════════════════════════════════════════════════════════════
// HEALTH CHECK
// ══════════════════════════════════════════════════════════════

app.get('/healthz', (req, res) => {
  res.json({ ok: true });
});

// Unknown pages
app.get('*', (req, res) => {
  res.status(404).sendFile(
    path.join(__dirname, 'public', 'login.html')
  );
});

// ══════════════════════════════════════════════════════════════
// KEEP-ALIVE (RENDER FREE TIER)
// ══════════════════════════════════════════════════════════════

const YOUR_URL = process.env.SELF_URL ||
  (process.env.RENDER ? 'https://prephq.onrender.com' : '');

function keepAlive() {
  const randomMinutes = Math.floor(Math.random() * 5) + 10;

  setTimeout(() => {
    fetch(`${YOUR_URL.replace(/\/$/, '')}/healthz`)
      .catch(() => {})
      .finally(keepAlive);
  }, randomMinutes * 60 * 1000);
}

if (YOUR_URL) keepAlive();

// ══════════════════════════════════════════════════════════════
// GLOBAL ERROR HANDLER
// ══════════════════════════════════════════════════════════════

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Malformed JSON body'
    });
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'Request body too large'
    });
  }

  console.error('[error]', err);

  monitor.recordError(err, req, res);

  res.status(500).json({
    error: 'Server error'
  });
});

// ══════════════════════════════════════════════════════════════
// SOCKET.IO
// ══════════════════════════════════════════════════════════════

const httpServer = http.createServer(app);

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

initStudyRoomSockets(io);

// ══════════════════════════════════════════════════════════════
// START SERVER
// ══════════════════════════════════════════════════════════════

httpServer.listen(PORT, () => {
  log.banner();

  log.section('Server Status');

  log.success('Wreddi server started successfully');
  log.info('Version', require('./package.json').version);
  log.info('Port', PORT);
  log.info('Environment', process.env.NODE_ENV || 'development');
  log.info('Local URL', `http://localhost:${PORT}`);

  log.divider();

  log.seoSection('AI Visibility & Search');

  log.success('Robots.txt endpoint registered');
  log.success('Search engine crawling: ENABLED');
  log.success('AI content input: ENABLED');
  log.warning('AI model training: DISALLOWED BY SIGNAL');
  log.info('Robots endpoint', '/robots.txt');
  log.info('Sitemap', 'https://wreddi.com.ng/sitemap.xml');

  log.divider();

  log.footer();
});
