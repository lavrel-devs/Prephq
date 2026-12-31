const existingMail = require('../../../../services/mail');
class DefaultEmailProvider {
  async send(input) {
    return existingMail.sendEmail({ to: input.to, subject: input.subject, html: input.html, text: input.text, category: input.category || 'auth', idempotencyKey: input.idempotencyKey });
  }
  isConfigured() { return true; }
}
module.exports = DefaultEmailProvider;
