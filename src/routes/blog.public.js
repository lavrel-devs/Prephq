// Server-rendered blog, so search engines and WhatsApp previews can read it without JavaScript.
//   GET /blog   GET /blog/:slug   GET /blog/:slug/cover
const express = require('express');
const BlogPost = require('../models/BlogPost');
const S = require('../services/seo.service');

const router = express.Router();
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LIST_FIELDS = 'slug title summary author hasCover publishedAt updatedAt';
const day = d => d ? new Date(d).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }) : '';
const coverPath = p => `/blog/${p.slug}/cover?v=${new Date(p.updatedAt).getTime()}`;

// "## Heading", "- bullet", **bold**, [text](link). Everything is escaped first.
function render(text) {
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]*)\)/g, '<a href="$2">$1</a>');
  let out = '', list = false;
  for (const line of esc(text).split(/\r?\n/)) {
    const bullet = /^\s*-\s+(.*)/.exec(line);
    if (bullet) { out += (list ? '' : '<ul>') + `<li>${inline(bullet[1])}</li>`; list = true; continue; }
    if (list) { out += '</ul>'; list = false; }
    if (line.startsWith('## ')) out += `<h2>${inline(line.slice(3))}</h2>`;
    else if (line.trim()) out += `<p>${inline(line)}</p>`;
  }
  return out + (list ? '</ul>' : '');
}

function page({ title, desc, path, image, type = 'website', ld, body }) {
  const url = S.canonicalFor(path);
  const img = image || S.SITE_URL + '/icons/icon-512.png?v=2';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<script src="/js/theme.js"></script>
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="${type}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:site_name" content="Wreddi">
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
<link rel="icon" href="/icons/favicon.ico?v=2">
<link rel="stylesheet" href="/vendor/fonts.css">
<link rel="stylesheet" href="/css/tokens.css">
<link rel="stylesheet" href="/css/legal.css">
<style>.bl-img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:16px;margin:14px 0}.bl-item{display:block;text-decoration:none;margin:28px 0}.lg-wrap a.bl-item{color:var(--t1)}</style>
</head>
<body>
<header class="lg-top"><a class="lg-brand" href="/"><img src="/icons/logo-mark.png?v=2" alt="" width="28" height="28" style="vertical-align:middle;margin-right:8px">Wreddi</a><nav class="lg-nav" aria-label="Main"><a class="on" href="/blog">Blog</a><a href="/try">Try 10 questions</a><a href="/register">Sign up free</a></nav></header>
<main class="lg-wrap">
${body}
</main>
</body>
</html>`;
}
const missing = res => res.status(404).send(page({ title: 'Post not found | Wreddi', desc: 'This post is not available.', path: '/blog', body: '<h1>Post not found</h1><p><a href="/blog">See all posts</a></p>' }));
const fail = (res, e) => { console.error('[blog]', e.message); res.status(503).send('The blog is not available right now. Please try again shortly.'); };

// One post's content. The admin preview uses this too, so it matches the live page.
function article(p, cover, url) {
  return `<article><h1>${esc(p.title)}</h1><div class="lg-meta">${esc(p.author)}, ${esc(day(p.publishedAt || new Date()))}</div>${cover ? `<img class="bl-img" alt="" src="${esc(cover)}">` : ''}${render(p.body)}</article>
<div class="lg-box"><b>How ready are you?</b> <a href="/try">Try 10 free questions</a>.</div>
<p><a href="https://wa.me/?text=${encodeURIComponent(`${p.title} ${url}`)}">Share on WhatsApp</a></p><p>Link to this post: <a href="${esc(url)}">${esc(url)}</a></p>`;
}
const preview = (p, cover) => page({ title: p.title, desc: p.summary, path: '/blog/preview', body: article(p, cover, S.canonicalFor(`/blog/${p.slug || 'your-post'}`)) });

router.get('/blog', async (req, res) => {
  try {
    const n = Math.max(1, parseInt(req.query.page, 10) || 1), size = 10;
    const rows = await BlogPost.find({ published: true }).select(LIST_FIELDS).sort({ publishedAt: -1 }).skip((n - 1) * size).limit(size + 1).lean();
    const items = rows.slice(0, size).map(p => `<a class="bl-item" href="/blog/${esc(p.slug)}">${p.hasCover ? `<img class="bl-img" loading="lazy" alt="" src="${esc(coverPath(p))}">` : ''}<h2>${esc(p.title)}</h2><p>${esc(p.summary)}</p><div class="lg-meta">${esc(day(p.publishedAt))}</div></a>`).join('');
    const pager = `<p>${n > 1 ? `<a href="/blog?page=${n - 1}">Newer posts</a> ` : ''}${rows.length > size ? `<a href="/blog?page=${n + 1}">Older posts</a>` : ''}</p>`;
    res.send(page({ title: 'Wreddi Blog | Study tips for JAMB, WAEC, NECO and university', desc: 'Study tips and exam guides for Nigerian students.', path: n > 1 ? `/blog?page=${n}` : '/blog', body: `<h1>Wreddi blog</h1>${items || '<p>No posts yet. Check back soon.</p>'}${pager}` }));
  } catch (e) { fail(res, e); }
});

// the three newest posts, for the homepage
router.get('/blog/latest.json', async (req, res) => {
  try { res.json({ posts: await BlogPost.find({ published: true }).select('slug title summary').sort({ publishedAt: -1 }).limit(3).lean() }); }
  catch (e) { fail(res, e); }
});

router.get('/blog/:slug/cover', async (req, res) => {
  try {
    const p = await BlogPost.findOne({ slug: String(req.params.slug), published: true }).select('cover coverType').lean();
    if (!p || !p.cover) return res.sendStatus(404);
    res.set('Cache-Control', 'public, max-age=86400').type(p.coverType).send(Buffer.from(p.cover, 'base64'));
  } catch (e) { fail(res, e); }
});

router.get('/blog/:slug', async (req, res) => {
  try {
    const p = await BlogPost.findOne({ slug: String(req.params.slug), published: true }).select('-cover').lean();
    if (!p) return missing(res);
    const path = `/blog/${p.slug}`, url = S.canonicalFor(path), image = p.hasCover ? S.SITE_URL + coverPath(p) : '';
    const desc = p.summary || p.body.replace(/[#*\-\[\]]/g, '').replace(/\s+/g, ' ').slice(0, 155);
    const ld = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: desc, mainEntityOfPage: url, datePublished: p.publishedAt, dateModified: p.updatedAt, author: { '@type': p.author === 'Wreddi' ? 'Organization' : 'Person', name: p.author }, ...(image ? { image } : {}) };
    const body = article(p, p.hasCover ? coverPath(p) : '', url);
    res.send(page({ title: `${p.title} | Wreddi`, desc, path, image, type: 'article', ld, body }));
  } catch (e) { fail(res, e); }
});

module.exports = router;
module.exports.render = render;
module.exports.preview = preview;
