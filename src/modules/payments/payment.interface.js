class PaymentProvider {
  async initializePayment(input) { throw new Error('not implemented'); }
  async verifyPayment(input) { throw new Error('not implemented'); }
  async refundPayment(input) { throw new Error('not implemented'); }
  async getTransaction(input) { throw new Error('not implemented'); }
  capabilities() { return ['initializePayment', 'verifyPayment']; }
}
module.exports = { PaymentProvider };
