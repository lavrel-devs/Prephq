'use strict';
// v1.20 — Public SEO routes. Mounted in server.js BEFORE the clean routes, static files and the catch-all, so nothing can
// shadow them:   app.use(require('./src/routes/seo.public')({ Course }));
//   GET /robots.txt     crawl rules + sitemap location
//   GET /sitemap.xml    static public pages (+ any course flagged public, see services/seo.service.js)
//   GET /jamb /waec /neco /pricing /faq     server-rendered public pages (services/seoPages.service.js)
// The Course model is the project's existing Mongoose model (same connection as everything else); nothing new connects.
const express = require('express');
const S = require('../services/seo.service');
const P = require('../services/seoPages.service');
const SEC = require('../utils/secondary');
const CFG = require('../services/platformConfig.service');   // admin settings: which exams are on, and the paper sizes

const DB_WAIT_MS = 4000;          // a slow or reconnecting database must not stall a crawler: fall back instead
const SUBJECT_TTL_MS = 10 * 60 * 1000;

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms}ms`)), ms).unref()),
]);

module.exports = function seoPublic({ Course, BlogPost, dbWaitMs = DB_WAIT_MS, getConfig = () => CFG.get() } = {}) {
  const router = express.Router();

  router.get('/robots.txt', (req, res) => {
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    res.send(S.ROBOTS_TXT);
  });

  // ── llms.txt ────────────────────────────────────────────────
  // Markdown file for LLMs and AI agents. Public info only — no internal APIs, admin routes or student data.

  router.get('/llms.txt', (req, res) => {
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.send(`# Wreddi

> Wreddi is a Nigerian study platform for secondary-school and university students preparing for JAMB, WAEC, NECO, school exams and university courses.

## What Wreddi does

Wreddi helps students practise for exams and university courses through a free, web-based study app. Students can answer practice questions, take timed mock exams, get AI-marked written answers, use voice quizzes for hands-free revision, track mistakes, and review with flashcards and notes.

## Major features

- CBT practice for JAMB UTME, WAEC WASSCE and NECO SSCE with timed mocks and instant scoring
- University course practice across GST, STA, PHY, MTH, CHM, BIO, CSC and COS departments
- Written (theory) exams marked by AI with explanations and model answers
- Voice quiz for hands-free revision
- Mistake notebook to track wrong answers and topics to revise
- Flashcards, notes and chemistry cheat sheet
- Contests, leaderboards and shared study rooms
- Focus timer and daily goals

## Intended users

- Secondary-school students preparing for JAMB, WAEC or NECO
- University students preparing for course exams and CBT tests

## Important public pages

- Home: https://wreddi.com.ng/
- JAMB practice: https://wreddi.com.ng/jamb
- WAEC practice: https://wreddi.com.ng/waec
- NECO practice: https://wreddi.com.ng/neco
- Pricing: https://wreddi.com.ng/pricing
- FAQ: https://wreddi.com.ng/faq
- About: https://wreddi.com.ng/about
- Contact: https://wreddi.com.ng/contact
- Terms: https://wreddi.com.ng/terms
- Privacy: https://wreddi.com.ng/privacy

## Contact

- Email: mailto:goodnewsd55@gmail.com
- Phone/WhatsApp: tel:+2349010902971
- WhatsApp Channel: https://whatsapp.com/channel/0029VbD83jE60eBWYdgDeA36

## Access

Public pages require no account. Student-specific features require free registration and are not exposed here.
`);
  });

  // ── llms-full.txt ───────────────────────────────────────────
  // More detailed Markdown for AI agents that want fuller context.

  router.get('/llms-full.txt', (req, res) => {
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.send(`# Wreddi — Full Platform Overview

> Wreddi is a Nigerian study platform for secondary-school and university students preparing for JAMB, WAEC, NECO, school exams and university courses.

## Overview

Wreddi is a web-based exam preparation platform built for Nigerian students. It is free to start, with a Premium plan available for unlimited practice and AI features. The platform runs in the browser — no download required — and works on phones and computers.

## Products and services

### Exam practice
Students can practise for JAMB UTME (four subjects, scored out of 400), WAEC WASSCE (objective questions, A1 to F9 grading) and NECO SSCE (timed papers, A1 to F9 grading). Practice is subject by subject, with instant scoring and explanations.

