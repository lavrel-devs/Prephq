// Loads real add-on folders into the real server and calls them over HTTP (no database).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addons-'));
const put = (name, code) => { fs.mkdirSync(path.join(dir, name)); fs.writeFileSync(path.join(dir, name, 'index.js'), code); };
const express = JSON.stringify(require.resolve('express'));
put('good', `const express = require(${express});
exports.register = ctx => {
  for (const auth of ['public', 'student', 'admin']) { const r = express.Router(); r.get('/' + auth, (q, s) => s.json({ auth })); ctx.router(auth, r); }
  ctx.on('quiz.completed', p => { global.got = p; });
  ctx.on('quiz.completed', () => { throw new Error('listener boom'); });
  ctx.adapter('notify', { name: 'push', isConfigured: () => true, send: async r => { global.pushed = r; throw new Error('push down'); } });
};`);
put('broken', `exports.register = ctx => { ctx.on('quiz.completed', () => { global.leaked = true; }); ctx.adapter('notify', { name: 'half' }); };`);
put('off', `exports.register = () => { global.offRan = true; };`);
put('_draft', `throw new Error('must never load');`);
Object.assign(process.env, { MONGODB_URI: 'mongodb://stub', ADMIN_KEY: 'k', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'r', SELF_URL: '', RENDER: '', ADDONS_DIR: dir, ADDONS_DISABLED: 'off' });
require('mongoose').set('bufferTimeoutMS', 50);
const dbId = require.resolve(path.join(root, 'src/config/db'));
require.cache[dbId] = { id: dbId, filename: dbId, loaded: true, exports: { connectDB: () => new Promise(() => {}) } };

const errors = [];
console.error = (...a) => errors.push(a.join(' '));
let server;
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function () { server = this; return listen.call(this, 0); };
require(path.join(root, 'server'));

(async () => {
  await new Promise(r => (server.listening ? r() : server.once('listening', r)));
  const get = p => fetch(`http://127.0.0.1:${server.address().port}${p}`);
  assert.strictEqual((await get('/api/addons/good/public')).status, 200);
  assert.strictEqual((await get('/api/addons/good/student')).status, 401, 'student routes need a token');
  assert.strictEqual((await get('/api/admin/addons/good/admin')).status, 401, 'admin routes sit behind the admin gate');

  require(path.join(root, 'src/addons/events')).emit('quiz.completed', { pct: 80 });
  const Notification = require(path.join(root, 'src/models/Notification'));
  Notification.create = async d => d;
  const saved = await require(path.join(root, 'src/services/notification.service')).notify({ matric: 'a', type: 't', title: 'x' });
  await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(saved.matric, 'A', 'a failing channel does not break notify()');
  assert.strictEqual(global.got.pct, 80);
  assert.strictEqual(global.pushed.matric, 'A');
  assert.ok(!global.leaked && !global.offRan, 'broken and disabled add-ons add nothing');
  assert.ok(errors.some(e => /broken skipped/.test(e)) && errors.some(e => /listener boom/.test(e)) && errors.some(e => /push down/.test(e)));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('add-ons load, stay gated and fail safely');
  process.exit(0);
})().catch(e => { process.stderr.write(String(e.stack || e)); process.exit(1); });
