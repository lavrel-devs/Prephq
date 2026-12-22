// ── Admin permissions ─────────────────────────────────────────
// Every /api/admin/* request is mapped to one permission "area". An admin
// is either FULL ACCESS (everything, including managing other admins) or
// limited to a list of areas. Each area can be granted as
//   "<area>"        → view + change
//   "<area>:view"   → read-only (GET requests only)
// Anything not listed in RULES below needs full access, so a new endpoint
// is locked down by default until it is added here.

const AREAS = [
  { key: 'analytics',     label: 'Dashboard & analytics',  desc: 'Overview stats, analytics charts' },
  { key: 'students',      label: 'Students',                desc: 'View/edit accounts, suspend, reset usernames & passwords, reports' },
  { key: 'credits',       label: 'Credits & transfers',     desc: 'Grant/deduct credits, bulk grants, transaction & transfer logs' },
  { key: 'payments',      label: 'Payments & plans',        desc: 'Payment records, upgrade students to Premium (daily/weekly/monthly/yearly/lifetime/custom days), activation codes' },
  { key: 'courses',       label: 'Courses',                 desc: 'Add/edit/remove courses' },
  { key: 'questions',     label: 'Question bank',           desc: 'Add/edit/delete questions, bulk upload' },
  { key: 'contests',      label: 'Contests',                desc: 'Create/run contests and recurring templates (can adjust contest prizes)' },
  { key: 'support',       label: 'Support requests',        desc: 'Password recovery, upgrade and question-report requests from students' },
  { key: 'announcements', label: 'Announcements',           desc: 'Broadcast notifications to students' },
  { key: 'settings',      label: 'Credit & plan settings',  desc: 'Daily refresh, referral, tier limits & pricing' },
  { key: 'cosmetics',     label: 'Shop items',              desc: 'Badges and frames in the cosmetics shop' },
  { key: 'secondary',     label: 'Secondary control centre', desc: 'Secondary / JAMB subjects, question bank, students, papers and settings' },
  { key: 'system',        label: 'System & controls',       desc: 'Live monitoring, maintenance mode, feature switches, banner, database tools and error log' },
  // v1.15 Command centre
  { key: 'bulk',          label: 'Segments & bulk actions', desc: 'Find groups of students and message them; suspend, grant Premium or credits to a whole group (those actions also need Students / Payments / Credits change access)' },
  { key: 'crm',           label: 'Student notes & tags',    desc: 'Private admin notes and tags on students' },
  { key: 'data',          label: 'Data & privacy',          desc: 'Export collections and one student\'s data (erasing a student needs full access)' },
  // v1.18 Short links
  { key: 'links',         label: 'Short links',             desc: 'Create, edit, switch off and delete short links, and see how many times each was opened' },
  // v1.19 Web pages
  { key: 'sites',         label: 'Web pages',               desc: 'Create, edit, switch off and delete web pages that show another website under our domain' },
  { key: 'email',         label: 'Email',                   desc: 'Send offers and updates to students who opted in, and see (not change) opt-in status' },
  { key: 'access',        label: 'Access control',          desc: 'Block network addresses, see and end student sessions' },
];
const AREA_KEYS = AREAS.map(a => a.key);

