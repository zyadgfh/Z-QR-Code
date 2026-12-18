'use strict';

const { HttpError } = require('../lib/errors');
const { asStr, asMinor, asInt } = require('../lib/validate');
const moneyView = require('../lib/moneyView');
const shops = require('./shops');
const { cursorFromRows } = require('../lib/cursor');
const paymentMethods = require('./paymentMethods');
const branchPlans = require('../lib/branchPlans');
const plans = require('../lib/plans');
const subscriptionState = require('../lib/subscriptionState');

// ---------- لوحة المنصة (الأدمن فقط) ----------

async function listShops(db, { q, archived } = {}) {
  let rows = await db.query('shops', []);
  // الأرشيف: افتراضيًا تُستثنى المحلات المؤرشفة؛ ?archived=1 يرجع المؤرشفة فقط
  rows = String(archived) === '1' ? rows.filter((s) => s.archived === true) : rows.filter((s) => s.archived !== true);
  // بحث اختياري بالاسم/الرابط/بريد المالك
  const needle = typeof q === 'string' ? q.trim().toLowerCase() : '';
  const mems = await db.query('memberships', [{ field: 'role', value: 'owner' }]);
  const users = await db.query('users', []);
  const usersById = new Map(users.map((u) => [u.id, u]));
  const ownerByShop = new Map();
  for (const m of mems) {
    if (!ownerByShop.has(m.shop_id)) {
      const u = usersById.get(m.user_id);
      if (u) ownerByShop.set(m.shop_id, u.email);
    }
  }
  if (needle) {
    rows = rows.filter((s) => {
      const owner = (s.owner_email || ownerByShop.get(s.id) || '').toLowerCase();
      return s.name.toLowerCase().includes(needle) || s.slug.toLowerCase().includes(needle) || owner.includes(needle);
    });
  }
  return rows
    .map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      phone: s.phone,
      logo_url: s.logo_url || null,
      menu_language: s.menu_language,
      table_count: s.table_count,
      currency: s.currency || 'EGP',
      plan: s.plan || 'free',
      plan_id: plans.planOf(s).id,
      plan_name_ar: plans.planOf(s).name_ar,
      plan_name_en: plans.planOf(s).name_en,
      plan_limits: plans.limits(s),
      branch_limit: branchPlans.branchLimit(s),
      custom_price: moneyView.optional(s.custom_price),
      owner_email: s.owner_email || ownerByShop.get(s.id) || null,
      created_at: s.created_at,
      trial_ends_at: s.trial_ends_at,
      paid_until: s.paid_until,
      trial_days_left: subscriptionState.daysLeft(s),
      days_left: subscriptionState.daysLeft(s),
      grace_until: subscriptionState.graceUntil(s),
      grace_days_left: subscriptionState.stateOf(s).grace_days_left,
      read_only: subscriptionState.stateOf(s).read_only,
      locked: s.locked,
      archived: s.archived === true,
      status: shops.statusOf(s),
    }))
    .sort((a, b) => b.created_at - a.created_at);
}

const SHOP_DETAIL_FIELDS = new Set([
  'name',
  'phone',
  'menu_language',
  'table_count',
  'logo_url',
  'default_eta_minutes',
  'delivery_fee',
  'hours',
  'theme',
  'receipt_note',
  'currency',
  'social',
  'tax_percent',
  'brand_color',
  'loyalty',
]);

