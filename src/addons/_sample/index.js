// Example add-on. Copy this folder to src/addons/sample (no underscore) to switch it on.
const express = require('express');

exports.register = ctx => {
  ctx.on('quiz.completed', ({ matric, pct }) => console.log(`[sample] ${matric} scored ${pct}%`));

  ctx.dailyJob('hello', '04:00', async () => console.log('[sample] daily job ran'));

  const router = express.Router();
  router.get('/ping', (req, res) => res.json({ ok: true }));
  ctx.router('public', router);
};
