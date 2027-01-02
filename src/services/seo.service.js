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
// Content-Signal is a transparency / machine-readable declaration, not an
// enforceable crawler directive. It tells search and AI systems how the
// site owner intends the public content to be used.
const ROBOTS_TXT = [
  'User-agent: *',
  'Content-Signal: search=yes, ai-input=yes, ai-train=no',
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

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

// ── JSON-LD structured data ───────────────────────────────────
// Stable entity IDs so related entities connect through @id across pages.
// Nothing is invented: no ratings, reviews, prices, awards, or certifications.

const ORG_ID = SITE_URL + '#organization';
const WEBSITE_ID = SITE_URL + '#website';

const ORGANIZATION = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': ORG_ID,
  name: 'Wreddi',
  url: SITE_URL,
  logo: SITE_URL + '/icons/logo-mark.png?v=2',
  description: 'A Nigerian study platform for secondary-school and university students.',
  email: 'goodnewsd55@gmail.com',
  telephone: '+2349010902971',
  foundingDate: '2026',
  sameAs: [
    'https://whatsapp.com/channel/0029VbD83jE60eBWYdgDeA36',
    'https://www.tiktok.com/@wreddi.ng',
  ],
};

function jsonLdOrganization() {
  return JSON.stringify(ORGANIZATION);
}

function jsonLdWebPage(path) {
  const page = metaFor(path) || { title: 'Wreddi', desc: 'A Nigerian study platform for secondary-school and university students.' };
  const webPage = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': SITE_URL + path,
    url: SITE_URL + path,
    name: page.title,
    description: page.desc,
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    publisher: { '@id': ORG_ID },
  };
  return JSON.stringify(webPage);
}

function jsonLdWebSite() {
  const website = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: 'Wreddi',
    url: SITE_URL,
    inLanguage: 'en',
    publisher: { '@id': ORG_ID },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: SITE_URL + '/faq' },
      query: 'search',
    },
  };
  return JSON.stringify(website);
}

function jsonLdBreadcrumbList(path, labels) {
  const parts = path === '/' ? [] : path.split('/').filter(Boolean);
  const items = [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL + '/' }];
  let url = '';
  for (let i = 0; i < parts.length; i++) {
    url += '/' + parts[i];
    items.push({ '@type': 'ListItem', position: i + 2, name: (labels && labels[i]) || parts[i].charAt(0).toUpperCase() + parts[i].slice(1), item: SITE_URL + url });
  }
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    '@id': SITE_URL + path + '#breadcrumb',
    itemListElement: items,
  };
  return JSON.stringify(breadcrumb);
}

function jsonLdFAQPage(path, entries) {
  const mainEntity = (entries || []).map(([q, a], i) => ({
    '@type': 'Question',
    '@id': SITE_URL + path + '#question' + (i + 1),
    name: esc(q),
    acceptedAnswer: {
      '@type': 'Answer',
      text: esc(a.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()),
    },
  }));
  const faqPage = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': SITE_URL + path,
    url: SITE_URL + path,
    name: 'Frequently asked questions',
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    publisher: { '@id': ORG_ID },
    mainEntity,
  };
  return JSON.stringify(faqPage);
}

// ── Open Graph + Twitter metadata ─────────────────────────────

const OG_IMAGE = SITE_URL + '/icons/icon-512.png?v=2';

function openGraphTags(path) {
  const page = metaFor(path) || { title: 'Wreddi', desc: 'A Nigerian study platform for secondary-school and university students.' };
  const ogUrl = SITE_URL + (path === '/' ? '/' : path);
  const tags = [
    `<meta property="og:title" content="${escapeXml(page.title)}">`,
    `<meta property="og:description" content="${escapeXml(page.desc)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${escapeXml(ogUrl)}">`,
    `<meta property="og:image" content="${escapeXml(OG_IMAGE)}">`,
    `<meta property="og:image:width" content="512">`,
    `<meta property="og:image:height" content="512">`,
    `<meta property="og:image:alt" content="Wreddi logo">`,
    `<meta property="og:site_name" content="Wreddi">`,
    `<meta property="og:locale" content="en_NG">`,
  ];
  return tags.join('\n');
}