async function getShopDetails(db, shopId) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  return {
    id: shop.id,
    slug: shop.slug,
    name: shop.name,
    phone: shop.phone,
    owner_email: shop.owner_email || null,
    menu_language: shop.menu_language,
    table_count: shop.table_count,
    logo_url: shop.logo_url || null,
    currency: shop.currency || 'EGP',
    plan: shop.plan || 'free',
    branch_limit: branchPlans.branchLimit(shop),
    custom_price: moneyView.optional(shop.custom_price),
    status: shops.statusOf(shop),
    archived: shop.archived === true,
    trial_ends_at: shop.trial_ends_at,
    paid_until: shop.paid_until || null,
    settings: {
      default_eta_minutes: shop.default_eta_minutes || null,
      delivery_fee: moneyView.amount(shop.delivery_fee || 0),
      hours: shop.hours || null,
      theme: shop.theme || null,
      receipt_note: shop.receipt_note || '',
      social: shop.social || null,
      tax_percent: shop.tax_percent || 0,
      brand_color: shop.brand_color || null,
      loyalty: shop.loyalty || null,
    },
  };
}

async function updateShopDetails(db, shopId, patch = {}) {
  const unknown = Object.keys(patch).filter((key) => !SHOP_DETAIL_FIELDS.has(key));
  if (unknown.length) throw new HttpError(400, 'UNKNOWN_SHOP_FIELD', `حقل متجر غير مسموح: ${unknown[0]}`);
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  await shops.updateSettings(db, shopId, patch);
  return getShopDetails(db, shopId);
}

async function listStaff(db, shopId) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  return shops.listStaff(db, shopId);
}

async function addStaff(db, shopId, body) {
  return shops.addStaff(db, shopId, body);
}

async function setStaffPerms(db, shopId, userId, patch) {
  await listStaff(db, shopId);
  return shops.setStaffPerms(db, shopId, userId, patch);
}

async function removeStaff(db, shopId, userId) {
  await listStaff(db, shopId);
  return shops.removeStaff(db, shopId, userId);
}

async function listOrders(db, shopId, { status, limit = 50, offset = 0, cursor = null } = {}) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const allowedStatuses = new Set(['pending', 'preparing', 'ready', 'done', 'cancelled']);
  if (status && !allowedStatuses.has(status)) throw new HttpError(400, 'INVALID_STATUS', 'حالة الطلب غير صحيحة');
  const parsedLimit = Number(limit);
  const safeLimit = limit === undefined || limit === null || limit === ''
    ? 50
    : Math.min(100, Math.max(1, Number.isFinite(parsedLimit) ? parsedLimit : 50));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const filters = [{ field: 'shop_id', value: shopId }];
  if (status) filters.push({ field: 'status', value: status });
  // المسار المفضّل: مؤشر صفحة (قراءة صفحة واحدة). offset لسه مدعوم للتوافق
  // مع أي عميل قديم، لكنه بيقرا كل وثيقة متخطّاة — والواجهة بقت على المؤشر.
  if (cursor && typeof db.queryOrdered === 'function') {
    const rows = await db.queryOrdered('orders', filters, {
      orderBy: 'created_at',
      direction: 'desc',
      limit: safeLimit + 1,
      after: cursor,
    });
    const total = typeof db.count === 'function' ? await db.count('orders', filters) : null;
    return {
      items: rows.slice(0, safeLimit),
      total,
      limit: safeLimit,
      offset: 0,
      next_cursor: cursorFromRows(rows, 'created_at', safeLimit),
    };
  }
  if (typeof db.queryPaged === 'function') {
    const page = await db.queryPaged('orders', filters, { limit: safeLimit, offset: safeOffset, orderBy: 'created_at', direction: 'desc' });
    return { items: page.items, total: page.total, limit: safeLimit, offset: safeOffset, next_cursor: cursorFromRows(page.items, 'created_at', safeLimit) };
  }
  let rows = await db.query('orders', filters);
  rows = rows.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  return { items: rows.slice(safeOffset, safeOffset + safeLimit), total: rows.length, limit: safeLimit, offset: safeOffset };
}

