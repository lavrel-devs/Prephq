
require('dotenv').config(); // Load settings from the .env file

const express = require('express'); // Web framework
const http = require('http'); // Node's HTTP server
const { Server: SocketIOServer } = require('socket.io'); // Real-time WebSocket library
const cors = require('cors'); // Cross-origin request headers
const helmet = require('helmet'); // Security headers
const bcrypt = require('bcryptjs'); // Password hashing
const path = require('path'); // File path helpers

require('node:dns').setServers(['1.1.1.1', '8.8.8.8']); // Use Cloudflare and Google DNS servers

const S = require('./src/services/seo.service'); // SEO helpers
const { connectDB } = require('./src/config/db'); // Database connection function
const Admin = require('./src/models/Admin'); // Admin model
const Course = require('./src/models/Course'); // Course model
const { initStudyRoomSockets } = require('./src/realtime/studyRoom.socket'); // Study room real-time events
const { activityMiddleware, flushActivity } = require('./src/services/activity.service'); // Activity tracking and saving
const { startTelegramBot, stopTelegramBot } = require('./src/services/telegramBot.service'); // Telegram bot controls

// Wreddi branded terminal
const log = require('./src/utils/terminal'); // Styled console output

const app = express(); // Create the app
const PORT = process.env.PORT || 3000; // Port from the environment, or 3000

// ══════════════════════════════════════════════════════════════
// REQUIRED SECRETS GUARD
// ══════════════════════════════════════════════════════════════

const REQUIRED = [ // Settings the server cannot run without
  'MONGODB_URI', // Database address
  'ADMIN_KEY', // Admin secret
  'JWT_ACCESS_SECRET', // Signs access tokens
  'JWT_REFRESH_SECRET' // Signs refresh tokens
]; // End of list

const missing = REQUIRED.filter( // Find settings that are unset
  k => !process.env[k] || process.env[k].startsWith('REPLACE_WITH') // or still hold the example placeholder
); // End of filter

if (missing.length) { // If any are missing
  console.error('\n╔══════════════════════════════════════════════════╗'); // Print the top of the warning box
  console.error('║  Missing required .env values:                    ║'); // Print the heading
  missing.forEach(k => console.error(`║   - ${k}`)); // List each missing name
  console.error('║  Generate secrets with:                           ║'); // Explain how to make secrets
  console.error("║  node -e \"console.log(require('crypto')           ║"); // First half of the command
  console.error("║    .randomBytes(32).toString('hex'))\"             ║"); // Second half of the command
  console.error('╚══════════════════════════════════════════════════╝\n'); // Close the box
  process.exit(1); // Stop the server
} // End of check

// ══════════════════════════════════════════════════════════════
// MIDDLEWARE
// ══════════════════════════════════════════════════════════════

// CSP is deliberately disabled because the app relies heavily on
// inline scripts and styles. Other Helmet protections remain active.

app.use(helmet({ // Add security headers
  contentSecurityPolicy: false, // Content Security Policy off (see above)
  crossOriginEmbedderPolicy: false // Embedder policy off
})); // End of Helmet settings

app.use(cors({ // Configure cross-origin access
  origin: '*', // Allow any origin
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] // Allowed HTTP methods
})); // End of CORS settings

app.set('trust proxy', 1); // Trust one proxy so req.ip is the visitor's address

// Optional gzip compression
try { // Try to enable compression
  app.use(require('compression')()); // Gzip responses
} catch (e) { // The package may be missing
  console.warn( // Print a warning
    'compression not installed — run `npm install` to enable gzip (' + // First part of the message
    e.code + ')' // Include the error code
  ); // End of warning
} // End of catch

app.use(express.json({ limit: '1mb' })); // Read JSON bodies up to 1 MB

app.use(require('./src/middleware/blockGate')); // Refuse blocked IP addresses

app.use(activityMiddleware); // Track activity

// Platform monitoring
const monitor = require('./src/services/monitor.service'); // Monitoring service

app.use(monitor.middleware); // Measure every request

