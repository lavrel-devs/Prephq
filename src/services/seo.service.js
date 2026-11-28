'use strict';
// SEO infrastructure — single source of truth for what is public and how it is described.
// Pure helpers (no DB, no network) so they can be unit-tested; routes/seo.public.js wires them to Express.
//
//   PUBLIC_PAGES   every indexable page: path, <title>, meta description. Drives the <head> of the server-rendered
//                  pages (services/seoPages.service.js), the sitemap, and a test that keeps public/landing.html in sync.
//   ROBOTS_TXT     served at /robots.txt
//   buildSitemapXml / staticEntries / courseEntries   served at /sitemap.xml
//   privateNoindex middleware: X-Robots-Tag noindex on the signed-in / account routes

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// Optional override for staging; production is the default.
const SITE_URL = String(process.env.PUBLIC_SITE_URL || 'https://wreddi.com.ng').replace(/\/+$/, '');

const PAGES_SRC = 'src/services/seoPages.service.js';
const META_SRC = 'src/services/seo.service.js';

const PUBLIC_PAGES = [
  {
    path: '/',
    title: 'Wreddi | Free JAMB, WAEC & University CBT Practice App in Nigeria',
    desc: 'Free CBT practice for JAMB, WAEC, NECO and university courses. Real past questions, timed mocks, instant scoring.',
    sources: ['public/landing.html'],
  },
  {
    path: '/jamb',
    title: 'JAMB CBT Practice App | Free JAMB Past Questions — Wreddi',
    desc: 'Practice JAMB CBT exams free on Wreddi. Real past questions, timed mocks, and instant scoring for Nigerian students.',
    sources: [PAGES_SRC, META_SRC],
  },
  {
    path: '/waec',
    title: 'WAEC Past Questions & Practice — Wreddi',
    desc: 'Free WAEC past questions and timed practice tests for Nigerian students.',
    sources: [PAGES_SRC, META_SRC],
  },
  {
    path: '/neco',
    title: 'NECO Exam Prep & Past Questions — Wreddi',
    desc: 'Prepare for NECO with free past questions and CBT practice on Wreddi.',
    sources: [PAGES_SRC, META_SRC],
  },
  {
    path: '/pricing',
    title: 'Wreddi Pricing — Free Plan & Premium in Naira',
    desc: 'Start free with daily practice questions on Wreddi. See Premium prices in naira and how to upgrade, with no card needed.',
    sources: [PAGES_SRC, META_SRC],
  },
  {
    path: '/faq',
    title: 'Wreddi FAQ — JAMB, WAEC, NECO & University Practice Help',
    desc: 'Answers to common questions about Wreddi: signing up, free practice, written exams, voice quiz, upgrading and password help.',
    sources: [PAGES_SRC, META_SRC],
  },
];

const metaFor = p => PUBLIC_PAGES.find(x => x.path === p) || null;
const canonicalFor = p => SITE_URL + (p === '/' ? '/' : p);

// ── robots.txt ────────────────────────────────────────────────
const ROBOTS_TXT = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /dashboard',
  'Disallow: /profile',
  'Disallow: /api/',
  'Disallow: /login',
  '',
  `Sitemap: ${SITE_URL}/sitemap.xml`,
  '',
].join('\n');

// ── sitemap ───────────────────────────────────────────────────
// Course pages do not exist yet: the Course model has no `isPublic` / `slug` fields and there is no public course page
// route. The sitemap route still asks for { isPublic: true } courses so that the day those pages are built (and courses
// are flagged public), they appear here without another code change. Until then it contributes nothing.
const COURSE_PATH = '/courses/';

const escapeXml = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const isoDate = d => { const t = new Date(d); return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10); };

const BOOT = new Date();
// A page's lastmod is the newest modification time of the files that produce it (falls back to server start).
function pageLastmod(page, statFn = fs.statSync) {
  let newest = 0;
  for (const rel of page.sources || []) {
    try { newest = Math.max(newest, statFn(path.join(ROOT, rel)).mtimeMs); } catch (e) { /* file missing: ignore */ }
  }
  return isoDate(newest || BOOT);
}

const staticEntries = (statFn) => PUBLIC_PAGES.map(p => ({ loc: canonicalFor(p.path), lastmod: pageLastmod(p, statFn) }));

// Turns { slug, updatedAt, createdAt, isPublic } documents into sitemap entries. Anything not explicitly public, or
// without a URL-safe slug, is dropped here as well as in the query.
function courseEntries(docs) {
  const out = [];
  for (const d of Array.isArray(docs) ? docs : []) {
    if (!d || d.isPublic !== true) continue;
    const slug = typeof d.slug === 'string' ? d.slug.trim() : '';
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(slug)) continue;
    out.push({ loc: SITE_URL + COURSE_PATH + encodeURIComponent(slug), lastmod: isoDate(d.updatedAt || d.createdAt) });
  }
  return out;
}

function buildSitemapXml(entries) {
  const urls = entries.map(e => `  <url>\n    <loc>${escapeXml(e.loc)}</loc>${e.lastmod ? `\n    <lastmod>${e.lastmod}</lastmod>` : ''}\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

// ── private routes ────────────────────────────────────────────
// The signed-in app and account pages are not for search results. (robots.txt also asks crawlers to stay out of
// /dashboard, /profile and /login; the header covers the rest and any URL that is indexed from an outside link.)
const PRIVATE_PATHS = [
  '/dashboard', '/profile', '/login',
  '/admin', '/change-password', '/forgot-password',
  '/contests', '/study-rooms', '/chat', '/leaderboard', '/written', '/cheatsheet', '/focus', '/mistakes', '/wrapped', '/secondary',
];
const PRIVATE_SET = new Set(PRIVATE_PATHS.flatMap(p => [p, p + '.html']));

function privateNoindex(req, res, next) {
  const p = (req.path || '/').toLowerCase().replace(/\/+$/, '') || '/';
  if (PRIVATE_SET.has(p)) res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
}

module.exports = {
  SITE_URL, PUBLIC_PAGES, PRIVATE_PATHS, ROBOTS_TXT, COURSE_PATH,
  metaFor, canonicalFor, escapeXml, isoDate, pageLastmod, staticEntries, courseEntries, buildSitemapXml, privateNoindex,
};