// [pattern on the path after /api/admin, areas that unlock it]
// 'ANY' = every admin; 'FULL' = full-access admins only; 'OWNER' = the main admin only. First match wins.
const RULES = [
  [/^\/admins\/me(\/password)?\/?$/, 'ANY'],
  [/^\/support(\/|$)/, ['support']],
  [/^\/followups(\/|$)/, ['students']],
  [/^\/course-notes(\/|$)/, ['courses']],
  [/^\/source-pages(\/|$)/, ['courses']],
  [/^\/admins(\/|$)/, 'FULL'],
  [/^\/activity(\/|$)/, 'OWNER'],

  [/^\/credits(\/|$)/, ['credits']],
  [/^\/transfers(\/|$)/, ['credits']],
  [/^\/export\/(transactions|transfers)\/?$/, ['credits']],
  [/^\/students\/[^/]+\/credits(\/|$)/, ['credits']],
  [/^\/users\/bulk-grant\/?$/, ['credits']],

  [/^\/payments(\/|$)/, ['payments']],
  [/^\/plan-codes(\/|$)/, ['payments']],
  [/^\/users\/tier-distribution\/?$/, ['payments', 'analytics']],
  [/^\/users\/[^/]+\/tier\/?$/, ['payments']],

  [/^\/(stats|dashboard|analytics)(\/|$)/, ['analytics']],

  [/^\/export\/users\/?$/, ['students']],
  [/^\/students(\/|$)/, ['students']],
  [/^\/users(\/|$)/, ['students']],

  [/^\/courses(\/|$)/, ['courses']],
  [/^\/questions(\/|$)/, ['questions']],
  [/^\/ai-review(\/|$)/, ['questions']],
  [/^\/contests-question-bank\/?$/, ['questions', 'contests']],
  [/^\/contest-templates(\/|$)/, ['contests']],
  [/^\/contests(\/|$)/, ['contests']],
  [/^\/announcements(\/|$)/, ['announcements']],
  [/^\/credit-settings(\/|$)/, ['settings']],
  [/^\/cosmetics(\/|$)/, ['cosmetics']],

  // v1.12
  [/^\/platform\/secondary\/?$/, ['analytics', 'students', 'secondary']],
  [/^\/secondary(\/|$)/, ['secondary']],   // v1.14 Secondary control centre
  [/^\/platform\/(monitor|errors|controls|maintenance|db|sessions|audit)(\/|$)/, ['system']],   // v1.14 monitoring & controls
  [/^\/platform\/(security|search)(\/|$)/, ['students']],
  [/^\/platform\/health\/?$/, ['analytics']],

  // v1.15 Command centre
  [/^\/insights(\/|$)/, ['analytics']],
  [/^\/bulk\/segment\.csv\/?$/, ['students']],            // contact list with phone numbers
  [/^\/bulk(\/|$)/, ['bulk']],
  [/^\/crm\/[^/]+\/profile\/?$/, ['students']],          // full profile shows scores, credits, payments
  [/^\/crm(\/|$)/, ['crm']],
  [/^\/data\/student\/[^/]+\/erase\/?$/, 'FULL'],          // erasing a student's personal data
  [/^\/data(\/|$)/, ['data']],
  [/^\/links(\/|$)/, ['links']],
  [/^\/sites(\/|$)/, ['sites']],                         // v1.19 Web pages                         // v1.18 Short links
  [/^\/email(\/|$)/, ['email']],
  [/^\/access\/admin-sessions(\/|$)/, 'OWNER'],           // who is signed in to the admin panel
  [/^\/access(\/|$)/, ['access']],
];

function isReadMethod(method) {
  return method === 'GET' || method === 'HEAD';
}

// Is `perm` list valid? Accepts "area" or "area:view".
function normalizePermissions(list) {
  if (!Array.isArray(list)) return null;
  const out = new Set();
  for (const p of list) {
    if (typeof p !== 'string') return null;
    const [area, level] = p.split(':');
    if (!AREA_KEYS.includes(area) || (level !== undefined && level !== 'view')) return null;
    out.add(level === 'view' ? `${area}:view` : area);
  }
  // "area" (change) already includes view, so drop a redundant "area:view".
  for (const p of [...out]) if (p.endsWith(':view') && out.has(p.slice(0, -5))) out.delete(p);
  return [...out];
}

// access = { full: boolean, permissions: string[] }
function areaAllowed(access, method, areas) {
  if (access.full) return true;
  const perms = access.permissions || [];
  return areas.some(a => perms.includes(a) || (isReadMethod(method) && perms.includes(`${a}:view`)));
}

// Decision for a request. `path` is relative to /api/admin.
function checkAccess(access, method, path) {
  const rule = RULES.find(([re]) => re.test(path));
  if (!rule) return access.full;               // unknown endpoint → full access only
  const need = rule[1];
  if (need === 'ANY') return true;
  if (need === 'FULL') return access.full;
  if (need === 'OWNER') return !!access.owner;
  return areaAllowed(access, method, need);
}

// For handlers that do part of their work only when the admin holds an
// extra permission (e.g. creating a student WITH starting credits).
function canChange(access, area) {
  return !!access && (access.full || (access.permissions || []).includes(area));
}

module.exports = { AREAS, AREA_KEYS, normalizePermissions, checkAccess, canChange };