app.get('/api/platform/status', async (req, res) => { // Public platform status endpoint
  try { // Try to read the settings
    const cfgSvc = require('./src/services/platformConfig.service'); // Settings service

    res.set('Cache-Control', 'no-store'); // Do not cache the reply

    res.json( // Send JSON
      cfgSvc.publicStatus(await cfgSvc.get(), req.query.track) // Public part of the settings for this track
    ); // End of response
  } catch (e) { // If reading fails
    res.json({ // send safe defaults
      maintenance: null, // No maintenance
      banner: null, // No banner
      secondary: { // Secondary defaults
        enabled: true, // Enabled
        signupsOpen: true, // Sign-ups open
        motd: '' // No message of the day
      }, // End of secondary
      signupsOpen: true // Sign-ups open
    }); // End of defaults
  } // End of catch
}); // End of status route

app.use('/api/email', require('./src/routes/email.routes')); // Email routes, mounted before the platform gate

app.use('/api', require('./src/middleware/platformGate').platformGate); // Apply maintenance mode and feature switches

// ══════════════════════════════════════════════════════════════
// DATABASE INITIALIZATION
// ══════════════════════════════════════════════════════════════

connectDB().then(async () => { // Connect, then run startup tasks
  await bootstrapAdmin(); // Create the first admin

  await require('./src/utils/migratePlans').migratePlans(); // Update old plan data

  await require('./src/services/rewards.service').seedRewards(); // Add default rewards

  await ensureOwnerAdmin(); // Make sure an owner admin exists

  await bootstrapCourses(); // Add default courses

  await require('./src/utils/secondarySeed') // Load the secondary course seeder
    .bootstrapSecondaryCourses(Course); // and run it

  require('./src/services/scheduler.service').startScheduler(); // Start scheduled jobs

  monitor.start(); // Start monitoring

  startTelegramBot(); // Start the Telegram bot

  // Resume interrupted jobs after server restart.
  require('./src/services/noteJob.service') // Note job service
    .resumeInterrupted() // Continue unfinished note jobs
    .then(n => n && console.log(`Resumed ${n} interrupted note job(s).`)) // Report how many resumed
    .catch(e => console.error('Note job resume failed:', e.message)); // Log failures

  require('./src/services/questionJob.service') // Question job service
    .resumeInterrupted() // Continue unfinished question jobs
    .then(n => n && console.log(`Resumed ${n} interrupted question job(s).`)) // Report how many resumed
    .catch(e => console.error('Question job resume failed:', e.message)); // Log failures

}).catch(e => console.error('Startup tasks failed:', e)); // Log any startup failure

// ══════════════════════════════════════════════════════════════
// GRACEFUL SHUTDOWN
// ══════════════════════════════════════════════════════════════

for (const sig of ['SIGTERM', 'SIGINT']) { // For both shutdown signals
  process.on(sig, async () => { // register a handler
    try { // Try to
      await flushActivity(); // save pending activity
    } finally { // then, either way
      process.exit(0); // exit
    } // End of try
  }); // End of handler
} // End of loop

for (const sig of ['SIGTERM', 'SIGINT']) { // For the same signals
  process.once(sig, stopTelegramBot); // stop the Telegram bot once
} // End of loop

process.on('unhandledRejection', err => { // Catch unhandled promise errors
  console.error('[unhandledRejection]', err); // Log them
}); // End of handler

process.on('uncaughtException', err => { // Catch unexpected exceptions
  console.error('[uncaughtException]', err); // Log them and keep running
}); // End of handler

// ══════════════════════════════════════════════════════════════
// ADMIN BOOTSTRAP
// ══════════════════════════════════════════════════════════════

