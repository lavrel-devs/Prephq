const crypto = require('crypto'); // Node's cryptography module
const { verifyAccessToken } = require('../utils/jwt'); // Function that checks access tokens
const Session = require('../models/Session'); // Login session model
const Student = require('../models/Student'); // Student model
const Admin = require('../models/Admin'); // Admin model
const emailGate = require('../utils/emailGate'); // Email verification rules

function getBearerToken(req) { // Read the token from the Authorization header
  const header = req.headers.authorization || ''; // Use an empty string if the header is missing
  const [scheme, token] = header.split(' '); // Split "Bearer <token>" into its two parts
  if (scheme !== 'Bearer' || !token) return null; // Reject anything that is not a Bearer token
  return token; // Return the token
} // End of getBearerToken

// Constant-time string comparison (for the legacy ADMIN_KEY header).
function safeEqual(a, b) { // Compare two strings without leaking timing information
  const ba = Buffer.from(String(a)); // Convert the first value to bytes
  const bb = Buffer.from(String(b)); // Convert the second value to bytes
  if (ba.length !== bb.length) return false; // Different lengths can never match
  return crypto.timingSafeEqual(ba, bb); // Compare the bytes in constant time
} // End of safeEqual

// Fire-and-forget activity touch — never blocks or fails the request.
// v1.2: previously lastActiveAt was only updated during explicit
// /api/auth/refresh calls. Updating it on authenticated requests gives
// an accurate "last seen" signal (used by the admin activity log and
// the retention analytics). Throttled to once a minute per session so a
// chatty page doesn't turn every API call into two extra DB writes.
const TOUCH_EVERY_MS = 60 * 1000; // Record activity at most once a minute
const lastTouch = new Map(); // Last write time for each session and student
function touchActivity(sid, matric) { // Update "last active" timestamps
  const key = `${sid || ''}|${matric || ''}`; // Key made from session id and matric number
  const nowMs = Date.now(); // Current time in milliseconds
  if (nowMs - (lastTouch.get(key) || 0) < TOUCH_EVERY_MS) return; // Skip if updated less than a minute ago
  lastTouch.set(key, nowMs); // Remember this update
  if (lastTouch.size > 10000) { // When the map grows large
    for (const [k, t] of lastTouch) if (nowMs - t > TOUCH_EVERY_MS) lastTouch.delete(k); // delete the old entries
  } // End of cleanup
  const now = new Date(); // Timestamp to save
  if (sid) Session.updateOne({ _id: sid }, { lastActiveAt: now }).catch(() => {}); // Update the session, ignoring errors
  if (matric) Student.updateOne({ matric }, { lastActiveAt: now }).catch(() => {}); // Update the student, ignoring errors
} // End of touchActivity

// A valid JWT alone isn't enough: a suspended student, a deactivated
// admin, or a logged-out/revoked session must lose access without
// waiting out the rest of the 15-minute access token. Checked against
// the DB, but cached for 30s per subject+session so it costs one small
// read per user per half-minute rather than one per request.
const ALLOW_CACHE_MS = 30 * 1000; // Keep allow/deny decisions for 30 seconds
const allowCache = new Map(); // The decision cache