async function getOrder(db, shopId, orderId) {
  const order = await db.get('orders', orderId);
  if (!order || order.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  return order;
}

/** «تم الدفع»: يمد الاشتراك شهرًا من الأقصى بين الآن وتاريخ الانتهاء الحالي */
async function markPaid(db, shopId, { months = 1, invoice } = {}) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const now = Date.now();
  const base = Math.max(now, shop.paid_until || 0);
  const paidUntil = base + shops.PAID_DAYS * 86400000 * Math.max(1, Math.min(12, months));
  const out = await db.update('shops', shopId, { paid_until: paidUntil, locked: false });
  require('../lib/shopStatus').invalidate(shopId);
  require('../lib/menuCache').invalidate(db, shopId);
  return { ...out, invoice };
}

async function setLocked(db, shopId, locked) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const out = await db.update('shops', shopId, { locked: locked === true });
  require('../lib/shopStatus').invalidate(shopId);
  require('../lib/menuCache').invalidate(db, shopId);
  return out;
}

/**
 * خطة المحل (BIZ-02): الخطة بتتقرأ من جدول lib/plans.js — free/starter/growth/pro،
 * والأسماء القديمة (pro/basic/business) بتتحول للخطة المقابلة بدل ما تترفض.
 */
async function setPlan(db, shopId, plan) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (!plans.isValidPlan(plan)) {
    throw new HttpError(400, 'INVALID_PLAN', `الخطة لازم تكون واحدة من: ${plans.PLAN_IDS.join(', ')}`, {
      plans: plans.PLAN_IDS,
    });
  }
  const id = plans.normalizePlan(plan);
  const out = await db.update('shops', shopId, { plan: id });
  require('../lib/menuCache').invalidate(db, shopId);
  return out;
}

/**
 * Branch package of a cafe: how many branches it may run, and an optional
 * custom monthly price (used for more than 3 branches, agreed with support).
 */
async function setBranchPlan(db, shopId, body = {}) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const limit = asInt(body.branch_limit, { min: 1, max: branchPlans.HARD_MAX });
  if (!limit) throw new HttpError(400, 'INVALID_BRANCH_LIMIT', `عدد الفروع لازم يكون من 1 لـ ${branchPlans.HARD_MAX}`);
  const patch = { branch_limit: limit };
  if (body.custom_price !== undefined) {
    if (body.custom_price === null || body.custom_price === '' || Number(body.custom_price) === 0) patch.custom_price = null;
    else {
      const v = asMinor(body.custom_price);
      if (v === null || v <= 0) throw new HttpError(400, 'INVALID_PRICE', 'السعر الخاص مش صحيح');
      patch.custom_price = v;
    }
  }
  if (limit > branchPlans.SELF_SERVE_MAX && !(patch.custom_price || (body.custom_price === undefined && shop.custom_price)))
    throw new HttpError(400, 'CUSTOM_PRICE_REQUIRED', 'أكتر من 3 فروع محتاج سعر خاص متفق عليه مع الكافيه');
  const updated = await db.update('shops', shopId, patch);
  require('../lib/shopStatus').invalidate(shopId);
  return updated;
}

/** أرشفة/استعادة محل — الأرشفة تخفيه من الزبائن (404) ومن القائمة الافتراضية */
async function setArchived(db, shopId, archived) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const out = await db.update('shops', shopId, { archived: archived === true });
  require('../lib/shopStatus').invalidate(shopId);
  require('../lib/menuCache').invalidate(db, shopId);
  return out;
}

