'use strict';

/**
 * واجهة الدفع — تحصيل يدوي بالتحويلات وتفعيل يدوي (قرار المالك):
 * لا بوابات دفع أونلاين ولا ويب هوك — صاحب المحل يحوّل قيمة الاشتراك على
 * InstaPay / المحفظة وفق «تعليمات الدفع» في إعدادات المنصة، وأدمن المنصة
 * يراجع التحويل ويعلّم «تم الدفع» فيصدر فاتورة ويمتد الاشتراك شهرًا.
 * طلبات العملاء تُدفع في المحل (كاش/بطاقة) أو تُسجل من شاشة POS.
 */
function createPaymentProvider(env) {
  return {
    provider: 'manual',
    async createInvoice({ amount, currency = 'EGP', description }) {
      const invoiceNo = `INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      return { provider: 'manual', invoice_no: invoiceNo, amount, currency, description };
    },
  };
}

module.exports = { createPaymentProvider };
