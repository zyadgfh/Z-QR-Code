'use strict';

/**
 * بوابات الدفع (توسعة BIZ-01 — الجسر من التحصيل اليدوي إلى الأونلاين):
 * - manual (الافتراضي): تحصيل يدوي — الأدمن يعلم «تم الدفع» ويُصدر فاتورة كما هو.
 * - stripe: Checkout Session عبر REST + تحقق توقيع الويب هوك (HMAC-SHA256 على الجسم الخام).
 * - paymob (مصر): auth token → ecommerce order → payment key → iframe،
 *   وتحقق HMAC-SHA512 على الحقول العشرين الرسمية بحسب وثائق Paymob.
 * المفاتيح من متغيرات البيئة فقط؛ غيابها يعطّل الأونلاين بصمت (online=false)
 * ويبقى التحصيل اليدوي واللوحات تعمل كما هي دون أي تغيير.
 *
 * قاعدة الأمان: السعر لا يُقبل من العميل أبدًا — المبلغ يُحسم من قاعدة البيانات
 * عند إنشاء «نية الدفع»، والويب هوك يقارن المبلغ الوارد بها قبل التنفيذ.
 */

const crypto = require('crypto');

const STRIPE_API = 'https://api.stripe.com/v1';
const PAYMOB_BASE_DEFAULT = 'https://accept.paymob.com';

/** حقول HMAC الرسمية لويب هوك معاملات Paymob — بالترتيب وبإملائها الأصلي (error_occured) */
const PAYMOB_HMAC_FIELDS = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction',
  'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded',
  'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending',
  'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success',
];

function stripeConfigured(env) {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
}

function paymobConfigured(env) {
  return Boolean(env.PAYMOB_API_KEY && env.PAYMOB_INTEGRATION_ID && env.PAYMOB_IFRAME_ID && env.PAYMOB_HMAC_SECRET);
}

/** مقارنة زمنية ثابتة لسلاسل hex متساوية الطول */
function safeEqualHex(expected, received) {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(received || ''));
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------- Stripe ----------

