// Rebuilds public/sw.js with Workbox:  npm run build:sw
const path = require('path');
const { generateSW } = require('workbox-build');

const sameSite = "self.origin === url.origin && !url.pathname.startsWith('/api/')";
const route = (test, handler, cacheName, maxEntries, extra = {}) => ({
  urlPattern: new Function('{ url, request, sameOrigin }', `return sameOrigin && !url.pathname.startsWith('/api/') && (${test});`),
  handler,
  options: { cacheName, expiration: { maxEntries, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [200] }, ...extra },
});

generateSW({
  swDest: path.join(__dirname, '..', 'public', 'sw.js'),
  inlineWorkboxRuntime: true,
  sourcemap: false,
  mode: 'production',
  skipWaiting: true,
  clientsClaim: true,
  // Nothing under /api is ever cached, so one student never sees another's data.
  runtimeCaching: [
    // Pages and code: network first, saved copy only when the network fails or stalls.
    route("request.mode === 'navigate' && !/^\\/(admin|s|invite|l|w)(\\/|$)/.test(url.pathname)", 'NetworkFirst', 'wreddi-pages', 30, { networkTimeoutSeconds: 5 }),
    route("/\\.(js|css)$/.test(url.pathname) && !url.pathname.includes('/admin')", 'NetworkFirst', 'wreddi-code', 60, { networkTimeoutSeconds: 5 }),
    // Icons and fonts rarely change: saved copy first.
    route("/^\\/(icons|vendor\\/fonts|vendor\\/fontawesome|vendor\\/katex)\\//.test(url.pathname)", 'CacheFirst', 'wreddi-assets', 80),
  ],
}).then(r => { if (r.warnings.length) console.warn(r.warnings.join('\n')); console.log('public/sw.js written'); })
  .catch(e => { console.error(e); process.exit(1); });
