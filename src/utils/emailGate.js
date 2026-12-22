'use strict';
// "Add your email" rules (pure, no DB). Skippable until 14 days after EMAIL_GATE_LAUNCH_DATE (YYYY-MM-DD, Nigerian
// time), then required. With the date unset or invalid it is never required.
const GRACE_DAYS = 14;

function deadline(launch = process.env.EMAIL_GATE_LAUNCH_DATE) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(launch || '').trim())) return null;
  const t = Date.parse(`${launch.trim()}T00:00:00+01:00`);
  return Number.isNaN(t) ? null : new Date(t + GRACE_DAYS * 86400000);
}
const enforced = (now = Date.now()) => { const d = deadline(); return !!d && now >= d.getTime(); };
const isVerified = (s) => !!(s && s.email && s.emailVerifiedAt);

// What an unverified student can still call after the deadline: the screen itself, account basics, and FINISHING a quiz,
// exam or contest already under way (starting a new one stays blocked).
const ALLOWED = [
  ['GET', /^\/api\/me$/],
  ['GET|POST', /^\/api\/email-gate(\/(code|verify))?$/],
  ['POST', /^\/api\/auth\/(logout|change-password)$/],
  ['POST', /^\/api\/scores\/[^/]+$/],
  ['PATCH', /^\/api\/quiz\/history\/[^/]+\/submit$/],
  ['POST', /^\/api\/quiz\/explain$/],
  ['POST', /^\/api\/quiz\/challenge\/[^/]+\/result$/],
  ['POST', /^\/api\/contests\/[^/]+\/(submit-quiz|score)$/],
  ['GET', /^\/api\/written\/[^/]+$/],          // includes /written/active
  ['POST', /^\/api\/written\/[^/]+\/submit$/],
];
function allows(method, url) {
  const p = String(url || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  return ALLOWED.some(([m, re]) => m.split('|').includes(method) && re.test(p));
}

module.exports = { GRACE_DAYS, deadline, enforced, isVerified, allows };