/** نظرة عامة على المنصة: مقاييس المحلات والطلبات والإيراد المتوقع */
async function overview(db) {
  const tz = require('../lib/tz');
  const now = Date.now();
  const today = tz.zonedParts(now, tz.DEFAULT_TZ);
  const dayStartMs = tz.zonedToUtc(today.year, today.month, today.day, 0, 0, tz.DEFAULT_TZ);
  const monthStartMs = tz.monthStartMs(tz.DEFAULT_TZ, now);
  // عدّ بـ count() (قراءة واحدة لكل 1000 مدخل فهرس) بدل تحميل كل طلبات الشهر (PERF-02)
  const countOf = (c, filters) => (typeof db.count === 'function' ? db.count(c, filters) : db.query(c, filters).then((r) => r.length));
  const [rows, ordersToday, ordersMonth, itemsTotal, settings] = await Promise.all([
    db.query('shops', []),
    countOf('orders', [{ field: 'created_at', op: '>=', value: dayStartMs }]),
    countOf('orders', [{ field: 'created_at', op: '>=', value: monthStartMs }]),
    countOf('items', []),
    getSettings(db),
  ]);
  const live = rows.filter((s) => s.archived !== true);
  const counts = { free: 0, starter: 0, growth: 0, pro: 0, trial: 0, active: 0, grace: 0, suspended: 0 };
  for (const s of live) {
    counts[plans.planOf(s).id] += 1;
    const st = shops.statusOf(s);
    counts[st] = (counts[st] || 0) + 1;
  }
  return {
    shops_total: live.length,
    shops_free: counts.free,
    shops_starter: counts.starter,
    shops_growth: counts.growth,
    shops_pro: counts.pro,
    shops_trial: counts.trial,
    shops_active: counts.active,
    shops_grace: counts.grace,
    shops_suspended: counts.suspended,
    // اسم قديم محفوظ للتوافق: الموقوفون = suspended
    shops_locked: counts.suspended,
    shops_archived: rows.length - live.length,
    orders_today: ordersToday,
    orders_month: ordersMonth,
    items_total: itemsTotal,
    // كل محل مشترك بسعر باقته هو (الخطة المجانية/التجربة مش داخلة الإيراد)
    mrr_estimate: moneyView.amount(
      live
        .filter((s) => plans.planOf(s).id !== 'free')
        .reduce((sum, s) => sum + (branchPlans.shopMonthlyPrice(s, settings) || 0), 0)
    ),
    monthly_price: moneyView.optional(settings.monthly_price),
  };
}

/** إعادة تعيين كلمة مرور المالك: كلمة مولدة (أو مقدمة) تُعرض مرة واحدة + إبطال جلساته */
async function resetOwnerPassword(db, shopId, password) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const mems = await db.query('memberships', [
    { field: 'shop_id', value: shopId },
    { field: 'role', value: 'owner' },
  ]);
  let user = mems[0] ? await db.get('users', mems[0].user_id) : null;
  if (!user && shop.owner_email) {
    const users = await db.query('users', [{ field: 'email', value: shop.owner_email }]);
    user = users[0];
  }
  if (!user) throw new HttpError(404, 'NO_OWNER', 'لا يوجد مالك مرتبط بهذا المحل');
  let pw;
  let generated = false;
  if (typeof password === 'string' && password.length > 0) {
    if (password.length < 8) throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة السر لازم تكون 8 حروف أو أكتر');
    pw = password;
  } else {
    pw = genPassword();
    generated = true;
  }
  const { hashPassword } = require('../lib/auth');
  await db.update('users', user.id, {
    password_hash: hashPassword(pw),
    token_version: (user.token_version || 0) + 1,
    // الأدمن يعرف الكلمة الآن → المالك يُجبر على تغييرها عند أول دخول (SEC-08 + BUG-02)
    must_change_password: true,
  });
  return { email: user.email, password: pw, generated };
}

/** كلمة مرور مقروءة 3×4 من حروف بلا ملتبسات */
function genPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const pick = (n) => {
    let s = '';
    for (let i = 0; i < n; i++) s += alphabet[require('crypto').randomInt(alphabet.length)]; // CSPRNG (SEC-08)
    return s;
  };
  return `${pick(4)}-${pick(4)}-${pick(4)}`;
}

// ---------- إعدادات المنصة ----------