async function bootstrapAdmin() { // Create the first admin account
  try { // Catch errors
    const count = await Admin.countDocuments(); // Count existing admins

    if (count > 0) return; // Nothing to do if one exists

    const username = ( // Choose the username
      process.env.ADMIN_BOOTSTRAP_USERNAME || 'admin' // From the environment, or "admin"
    ).toLowerCase().trim(); // Lower-case and trim it

    const passwordHash = await bcrypt.hash(process.env.ADMIN_KEY, 10); // Hash ADMIN_KEY as the first password

    await Admin.create({ // Save the account
      username, // Username
      passwordHash, // Hashed password
      isOwner: true // Mark as owner
    }); // End of account

    console.log('\n╔══════════════════════════════════════════════════╗'); // Print the top of the box
    console.log('║  First-run: admin account created                 ║'); // Announce the new account
    console.log(`║  username: ${username}`); // Show the username
    console.log('║  password: your ADMIN_KEY value from .env         ║'); // Say where the password comes from
    console.log('║  Log in at /login, then change your password      ║'); // Say where to log in
    console.log('║  from the admin panel.                            ║'); // Remind to change the password
    console.log('╚══════════════════════════════════════════════════╝\n'); // Close the box

  } catch (e) { // On failure
    console.error('Admin bootstrap failed:', e.message); // log it
  } // End of catch
} // End of bootstrapAdmin

// ══════════════════════════════════════════════════════════════
// OWNER ADMIN
// ══════════════════════════════════════════════════════════════

async function ensureOwnerAdmin() { // Ensure at least one owner exists
  try { // Catch errors
    if (await Admin.exists({ isOwner: true })) return; // Stop if there is one already

    const first = await Admin.findOneAndUpdate( // Otherwise promote an admin
      { active: { $ne: false } }, // who is active
      { $set: { isOwner: true, fullAccess: true } }, // to owner with full access
      { sort: { createdAt: 1 }, new: true } // choosing the oldest
    ); // End of update

    if (first) { // If one was promoted
      console.log(`Owner admin set to "${first.username}"`); // log the name
    } // End of if

  } catch (e) { // On failure
    console.error('Owner bootstrap failed:', e.message); // log it
  } // End of catch
} // End of ensureOwnerAdmin

// ══════════════════════════════════════════════════════════════
// COURSE BOOTSTRAP
// ══════════════════════════════════════════════════════════════

