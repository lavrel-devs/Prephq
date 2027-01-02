// SEO infrastructure (v1.20): robots.txt, sitemap.xml, per-page title / description / canonical, no stray noindex on public
// pages, real <a href> links to every public page, and the route order in server.js. No database or network needed:
// the Course model is stubbed, and if `express` isn't installed a tiny stand-in router is used.
const assert = require('assert'), fs = require('fs'), path = require('path'), Module = require('module');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const decode = s => s.replace(/&amp;/g, '&');

// ── express stand-in (only when express isn't installed) ──────
let hasExpress = true; try { require.resolve('express'); } catch (e) { hasExpress = false; }
if (!hasExpress) {
  const origLoad = Module._load;
  Module._load = function (req, ...rest) {
    if (req === 'express') return { Router() { const stack = []; return { stack, get(p, ...h) { stack.push({ route: { path: p, stack: h.map(handle => ({ handle })) } }); } }; } };
    return origLoad.call(this, req, ...rest);
  };
}
const S = require('../src/services/seo.service');
const seoPublic = require('../src/routes/seo.public');

// Runs a GET handler the router registered for `urlPath` and returns { status, headers, body }.
async function get(router, urlPath) {
  const layer = router.stack.find(l => l.route && l.route.path === urlPath);
  if (!layer) return { status: 404, headers: {}, body: '' };
  const res = { statusCode: 200, headers: {}, body: '', nexted: false };
  let finish;
  const done = new Promise(resolve => {
    finish = resolve;
    res.set = (k, v) => { if (typeof k === 'object') for (const x in k) res.headers[x.toLowerCase()] = k[x]; else res.headers[k.toLowerCase()] = v; return res; };
    res.type = t => { res.headers['content-type'] = t === 'html' ? 'text/html; charset=utf-8' : t; return res; };
    res.status = c => { res.statusCode = c; return res; };
    res.send = b => { res.body = String(b); resolve(); return res; };
  });
  const handle = layer.route.stack[0].handle;
  await handle({ method: 'GET', path: urlPath }, res, e => { if (e) throw e; res.nexted = true; finish(); });
  await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('handler never responded: ' + urlPath)), 2000).unref())]);
  return { status: res.statusCode, headers: res.headers, body: res.body, nexted: res.nexted };
}
const CFG0 = { secondary: { enabled: true, exams: { jamb: true, waec: true, neco: true, school: true }, papers: {} } };
const mk = (o = {}) => seoPublic({ getConfig: async () => CFG0, ...o });
const quiet = async fn => { const o = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = o; } };
const stubCourse = (impl) => ({ find: (q) => { const chain = { select() { return chain; }, setOptions() { return chain; }, lean() { return Promise.resolve(impl(q)); } }; return chain; } });

// The router's DB timeout is unref'd (the real server keeps the process alive); a test process needs its own keep-alive.
const keepAlive = setInterval(() => {}, 1000);

