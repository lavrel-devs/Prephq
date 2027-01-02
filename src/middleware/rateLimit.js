const rateLimit = require('express-rate-limit'); // Load the rate limiting middleware

// Real-time username availability checks — generous since the frontend
// calls this on every debounce, but still capped to prevent enumeration
// scraping / abuse.
const usernameCheckLimiter = rateLimit({ // Create the limiter for username availability checks
  windowMs: 60 * 1000, // Counting window of 60 seconds (in milliseconds)
  max: 30, // Allow at most 30 requests per window from each client
  standardHeaders: true, // Send the standard RateLimit headers
  legacyHeaders: false, // Leave out the old X-RateLimit headers
  message: { error: 'Too many checks. Slow down a moment.' }, // JSON body returned when the limit is exceeded
}); // End of limiter settings

// Username set/change — infrequent by nature (30-day cooldown already
// enforces this), so a tight limit just guards against retry storms.
const usernameChangeLimiter = rateLimit({ // Create the limiter for username changes
  windowMs: 60 * 1000, // Counting window of 60 seconds (in milliseconds)
  max: 5, // Allow at most 5 requests per window from each client
  standardHeaders: true, // Send the standard RateLimit headers
  legacyHeaders: false, // Leave out the old X-RateLimit headers
  message: { error: 'Too many attempts. Try again shortly.' }, // JSON body returned when the limit is exceeded
}); // End of limiter settings

// Contest join — prevents hammering the join endpoint.
const contestJoinLimiter = rateLimit({ // Create the limiter for contest joins
  windowMs: 60 * 1000, // Counting window of 60 seconds (in milliseconds)
  max: 10, // Allow at most 10 requests per window from each client
  standardHeaders: true, // Send the standard RateLimit headers
  legacyHeaders: false, // Leave out the old X-RateLimit headers
  message: { error: 'Too many attempts. Slow down a moment.' }, // JSON body returned when the limit is exceeded
}); // End of limiter settings

module.exports = { // Export the limiters so routes can use them
  usernameCheckLimiter, // Username check limiter
  usernameChangeLimiter, // Username change limiter
  contestJoinLimiter, // Contest join limiter
}; // End of exports