// ملاحظة أمان/ملكية: مفيش أي رقم دفع أو سعر ثابت هنا. كل حاجة السوبر أدمن بيدخلها
// من إعدادات المنصة؛ ولو مش موجودة، الواجهة بتقول «تواصل مع الدعم» ومحدش بياخد فلوس.
const DEFAULT_SETTINGS = {
  // نص عام بدون أي رقم أو سعر — الأرقام بتتضاف من إعدادات المنصة
  payment_instructions: 'حوّل مبلغ الاشتراك على الطريقة اللي تختارها، ثم ارفع صورة التحويل وسيتم التفعيل خلال دقائق.',
  payment_instructions_en: 'Transfer the subscription amount with the method you choose, then upload the receipt and it will be activated shortly.',
  // طرق دفع الاشتراك: كل طريقة ليها أكتر من رقم/حساب
  payment_methods: [],
  // الباقات الشهرية فقط (قرار المالك): سعر لكل عدد فروع
  plans: [],
  // النسخ الاحتياطي: الاعتماديات بتتسجل هنا (السوبر أدمن) بدل ما تتضبط في الاستضافة
  google_oauth_client_id: '',
  google_oauth_client_secret_set: false,
  backup_enabled: false,
  backup_cron_limit: 5,
  settings_rev: 0,
  support_whatsapp: '',
  free_item_limit: 50,
  free_order_limit: 200,
  // هوية المنصة العامة (D7) — تظهر في الصفحات القانونية والتذييل
  platform_name: 'QR Menu',
  platform_description: 'منصة قوائم المطاعم برمز QR — منيو وطلبات وفروع وولاء للمحلات',
  support_email: '',
  default_language: 'ar',
  shop_creation_enabled: true,
  admin_telegram_chat_id: '',
};

