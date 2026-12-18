'use strict';

/**
 * الفواتير اليدوية للاشتراكات: مفيش بوابة دفع ولا خصم تلقائي (قرار المالك،
 * docs/IMPLEMENTATION_PLAN.md §3). الأدمن بيسجل الدفعة اللي وصلت فعلًا —
 * المبلغ وطريقة الدفع والمرجع والفترة اللي بتغطيها — والخادم بيمدد `paid_until`
 * من الدفعة نفسها، والكافيه بيشوف إيصالها في لوحته.
 *
 * كل مبلغ بيتخزن ويُحسب بالقروش (server/lib/money.js) ولا يُقبل كسر قرش.
 */

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const money = require('../lib/money');
const plans = require('../lib/plans');
const shops = require('./shops');
const shopStatus = require('../lib/shopStatus');

const COLLECTION = 'platform_payments';
const DAY = 86400000;
const MAX_MONTHS = 24;

/** طرق التحصيل اليدوي في السوق المصري — لا بوابة، لا كارت محفوظ */
const METHODS = [
  { id: 'instapay', label_ar: 'إنستاباي', label_en: 'InstaPay' },
  { id: 'vodafone_cash', label_ar: 'فودافون كاش', label_en: 'Vodafone Cash' },
  { id: 'cash', label_ar: 'كاش', label_en: 'Cash' },
  { id: 'bank_transfer', label_ar: 'تحويل بنكي', label_en: 'Bank transfer' },
  // تمديد إداري/إعفاء: مبلغ صفر بسبب مكتوب، وبيظهر في سجل الدفعات كتمديد
  { id: 'waived', label_ar: 'إعفاء / تمديد إداري', label_en: 'Waived / extension' },
];

function methodOf(id) {
  const key = String(id || '').trim().toLowerCase();
  return METHODS.find((m) => m.id === key) || null;
}

function monthsOf(v, fallback = 1) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Math.floor(Number(v));
  if (!Number.isInteger(n) || n < 1 || n > MAX_MONTHS)
    throw new HttpError(400, 'INVALID_MONTHS', `عدد الأشهر من 1 لـ ${MAX_MONTHS}`);
  return n;
}

/** المبلغ بالقروش: `amount_minor` صريح، أو `amount` بالجنيه زي باقي الواجهة */
function amountOf(body, { allowZero = false } = {}) {
  const raw = body && (body.amount_minor !== undefined ? body.amount_minor : body.amount);
  let minor;
  if (raw === undefined || raw === null || raw === '') minor = allowZero ? 0 : null;
  else if (body.amount_minor !== undefined) {
    if (!money.isMinor(raw)) throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ لازم يكون عددًا صحيحًا بالقروش');
    minor = raw;
  } else minor = money.parse(raw);
  if (minor === null) throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ غير صحيح (بالجنيه، بحد أقصى قرشين)');
  if (!money.isMinor(minor) || minor < 0 || minor > money.MAX_MINOR)
    throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ خارج المدى المسموح');
  if (minor === 0 && !allowZero) throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ لازم يكون أكبر من صفر');
  return minor;
}

function paymentId(shopId, key) {
  if (!key) return `pay_${crypto.randomUUID().slice(0, 18)}`;
  return `pay_${crypto.createHash('sha256').update(`${shopId}:${key}`).digest('hex').slice(0, 24)}`;
}

function shape(row) {
  return {
    id: row.id,
    shop_id: row.shop_id,
    kind: row.kind || 'payment',
    amount: money.isMinor(row.amount) ? row.amount : money.fromMajor(row.amount) || 0,
    currency: row.currency || 'EGP',
    method: row.method,
    method_label_ar: row.method_label_ar || null,
    method_label_en: row.method_label_en || null,
    reference: row.reference || null,
    note: row.note || null,
    months: row.months || 1,
    period_start: row.period_start || null,
    period_end: row.period_end || null,
    plan: row.plan || null,
    invoice_no: row.invoice_no || null,
    recorded_by_email: (row.recorded_by && row.recorded_by.email) || null,
    recorded_at: row.recorded_at || null,
  };
}

/**
 * تسجيل دفعة وتمديد الفترة منها.
 * الترتيب: تحقق → فاتورة → وثيقة الدفعة → تمديد المحل. أي فشل قبل التمديد
 * معناه إن المحل مااتغيرش.
 */
