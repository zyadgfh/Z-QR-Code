'use strict';

const express = require('express');
const { h, HttpError } = require('../lib/errors');
const paymentsService = require('../services/payments');

/**
 * ويب هوك بوابات الدفع — مسار عام بلا مصادقة، والحماية كاملة من التوقيع:
 * Stripe: HMAC-SHA256 على الجسم الخام من ترويسة stripe-signature.
 * Paymob: HMAC-SHA512 على الحقول العشرين الرسمية.
 * بعد التحقق تُطابق نسبة الدفع مع نية الدفع المسجلة خادميًا ثم يُنفَّذ الأثر.
 */
module.exports = function paymentRoutes(ctx) {
  const { db } = ctx;
  const r = express.Router();

  r.post(
    '/webhook/:provider',
    h(async (req, res) => {
      const name = String(req.params.provider || '').toLowerCase();
      const verdict = ctx.payments.verifyWebhook(name, {
        rawBody: req.rawBody ? req.rawBody.toString('utf8') : null,
        body: req.body,
        header: req.headers['stripe-signature'] || req.headers['x-paymob-signature'] || '',
        query: req.query,
      });
      if (!verdict.ok) {
        // أحداث غير معاملات (refund/void/non-completed) تُقبل بصمت — لا تعيد 500 للبوابة
        if (verdict.reason === 'IGNORED_EVENT') return res.json({ received: true, ignored: true });
        throw new HttpError(400, 'BAD_WEBHOOK_SIGNATURE', 'توقيع الويب هوك غير صحيح');
      }
      if (!verdict.paid) return res.json({ received: true, paid: false });

      const intent = await db.get('payment_intents', String(verdict.ref || ''));
      if (!intent) throw new HttpError(404, 'INTENT_NOT_FOUND', 'مرجع الدفع غير معروف');

      // مطابقة المبلغ مع النية المسجلة — أي فرق يُرفض (سعرنا من قاعدة البيانات فقط)
      const expectedCents = Math.round(intent.amount * 100);
      if (!Number.isFinite(verdict.amountCents) || verdict.amountCents !== expectedCents) {
        throw new HttpError(400, 'AMOUNT_MISMATCH', 'مبلغ الويب هوك لا يطابق المبلغ المطلوب');
      }

      const out = await paymentsService.processPaid(db, ctx, { intent, providerRef: verdict.provider_ref });
      res.json({ received: true, processed: !out.duplicate, duplicate: out.duplicate });
    })
  );

  return r;
};