async function stripeCreateCheckout(env, p) {
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('client_reference_id', p.reference);
  params.set('success_url', p.successUrl);
  params.set('cancel_url', p.cancelUrl);
  params.set('line_items[0][quantity]', '1');
  params.set('line_items[0][price_data][currency]', p.currency.toLowerCase());
  params.set('line_items[0][price_data][unit_amount]', String(p.amountCents));
  params.set('line_items[0][price_data][product_data][name]', p.description.slice(0, 120));
  params.set('metadata[reference]', p.reference);
  const res = await fetch(`${STRIPE_API}/checkout/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: params,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.url) {
    throw new Error(json.error && json.error.message ? `stripe: ${json.error.message}` : 'stripe: فشل إنشاء جلسة الدفع');
  }
  return { checkout_url: json.url, provider_ref: json.id };
}

/**
 * تحقق توقيع Stripe من الترويسة `stripe-signature: t=...,v1=...`
 * — HMAC-SHA256 على `${timestamp}.${الجسم الخام}` + رفض التواقيع الأقدم من 5 دقائق.
 */
function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300) {
  if (!rawBody || !header || !secret) return false;
  const parts = {};
  for (const chunk of String(header).split(',')) {
    const i = chunk.indexOf('=');
    if (i > 0) parts[chunk.slice(0, i).trim()] = chunk.slice(i + 1).trim();
  }
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(Date.now() - t * 1000) > toleranceSec * 1000) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return safeEqualHex(expected, v1);
}

// ---------- Paymob ----------

async function paymobPost(env, path, body) {
  const base = (env.PAYMOB_BASE_URL || PAYMOB_BASE_DEFAULT).replace(/\/$/, '');
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json || (!json.id && !json.token)) throw new Error(`paymob ${path}: ${res.status}`);
  return json;
}

async function paymobCreateCheckout(env, p) {
  const base = (env.PAYMOB_BASE_URL || PAYMOB_BASE_DEFAULT).replace(/\/$/, '');
  const auth = await paymobPost(env, '/api/auth/tokens', { api_key: env.PAYMOB_API_KEY });
  const order = await paymobPost(env, '/api/ecommerce/orders', {
    auth_token: auth.token,
    delivery_needed: false,
    amount_cents: p.amountCents,
    currency: p.currency,
    merchant_order_id: p.reference,
    items: [{ name: p.description.slice(0, 60), amount_cents: p.amountCents, description: p.description.slice(0, 200), quantity: 1 }],
  });
  const billing = p.billing || {};
  const key = await paymobPost(env, '/api/acceptance/payment_keys', {
    source_data: { identifier: env.PAYMOB_INTEGRATION_ID, subtype: 'INTEGRATION' },
    amount_cents: p.amountCents,
    currency: p.currency,
    order: order.id,
    redirection_url: p.successUrl,
    billing_data: {
      first_name: (billing.first_name || 'عميل').slice(0, 60),
      last_name: (billing.last_name || 'QR Menu').slice(0, 60),
      phone_number: billing.phone || '+201000000000',
      email: billing.email || 'customer@qrmenu.app',
      street: 'NA', city: 'NA', country: 'NA', state: 'NA', building: 'NA', floor: 'NA', apartment: 'NA', postal_code: 'NA',
    },
  });
  return {
    checkout_url: `${base}/api/acceptance/iframes/${env.PAYMOB_IFRAME_ID}?payment_token=${key.token}`,
    provider_ref: String(order.id),
  };
}

/** تجميع الحقول العشرين من جسم المعاملة بالترتيب الرسمي (الحقول المفقودة تُعامل كسلسلة فارغة) */
function paymobHmacString(obj) {
  return PAYMOB_HMAC_FIELDS.map((f) => {
    let v = f.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
    if (v === undefined || v === null) v = '';
    return String(v);
  }).join('');
}

/** HMAC-SHA512 للمعاملة — يُقبل من جسم الويب هوك أو الاستعلام أو الترويسة */
function verifyPaymobSignature(obj, receivedHmac, secret) {
  if (!obj || !secret || !receivedHmac) return false;
  const expected = crypto.createHmac('sha512', secret).update(paymobHmacString(obj)).digest('hex');
  return safeEqualHex(expected, String(receivedHmac).toLowerCase());
}

// ---------- المصنع الموحد ----------

/**
 * مزوّد الدفع النشط: PAYMENT_PROVIDER=stripe|paymob — يبقى 'manual' إن لم تكتمل
 * مفاتيح المزوّد المختار (فشل صامت آمن بدل انهيار الخدمة).
 */
function createPaymentProvider(env) {
  const wanted = String(env.PAYMENT_PROVIDER || 'manual').trim().toLowerCase();
  const online =
    wanted === 'stripe' ? (stripeConfigured(env) ? 'stripe' : null) :
    wanted === 'paymob' ? (paymobConfigured(env) ? 'paymob' : null) :
    null;

  return {
    provider: online || 'manual',
    online: Boolean(online),

    /** الفاتورة اليدوية (السلوك القديم — تستخدمها لوحة الأدمن كما هي) */
    async createInvoice({ amount, currency = 'EGP', description }) {
      const invoiceNo = `INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      return { provider: 'manual', invoice_no: invoiceNo, amount, currency, description };
    },

    /**
     * إنشاء جلسة دفع أونلاين — reference هو معرف «نية الدفع» من قاعدة البيانات،
     * يرتد في الويب هوك لتنفيذ الأثر بدون أي مبلغ أو معرف يأتي من العميل.
     */
    async createCheckout({ amount, currency = 'EGP', description, reference, successUrl, cancelUrl, billing }) {
      if (!online) throw new Error('PAYMENTS_NOT_CONFIGURED');
      const amountCents = Math.round(Number(amount) * 100);
      if (!Number.isFinite(amountCents) || amountCents <= 0) throw new Error('INVALID_AMOUNT');
      const p = { amountCents, currency, description: String(description || 'QR Menu'), reference, successUrl, cancelUrl, billing };
      const out = online === 'stripe' ? await stripeCreateCheckout(env, p) : await paymobCreateCheckout(env, p);
      return { provider: online, ...out };
    },

    /**
     * تحقق الويب هوك: يرجع { ok:true, paid, ref, amountCents, provider_ref }
     * أو { ok:false, reason } مع IGNORED_EVENT للأحداث غير المعاملات (تُقبل بـ 200).
     */
    verifyWebhook(providerName, { rawBody, body, header, query } = {}) {
      const name = String(providerName || '').toLowerCase();
      if (name !== online) return { ok: false, reason: 'PROVIDER_MISMATCH' };

      if (online === 'stripe') {
        if (!verifyStripeSignature(rawBody, header, env.STRIPE_WEBHOOK_SECRET)) return { ok: false, reason: 'BAD_SIGNATURE' };
        const evt = body || {};
        if (evt.type !== 'checkout.session.completed') return { ok: false, reason: 'IGNORED_EVENT' };
        const sess = (evt.data && evt.data.object) || {};
        return {
          ok: true,
          paid: sess.payment_status ? sess.payment_status === 'paid' : true,
          ref: sess.client_reference_id || (sess.metadata && sess.metadata.reference) || '',
          amountCents: sess.amount_total != null ? Number(sess.amount_total) : NaN,
          provider_ref: String(sess.id || ''),
        };
      }

      if (online === 'paymob') {
        const obj = body && body.obj ? body.obj : body || {};
        const received = (body && body.hmac) || (query && query.hmac) || header || '';
        if (!verifyPaymobSignature(obj, received, env.PAYMOB_HMAC_SECRET)) return { ok: false, reason: 'BAD_SIGNATURE' };
        if (body && body.type && body.type !== 'TRANSACTION') return { ok: false, reason: 'IGNORED_EVENT' };
        return {
          ok: true,
          paid: obj.success === true && obj.pending !== true,
          ref: (obj.order && obj.order.merchant_order_id) || '',
          amountCents: obj.amount_cents != null ? Number(obj.amount_cents) : NaN,
          provider_ref: String(obj.id || ''),
        };
      }

      return { ok: false, reason: 'NO_PROVIDER' };
    },
  };
}

module.exports = {
  createPaymentProvider,
  // مكشوفة للفحص والاختبار فقط
  verifyStripeSignature,
  verifyPaymobSignature,
  paymobHmacString,
};