async function getSettings(db) {
  const s = await db.get('platform_settings', 'default');
  if (!s) {
    const out = { ...DEFAULT_SETTINGS };
    await db.set('platform_settings', 'default', { ...out, updated_at: Date.now() });
    return out;
  }
  // ترحيل تلقائي للإعدادات القديمة: كانت بتحفظ الأسعار كأرقام منفصلة (399/599/799).
  // من غير الترحيل ده، أول نشر بعد تحويل الأسعار لباقات بيخلي السعر null ويقفل طلبات
  // الدفع على كافيه شغال — فالقراءة بتبني الباقات من الأرقام القديمة لو مفيش باقات.
  let plans = Array.isArray(s.plans) ? s.plans : [];
  if (!plans.length) {
    plans = [
      [1, s.monthly_price],
      [2, s.price_2_branches],
      [3, s.price_3_branches],
    ]
      .map(([branches, price]) => ({ branches, price: Math.round(Number(price)) }))
      .filter((p) => Number.isFinite(p.price) && p.price > 0);
  }
  // إعدادات قديمة مالهاش طرق دفع مسجلة، بس فيها تعليمات فيها أرقام التحويل.
  // بنعرض طريقة واحدة «الطريقة المعتادة» من غير أي رقم مخترع، عشان صاحب الكافيه
  // يفضل قادر يبعت إثبات دفع لحد ما السوبر أدمن يضيف الطرق الحقيقية.
  let legacyMethods = Array.isArray(s.payment_methods) ? s.payment_methods : [];
  if (!legacyMethods.length && String(s.payment_instructions || '').trim()) {
    legacyMethods = [
      { id: 'legacy', kind: 'other', label_ar: 'الطريقة المعتادة', label_en: 'Usual method', values: [], note_ar: '', note_en: '', enabled: true, sort: 1 },
    ];
  }
  const priceFor = (branches) => {
    const hit = plans.find((p) => Number(p.branches) === branches);
    const v = hit ? Number(hit.price) : null;
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  return {
    // الأسعار بتُشتق من الباقات؛ مفيش قيمة افتراضية
    monthly_price: priceFor(1),
    price_2_branches: priceFor(2),
    price_3_branches: priceFor(3),
    plans: plans
      .map((p) => ({ branches: Math.floor(Number(p.branches)), price: Math.round(Number(p.price)) }))
      .filter((p) => Number.isInteger(p.branches) && p.branches >= 1 && Number.isFinite(p.price) && p.price > 0)
      .sort((a, b) => a.branches - b.branches),
    payment_methods: legacyMethods,
    // معرّف OAuth عادي (مش سر). السر نفسه عمره ما بيرجع — بس علم إنه متسجل.
    google_oauth_client_id: s.google_oauth_client_id || '',
    google_oauth_client_secret_set: Boolean(s.google_oauth_client_secret_enc),
    backup_enabled: s.backup_enabled === true,
    backup_cron_limit: Math.max(1, Math.min(20, Number(s.backup_cron_limit) || 5)),
    settings_rev: Number(s.settings_rev) || 0,
    support_whatsapp: s.support_whatsapp || '',
    payment_instructions: s.payment_instructions || DEFAULT_SETTINGS.payment_instructions,
    payment_instructions_en: s.payment_instructions_en || DEFAULT_SETTINGS.payment_instructions_en,
    free_item_limit: s.free_item_limit ?? DEFAULT_SETTINGS.free_item_limit,
    free_order_limit: s.free_order_limit ?? DEFAULT_SETTINGS.free_order_limit,
    platform_name: s.platform_name ?? DEFAULT_SETTINGS.platform_name,
    platform_description: s.platform_description ?? DEFAULT_SETTINGS.platform_description,
    support_email: s.support_email ?? '',
    default_language: s.default_language ?? DEFAULT_SETTINGS.default_language,
    shop_creation_enabled: s.shop_creation_enabled !== false,
    admin_telegram_chat_id: s.admin_telegram_chat_id ?? '',
  };
}

async function updateSettings(db, patch = {}, env = {}) {
  const current = await getSettings(db);
  const out = { ...current };
  // الباقات الشهرية بس: [{branches, price}] — مفيش سعر افتراضي في الكود
  let plans = Array.isArray(out.plans) ? out.plans.map((p) => ({ ...p })) : [];
  const setPlan = (branches, value) => {
    const v = asMinor(value);
    if (v === null || v <= 0) throw new HttpError(400, 'INVALID_PRICE', 'سعر الباقة غير صحيح');
    const i = plans.findIndex((p) => Number(p.branches) === branches);
    if (i >= 0) plans[i] = { branches, price: v };
    else plans.push({ branches, price: v });
  };
  if (patch.plans !== undefined) {
    if (!Array.isArray(patch.plans)) throw new HttpError(400, 'INVALID_PLANS', 'الباقات لازم تكون قائمة');
    plans = [];
    for (const raw of patch.plans) {
      const branches = Math.floor(Number(raw && raw.branches));
      if (!Number.isInteger(branches) || branches < 1 || branches > 3)
        throw new HttpError(400, 'INVALID_PLAN', 'عدد الفروع في الباقة من 1 إلى 3');
      setPlan(branches, raw.price);
    }
  }
  // توافق مع واجهة قديمة كانت بتعدل الأسعار كأرقام منفصلة
  if (patch.monthly_price !== undefined) setPlan(1, patch.monthly_price);
  if (patch.price_2_branches !== undefined) setPlan(2, patch.price_2_branches);
  if (patch.price_3_branches !== undefined) setPlan(3, patch.price_3_branches);
  out.plans = plans.filter((p) => Number(p.price) > 0).sort((a, b) => a.branches - b.branches);
  // الحقول المشتقة لازم تتحدث مع الباقات، وإلا الرد بيرجع سعر قديم
  const derived = (n) => {
    const hit = out.plans.find((p) => Number(p.branches) === n);
    return hit ? Number(hit.price) : null;
  };
  out.monthly_price = derived(1);
  out.price_2_branches = derived(2);
  out.price_3_branches = derived(3);
  if (patch.payment_instructions !== undefined) {
    out.payment_instructions = asStr(patch.payment_instructions, { max: 2000 }) || '';
  }
  if (patch.payment_instructions_en !== undefined) {
    out.payment_instructions_en = asStr(patch.payment_instructions_en, { max: 2000 }) || '';
  }
  if (patch.payment_methods !== undefined) {
    out.payment_methods = paymentMethods.normalizeList(patch.payment_methods);
  }
  if (patch.support_whatsapp !== undefined) {
    const v = String(patch.support_whatsapp || '').replace(/[^0-9+]/g, '').slice(0, 20);
    if (v && !/^\+?\d{8,15}$/.test(v)) throw new HttpError(400, 'INVALID_WHATSAPP', 'رقم واتساب الدعم غير صحيح');
    out.support_whatsapp = v;
  }
  if (patch.free_item_limit !== undefined) {
    const v = asInt(patch.free_item_limit, { min: 1, max: 10000 });
    if (!v) throw new HttpError(400, 'INVALID_LIMIT', 'حد الأصناف غير صحيح');
    out.free_item_limit = v;
  }
  if (patch.free_order_limit !== undefined) {
    const v = asInt(patch.free_order_limit, { min: 1, max: 1000000 });
    if (!v) throw new HttpError(400, 'INVALID_LIMIT', 'حد الطلبات غير صحيح');
    out.free_order_limit = v;
  }

  // هوية المنصة العامة (D7)
  if (patch.platform_name !== undefined) {
    const v = asStr(patch.platform_name, { min: 2, max: 60 });
    if (!v) throw new HttpError(400, 'INVALID_NAME', 'اسم المنصة مطلوب (2-60 حرف)');
    out.platform_name = v;
  }
  if (patch.platform_description !== undefined) {
    const v = typeof patch.platform_description === 'string' ? patch.platform_description.trim().slice(0, 300) : '';
    out.platform_description = v;
  }
  if (patch.support_email !== undefined) {
    const v = typeof patch.support_email === 'string' ? patch.support_email.trim().slice(0, 120) : '';
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, 'INVALID_EMAIL', 'بريد الدعم غير صحيح');
    out.support_email = v;
  }
  if (patch.shop_creation_enabled !== undefined) {
    out.shop_creation_enabled = patch.shop_creation_enabled === true;
  }
  if (patch.default_language !== undefined) {
    if (!['ar', 'en'].includes(patch.default_language)) throw new HttpError(400, 'INVALID_LANGUAGE', 'اللغة الافتراضية يجب أن تكون ar أو en');
    out.default_language = patch.default_language;
  }
  if (patch.admin_telegram_chat_id !== undefined) {
    const v = typeof patch.admin_telegram_chat_id === 'string' ? patch.admin_telegram_chat_id.trim().slice(0, 40) : '';
    if (v && !/^-?\d{4,25}$/.test(v)) throw new HttpError(400, 'INVALID_CHAT_ID', 'معرّف محادثة تيليجرام غير صحيح');
    out.admin_telegram_chat_id = v;
  }
  // اعتماديات النسخ الاحتياطي (Drive): المعرّف عادي، والسر بيتخزن مشفّر ومش بيرجع أبدًا
  if (patch.google_oauth_client_id !== undefined) {
    const v = String(patch.google_oauth_client_id || '').trim().slice(0, 200);
    if (v && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(v))
      throw new HttpError(400, 'INVALID_CLIENT_ID', 'معرّف OAuth لازم يكون على شكل xxx.apps.googleusercontent.com');
    out.google_oauth_client_id = v;
  }
  let secretPatch;
  if (patch.google_oauth_client_secret !== undefined) {
    const secret = String(patch.google_oauth_client_secret || '').trim();
    if (secret) {
      const keyEnv = require('./backupConfig').vaultEnv(env);
      if (!require('../lib/tokenVault').available(keyEnv))
        throw new HttpError(400, 'BACKUP_KEY_UNAVAILABLE', 'مفتاح تشفير النسخ مش متاح على السيرفر');
      secretPatch = require('../lib/tokenVault').encrypt(keyEnv, secret);
    } else {
      secretPatch = null;
    }
  }
  if (patch.backup_enabled !== undefined) out.backup_enabled = patch.backup_enabled === true;
  if (patch.backup_cron_limit !== undefined) {
    const n = Math.floor(Number(patch.backup_cron_limit));
    if (!Number.isInteger(n) || n < 1 || n > 20) throw new HttpError(400, 'INVALID_LIMIT', 'حد النسخ التلقائي من 1 إلى 20');
    out.backup_cron_limit = n;
  }

  // مفيش تغيير فعلي؟ منكتبش ومنزوّدش الإصدار (عشان الكاش مايتلغيش على الفاضي)
  const changed = Object.keys(out).filter((k) => k !== 'settings_rev' && JSON.stringify(out[k]) !== JSON.stringify(current[k]));
  if (secretPatch !== undefined) changed.push('google_oauth_client_secret');
  if (!changed.length) return { ...current };
  // كل تعديل بيرفع الإصدار: أي حاجة متخزنة بلقطة بتقدر تعرف إن الإعدادات اتغيرت بعدها
  out.settings_rev = (Number(current.settings_rev) || 0) + 1;
  const existingRaw = (await db.get('platform_settings', 'default')) || {};
  await db.set('platform_settings', 'default', {
    ...existingRaw,
    ...out,
    ...(secretPatch !== undefined ? { google_oauth_client_secret_enc: secretPatch } : {}),
    updated_at: Date.now(),
  });
  // السر المشفّر عمره ما يخرج في أي رد: بنشيله وبنقول إنه متسجل بس
  const { google_oauth_client_secret_enc: _omit, ...safeOut } = out;
  return {
    ...safeOut,
    google_oauth_client_secret_set: secretPatch !== undefined ? Boolean(secretPatch) : Boolean(existingRaw.google_oauth_client_secret_enc),
    _changed: changed,
  };
}

