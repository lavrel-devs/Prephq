// Notification channels: { name, isConfigured(), send(record) }. record = { matric, type, title, message, relatedId, relatedType }.
const { defineKind } = require('../registry');
const notify = defineKind('notify', ['send']);
notify.register(require('./inapp'));
module.exports = notify;
