'use strict'; // Use JavaScript strict mode
// Command centre: refuses requests from blocked IP addresses (set in Command centre → Access).
// Admin pages and the admin sign-in are never blocked, so an admin can always get in and lift a block.
// The block list is cached for 30 seconds and refreshed immediately when an admin changes it. If the database is unreachable it lets traffic through.
const Block = require('../models/Block'); // Database model for blocked entries

let cache = null, loadedAt = 0, loading = null; // Cached set of blocked IPs, when it was loaded, and any load in progress
const TTL = 30000; // Cache lifetime: 30 seconds

function normIp(ip) { // Put an IP address into one consistent format
  let s = String(ip || '').trim().toLowerCase(); // Convert to a trimmed, lower-case string
  if (s.startsWith('::ffff:') && s.includes('.')) s = s.slice(7);   // IPv4 written as IPv6 // Remove the IPv6 prefix from an IPv4 address
  return s; // Return the cleaned address
} // End of normIp
function invalidate() { cache = null; loadedAt = 0; } // Clear the cache so the next request reloads it

async function load() { // Return the blocked IP set, reloading it if stale
  if (cache && Date.now() - loadedAt < TTL) return cache; // Use the cache while it is still fresh
  if (!loading) { // Only start a query if one is not already running
    loading = Block.find({ kind: 'ip', $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] }).select('value').lean() // Find IP blocks that are permanent or not yet expired
      .then(rows => { cache = new Set(rows.map(r => normIp(r.value))); loadedAt = Date.now(); return cache; }) // Store the normalised addresses and the load time
      .catch(() => cache || new Set()) // On database error keep the old list, or use an empty one
      .finally(() => { loading = null; }); // Mark the load as finished
  } // End of query setup
  return loading; // Return the pending result
} // End of load

const ADMIN_PATH = /^\/(api\/admin(\/|$)|api\/auth\/admin(\/|$)|admin(\.html)?(\/|$))/i; // Matches admin pages and admin API paths
const ASSET = /\.(js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|json)$/i; // Matches static file extensions

async function blockGate(req, res, next) { // Express middleware that rejects blocked IPs
  try { // Catch unexpected errors
    if (ADMIN_PATH.test(req.path) || ASSET.test(req.path)) return next(); // Skip the check for admin paths and static files
    const set = await load(); // Get the block list
    if (!set.size || !set.has(normIp(req.ip))) return next(); // Continue if nothing is blocked or this IP is not listed
    if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'Access from this address has been blocked.', code: 'IP_BLOCKED' }); // API requests get a JSON 403
    res.status(403).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Access blocked</title><body style="font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#f4f6fa;color:#1e293b;margin:0;padding:24px;text-align:center"><div><h1 style="color:#3E5C8A">Access blocked</h1><p>Access from this address has been blocked. If you think this is a mistake, contact support.</p></div>'); // Page requests get a simple "Access blocked" HTML page
  } catch (e) { next(); } // If anything fails, let the request through
} // End of blockGate

module.exports = blockGate; // Export the middleware
module.exports.invalidate = invalidate; // Also expose the cache reset
module.exports.normIp = normIp; // Also expose the IP cleaner