async function recordPayment(db, shopId, body = {}, actor = {}, ctx = {}) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const method = methodOf(body.method);
  if (!method) {
    throw new HttpError(400, 'INVALID_METHOD', 'طريقة الدفع غير معروفة', { methods: METHODS.map((m) => m.id) });
  }
  const isWaived = method.id === 'waived';
  const amount = amountOf(body, { allowZero: isWaived });
  const months = monthsOf(body.months);
  const reference = asStr(body.reference, { max: 120 }) || null;
  const note = asStr(body.note, { max: 300 }) || null;
  const currency = String(shop.currency || 'EGP').toUpperCase();

  const now = Date.now();
  const periodStart = Math.max(now, Number(shop.paid_until) || 0);
  const periodEnd = periodStart + months * shops.PAID_DAYS * DAY;

  const id = paymentId(shopId, body.idempotency_key);
  const existing = await db.get(COLLECTION, id);
  if (existing) return shape(existing);

  let invoice = null;
  if (amount > 0 && ctx.payments) {
    invoice = await ctx.payments.createInvoice({
      tenant_id: shopId,
      amount_minor: amount,
      currency,
      months,
      description: `${plans.planOf(shop).name_ar} — ${months} شهر (${method.label_ar})`,
      idempotency_key: id,
    });
  }

  const row = {
    id,
    shop_id: shopId,
    kind: isWaived ? 'extension' : 'payment',
    amount,
    currency,
    method: method.id,
    method_label_ar: method.label_ar,
    method_label_en: method.label_en,
    reference,
    note,
    months,
    period_start: periodStart,
    period_end: periodEnd,
    plan: plans.planOf(shop).id,
    invoice_id: invoice ? invoice.id : null,
    invoice_no: invoice ? invoice.invoice_no : null,
    recorded_by: { id: actor.id || null, email: actor.email || null, role: actor.role || null },
    recorded_at: now,
  };
  await db.set(COLLECTION, id, row);
  await db.update('shops', shopId, { paid_until: periodEnd, locked: false });
  shopStatus.invalidate(shopId);
  require('../lib/menuCache').invalidate(db, shopId);
  // إشعار التفعيل (تيليجرام + FCM) — بلا انتظار وبلا ما يسقط تسجيل الدفعة
  require('./subscriptionLifecycle')
    .paymentRecorded(ctx, shopId, { paidUntil: periodEnd, months })
    .catch(() => {});
  return shape(row);
}

/** تمديد الفترة بلا فلوس (تسوية أو هدية) — بيتسجل كتمديد بمبلغ صفر وسبب */
async function extendPeriod(db, shopId, body = {}, actor = {}, ctx = {}) {
  const note = asStr(body.note || body.reason, { max: 300 });
  if (!note) throw new HttpError(400, 'REASON_REQUIRED', 'اكتب سبب التمديد');
  return recordPayment(db, shopId, { ...body, method: 'waived', amount: 0, note }, actor, ctx);
}

async function listPayments(db, shopId, { limit = 50 } = {}) {
  const rows = await db.query(COLLECTION, [{ field: 'shop_id', value: shopId }]);
  return rows
    .sort((a, b) => (b.recorded_at || 0) - (a.recorded_at || 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 50)))
    .map(shape);
}

async function getPayment(db, shopId, id) {
  const row = await db.get(COLLECTION, id);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الإيصال غير موجود');
  return shape(row);
}

/** استهلاك المحل الحالي مقابل حدود خطته */
async function usage(db, shop) {
  const [items, branches, memberships] = await Promise.all([
    db.query('items', [{ field: 'shop_id', value: shop.id }]),
    db.query('branches', [{ field: 'shop_id', value: shop.id }]),
    db.query('memberships', [{ field: 'shop_id', value: shop.id }]),
  ]);
  const ordersService = require('./orders');
  return {
    items: items.filter((i) => i.available !== false).length,
    branches: branches.length,
    staff: memberships.filter((m) => m.role !== 'owner' && m.active !== false).length,
    orders_this_month: await ordersService.monthOrderCount(db, shop),
  };
}

/**
 * ملخص الاشتراك للوحة: الخطة، حدودها، الاستهلاك، الحالة، والإيصالات.
 * كل الأرقام بتتحسب على الخادم — الواجهة بترسم بس.
 */
async function subscriptionSummary(db, shop, settings, { withPayments = true } = {}) {
  const lim = plans.limits(shop, settings);
  const state = shops.subscriptionState.stateOf(shop);
  const used = await usage(db, shop);
  const branchPlans = require('../lib/branchPlans');
  const planCatalog = require('../lib/planCatalog');
  return {
    ...state,
    module_access: planCatalog.shopModules(shop),
    plan: lim.plan,
    plan_name: { ar: lim.plan_name_ar, en: lim.plan_name_en },
    limits: {
      branches: lim.branches,
      staff: lim.staff,
      items: lim.items,
      orders_per_month: lim.orders_per_month,
      unlimited: lim.unlimited,
    },
    modules: lim.modules,
    usage: used,
    plans: plans.PLAN_IDS.map((id) => {
      const p = plans.PLANS[id];
      return {
        id: p.id,
        name_ar: p.name_ar,
        name_en: p.name_en,
        branches: p.branches,
        staff: p.staff,
        items: p.items,
        orders_per_month: p.orders_per_month,
        modules: p.modules,
        price: branchPlans.priceForBranches(settings, p.branches),
      };
    }),
    monthly_price: branchPlans.shopMonthlyPrice(shop, settings),
    payments: withPayments ? await listPayments(db, shop.id, { limit: 20 }) : undefined,
  };
}

/** عرض المال على الحدود: كل مبلغ بيطلع بالجنيه، والقروش جوّه بس */
function present(summary) {
  const moneyView = require('../lib/moneyView');
  return {
    ...summary,
    monthly_price: moneyView.optional(summary.monthly_price),
    plans: (summary.plans || []).map((p) => ({ ...p, price: moneyView.optional(p.price) })),
    payments: summary.payments === undefined
      ? undefined
      : (summary.payments || []).map((p) => ({ ...p, amount: moneyView.optional(p.amount) })),
  };
}

/** إيصال واحد بالجنيه للعرض */
function presentPayment(row) {
  const moneyView = require('../lib/moneyView');
  return { ...row, amount: moneyView.optional(row.amount) };
}

module.exports = {
  COLLECTION,
  METHODS,
  MAX_MONTHS,
  methodOf,
  recordPayment,
  extendPeriod,
  listPayments,
  getPayment,
  usage,
  subscriptionSummary,
  shape,
  present,
  presentPayment,
};