/** إصدار رمز ربط تيليجرام مؤقت للسوبر أدمن لاستقبال طلبات التسجيل والدفع */
async function issueAdminTelegramLink(db, env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'إشعارات تيليجرام غير مهيأة بعد');
  }
  const crypto = require('crypto');
  const code = 'adm_' + crypto.randomBytes(21).toString('base64url');
  const expiresAt = Date.now() + 10 * 60 * 1000;
  const cur = (await db.get('platform_settings', 'default')) || { ...DEFAULT_SETTINGS };
  await db.set('platform_settings', 'default', {
    ...cur,
    admin_telegram_link_hash: crypto.createHash('sha256').update(code).digest('hex'),
    admin_telegram_link_expires_at: expiresAt,
  });
  return {
    code,
    bot_username: env.TELEGRAM_BOT_USERNAME || null,
    deep_link: env.TELEGRAM_BOT_USERNAME ? `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=${code}` : null,
    expires_at: expiresAt,
  };
}

async function consumeAdminTelegramLink(db, code, chatId) {
  if (typeof code !== 'string' || !code.startsWith('adm_')) return false;
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  const cur = await db.get('platform_settings', 'default');
  if (!cur || !cur.admin_telegram_link_hash) return false;
  if (cur.admin_telegram_link_hash !== hash) return false;
  if (!cur.admin_telegram_link_expires_at || Date.now() > cur.admin_telegram_link_expires_at) return false;
  await db.set('platform_settings', 'default', {
    ...cur,
    admin_telegram_chat_id: String(chatId),
    admin_telegram_link_hash: null,
    admin_telegram_link_expires_at: null,
    updated_at: Date.now(),
  });
  return true;
}

module.exports = {
  listShops,
  getShopDetails,
  updateShopDetails,
  listStaff,
  addStaff,
  setStaffPerms,
  removeStaff,
  listOrders,
  getOrder,
  markPaid,
  setLocked,
  setPlan,
  setBranchPlan,
  setArchived,
  overview,
  resetOwnerPassword,
  getSettings,
  updateSettings,
  issueAdminTelegramLink,
  consumeAdminTelegramLink,
};
