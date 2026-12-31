// Locks the order of every middleware and route the server mounts. Auth gates depend on that order.
// Intended change? Re-record with: UPDATE_SNAPSHOT=1 node tests/baseline-routes.test.js
const assert = require('assert'), fs = require('fs'), path = require('path'), http = require('http');
Object.assign(process.env, { MONGODB_URI: 'mongodb://stub', ADMIN_KEY: 'k', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'r', SELF_URL: '', RENDER: '', ADDONS_DIR: '/nonexistent' });   // your own add-ons don't affect this
const stub = (rel, exports) => { const id = require.resolve(rel); require.cache[id] = { id, filename: id, loaded: true, exports }; };
stub('../src/config/db', { connectDB: () => new Promise(() => {}) });   // no database, so no startup tasks
http.Server.prototype.listen = function () { return this; };

let app;
const express = require('express');
stub('express', Object.assign((...a) => (app = express(...a)), express));
require('../server');

const walk = stack => stack.map(l => {
  if (l.route) return `${Object.keys(l.route.methods).join(',').toUpperCase()} ${l.route.path} [${l.route.stack.map(x => x.name).join(' > ')}]`;
  const at = l.regexp.fast_slash ? '/' : l.regexp.source;
  return l.handle.stack ? { at, router: walk(l.handle.stack) } : `USE ${at} ${l.name}`;
});
const file = path.join(__dirname, 'fixtures', 'routes.snapshot.json');
const got = walk(app._router.stack);
if (process.env.UPDATE_SNAPSHOT) fs.writeFileSync(file, JSON.stringify(got, null, 1) + '\n');
assert.deepStrictEqual(got, JSON.parse(fs.readFileSync(file, 'utf8')), 'mounted routes or their order changed');
console.log('route order matches snapshot');
process.exit(0);
