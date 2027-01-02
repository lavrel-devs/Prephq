// Every API route, in mount order. ORDER MATTERS: the admin gate and the secondary fence only protect what comes
// after them. tests/baseline-routes.test.js fails if the order changes.
module.exports = function mountRoutes(app) {
  const addons = require('../addons/loader').loadAddons();

  app.use('/api/try', require('./try.routes'));
  app.use('/api/auth', require('./auth.routes'));

  const { requireAdmin, adminGate } = require('../middleware/auth');

  app.use('/api/admin', requireAdmin, adminGate);

  app.use('/api/admin', require('./admin/admin.admins.routes'));
  app.use('/api/admin', require('./admin/admin.activity.routes'));
  app.use('/api/admin', require('./admin.routes'));
  app.use('/api/admin', require('./admin/admin.blog.routes'));
  app.use('/api/admin', require('./admin/admin.plansettings.routes'));
  app.use('/api/admin', require('./admin/admin.contests.routes'));
  app.use('/api/admin', require('./admin/admin.users.routes'));
  app.use('/api/admin', require('./admin/admin.announcements.routes'));
  app.use('/api/admin', require('./admin/admin.contest-templates.routes'));
  app.use('/api/admin', require('./admin/admin.analytics.routes'));
  app.use('/api/admin', require('./admin/admin.support.routes'));
  app.use('/api/admin', require('./admin/admin.plancodes.routes'));
  app.use('/api/admin', require('./admin/admin.aireview.routes'));
  app.use('/api/admin', require('./admin/admin.coursetopics.routes'));
  app.use('/api/admin', require('./admin/admin.aistatus.routes'));
  app.use('/api', require('./invite.routes'));
  app.use('/api/admin', require('./admin/admin.followups.routes'));
  app.use('/api/admin', require('./admin/admin.notes.routes'));
  app.use('/api/admin', require('./admin/admin.sources.routes'));
  app.use('/api/admin', require('./admin/admin.platform.routes'));
  app.use('/api/admin', require('./admin/admin.secondary.routes'));
  app.use('/api/admin', require('./admin/admin.system.routes'));
  app.use('/api/admin', require('./admin/admin.command.routes'));
  app.use('/api/admin', require('./admin/admin.links.routes'));
  app.use('/api/admin', require('./admin/admin.email.routes'));
  app.use('/api/admin', require('./admin/admin.sites.routes'));
  app.use('/api/admin/addons', addons.admin);   // behind requireAdmin + adminGate

  app.use('/api', require('../middleware/auth').secondaryFence);

  app.use('/api/email-gate', require('./emailGate.routes'));
  app.use('/api/quiz', require('./quiz.routes'));
  app.use('/api/written', require('./written.routes'));
  app.use('/api/flashcards', require('./flashcards.routes'));
  app.use('/api', require('./contest.routes'));
  app.use('/api', require('./leaderboard.routes'));
  app.use('/api', require('./studyRoom.routes'));
  app.use('/api', require('./chat.routes'));
  app.use('/api', require('./brainiac.routes'));
  app.use('/api/sponsor', require('./sponsor.routes'));
  app.use('/api/wrapped', require('./wrapped.routes'));
  app.use('/api/mistakes', require('./mistakes.routes'));
  app.use('/api', require('./guess.routes'));
  app.use('/api/scores', require('./scores.routes'));
  app.use('/api', require('./studyguide.routes'));
  app.use('/api', require('./cosmetics.routes'));
  app.use('/api', require('./support.routes'));
  app.use('/api', require('./study.routes'));
  app.use('/api', require('./autopilot.routes'));
  app.use('/api', require('./notes.routes'));
  app.use('/api', require('./secondary.routes'));
  app.use('/api/admin', require('./admin/admin.cosmetics.routes'));
  app.use('/api', require('./student.routes'));
  app.use('/api/addons', addons.api);
};