async function bootstrapCourses() { // Add default university courses
  try { // Catch errors
    // Count courses, excluding secondary ones
    const count = await Course.countDocuments({
      track: { $ne: 'secondary' }
    }); // End of count

    if (count > 0) return; // Do nothing if courses exist

    const defaults = [ // The default courses
      { // Start of a course
        courseCode: 'GST101', // Course code
        key: 'gst101', // Internal key
        courseTitle: 'Use of English', // Title
        department: 'GST', // Department
        level: '100', // Level
        color: '#3E5C8A', // Display colour
        icon: 'translate' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'GST102', // Course code
        key: 'gst102', // Internal key
        courseTitle: 'Communication', // Title
        department: 'GST', // Department
        level: '100', // Level
        color: '#2E8B6A', // Display colour
        icon: 'edit' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'GST103', // Course code
        key: 'gst103', // Internal key
        courseTitle: 'Peoples & Culture', // Title
        department: 'GST', // Department
        level: '100', // Level
        color: '#B98A2E', // Display colour
        icon: 'globe' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'STA111', // Course code
        key: 'sta111', // Internal key
        courseTitle: 'Statistics', // Title
        department: 'STA', // Department
        level: '100', // Level
        color: '#5D7FB0', // Display colour
        icon: 'bar' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'PHY101', // Course code
        key: 'phy101', // Internal key
        courseTitle: 'Mechanics', // Title
        department: 'PHY', // Department
        level: '100', // Level
        color: '#3A8FB0', // Display colour
        icon: 'lightning' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'PHY107', // Course code
        key: 'phy107', // Internal key
        courseTitle: 'Lab Measurements', // Title
        department: 'PHY', // Department
        level: '100', // Level
        color: '#2E8B6A', // Display colour
        icon: 'flask' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'MTH101', // Course code
        key: 'mth101', // Internal key
        courseTitle: 'Mathematics I', // Title
        department: 'MTH', // Department
        level: '100', // Level
        color: '#B5654A', // Display colour
        icon: 'calc' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'MTH103', // Course code
        key: 'mth103', // Internal key
        courseTitle: 'Mathematics III', // Title
        department: 'MTH', // Department
        level: '100', // Level
        color: '#B98A2E', // Display colour
        icon: 'math' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'CHM141', // Course code
        key: 'chm141', // Internal key
        courseTitle: 'Chemistry', // Title
        department: 'CHM', // Department
        level: '100', // Level
        color: '#2E8B6A', // Display colour
        icon: 'atom' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'BIO101', // Course code
        key: 'bio101', // Internal key
        courseTitle: 'Biology', // Title
        department: 'BIO', // Department
        level: '100', // Level
        color: '#3E5C8A', // Display colour
        icon: 'dna' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'CSC101', // Course code
        key: 'csc101', // Internal key
        courseTitle: 'Computer Science', // Title
        department: 'CSC', // Department
        level: '100', // Level
        color: '#3A8FB0', // Display colour
        icon: 'code' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'COS101', // Course code
        key: 'cos101', // Internal key
        courseTitle: 'Computer Systems', // Title
        department: 'COS', // Department
        level: '100', // Level
        color: '#6B7089', // Display colour
        icon: 'laptop' // Icon name
      }, // End of course
      { // Start of a course
        courseCode: 'BONUS', // Course code
        key: 'extra', // Internal key
        courseTitle: 'Grammar & Study', // Title
        department: 'GST', // Department
        level: '100', // Level
        color: '#B98A2E', // Display colour
        icon: 'star' // Icon name
      } // End of course
    ]; // End of list

    await Course.insertMany(defaults); // Save them all

    console.log( // Log the result
      `Course bootstrap: seeded ${defaults.length} default courses.` // with the number added
    ); // End of log

  } catch (e) { // On failure
    console.error('Course bootstrap failed:', e.message); // log it
  } // End of catch
} // End of bootstrapCourses

// ══════════════════════════════════════════════════════════════
// API ROUTES
// ══════════════════════════════════════════════════════════════

require('./src/routes/manifest')(app); // Mount all API routes

// ══════════════════════════════════════════════════════════════
// API VERSION
// ══════════════════════════════════════════════════════════════

app.get('/api/version', (req, res) => { // Version endpoint
  res.json({ // Send JSON
    version: require('./package.json').version // Version from package.json
  }); // End of response
}); // End of route

// Unknown API paths return JSON.
app.use('/api', (req, res) => { // Any other /api path
  res.status(404).json({ error: 'Not found' }); // returns a JSON 404
}); // End of handler

// ══════════════════════════════════════════════════════════════
// PUBLIC SHORT LINKS
// ══════════════════════════════════════════════════════════════

app.use('/l', require('./src/routes/shortlink.public')); // Short links
app.use('/w', require('./src/routes/embed.public')); // Embedded pages

// ═══════════════════════════════════════════════════════════════
// SEO ROUTES
// ═══════════════════════════════════════════════════════════════

app.use(require('./src/services/seo.service').privateNoindex); // Tell search engines to skip private pages

app.use(require('./src/routes/blog.public')); // Blog pages
app.use(require('./src/routes/seo.public')({ Course, BlogPost: require('./src/models/BlogPost') })); // SEO files and pages

// ══════════════════════════════════════════════════════════════
// CLEAN ROUTES
// ══════════════════════════════════════════════════════════════

const PAGE_ROUTES = { // Clean URL to HTML file
  '/': 'landing.html', // Home
  '/login': 'login.html', // Login
  '/register': 'register.html', // Sign-up
  '/try': 'try.html', // Free trial
  '/sheet': 'sheet.html', // Sheet page
  '/dashboard': 'dashboard.html', // Student dashboard
  '/admin': 'admin.html', // Admin panel
  '/forgot-password': 'forgot-password.html', // Forgot password
  '/change-password': 'change-password.html', // Change password

  '/about': 'about.html', // About
  '/contact': 'contact.html', // Contact

  '/legal': 'legal/index.html', // Legal index
  '/terms': 'legal/terms.html', // Terms
  '/privacy': 'legal/privacy.html', // Privacy
  '/cookies': 'legal/cookies.html', // Cookies
  '/acceptable-use': 'legal/acceptable-use.html', // Acceptable use
  '/payments-refunds': 'legal/payments-refunds.html', // Payments and refunds
  '/ai-disclaimer': 'legal/ai-disclaimer.html' // AI disclaimer
}; // End of page map

