// Email providers: { name, dailyLimit, isConfigured(), send(message) -> { id } }.
// Failover order per category can be changed in .env, e.g. MAIL_ROUTE_PROMO=brevo,mailjet
const { defineKind } = require('../registry');

const mail = defineKind('mail', ['send']);
['resend', 'brevo', 'mailjet'].forEach(n => mail.register(require(`../../services/mail/providers/${n}`)));

const DEFAULT_ORDER = {
  auth: ['resend', 'brevo', 'mailjet'],
  reminder: ['brevo', 'mailjet'],   // reminders and promos never use Resend, so codes keep their quota
  promo: ['mailjet', 'brevo'],
};

function route(category) {
  const custom = String(process.env[`MAIL_ROUTE_${category.toUpperCase()}`] || '').split(',').map(s => s.trim()).filter(Boolean);
  return (custom.length ? custom : DEFAULT_ORDER[category]).map(mail.get).filter(Boolean);
}

module.exports = { mail, route, CATEGORIES: Object.keys(DEFAULT_ORDER) };