(async () => {
  // ── 1. robots.txt ──────────────────────────────────────────
  const r = await get(mk({}), '/robots.txt');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/plain/);
  assert.strictEqual(r.body, 'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /\nDisallow: /dashboard\nDisallow: /profile\nDisallow: /api/\nDisallow: /login\n\nSitemap: https://wreddi.com.ng/sitemap.xml\n');

  // ── 2. sitemap.xml ─────────────────────────────────────────
  const STATIC = ['/', '/jamb', '/waec', '/neco', '/pricing', '/faq', '/try', '/register', '/about', '/contact', '/terms', '/privacy'].map(p => 'https://wreddi.com.ng' + p);
  const locs = xml => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]);
  const checkXml = xml => {
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    const urls = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
    assert.strictEqual(urls.length, (xml.match(/<url>/g) || []).length);
    for (const u of urls) { assert.match(u, /<loc>https:\/\/wreddi\.com\.ng[^<]*<\/loc>/); assert.match(u, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/); }
    assert.ok(xml.trim().endsWith('</urlset>'));
  };
  const docs = [
    { slug: 'gst101', isPublic: true, updatedAt: new Date('2026-11-01T10:00:00Z') },
    { slug: 'phy-101', isPublic: true, createdAt: new Date('2026-10-02T00:00:00Z') },
    { slug: 'hidden', isPublic: false, updatedAt: new Date() },        // not public
    { slug: 'bad slug&<x>', isPublic: true, updatedAt: new Date() },    // not URL-safe
    { isPublic: true, updatedAt: new Date() },                          // no slug
  ];
  let seenFilter = null;
  const ok = await get(mk({ Course: stubCourse(q => { seenFilter = q; return docs; }) }), '/sitemap.xml');
  assert.strictEqual(ok.status, 200);
  assert.match(ok.headers['content-type'], /^application\/xml/);
  checkXml(ok.body);
  assert.deepStrictEqual(seenFilter, { isPublic: true });
  assert.deepStrictEqual(locs(ok.body), [...STATIC, 'https://wreddi.com.ng/courses/gst101', 'https://wreddi.com.ng/courses/phy-101']);
  assert.ok(ok.body.includes('<lastmod>2026-11-01</lastmod>') && ok.body.includes('<lastmod>2026-10-02</lastmod>'));

  // a failing or hanging database still returns every static route
  const bad = await quiet(() => get(mk({ Course: { find() { throw new Error('boom'); } } }), '/sitemap.xml'));
  assert.strictEqual(bad.status, 200); checkXml(bad.body); assert.deepStrictEqual(locs(bad.body), STATIC);
  const hang = await quiet(() => get(mk({ Course: { find: () => ({ select() { return this; }, setOptions() { return this; }, lean: () => new Promise(() => {}) }) }, dbWaitMs: 40 }), '/sitemap.xml'));
  assert.deepStrictEqual(locs(hang.body), STATIC);
  assert.deepStrictEqual(locs((await get(mk({}), '/sitemap.xml')).body), STATIC);   // no Course model at all
  assert.strictEqual(S.escapeXml(`a&b<c>"d"'e'`), 'a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
  assert.strictEqual(S.pageLastmod({ sources: ['x'] }, () => ({ mtimeMs: Date.UTC(2026, 10, 20) })), '2026-11-20');
  assert.match(S.pageLastmod({ sources: ['nope'] }, () => { throw new Error('missing'); }), /^\d{4}-\d{2}-\d{2}$/);

  // ── 3. per-page title / description / canonical ────────────
  const SPEC = {
    '/jamb': ['JAMB CBT Practice App | Free JAMB Past Questions — Wreddi', 'Practice JAMB CBT exams free on Wreddi. Real past questions, timed mocks, and instant scoring for Nigerian students.'],
    '/waec': ['WAEC Past Questions & Practice — Wreddi', 'Free WAEC past questions and timed practice tests for Nigerian students.'],
    '/neco': ['NECO Exam Prep & Past Questions — Wreddi', 'Prepare for NECO with free past questions and CBT practice on Wreddi.'],
    '/': ['Wreddi | Free JAMB, WAEC & University CBT Practice App in Nigeria', 'Free CBT practice for JAMB, WAEC, NECO and university courses. Real past questions, timed mocks, instant scoring.'],
  };
  for (const [p, [t, d]] of Object.entries(SPEC)) { const m = S.metaFor(p); assert.strictEqual(m.title, t, p); assert.strictEqual(m.desc, d, p); }

  const subjectDb = stubCourse(() => [
    { courseCode: 'SEC-ENG', courseTitle: 'English Language', exams: [] },
    { courseCode: 'SEC-BIO', courseTitle: 'Biology', exams: [] },
    { courseCode: 'SEC-BST', courseTitle: 'Basic Science & Technology', exams: [] },   // school only: not on /jamb
    { courseCode: 'SEC-XYZ', courseTitle: '<script>alert(1)</script>', exams: ['jamb'] },   // admin override; must be escaped
  ]);
  const seen = { titles: new Set(), descs: new Set(), canon: new Set() };
  for (const p of ['/jamb', '/waec', '/neco', '/pricing', '/faq']) {
    const res = await get(mk({ Course: subjectDb }), p), h = res.body, m = S.metaFor(p);
    assert.strictEqual(res.status, 200, p); assert.match(res.headers['content-type'], /^text\/html/);
    assert.strictEqual((h.match(/<title>/g) || []).length, 1);
    assert.strictEqual(decode(h.match(/<title>([^<]*)<\/title>/)[1]), m.title);
    assert.strictEqual(decode(h.match(/<meta name="description" content="([^"]*)"/)[1]), m.desc);
    assert.strictEqual((h.match(/rel="canonical"/g) || []).length, 1);
    assert.strictEqual(h.match(/<link rel="canonical" href="([^"]*)"/)[1], 'https://wreddi.com.ng' + p);
    assert.ok(!/noindex/i.test(h), p + ' must be indexable');
    assert.strictEqual((h.match(/<h1>/g) || []).length, 1);
    for (const to of ['/', '/jamb', '/waec', '/neco', '/pricing', '/faq', '/register', '/login']) assert.ok(h.includes(`href="${to}"`), `${p} links to ${to}`);
    seen.titles.add(m.title); seen.descs.add(m.desc); seen.canon.add(p);
  }
  assert.strictEqual(seen.titles.size, 5); assert.strictEqual(seen.descs.size, 5);

  // content comes from the app's own constants, and DB strings are escaped
  const jamb = (await get(mk({ Course: subjectDb }), '/jamb')).body;
  assert.match(jamb, /180 questions in all/); assert.match(jamb, /120 minutes/); assert.match(jamb, /out of 400/);
  assert.ok(jamb.includes('<li>English Language (compulsory)</li>') && jamb.includes('<li>Biology</li>'));
  assert.ok(!jamb.includes('Basic Science'), 'school-only subject is not a JAMB subject');
  assert.ok(!jamb.includes('<script>alert(1)') && jamb.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!jamb.includes('Biology (compulsory)') && !jamb.includes('Mathematics (compulsory)'));
  const waec = (await get(mk({}), '/waec')).body, neco = (await get(mk({}), '/neco')).body;   // built-in subject fallback
  assert.match(waec, /50 objective questions in 60 minutes/); assert.match(neco, /60 objective questions in 60 minutes/);
  assert.ok(waec.includes('<li>Mathematics (compulsory)</li>') && waec.includes('<li>Further Mathematics</li>'));
  assert.ok(!neco.includes('Basic Science'));
  const failing = await quiet(() => get(mk({ Course: { find() { throw new Error('db down'); } } }), '/jamb'));
  assert.strictEqual(failing.status, 200); assert.ok(failing.body.includes('<li>Biology</li>'));   // falls back, still a full page
  const pricing = (await get(mk({}), '/pricing')).body;
  assert.match(pricing, /fetch\('\/api\/plans'\)/); assert.ok(!/innerHTML/.test(pricing), 'prices are written with textContent only');
  assert.strictEqual((await get(mk({}), '/faq')).body.match(/<h2>/g).length, 10 + 1);   // 10 questions + "Keep exploring"

  // the exam pages follow the admin's live settings: paper sizes, and switching an exam (or all of Secondary) off
  const cfgWith = (secondary) => ({ getConfig: async () => ({ secondary: { ...CFG0.secondary, ...secondary } }) });
  const tuned = await get(mk(cfgWith({ papers: { waec: { minutes: 45, questions: 40, miniMinutes: 10, miniQuestions: 8 }, jamb: { minutes: 90, firstSubjectQs: 50, otherSubjectQs: 30, miniMinutes: 20, miniFirstQs: 10, miniOtherQs: 5 } } })), '/waec');
  assert.match(tuned.body, /40 objective questions in 45 minutes/); assert.match(tuned.body, /8 questions in 10 minutes/);
  const tunedJamb = (await get(mk(cfgWith({ papers: { jamb: { minutes: 90, firstSubjectQs: 50, otherSubjectQs: 30, miniMinutes: 20, miniFirstQs: 10, miniOtherQs: 5 } } })), '/jamb')).body;
  assert.match(tunedJamb, /50 questions in English Language and 30 in each of the other subjects, so 140 questions in all/); assert.match(tunedJamb, /90 minutes/); assert.match(tunedJamb, /25 questions in 20 minutes/);
  assert.ok(!/\ban [WN]/.test(waec + neco), 'grammar: "a WAEC", "a NECO"');
  const off = mk(cfgWith({ exams: { jamb: true, waec: false, neco: true, school: true } }));
  const offPage = await get(off, '/waec'); assert.ok(offPage.nexted && offPage.body === '', 'a switched-off exam page falls through to the normal 404');
  assert.ok((await get(off, '/jamb')).body.includes('<h1>'));
  assert.deepStrictEqual(locs((await get(off, '/sitemap.xml')).body), STATIC.filter(u => !u.endsWith('/waec')));
  const allOff = mk(cfgWith({ enabled: false }));
  assert.ok((await get(allOff, '/jamb')).nexted && (await get(allOff, '/neco')).nexted);
  assert.deepStrictEqual(locs((await get(allOff, '/sitemap.xml')).body), STATIC.filter(u => !/\/(jamb|waec|neco)$/.test(u)));
  const unreadable = mk({ getConfig: async () => { throw new Error('config unavailable'); } });   // unreadable settings: show everything, default sizes
  assert.match((await get(unreadable, '/waec')).body, /50 objective questions in 60 minutes/); assert.deepStrictEqual(locs((await get(unreadable, '/sitemap.xml')).body), STATIC);

  // ── 4. static pages: homepage + canonicals ─────────────────
  const landing = read('public/landing.html');
  assert.strictEqual(decode(landing.match(/<title>([^<]*)<\/title>/)[1]), SPEC['/'][0]);
  assert.strictEqual(landing.match(/<meta name="description" content="([^"]*)"/)[1], SPEC['/'][1]);
  assert.strictEqual(landing.match(/<link rel="canonical" href="([^"]*)"/)[1], 'https://wreddi.com.ng/');
  assert.ok(!/noindex/i.test(landing));
  for (const to of ['/jamb', '/waec', '/neco', '/pricing', '/faq']) {
    assert.ok(new RegExp(`<a [^>]*href="${to}"[^>]*>`).test(landing), `homepage has a real <a href> to ${to}`);
    assert.ok(!new RegExp(`href="${to}"[^>]*onclick`).test(landing), `${to} link is not JS-only`);
  }
  const canon = { 'legal/terms.html': '/terms', 'legal/privacy.html': '/privacy', 'legal/cookies.html': '/cookies', 'legal/acceptable-use.html': '/acceptable-use',
    'legal/payments-refunds.html': '/payments-refunds', 'legal/ai-disclaimer.html': '/ai-disclaimer', 'legal/index.html': '/legal', 'register.html': '/register' };
  for (const [f, route] of Object.entries(canon)) {
    const h = read('public/' + f);
    assert.strictEqual(h.match(/<link rel="canonical" href="([^"]*)"/)[1], 'https://wreddi.com.ng' + route, f);
    assert.ok(/<meta name="description" content="[^"]{20,}"/.test(h), f + ' has a description');
    assert.ok(!/noindex/i.test(h), f + ' is public');
  }

  // ── 5. noindex only where it belongs ───────────────────────
  const mw = p => { const h = {}; S.privateNoindex({ path: p }, { set: (k, v) => { h[k] = v; } }, () => {}); return h['X-Robots-Tag']; };
  for (const p of ['/dashboard', '/profile', '/login', '/dashboard/', '/LOGIN', '/login.html', '/admin']) assert.strictEqual(mw(p), 'noindex, nofollow', p);
  for (const p of ['/', '/jamb', '/waec', '/neco', '/pricing', '/faq', '/register', '/terms', '/sitemap.xml', '/robots.txt']) assert.strictEqual(mw(p), undefined, p);
  const holders = [];   // every file that mentions noindex must be a private, token-only page
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'prephq', 'tests', 'vendor', '.git'].includes(e.name)) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f); else if (/\.(js|html)$/.test(e.name) && /noindex/i.test(fs.readFileSync(f, 'utf8'))) holders.push(path.relative(root, f).replace(/\\/g, '/'));
    }
  })(root);
  assert.deepStrictEqual(holders.sort(), ['public/invite.html', 'public/sponsor.html', 'server.js', 'src/routes/shortlink.public.js', 'src/routes/sponsor.routes.js', 'src/services/embed.service.js', 'src/services/seo.service.js'].sort());

  // ── 6. route order: nothing can shadow /robots.txt or /sitemap.xml ──
  const srv = read('server.js'), at = s => { const i = srv.indexOf(s); assert.ok(i > 0, 'server.js should contain ' + s); return i; };
  const seoAt = at("require('./src/routes/seo.public')");
  assert.ok(seoAt < at('const PAGE_ROUTES'), 'SEO routes come before the clean routes');
  assert.ok(seoAt < at('SHELL_ROUTES.forEach'));
  assert.ok(seoAt < at('app.use(express.static'), 'and before static files');
  assert.ok(seoAt < at("app.get('*'"), 'and before the catch-all');
  assert.ok(at('privateNoindex') < at('const PAGE_ROUTES'), 'noindex header is set before the private pages are served');
  for (const bad of ['/sitemap.xml', '/robots.txt']) assert.ok(!srv.includes(`'${bad}':`), 'no clean route for ' + bad);
  for (const f of ['public/robots.txt', 'public/sitemap.xml']) assert.ok(!fs.existsSync(path.join(root, f)), f + ' would be a second, stale copy');

  console.log(`seo: robots, sitemap, ${Object.keys(SPEC).length} meta sets, noindex, links and route order OK` + (hasExpress ? '' : ' (stand-in router)'));
  clearInterval(keepAlive);
})().catch(e => { console.error(e); process.exit(1); });
