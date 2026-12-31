require('./index');
const svc = require('./payment.service');
module.exports = {
  processPayment: svc.processPayment,
  verifyPayment: svc.verifyPayment
};