### University courses
Built-in course shells cover GST101, GST102, GST103, STA111, PHY101, PHY107, MTH101, MTH103, CHM141, BIO101, CSC101, COS101 and more. Students select the courses they are taking and practise questions for them.

### AI features
- AI-generated quizzes on any topic
- AI-marked written (theory) exams with model answers
- AI study assistant chat for step-by-step explanations

### Study tools
- Mistake notebook with categorised errors
- Flashcards and notes with spaced repetition
- Chemistry cheat sheet (periodic table, constants, formulas)
- Focus timer with screen-awake mode
- Daily goals and streaks
- Wreddi Wrapped end-of-semester recap

### Social features
- Contests and leaderboards
- Shared study rooms
- Quiz and challenge links

## Plans

Free plan: daily allowance of practice questions, AI quizzes and AI chat messages.
Premium plan: unlimited practice, more AI features, full access. Prices in naira, upgraded by message (no card needed).

## Intended users

Secondary-school students (JAMB, WAEC, NECO) and university students (course exams, CBT tests).

## Contact

- Email: mailto:goodnewsd55@gmail.com
- Phone/WhatsApp: tel:+2349010902971
- Official WhatsApp Channel: https://whatsapp.com/channel/0029VbD83jE60eBWYdgDeA36

## Public pages

https://wreddi.com.ng/ — Home
https://wreddi.com.ng/jamb — JAMB practice
https://wreddi.com.ng/waec — WAEC practice
https://wreddi.com.ng/neco — NECO practice
https://wreddi.com.ng/pricing — Pricing
https://wreddi.com.ng/faq — FAQ
https://wreddi.com.ng/about — About
https://wreddi.com.ng/contact — Contact
https://wreddi.com.ng/terms — Terms & Conditions
https://wreddi.com.ng/privacy — Privacy Policy
https://wreddi.com.ng/cookies — Cookies & Storage
https://wreddi.com.ng/acceptable-use — Acceptable Use
https://wreddi.com.ng/payments-refunds — Payments & Refunds
https://wreddi.com.ng/ai-disclaimer — AI Disclaimer
https://wreddi.com.ng/sitemap.xml — Sitemap
https://wreddi.com.ng/robots.txt — Crawl rules

## Access