app.get( // Old uploader addresses
  ['/question-uploader', '/question-uploader.html'], // both spellings
  (req, res) => res.redirect(301, '/admin') // redirect to the admin panel
); // End of route

app.get('/landing.html', (req, res) => res.redirect(301, '/')); // Send /landing.html to the home page

// Student shell routes
const SHELL_ROUTES = [ // Pages served by the dashboard shell
  '/contests', // Contests
  '/study-rooms', // Study rooms
  '/chat', // Chat
  '/profile', // Profile
  '/leaderboard', // Leaderboard
  '/written', // Written exams
  '/cheatsheet', // Cheat sheet
  '/focus', // Focus
  '/mistakes', // Mistakes
  '/wrapped', // Wrapped
  '/secondary' // Secondary
]; // End of list

SHELL_ROUTES.forEach(r => { // For each shell page
  app.get(r, (req, res) => { // serve the clean address
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html')); // with the dashboard file
  }); // End of route

  app.get(r + '.html', (req, res) => { // Handle the .html address
    res.redirect(301, r + req.url.slice(req.path.length)); // by redirecting, keeping the query string
  }); // End of route
}); // End of loop

app.get('/q/:token', (req, res) => { // Link with a token at /q
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html')); // serves the dashboard
}); // End of route

app.get('/s/:token', (req, res) => { // Link with a token at /s
  res.set({ // Set privacy headers
    'X-Robots-Tag': 'noindex, nofollow', // Keep out of search results
    'Referrer-Policy': 'no-referrer', // Do not pass the address to other sites
    'Cache-Control': 'no-store' // Do not cache
  }); // End of headers

  res.sendFile(path.join(__dirname, 'public', 'sponsor.html')); // Serve the sponsor page
}); // End of route

app.get('/invite/:kind/:token', (req, res) => { // Invite links
  res.sendFile(path.join(__dirname, 'public', 'invite.html')); // serve the invite page
}); // End of route

app.get('/c/:token', (req, res) => { // Link with a token at /c
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html')); // serves the dashboard
}); // End of route

Object.entries(PAGE_ROUTES).forEach(([route, file]) => { // For each clean page route
  app.get(route, (req, res) => { // register it
    const wantsMarkdown = typeof req.accepts === 'function' && req.accepts(['text/html', 'text/markdown']) === 'text/markdown'; // Did the client ask for Markdown?
    if (wantsMarkdown && S.markdownFor(route) !== undefined) { // And is there a Markdown version?
      res.set('Cache-Control', 'public, max-age=600'); // Cache for 10 minutes
      res.type('text/markdown'); // Set the content type
      res.set('Vary', 'Accept'); // Caches must vary by Accept header
      res.send(S.markdownFor(route)); // Send the Markdown
      return; // Done
    } // End of Markdown branch
    res.sendFile(path.join(__dirname, 'public', file)); // Otherwise send the HTML file
  }); // End of route
}); // End of loop

// ══════════════════════════════════════════════════════════════
// STATIC FILES
// ══════════════════════════════════════════════════════════════

app.use(express.static(path.join(__dirname, 'public'), { // Serve files from the public folder
  setHeaders(res, filePath) { // Set headers per file
    if (/[\\/]public[\\/](vendor|icons)[\\/]/.test(filePath)) { // Third-party files and icons
      res.setHeader('Cache-Control', 'public, max-age=604800'); // are cached for a week
    } // End of if
  } // End of setHeaders
})); // End of static settings

