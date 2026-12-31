require('./index');
const svc = require('./email.service');
module.exports = { sendEmail: svc.sendEmail };
