const { PaymentProvider } = require('../../payment.interface');

class MockPaymentProvider extends PaymentProvider {
  async initializePayment(input) {
    return {
      success: true,
      provider: 'mock',
      reference: input.reference || `mock_${Date.now()}`,
      transactionId: `txn_${Date.now()}`,
      authorizationUrl: `https://mock.pay/authorize/${input.reference || Date.now()}`,
      status: 'pending'
    };
  }
  async verifyPayment(input) {
    return { success: true, provider: 'mock', reference: input.reference, status: 'success', transactionId: `txn_${input.reference}` };
  }
  capabilities() { return ['initializePayment', 'verifyPayment']; }
}
module.exports = MockPaymentProvider;
module.exports.default = MockPaymentProvider;
