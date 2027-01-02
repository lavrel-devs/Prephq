'use strict'; // Use JavaScript strict mode
// v1.14 — enforces the admin's live controls (maintenance mode and the feature kill switches) in front of every student API.
// Admin routes, admin sign-in, the public status endpoint and /api/version are never blocked, so an admin can always get in and
// switch things back on. decide() is pure so it can be unit-tested.
const cfgSvc = require('../services/platformConfig.service'); // Service that reads the admin's platform settings

const ALWAYS = [/^\/admin(\/|$)/, /^\/auth\/admin(\/|$)/, /^\/auth\/(refresh|logout)\/?$/, /^\/platform\/status\/?$/, /^\/version\/?$/]; // Paths that are never blocked: admin, admin sign-in, refresh, logout, status, version

const off = (error, code = 'FEATURE_OFF', status = 503) => ({ status, code, error }); // Build a "blocked" response (defaults: FEATURE_OFF, 503)

function decide(cfg, method, path, body) { // Decide whether a request is blocked; returns null to allow it
  const p = String(path || '').replace(/\/+$/, '') || '/'; const m = String(method || 'GET').toUpperCase(); // Strip trailing slashes from the path and upper-case the method
  if (ALWAYS.some(re => re.test(p))) return null; // Always allow the exempt paths
  if (cfg.maintenance.enabled) { // Is maintenance mode on?
    return { status: 503, code: 'MAINTENANCE', error: cfg.maintenance.message || 'Wreddi is being updated. Please check back shortly.', eta: cfg.maintenance.eta || '' }; // Block with the maintenance message and expected return time
  } // End of maintenance check
  const sw = cfg.switches, sec = cfg.secondary; // Shorthand for the feature switches and secondary settings
  if (m === 'POST' && (p === '/auth/register' || p === '/auth/signup-code')) { // Is this a registration or sign-up code request?
    if (sw.signups === false) return off('New sign-ups are paused right now. Please try again later.', 'SIGNUPS_CLOSED', 403); // Refuse if all sign-ups are switched off
    if (body && body.track === 'secondary' && (!sec.enabled || !sec.signupsOpen)) return off('Secondary / JAMB sign-ups are closed right now. Please try again later.', 'SIGNUPS_CLOSED', 403); // Refuse secondary-track sign-ups if that track or its sign-ups are closed
  } // End of sign-up checks
  if (m === 'POST' && p === '/auth/login' && sw.logins === false) return off('Sign-in is paused for a moment. Please try again shortly.', 'LOGINS_OFF'); // Refuse logins when sign-in is paused
  if (/^\/secondary(\/|$)/.test(p) && !sec.enabled) return off('Wreddi Secondary is paused for now. Please check back soon.'); // Refuse secondary routes when that section is disabled
  if (sw.aiChat === false && m === 'POST' && (p === '/chat/message' || /^\/brainiac(\/|$)/.test(p))) return off('The AI assistant is switched off for now.'); // Refuse chat and Brainiac messages when AI chat is off
  if (sw.aiQuiz === false && m === 'POST' && (p === '/quiz/generate' || p === '/flashcards/generate' || p === '/study-guide/generate' || p === '/my-notes/generate' || p === '/written/start')) return off('AI-made quizzes and notes are switched off for now.'); // Refuse AI generation requests when AI quizzes are off
  if (sw.contests === false && /^\/contests(\/|$)/.test(p) && m !== 'GET') return off('Contests are paused for now.'); // When contests are off, allow reading but not changes
  if (sw.studyRooms === false && /^\/study-rooms(\/|$)/.test(p) && m !== 'GET') return off('Study rooms are paused for now.'); // When study rooms are off, allow reading but not changes
  return null; // Nothing matched, so allow the request
} // End of decide

async function platformGate(req, res, next) { // Express middleware that applies decide() to each request
  try { // Catch errors from loading settings
    const cfg = await cfgSvc.get(); // Get the current platform settings
    const hit = decide(cfg, req.method, req.path, req.body); // Check this request against them
    if (!hit) return next(); // Not blocked, so continue
    return res.status(hit.status).json({ error: hit.error, code: hit.code, ...(hit.eta ? { eta: hit.eta } : {}) }); // Blocked: reply with status, message, code and any ETA
  } catch (e) { return next(); } // If the check itself fails, let the request through
} // End of platformGate

module.exports = { platformGate, decide }; // Export the middleware and the pure function used by tests
