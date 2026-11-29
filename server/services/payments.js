'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const adminService = require('./admin');
const auditService = require('./audit');

/**
 * نوايا الدفع (payment intents) — حلقة الوصل بين الجلسة والويب هوك:
 * عند إنشاء جلسة دفع تُسجَّل نية في قاعدة البيانات بمبلغ محسوم خادميًا،
 * وعند نجاح الويب هوك تُنفَّذ الأثر (تفعيل اشتراك / تعليم طلب مدفوعًا)
 * بعد مطابقة المبلغ — دون أي ثقة بما يصل من البوابة أو من العميل.
 * التنفيذ آمن للتكرار (idempotent): النية المدفوعة لا تُنفَّذ مرتين.
 */

const KINDS = ['subscription', 'order'];

async function createIntent(db, { kind, shopId = null, orderId = null, months = null, amount, currency = 'EGP', provider }) {
  if (!KINDS.includes(kind)) throw new HttpError(400, 'INVALID_INTENT', 'نوع نية الدفع غير صحيح');
  const amountNum = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(amountNum) || amountNum <= 0) throw new HttpError(400, 'INVALID_AMOUNT', 'مبلغ الدفع غير صحيح');
  const id = 'PI-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const intent = {
    id,
    kind,
    shop_id: shopId || null,
    order_id: orderId || null,
    months: months ? Math.max(1, Math.min(12, Number(months) || 1)) : null,
    amount: amountNum,
    currency,
    provider,
    status: 'pending',
    created_at: Date.now(),
  };
  await db.set('payment_intents', id, intent);
  return intent;
}

/** تنفيذ الدفع الناجح — يستدعى من الويب هوك بعد التحقق من التوقيع ومطابقة المبلغ */
async function processPaid(db, ctx, { intent, providerRef = null }) {
  if (!intent || intent.status === 'paid') return { duplicate: true };
  const now = Date.now();
  const invoice = { invoice_no: intent.id, amount: intent.amount, currency: intent.currency, provider: intent.provider, paid_at: now };

  if (intent.kind === 'subscription' && intent.shop_id) {
    const shop = await db.get('shops', intent.shop_id);
    if (shop) {
      const months = Math.max(1, Math.min(12, intent.months || 1));
      const out = await adminService.markPaid(db, intent.shop_id, { months, invoice });
      auditService.log(db, { shop_id: intent.shop_id, role: 'system' }, 'payment.webhook_paid', `اشتراك ${months} شهر عبر ${intent.provider} — ${intent.id}`).catch(() => {});
      // فاتورة بريدية للمالك (NOTIF-03) — fire and forget
      invoiceEmail(ctx, db, intent.shop_id, { ...invoice, months, paid_until: out.paid_until }, shop).catch(() => {});
    }
  } else if (intent.kind === 'order' && intent.order_id) {
    const order = await db.get('orders', intent.order_id);
    if (order && order.payment_status !== 'paid') {
      await db.update('orders', intent.order_id, {
        payment_status: 'paid',
        payment_method: 'online',
        payment_ref: intent.id,
        paid_at: now,
      });
    }
  }

  await db.update('payment_intents', intent.id, { status: 'paid', provider_ref: providerRef || null, paid_at: now });
  return { duplicate: false, invoice };
}

/** بريد الفاتورة للمالك — نفس قالب فاتورة لوحة الأدمن */
async function invoiceEmail(ctx, db, shopId, invoice, shop) {
  try {
    if (!ctx || !ctx.mailer) return;
    const mems = await db.query('memberships', [
      { field: 'shop_id', value: shopId },
      { field: 'role', value: 'owner' },
    ]);
    let email = shop.owner_email;
    if (!email && mems[0]) {
      const u = await db.get('users', mems[0].user_id);
      email = u && u.email;
    }
    if (!email) return;
    const tpl = require('../lib/mailTemplates');
    await ctx.mailer.send({
      to: email,
      ...tpl.invoice(
        shop.name || '',
        invoice.invoice_no,
        invoice.months || 1,
        invoice.amount,
        new Date(invoice.paid_until).toLocaleDateString('ar-EG')
      ),
    });
  } catch {
    /* البريد لا يُسقط تنفيذ الدفع */
  }
}

/** عنوان أساس للروابط الراجعة: PUBLIC_BASE_URL إن وُجد وإلا يُشتق من الطلب نفسه */
function baseUrlOf(req, env = {}) {
  const configured = String(env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  return `${String(proto).split(',')[0].trim()}://${host}`;
}

module.exports = { createIntent, processPaid, baseUrlOf };