All public pages are accessible without authentication. No API keys, internal endpoints or student data are exposed here. Student-specific features (dashboard, profile, study rooms, written exams, leaderboard) require a free account and are excluded from this document.
`);
  });

  // ── MCP Server Card ─────────────────────────────────────────
  // Descriptive metadata about Wreddi's public surface for AI agent discovery.
  // Wreddi does not currently run an MCP server; this card describes what is publicly available.

  router.get('/.well-known/mcp/server-card.json', (req, res) => {
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.send(JSON.stringify({
      version: '2025-06-18',
      name: 'Wreddi',
      description: 'Nigerian study platform for secondary-school and university students preparing for JAMB, WAEC, NECO and university courses.',
      url: 'https://wreddi.com.ng',
      publisher: {
        name: 'Wreddi',
        url: 'https://wreddi.com.ng',
        contact: {
          email: 'goodnewsd55@gmail.com',
        },
      },
      capabilities: {
        publicPages: true,
        sitemap: true,
        llmsTxt: true,
      },
      endpoints: {
        sitemap: 'https://wreddi.com.ng/sitemap.xml',
        llms: 'https://wreddi.com.ng/llms.txt',
        llmsFull: 'https://wreddi.com.ng/llms-full.txt',
        robots: 'https://wreddi.com.ng/robots.txt',
      },
      authentication: {
        required: false,
        note: 'Public pages require no authentication. Student features require login.',
      },
      privacy: {
        studentDataExposed: false,
        note: 'No student records, authentication tokens, or private data are advertised here.',
      },
    }, null, 2));
  });

  // Admin settings (cached, never hangs). null = unreadable, which is treated as "everything on, default sizes".
  const liveConfig = async () => { try { return await getConfig(); } catch (e) { return null; } };
  // An exam the admin has switched off (or the whole Secondary track) is not advertised.
  const examOff = (cfg, key) => !!cfg && !!cfg.secondary && (cfg.secondary.enabled === false || (cfg.secondary.exams || {})[key] === false);

  router.get('/sitemap.xml', async (req, res) => {
    const cfg = await liveConfig();
    const entries = S.staticEntries().filter(e => !['jamb', 'waec', 'neco'].some(k => examOff(cfg, k) && e.loc === S.canonicalFor('/' + k)));
    // other real public pages, then the blog and every published post
    const EXTRA = { '/try': 'try.html', '/register': 'register.html', '/about': 'about.html', '/contact': 'contact.html', '/terms': 'legal/terms.html', '/privacy': 'legal/privacy.html' };
    entries.push(...Object.entries(EXTRA).map(([x, f]) => ({ loc: S.canonicalFor(x), lastmod: S.pageLastmod({ sources: ['public/' + f] }) })));
    if (BlogPost) try {
      const posts = await withTimeout(BlogPost.find({ published: true }).select({ slug: 1, updatedAt: 1 }).lean(), dbWaitMs);
      entries.push({ loc: S.canonicalFor('/blog'), lastmod: S.isoDate(Math.max(0, ...posts.map(x => new Date(x.updatedAt).getTime())) || Date.now()) });
      entries.push(...posts.map(x => ({ loc: S.canonicalFor('/blog/' + x.slug), lastmod: S.isoDate(x.updatedAt) })));
    } catch (e) {
      console.error('[sitemap] blog query failed:', e.message);
    }
    if (Course) {
      try {
        const docs = await withTimeout(
          Course.find({ isPublic: true }).select({ slug: 1, updatedAt: 1, createdAt: 1, isPublic: 1 }).setOptions({ strictQuery: false }).lean(),
          dbWaitMs);
        entries.push(...S.courseEntries(docs));
      } catch (e) {
        console.error('[sitemap] course query failed — serving static routes only:', e.message);
      }
    }
    res.set({ 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    res.send(S.buildSitemapXml(entries));
  });

  // Subjects shown on an exam page: the live Secondary subjects (hidden ones left out), falling back to the built-in list.
  const cache = new Map();
  async function examSubjects(key) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < SUBJECT_TTL_MS) return hit.list;
    let list = null;
    if (Course) {
      try {
        const rows = await withTimeout(
          Course.find({ track: 'secondary', disabled: { $ne: true } }).select({ courseCode: 1, courseTitle: 1, exams: 1 }).lean(), dbWaitMs);
        const order = c => { const i = SEC.SUBJECTS.findIndex(s => s.code === c.courseCode); return i < 0 ? 999 : i; };
        list = rows
          .filter(c => {
            const builtin = SEC.SUBJECTS.find(s => s.code === c.courseCode);
            const exams = c.exams && c.exams.length ? c.exams : (builtin ? builtin.exams : []);
            return exams.includes(key);
          })
          .sort((a, b) => order(a) - order(b) || String(a.courseTitle).localeCompare(String(b.courseTitle)))
          .map(c => ({ code: c.courseCode, title: c.courseTitle }));
      } catch (e) {
        console.error(`[seo] subject list for ${key} failed — using the built-in list:`, e.message);
      }
    }
    if (!list || !list.length) return P.fallbackSubjects(key);   // not cached, so a recovered database is picked up next time
    cache.set(key, { at: Date.now(), list });
    return list;
  }

  const html = (res, body, req) => {
    const wantsMarkdown = req && typeof req.accepts === 'function' && req.accepts(['text/html', 'text/markdown']) === 'text/markdown';
    if (wantsMarkdown) {
      const mdPath = req.path.replace(/\.html$/, '') || '/';
      if (S.markdownFor && S.markdownFor(mdPath) !== undefined) {
        res.set('Cache-Control', 'public, max-age=600');
        res.type('text/markdown');
        res.set('Vary', 'Accept');
        res.send(S.markdownFor(mdPath));
        return;
      }
    }
    res.set('Cache-Control', 'public, max-age=600');
    res.type('html').send(body);
  };
  for (const key of ['jamb', 'waec', 'neco']) {
    router.get('/' + key, async (req, res, next) => {
      try {
        const cfg = await liveConfig();
        if (examOff(cfg, key)) return next();   // switched off in the admin panel: falls through to the normal 404
        const shape = { full: CFG.paperShape(cfg, key, false), mini: CFG.paperShape(cfg, key, true) };
        html(res, P.renderExamPage(key, await examSubjects(key), shape), req);
      } catch (e) { next(e); }
    });
  }
  router.get('/pricing', (req, res) => html(res, P.renderPricingPage(), req));
  router.get('/faq', (req, res) => html(res, P.renderFaqPage(), req));

  return router;
};
