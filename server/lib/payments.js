'use strict';

/**
 * واجهة الدفع — تحصيل يدوي بالتحويلات وتفعيل يدوي (قرار المالك):
 * لا بوابات دفع أونلاين ولا ويب هوك — صاحب المحل يحوّل قيمة الاشتراك على
 * InstaPay / المحفظة وفق «تعليمات الدفع» في إعدادات المنصة، وأدمن المنصة
 * يراجع التحويل ويعلّم «تم الدفع» فيصدر فاتورة ويمتد الاشتراك شهرًا.
 * طلبات العملاء تُدفع في المحل (كاش/بطاقة) أو تُسجل من شاشة POS.
 *
 * الفاتورة (D7): رقم عشوائي غير محفوظ كان معناه أن نفس الاشتراك يطلع له رقم
 * مختلف كل نداء، بلا سجل ولا ضمان تفرد. دلوقتي كل فاتورة وثيقة محفوظة،
 * ورقمها تسلسلي لكل مستأجر، وبيتولّد مرة واحدة: إعادة النداء بنفس المفتاح
 * بترجع نفس الفاتورة بنفس الرقم.
 */

const crypto = require('crypto');
const money = require('./money');
const idempotency = require('./idempotency');
const tz = require('./tz');

const INVOICES = 'invoices';
const COUNTERS = 'invoice_counters';
const CURRENCIES = new Set(['EGP', 'SAR', 'AED', 'USD', 'EUR']);

/** رقم الفاتورة: تسلسلي لكل مستأجر، مقروء، وفريد داخل المستأجر */
function invoiceNo(period, seq) {
  return `INV-${period}-${String(seq).padStart(4, '0')}`;
}

function invoiceId(tenantId, key) {
  return crypto.createHash('sha256').update(`${tenantId}:${key}`).digest('hex').slice(0, 48);
}

function monthPeriod(now = Date.now()) {
  return String(tz.dayKey(now, tz.DEFAULT_TZ)).slice(0, 7).replace('-', '');
}

/**
 * إنشاء فاتورة محفوظة مرة واحدة.
 * `amount_minor` بالقروش (وحدة الحساب داخل الخادم).
 * المفتاح الافتراضي (المستأجر + الشهر + عدد الأشهر) معناه: نفس الاشتراك في نفس
 * الشهر بيرجع نفس الفاتورة، مش فاتورة جديدة برقم جديد.
 */
async function createInvoice(db, { tenant_id = 'platform', amount_minor, currency = 'EGP', description = '', months = 1, idempotency_key = null } = {}) {
  const tenant = String(tenant_id || 'platform');
  const amount = money.assertMinor(amount_minor, 'invoice amount');
  const cur = CURRENCIES.has(String(currency)) ? String(currency) : 'EGP';
  const period = monthPeriod();
  const key = String(idempotency_key || `${tenant}:${period}:${months}`);
  const id = invoiceId(tenant, key);

  const existing = await db.get(INVOICES, id);
  if (existing) return existing;

  try {
    return await db.runTransaction(async (tx) => {
      // القراءات قبل الكتابات (عقد معاملات Firestore)
      const prior = await tx.get(INVOICES, id);
      if (prior) return prior;
      const counter = await tx.get(COUNTERS, tenant);
      const seq = Number.isInteger(counter && counter.next_seq) && counter.next_seq > 0 ? counter.next_seq : 1;
      const now = Date.now();
      const doc = {
        id,
        tenant_id: tenant,
        invoice_no: invoiceNo(period, seq),
        seq,
        period,
        amount,
        currency: cur,
        months: Math.max(1, Math.min(12, Math.floor(Number(months) || 1))),
        description: String(description || '').slice(0, 200),
        idempotency_key: key,
        created_at: now,
      };
      tx.set(COUNTERS, tenant, { tenant_id: tenant, next_seq: seq + 1, updated_at: now });
      tx.create(INVOICES, id, doc);
      return doc;
    });
  } catch (err) {
    // سباق على نفس المفتاح: اللي كسب حط الفاتورة، والتاني بيقراها
    if (idempotency.isAlreadyExists(err)) {
      const prior = await db.get(INVOICES, id);
      if (prior) return prior;
    }
    throw err;
  }
}

function createPaymentProvider(env, db) {
  return {
    provider: 'manual',
    createInvoice: (input = {}) => createInvoice(db, input),
  };
}

module.exports = { createPaymentProvider, createInvoice, invoiceNo, monthPeriod, INVOICES, COUNTERS };