function twitterTags(path) {
  const page = metaFor(path) || { title: 'Wreddi', desc: 'A Nigerian study platform for secondary-school and university students.' };
  const ogUrl = SITE_URL + (path === '/' ? '/' : path);
  const tags = [
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeXml(page.title)}">`,
    `<meta name="twitter:description" content="${escapeXml(page.desc)}">`,
    `<meta name="twitter:image" content="${escapeXml(OG_IMAGE)}">`,
  ];
  return tags.join('\n');
}

// ── Markdown content negotiation ──────────────────────────────
// Returns a meaningful Markdown representation of an eligible public page.
// Only indexable, public marketing pages are supported — never dashboard/account/admin content.

const MARKDOWN_PAGES = new Set(['/', '/jamb', '/waec', '/neco', '/pricing', '/faq', '/about', '/contact', '/terms', '/privacy', '/cookies', '/acceptable-use', '/payments-refunds', '/ai-disclaimer', '/legal']);

function markdownFor(path) {
  if (!MARKDOWN_PAGES.has(path)) return undefined;
  const page = metaFor(path) || { title: 'Wreddi', desc: 'A Nigerian study platform for secondary-school and university students.' };
  const url = SITE_URL + (path === '/' ? '/' : path);
  const lines = [];
  lines.push(`# ${page.title}`);
  lines.push('');
  lines.push(`> ${page.desc}`);
  lines.push('');
  lines.push(`**URL:** ${url}`);
  lines.push(`**Publisher:** [Wreddi](${url})`);
  lines.push(`**Language:** English (en-NG)`);
  lines.push('');
  lines.push('## About Wreddi');
  lines.push('');
  lines.push('Wreddi is a Nigerian study platform for secondary-school and university students preparing for JAMB, WAEC, NECO, school exams and university courses. Practise questions, take timed tests, and track your progress.');
  lines.push('');
  lines.push('## Contact');
  lines.push('');
  lines.push('- Email: [goodnewsd55@gmail.com](mailto:goodnewsd55@gmail.com)');
  lines.push('- Phone/WhatsApp: [+234 901 090 2971](tel:+2349010902971)');
  lines.push('- WhatsApp Channel: https://whatsapp.com/channel/0029VbD83jE60eBWYdgDeA36');
  lines.push('');
  lines.push('## Public pages');
  lines.push('');
  lines.push('- [Home](https://wreddi.com.ng/)');
  lines.push('- [JAMB practice](https://wreddi.com.ng/jamb)');
  lines.push('- [WAEC practice](https://wreddi.com.ng/waec)');
  lines.push('- [NECO practice](https://wreddi.com.ng/neco)');
  lines.push('- [Pricing](https://wreddi.com.ng/pricing)');
  lines.push('- [FAQ](https://wreddi.com.ng/faq)');
  lines.push('- [About](https://wreddi.com.ng/about)');
  lines.push('- [Contact](https://wreddi.com.ng/contact)');
  lines.push('- [Terms & Conditions](https://wreddi.com.ng/terms)');
  lines.push('- [Privacy Policy](https://wreddi.com.ng/privacy)');
  lines.push('');
  lines.push('## How public content is accessed');
  lines.push('');
  lines.push('All public pages are accessible without an account. No authentication is required to read practice information, pricing, FAQs or policy pages. Student-specific features (dashboard, study rooms, leaderboard, written exams) require a free account and are not indexed by search engines.');
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  SITE_URL, PUBLIC_PAGES, PRIVATE_PATHS, ROBOTS_TXT, COURSE_PATH,
  metaFor, canonicalFor, escapeXml, isoDate, pageLastmod, staticEntries, courseEntries, buildSitemapXml, privateNoindex,
  jsonLdOrganization, jsonLdWebSite, jsonLdWebPage, jsonLdBreadcrumbList, jsonLdFAQPage, openGraphTags, twitterTags, markdownFor,
};