async function isSessionAllowed(payload) { // Check that a valid token's session and account are still usable
  const key = `${payload.role}:${payload.sub}:${payload.sid || ''}`; // Cache key: role, user and session
  const hit = allowCache.get(key); // Look for a cached decision
  if (hit && Date.now() - hit.ts < ALLOW_CACHE_MS) return hit.ok; // Use it while it is fresh

  let ok = true; // Allowed until a check says otherwise
  let access = null; // Admin permissions, if any
  let flags = {}; // Student flags, if any
  if (payload.sid) { // If the token names a session
    const s = await Session.findById(payload.sid).select('revoked').lean(); // load its revoked flag
    if (!s || s.revoked) ok = false; // Deny missing or revoked sessions
  } // End of session check
  if (ok) { // Only check the account if still allowed
    if (payload.role === 'student') { // Student account
      const st = await Student.findOne({ matric: payload.sub }).select('active mustChangePassword track email emailVerifiedAt').lean(); // Load the fields needed below
      ok = !!st && st.active !== false; // Deny missing or deactivated students
      if (ok) flags = { mustChange: st.mustChangePassword === true, track: st.track === 'secondary' ? 'secondary' : 'university', verified: emailGate.isVerified(st) }; // Save password-change, track and email-verified flags
    } else if (payload.role === 'admin') { // Admin account
      const a = await Admin.findOne({ username: payload.sub }).select('active fullAccess permissions isOwner').lean(); // Load status and permissions
      ok = !!a && a.active !== false; // Deny missing or deactivated admins
      // Missing field (admin created before roles existed) = full access.
      if (ok) access = { full: a.fullAccess !== false, permissions: a.permissions || [], owner: a.isOwner === true }; // Save the permissions for later
    } // End of admin branch
  } // End of account check

  allowCache.set(key, { ok, ts: Date.now(), access, flags }); // Cache the decision
  if (allowCache.size > 5000) { // When the cache grows large
    const cutoff = Date.now() - ALLOW_CACHE_MS; // work out the expiry cutoff
    for (const [k, v] of allowCache) if (v.ts < cutoff) allowCache.delete(k); // and delete expired entries
  } // End of cleanup
  return ok; // Return the decision
} // End of isSessionAllowed

// Drop cached decisions for a subject immediately (called when an admin
// suspends a student etc.) so the change doesn't wait for the TTL.
function forgetSubject(role, sub) { // Remove cached decisions for one user
  const prefix = `${role}:${sub}:`; // All their keys start with this prefix
  for (const k of allowCache.keys()) if (k.startsWith(prefix)) allowCache.delete(k); // Delete each matching key
} // End of forgetSubject

// A student holding an admin-issued temporary password may only reach these until they choose a new one.
const MUST_CHANGE_ALLOWED = new Set(['/api/me', '/api/auth/change-password', '/api/auth/logout']); // Routes usable while a password change is required

// Access level for an admin whose session was just approved by isSessionAllowed.
function cachedAccess(payload) { // Get an admin's cached permissions
  const hit = allowCache.get(`${payload.role}:${payload.sub}:${payload.sid || ''}`); // Look up the cache entry
  return (hit && hit.access) || { full: false, permissions: [], owner: false }; // Default to no access
} // End of cachedAccess

function tokenError(e) { // Build the error body for a bad token
  return { // Returned object
    error: 'Invalid or expired token', // Message shown to the client
    code: e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID', // Code tells expired apart from invalid
  }; // End of object
} // End of tokenError

// Protects student-facing routes. Requires a valid, unexpired access token.
async function requireStudent(req, res, next) { // Middleware: require a signed-in student
  const token = getBearerToken(req); // Read the token
  if (!token) return res.status(401).json({ error: 'Missing access token' }); // No token means 401

  let payload; // Will hold the token's contents
  try { // Try to verify
    payload = verifyAccessToken(token); // Check signature and expiry
  } catch (e) { // Verification failed
    return res.status(401).json(tokenError(e)); // Reply 401 with the reason
  } // End of catch
  if (payload.role !== 'student') return res.status(403).json({ error: 'Forbidden' }); // Only students may continue

  try { // Check the session and account
    if (!(await isSessionAllowed(payload))) { // If no longer allowed
      return res.status(401).json({ error: 'Session no longer valid', code: 'SESSION_REVOKED' }); // reply that the session was revoked
    } // End of if
  } catch (e) { // The check itself failed
    console.error('[auth] session check failed:', e.message); // Log the reason
    return res.status(503).json({ error: 'Service temporarily unavailable' }); // Reply 503 rather than letting the request in
  } // End of catch

  const hit = allowCache.get(`${payload.role}:${payload.sub}:${payload.sid || ''}`); // Read the cached flags
  if (hit && hit.flags && hit.flags.mustChange && !MUST_CHANGE_ALLOWED.has(req.originalUrl.split('?')[0])) { // Temporary password: only allow the listed routes
    return res.status(403).json({ error: 'Please choose a new password to continue', code: 'PASSWORD_CHANGE_REQUIRED' }); // Ask for a new password
  } // End of password check

  if (hit && hit.flags && !hit.flags.verified && emailGate.enforced() && !emailGate.allows(req.method, req.originalUrl)) { // Unverified email past the deadline on a restricted route
    return res.status(403).json({ error: 'Add and verify your email to continue', code: 'EMAIL_REQUIRED' }); // Ask for email verification
  } // End of email check

  req.student = payload; // { sub: matric, role, sid } // Attach the student to the request
  touchActivity(payload.sid, payload.sub); // Record activity
  next(); // Continue to the route
} // End of requireStudent

