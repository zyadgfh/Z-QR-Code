'use strict';

const { HttpError } = require('../lib/errors');
const { asStr, asMoney, asInt } = require('../lib/validate');
const shops = require('./shops');
const branchPlans = require('../lib/branchPlans');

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
      branch_limit: branchPlans.branchLimit(s),
      custom_price: s.custom_price || null,
      owner_email: s.owner_email || ownerByShop.get(s.id) || null,
      created_at: s.created_at,
      trial_ends_at: s.trial_ends_at,
      paid_until: s.paid_until,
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
    custom_price: shop.custom_price || null,
    status: shops.statusOf(shop),
    archived: shop.archived === true,
    trial_ends_at: shop.trial_ends_at,
    paid_until: shop.paid_until || null,
    settings: {
      default_eta_minutes: shop.default_eta_minutes || null,
      delivery_fee: shop.delivery_fee || 0,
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

async function listOrders(db, shopId, { status, limit = 50, offset = 0 } = {}) {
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
  if (typeof db.queryPaged === 'function') {
    const page = await db.queryPaged('orders', filters, { limit: safeLimit, offset: safeOffset, orderBy: 'created_at', direction: 'desc' });
    return { items: page.items, total: page.total, limit: safeLimit, offset: safeOffset };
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
  require('../lib/menuCache').invalidate(db, shopId);
  return { ...out, invoice };
}

async function setLocked(db, shopId, locked) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const out = await db.update('shops', shopId, { locked: locked === true });
  require('../lib/menuCache').invalidate(db, shopId);
  return out;
}

/** خطة المحل (BIZ-02): free بحدود المنصة، pro بلا حدود */
async function setPlan(db, shopId, plan) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (plan !== 'free' && plan !== 'pro') throw new HttpError(400, 'INVALID_PLAN', 'الخطة يجب أن تكون free أو pro');
  const out = await db.update('shops', shopId, { plan });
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
      const v = asMoney(body.custom_price);
      if (v === null || v <= 0) throw new HttpError(400, 'INVALID_PRICE', 'السعر الخاص مش صحيح');
      patch.custom_price = v;
    }
  }
  if (limit > branchPlans.SELF_SERVE_MAX && !(patch.custom_price || (body.custom_price === undefined && shop.custom_price)))
    throw new HttpError(400, 'CUSTOM_PRICE_REQUIRED', 'أكتر من 3 فروع محتاج سعر خاص متفق عليه مع الكافيه');
  return db.update('shops', shopId, patch);
}

/** أرشفة/استعادة محل — الأرشفة تخفيه من الزبائن (404) ومن القائمة الافتراضية */
async function setArchived(db, shopId, archived) {
  const shop = await shops.byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const out = await db.update('shops', shopId, { archived: archived === true });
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
  const counts = { free: 0, pro: 0, trial: 0, active: 0, locked: 0 };
  for (const s of live) {
    counts[s.plan || 'free'] += 1;
    counts[shops.statusOf(s)] += 1;
  }
  return {
    shops_total: live.length,
    shops_free: counts.free,
    shops_pro: counts.pro,
    shops_trial: counts.trial,
    shops_active: counts.active,
    shops_locked: counts.locked,
    shops_archived: rows.length - live.length,
    orders_today: ordersToday,
    orders_month: ordersMonth,
    items_total: itemsTotal,
    // pro cafes, each at the price of its own branch package
    mrr_estimate: Math.round(live.filter((s) => s.plan === 'pro').reduce((sum, s) => sum + (branchPlans.shopMonthlyPrice(s, settings) || 0), 0)),
    monthly_price: settings.monthly_price,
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

const DEFAULT_SETTINGS = {
  monthly_price: 399,
  payment_instructions:
    'حوّل مبلغ الاشتراك على InstaPay / فودافون كاش على الرقم: 01001234567 (QR Menu)، ثم ابعت صورة التحويل للدعم وسيتم التفعيل خلال دقائق.',
  payment_instructions_en:
    'Transfer the subscription amount via InstaPay / Vodafone Cash to 01001234567 (QR Menu), then send the transfer screenshot to support and it will be activated within minutes.',
  free_item_limit: 50,
  free_order_limit: 200,
  // branch packages: 1 branch = monthly_price, then these
  price_2_branches: 599,
  price_3_branches: 799,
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
  return {
    monthly_price: s.monthly_price,
    payment_instructions: s.payment_instructions,
    payment_instructions_en: s.payment_instructions_en ?? DEFAULT_SETTINGS.payment_instructions_en,
    free_item_limit: s.free_item_limit ?? DEFAULT_SETTINGS.free_item_limit,
    free_order_limit: s.free_order_limit ?? DEFAULT_SETTINGS.free_order_limit,
    price_2_branches: s.price_2_branches ?? DEFAULT_SETTINGS.price_2_branches,
    price_3_branches: s.price_3_branches ?? DEFAULT_SETTINGS.price_3_branches,
    platform_name: s.platform_name ?? DEFAULT_SETTINGS.platform_name,
    platform_description: s.platform_description ?? DEFAULT_SETTINGS.platform_description,
    support_email: s.support_email ?? '',
    default_language: s.default_language ?? DEFAULT_SETTINGS.default_language,
    shop_creation_enabled: s.shop_creation_enabled !== false,
    admin_telegram_chat_id: s.admin_telegram_chat_id ?? '',
  };
}

async function updateSettings(db, patch = {}) {
  const current = await getSettings(db);
  const out = { ...current };
  if (patch.monthly_price !== undefined) {
    const v = asMoney(patch.monthly_price);
    if (v === null || v <= 0) throw new HttpError(400, 'INVALID_PRICE', 'سعر الاشتراك غير صحيح');
    out.monthly_price = v;
  }
  if (patch.payment_instructions !== undefined) {
    const v = asStr(patch.payment_instructions, { max: 2000 });
    if (!v) throw new HttpError(400, 'INVALID_INSTRUCTIONS', 'نص تعليمات الدفع مطلوب');
    out.payment_instructions = v;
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
  for (const key of ['price_2_branches', 'price_3_branches']) {
    if (patch[key] !== undefined) {
      const v = asMoney(patch[key]);
      if (v === null || v <= 0) throw new HttpError(400, 'INVALID_PRICE', 'سعر الباقة مش صحيح');
      out[key] = v;
    }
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
  const existingRaw = (await db.get('platform_settings', 'default')) || {};
  await db.set('platform_settings', 'default', {
    ...existingRaw,
    ...out,
    updated_at: Date.now(),
  });
  return out;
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
