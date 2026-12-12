const express = require('express');
const { requireAdmin } = require('../../middleware/auth');
const { aiStatus, testProviders } = require('../../services/groq.service');
const routing = require('../../services/aiRouting.service');
const RL = require('../../services/aiRouting.logic');

// v1.8.7 AI providers (Groq + Gemini). Not listed in utils/adminAccess.js on purpose: unlisted endpoints need full access.
//   GET  /api/admin/ai/status    which providers are configured, who goes first, who is cooling after a rate limit
//   POST /api/admin/ai/test      one tiny real call to each configured provider
// v1.20 "Which AI for which job":
//   GET  /api/admin/ai/routing   the choice for each job (chat, questions, notes, ocr) + the job list for the screen
//   PUT  /api/admin/ai/routing   save it; send only the jobs that changed, e.g. { notes: { provider: 'gemini', model: '...' } }
const router = express.Router();
router.use(requireAdmin);
router.get('/ai/status', (req, res) => res.json(aiStatus()));
router.post('/ai/test', async (req, res) => {
  try { res.json(await testProviders()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.get('/ai/routing', async (req, res) => {
  try { res.json({ routing: await routing.get(), tasks: RL.TASKS, providers: RL.PROVIDERS }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/ai/routing', express.json(), async (req, res) => {
  try { res.json({ routing: await routing.save(req.body, req.admin && req.admin.sub) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
module.exports = router;