// ══════════════════════════════════════════════════════════════
// HEALTH CHECK
// ══════════════════════════════════════════════════════════════

app.get('/healthz', (req, res) => { // Health check endpoint
  res.json({ ok: true }); // Reply that the server is up
}); // End of route

// Unknown pages
app.get('*', (req, res) => { // Any other address
  res.status(404).sendFile( // returns status 404
    path.join(__dirname, 'public', 'login.html') // showing the login page
  ); // End of send
}); // End of route

// ══════════════════════════════════════════════════════════════
// KEEP-ALIVE (RENDER FREE TIER)
// ══════════════════════════════════════════════════════════════

const YOUR_URL = process.env.SELF_URL || // This server's public address
  (process.env.RENDER ? 'https://prephq.onrender.com' : ''); // Fallback when running on Render

function keepAlive() { // Ping this server so it stays awake
  const randomMinutes = Math.floor(Math.random() * 5) + 10; // Random wait of 10 to 14 minutes

  setTimeout(() => { // After the wait
    fetch(`${YOUR_URL.replace(/\/$/, '')}/healthz`) // request the health check
      .catch(() => {}) // ignore errors
      .finally(keepAlive); // then schedule the next ping
  }, randomMinutes * 60 * 1000); // Convert minutes to milliseconds
} // End of keepAlive

if (YOUR_URL) keepAlive(); // Start only if the address is known

// ══════════════════════════════════════════════════════════════
// GLOBAL ERROR HANDLER
// ══════════════════════════════════════════════════════════════

app.use((err, req, res, next) => { // Last-resort error handler
  if (res.headersSent) return next(err); // If a reply already started, let Express finish it

  if (err.type === 'entity.parse.failed') { // Badly formed JSON
    return res.status(400).json({ // gets a 400
      error: 'Malformed JSON body' // with this message
    }); // End of response
  } // End of if

  if (err.type === 'entity.too.large') { // Body over the size limit
    return res.status(413).json({ // gets a 413
      error: 'Request body too large' // with this message
    }); // End of response
  } // End of if

  console.error('[error]', err); // Log other errors

  monitor.recordError(err, req, res); // Record them in monitoring

  res.status(500).json({ // Reply 500
    error: 'Server error' // without internal details
  }); // End of response
}); // End of handler

// ══════════════════════════════════════════════════════════════
// SOCKET.IO
// ══════════════════════════════════════════════════════════════

const httpServer = http.createServer(app); // Wrap the app in an HTTP server

const io = new SocketIOServer(httpServer, { // Attach Socket.IO
  cors: { // Cross-origin settings
    origin: '*', // Any origin
    methods: ['GET', 'POST'] // Allowed methods
  } // End of CORS
}); // End of options

initStudyRoomSockets(io); // Register study room events

// ══════════════════════════════════════════════════════════════
// START SERVER
// ══════════════════════════════════════════════════════════════

httpServer.listen(PORT, () => { // Start listening
  log.banner(); // Print the banner

  log.section('Server Status'); // Section heading

  log.success('Wreddi server started successfully'); // Report success
  log.info('Version', require('./package.json').version); // Show the version
  log.info('Port', PORT); // Show the port
  log.info('Environment', process.env.NODE_ENV || 'development'); // Show the environment
  log.info('Local URL', `http://localhost:${PORT}`); // Show the local address

  log.divider(); // Divider line

  log.seoSection('AI Visibility & Search'); // SEO section heading

  log.success('Robots.txt endpoint registered'); // Report robots.txt
  log.success('Search engine crawling: ENABLED'); // Report crawling setting
  log.success('AI content input: ENABLED'); // Report AI input setting
  log.warning('AI model training: DISALLOWED BY SIGNAL'); // Report AI training setting
  log.info('Robots endpoint', '/robots.txt'); // Show the robots path
  log.info('Sitemap', 'https://wreddi.com.ng/sitemap.xml'); // Show the sitemap address

  log.divider(); // Divider line

  log.footer(); // Footer
}); // End of startup
