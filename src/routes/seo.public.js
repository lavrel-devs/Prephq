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

module.exports = function seoPublic({ Course, dbWaitMs = DB_WAIT_MS, getConfig = () => CFG.get() } = {}) {
  const router = express.Router();

  router.get('/robots.txt', (req, res) => {
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    res.send(S.ROBOTS_TXT);
  });

  // Admin settings (cached, never hangs). null = unreadable, which is treated as "everything on, default sizes".
  const liveConfig = async () => { try { return await getConfig(); } catch (e) { return null; } };
  // An exam the admin has switched off (or the whole Secondary track) is not advertised.
  const examOff = (cfg, key) => !!cfg && !!cfg.secondary && (cfg.secondary.enabled === false || (cfg.secondary.exams || {})[key] === false);

  router.get('/sitemap.xml', async (req, res) => {
    const cfg = await liveConfig();
    const entries = S.staticEntries().filter(e => !['jamb', 'waec', 'neco'].some(k => examOff(cfg, k) && e.loc === S.canonicalFor('/' + k)));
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

  const html = (res, body) => { res.set('Cache-Control', 'public, max-age=600'); res.type('html').send(body); };
  for (const key of ['jamb', 'waec', 'neco']) {
    router.get('/' + key, async (req, res, next) => {
      try {
        const cfg = await liveConfig();
        if (examOff(cfg, key)) return next();   // switched off in the admin panel: falls through to the normal 404
        const shape = { full: CFG.paperShape(cfg, key, false), mini: CFG.paperShape(cfg, key, true) };
        html(res, P.renderExamPage(key, await examSubjects(key), shape));
      } catch (e) { next(e); }
    });
  }
  router.get('/pricing', (req, res) => html(res, P.renderPricingPage()));
  router.get('/faq', (req, res) => html(res, P.renderFaqPage()));

  return router;
};