// v1.12: a student account belongs to ONE app. A university account can't use the Secondary (JAMB / WAEC / NECO) app and a
// Secondary account can't use the university one, even with a valid token. The track comes from the same 30s cache as the
// session check, so this costs no extra database read.
function requireTrack(track) { // Build middleware limited to one track
  return function (req, res, next) { // The middleware itself
    const p = req.student; // Student set by requireStudent
    const hit = p && allowCache.get(`${p.role}:${p.sub}:${p.sid || ''}`); // Cached flags for that student
    const mine = (hit && hit.flags && hit.flags.track) || 'university'; // Default track is university
    if (mine === track) return next(); // Right track, so continue
    return res.status(403).json({ // Otherwise refuse
      error: track === 'secondary' // Pick the message for the track required
        ? 'This is a university account. The Secondary / JAMB app needs its own account.' // Message for university accounts
        : 'This is a Secondary / JAMB account. It can only use the Secondary app.', // Message for secondary accounts
      code: 'WRONG_TRACK', track: mine, // Include an error code and the account's track
    }); // End of response body
  }; // End of middleware
} // End of requireTrack

// v1.13.1: the resolved track ('secondary' | 'university') of a verified student token, from the same 30s cache.
async function studentTrack(payload) { // Find the track of a verified student token
  if (!(await isSessionAllowed(payload))) return null; // No track if the session is not allowed
  const hit = allowCache.get(`${payload.role}:${payload.sub}:${payload.sid || ''}`); // Read the cached flags
  return (hit && hit.flags && hit.flags.track) || 'university'; // Default to university
} // End of studentTrack

// For non-HTTP entry points (study room sockets): true once the deadline has passed and this student is unverified.
async function emailBlocked(payload) { // Should email rules block this student? (used by sockets)
  if (payload.role !== 'student' || !emailGate.enforced() || !(await isSessionAllowed(payload))) return false; // Not for non-students, unenforced rules or invalid sessions
  const hit = allowCache.get(`${payload.role}:${payload.sub}:${payload.sid || ''}`); // Read the cached flags
  return !!(hit && hit.flags && !hit.flags.verified); // Blocked if the email is unverified
} // End of emailBlocked

// v1.13.1: global fence for Secondary accounts. Mounted once in front of every student API. A request with no / invalid /
// non-student token passes straight through (the route's own auth answers it); a Secondary student's request only
// continues if utils/secondaryFence.js lists it.
const { secondaryAllows } = require('../utils/secondaryFence'); // List of what secondary accounts may use
const { verifyAccessToken: _verify } = require('../utils/jwt'); // Token checker under a second name
async function secondaryFence(req, res, next) { // Middleware that limits secondary accounts
  try { // Catch unexpected errors
    const token = getBearerToken(req); // Read the token
    if (!token) return next(); // No token: the route's own auth handles it
    let payload; try { payload = _verify(token); } catch (e) { return next(); } // Invalid token: also leave it to the route
    if (!payload || payload.role !== 'student') return next(); // Ignore non-students
    const track = await studentTrack(payload); // Find the account's track
    if (track !== 'secondary' || secondaryAllows(req.method, req.path)) return next(); // Allow university students and permitted secondary requests
    return res.status(403).json({ error: 'This feature is for university accounts. Secondary / JAMB accounts use the Secondary app.', code: 'WRONG_TRACK', track }); // Refuse everything else
  } catch (e) { return next(); } // On error, let the request continue to the route
} // End of secondaryFence

