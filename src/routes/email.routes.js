// Public unsubscribe page. GET only asks; POST does it (mail scanners open links on their own).
const express = require('express');
const optout = require('../services/mail/optout');
const MailOptOut = require('../models/MailOptOut');

const router = express.Router();
const page = (body) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wreddi email</title><body style="font-family:sans-serif;max-width:420px;margin:60px auto;padding:0 20px;text-align:center">${body}</body>`;
const valid = (q) => optout.verify(q.e, q.c, q.t);
const label = (c) => (c === 'promo' ? 'offers and updates' : 'study reminders');

router.get('/unsubscribe', (req, res) => {
  if (!valid(req.query)) return res.status(400).send(page('<p>This link is not valid.</p>'));
  res.send(page(`<p>Stop receiving Wreddi ${label(req.query.c)}?</p><form method="post"><button style="padding:12px 20px">Unsubscribe</button></form>`));
});

router.post('/unsubscribe', async (req, res) => {
  if (!valid(req.query)) return res.status(400).send(page('<p>This link is not valid.</p>'));
  try {
    const key = { email: req.query.e.toLowerCase(), category: req.query.c };
    await MailOptOut.updateOne(key, { $setOnInsert: key }, { upsert: true });
    res.send(page(`<p>Done. You won't get Wreddi ${label(req.query.c)} again.</p>`));
  } catch (e) {
    res.status(500).send(page('<p>Something went wrong. Please try again.</p>'));
  }
});

module.exports = router;
