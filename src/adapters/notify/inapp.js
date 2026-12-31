const Notification = require('../../models/Notification');
module.exports = { name: 'inapp', isConfigured: () => true, send: record => Notification.create(record) };