// Protects admin routes. Accepts EITHER:
//   a) Authorization: Bearer <admin JWT>   (used by admin.html going forward)
//   b) x-admin-key: <ADMIN_KEY from .env>  (legacy, kept alive for
//      external scripts)
// v1.9.1: wrong ADMIN_KEY guesses are counted per IP; 10 misses in 15 minutes locks that IP out of the key (not of the JWT login).
const { makeFailGuard } = require('../utils/failGuard'); // Tool that counts failed attempts
const adminKeyGuard = makeFailGuard({ max: 10, windowMs: 15 * 60 * 1000 }); // Lock after 10 wrong keys in 15 minutes

async function requireAdmin(req, res, next) { // Middleware: require an admin
  const legacyKey = req.headers['x-admin-key'] || req.body?.adminKey; // Legacy key from header or body
  if (legacyKey) { // If a legacy key was sent
    if (adminKeyGuard.blocked(req.ip)) return res.status(429).json({ error: 'Too many wrong keys. Try again in a few minutes.' }); // Refuse locked-out IP addresses
    if (process.env.ADMIN_KEY && typeof legacyKey === 'string' && safeEqual(legacyKey, process.env.ADMIN_KEY)) { // Check it against ADMIN_KEY safely
      adminKeyGuard.clear(req.ip); // Correct: reset the failure count
      req.admin = { username: 'legacy-key', sub: 'legacy-key', role: 'admin', access: { full: true, permissions: [], owner: true } }; // the ADMIN_KEY is the owner's secret // Treat the caller as the owner
      return next(); // Continue
    } // End of match
    adminKeyGuard.fail(req.ip); // Wrong key: count the failure
  } // End of legacy key handling

  const token = getBearerToken(req); // Read the Bearer token
  if (!token) return res.status(401).json({ error: 'Missing admin credentials' }); // No token means 401

  let payload; // Will hold the token's contents
  try { // Try to verify
    payload = verifyAccessToken(token); // Check signature and expiry
  } catch (e) { // Verification failed
    return res.status(401).json(tokenError(e)); // Reply 401 with the reason
  } // End of catch
  if (payload.role !== 'admin') return res.status(403).json({ error: 'Forbidden' }); // Only admins may continue

  try { // Check the session and account
    if (!(await isSessionAllowed(payload))) { // If no longer allowed
      return res.status(401).json({ error: 'Session no longer valid', code: 'SESSION_REVOKED' }); // reply that the session was revoked
    } // End of if
  } catch (e) { // The check itself failed
    console.error('[auth] session check failed:', e.message); // Log the reason
    return res.status(503).json({ error: 'Service temporarily unavailable' }); // Reply 503 rather than letting the request in
  } // End of catch

  req.admin = { ...payload, access: cachedAccess(payload) }; // { sub: username, role, sid, access } // Attach the admin and permissions to the request
  touchActivity(payload.sid, null); // Record session activity
  next(); // Continue
} // End of requireAdmin

// Permission gate for the whole /api/admin tree (mounted once in server.js,
// after requireAdmin). See utils/adminAccess.js for the path → area table.
function adminGate(req, res, next) { // Middleware: check the admin's permission for this path
  const { checkAccess } = require('../utils/adminAccess'); // Load the permission table
  if (checkAccess(req.admin.access, req.method, req.path)) return next(); // Permitted, so continue
  return res.status(403).json({ error: "You don't have permission to do that", code: 'FORBIDDEN_AREA' }); // Otherwise reply 403
} // End of adminGate

module.exports = { adminGate, requireStudent, requireTrack, secondaryFence, studentTrack, requireAdmin, getBearerToken, isSessionAllowed, forgetSubject, safeEqual, emailBlocked }; // Export the functions
