'use strict';

/**
 * كتالوج الباقات والميزات كبيانات (المرحلة 3، البند 1).
 *
 * قبل الملف ده كانت الباقات ثابتة في `lib/plans.js`، فتغيير حد أو فتح وحدة
 * لخطة كان يحتاج نشرًا جديدًا. دلوقتي:
 *
 *   - الباقات والحدود وأسعار سلم الفروع وفترة السماح بتُقرأ من وثيقة واحدة
 *     `platform_settings/plan_catalog`، وبتتعدل من لوحة المنصة.
 *   - أعلام الميزات (`feature_flags`) في مجموعتها: مفتاح عام لكل وحدة + قوائم
 *     محلّات مفتوحة/مقفولة صراحةً.
 *   - كاش قصير في الذاكرة لكل نسخة من الخادم (افتراضيًا 30 ثانية، يُضبط
 *     بـ`PLAN_CACHE_MS`): المسارات الساخنة (منيو، طلبات، تقارير) ما تدفعش
 *     قراءة Firestore لكل طلب — قراءة واحدة كل نافذة كاش لكل نسخة.
 *   - أي وثيقة ناقصة أو غير مقروءة أو غير صالحة → الرجوع للافتراضي المدمج
 *     المطابق لما كان في الكود، فلا يتوقف المحل بسبب إعداد خربان.
 *
 * الحدود الافتراضية هنا هي نفس أرقام `lib/plans.js` القديمة بالحرف، وسلم
 * الأسعار الافتراضي 399/599/799 جنيهًا (بالقروش) لباقات 1/2/3 فروع.
 */

const { HttpError } = require('./errors');
const { asStr, asInt, asMinor } = require('./validate');
const money = require('./money');

const DOC_COLLECTION = 'platform_settings';
const DOC_ID = 'plan_catalog';
const FLAGS_COLLECTION = 'feature_flags';

const MODULES = ['reports', 'split_bill', 'floor_map', 'purchasing'];
const MODULE_LABELS = {
  reports: { ar: 'تقارير الفترات', en: 'Period reports' },
  split_bill: { ar: 'تقسيم الفاتورة', en: 'Split bill' },
  floor_map: { ar: 'خريطة الصالة', en: 'Floor plan' },
  purchasing: { ar: 'أوامر الشراء', en: 'Purchase orders' },
};

const PLAN_IDS = ['free', 'starter', 'growth', 'pro'];
const DEFAULT_PLAN = 'free';
/** أسماء قديمة كانت في الكود/الوثائق — بتتحول للخطة المقابلة بدل ما ترفض */
const LEGACY_IDS = { basic: 'starter', business: 'pro', trial: 'free', paid: 'pro' };

const MAX_GRACE_DAYS = 30;
const MAX_BRANCH_TIERS = 3;
const HARD_MAX_BRANCHES = 50;

/** الافتراضي المدمج: نفس جداول lib/plans.js قبل الانتقال للقاعدة */
const DEFAULT_PLANS = {
  free: {
    id: 'free',
    name_ar: 'تجربة مجانية',
    name_en: 'Free trial',
    branches: 1,
    staff: 5,
    items: null,
    orders_per_month: null,
    modules: MODULES.slice(),
  },
  starter: {
    id: 'starter',
    name_ar: 'باقة البداية',
    name_en: 'Starter',
    branches: 1,
    staff: 5,
    items: 300,
    orders_per_month: 1000,
    modules: ['reports'],
  },
  growth: {
    id: 'growth',
    name_ar: 'باقة النمو',
    name_en: 'Growth',
    branches: 2,
    staff: 10,
    items: 1000,
    orders_per_month: 4000,
    modules: ['reports', 'split_bill', 'floor_map'],
  },
  pro: {
    id: 'pro',
    name_ar: 'باقة الاحتراف',
    name_en: 'Pro',
    branches: 3,
    staff: 20,
    items: null,
    orders_per_month: null,
    modules: MODULES.slice(),
  },
};

/**
 * سلم أسعار الفروع الافتراضي: 399 / 599 / 799 جنيهًا (بالقروش) لباقات 1/2/3 فروع.
 * ملاحظة مهمة: ده **مش** سعر بيُحصَّل. السعر اللي بيتحصّل بييجي من إعدادات
 * المنصة (`platform_settings.default.plans`) ومن `shop.custom_price`، ولو مفيش
 * سعر مسجّل الطلب بيرجع PRICE_NOT_SET بدل ما الكود يخترع رقمًا. السلم هنا
 * بيُعرض في محرر الباقات وبيُكتب في الإعدادات وقت الحفظ.
 */
const DEFAULT_BRANCH_PRICES = { 1: 39900, 2: 59900, 3: 79900 };
const DEFAULT_GRACE_DAYS = 3;

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function defaults() {
  return {
    plans: clone(DEFAULT_PLANS),
    branch_prices: { ...DEFAULT_BRANCH_PRICES },
    grace_days: DEFAULT_GRACE_DAYS,
    flags: {},
    source: 'defaults',
    updated_at: null,
    rev: 0,
  };
}

// ---------- تحقق من الشكل ----------

function cleanLimit(v, { min = 1, max = 1000000, nullable = true } = {}) {
  if (v === null || v === undefined || v === '') return nullable ? null : undefined;
  const n = asInt(typeof v === 'string' ? Number(v) : v, { min, max });
  return n === null ? undefined : n;
}

function cleanModules(v) {
  if (!Array.isArray(v)) return undefined;
  const out = [];
  for (const raw of v) {
    const key = String(raw || '').trim();
    if (!MODULES.includes(key)) return undefined;
    if (!out.includes(key)) out.push(key);
  }
  return MODULES.filter((m) => out.includes(m));
}

/** خطة واحدة: بترجع الحقول الصالحة فقط، أو null لو فيه حقل غير صالح */
function cleanPlan(id, raw, base) {
  if (!raw || typeof raw !== 'object') return null;
  const out = { ...base, id };
  if (raw.name_ar !== undefined) {
    const v = asStr(raw.name_ar, { min: 2, max: 60 });
    if (!v) return null;
    out.name_ar = v;
  }
  if (raw.name_en !== undefined) {
    const v = asStr(raw.name_en, { min: 2, max: 60 });
    if (!v) return null;
    out.name_en = v;
  }
  if (raw.branches !== undefined) {
    const v = cleanLimit(raw.branches, { min: 1, max: HARD_MAX_BRANCHES, nullable: false });
    if (v === undefined || v === null) return null;
    out.branches = v;
  }
  if (raw.staff !== undefined) {
    const v = cleanLimit(raw.staff, { min: 1, max: 1000 });
    if (v === undefined) return null;
    out.staff = v;
  }
  if (raw.items !== undefined) {
    const v = cleanLimit(raw.items, { min: 1, max: 100000 });
    if (v === undefined) return null;
    out.items = v;
  }
  if (raw.orders_per_month !== undefined) {
    const v = cleanLimit(raw.orders_per_month, { min: 1, max: 1000000 });
    if (v === undefined) return null;
    out.orders_per_month = v;
  }
  if (raw.modules !== undefined) {
    const v = cleanModules(raw.modules);
    if (v === undefined) return null;
    out.modules = v;
  }
  return out;
}

function cleanBranchPrices(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const branches = asInt(Number(key), { min: 1, max: MAX_BRANCH_TIERS });
    if (branches === null) return undefined;
    const minor = asMinor(value);
    if (minor === null || minor <= 0 || !money.isMinor(minor)) return undefined;
    out[branches] = minor;
  }
  if (!Object.keys(out).length) return undefined;
  return out;
}

/** دمج وثيقة القاعدة مع الافتراضي، مع تجاهل أي جزء غير صالح بدل ما تسقط القراءة */
function buildCatalog(doc) {
  const base = defaults();
  if (!doc || typeof doc !== 'object') return base;
  const out = base;
  out.rev = Number(doc.rev) || 0;
  out.updated_at = Number(doc.updated_at) || null;

  const rawPlans = doc.plans && typeof doc.plans === 'object' ? doc.plans : null;
  if (rawPlans) {
    for (const id of PLAN_IDS) {
      if (rawPlans[id] === undefined) continue;
      const cleaned = cleanPlan(id, rawPlans[id], base.plans[id]);
      if (cleaned) out.plans[id] = cleaned;
    }
  }
  const prices = cleanBranchPrices(doc.branch_prices);
  if (prices) out.branch_prices = { ...DEFAULT_BRANCH_PRICES, ...prices };
  const grace = asInt(doc.grace_days, { min: 0, max: MAX_GRACE_DAYS });
  if (grace !== null) out.grace_days = grace;
  if (doc.updated_at || doc.rev) out.source = 'db';
  return out;
}

function buildFlags(rows) {
  const out = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = String((row && (row.key || row.id)) || '').trim();
    if (!MODULES.includes(key)) continue;
    out[key] = {
      key,
      enabled: row.enabled !== false,
      shops_enabled: Array.isArray(row.shops_enabled) ? row.shops_enabled.filter((s) => typeof s === 'string') : [],
      shops_disabled: Array.isArray(row.shops_disabled) ? row.shops_disabled.filter((s) => typeof s === 'string') : [],
      note: typeof row.note === 'string' ? row.note.slice(0, 200) : '',
      updated_at: Number(row.updated_at) || null,
    };
  }
  return out;
}

// ---------- الكاش ----------

const states = new WeakMap();
/** كل حالات الكاش الحيّة — الإبطال بيمشي عليها (WeakMap مش قابل للتعداد) */
const liveStates = new Set();
/** آخر حالة قرأت من القاعدة — للفحص والتشخيص (اختبارات ولوحة) */
let lastState = null;
/** آخر كتالوج محمَّل — تقرأه الوظائف المتزامنة (planOf/limits) بلا قراءة */
let current = defaults();

function ttlOf(env = {}) {
  const raw = env && env.PLAN_CACHE_MS;
  if (raw === undefined || raw === null || raw === '') return 30000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 30000;
}

function stateFor(db) {
  let st = states.get(db);
  if (!st) {
    st = { at: 0, catalog: null, loads: 0, inflight: null, error: null };
    states.set(db, st);
    liveStates.add(st);
    lastState = st;
  }
  return st;
}

async function load(db) {
  const doc = await db.get(DOC_COLLECTION, DOC_ID);
  const catalog = buildCatalog(doc);
  let rows = [];
  try {
    rows = await db.query(FLAGS_COLLECTION, []);
  } catch {
    rows = [];
  }
  catalog.flags = buildFlags(rows);
  return catalog;
}

/**
 * تحديث الكاش لو انتهت نافذته. تُستدعى مرة في كل طلب عبر middleware؛ ولو الكاش
 * طازج ما فيهاش أي قراءة. أي فشل في القراءة بيرجّع آخر كتالوج صالح (أو الافتراضي)
 * بدل ما يسقط الطلب.
 */
async function ensure(db, env = {}) {
  if (!db) return current;
  const st = stateFor(db);
  const ttl = ttlOf(env);
  const now = Date.now();
  if (st.catalog && ttl > 0 && now - st.at < ttl) return st.catalog;
  if (st.inflight) return st.inflight;
  st.inflight = load(db)
    .then((catalog) => {
      st.catalog = catalog;
      st.error = null;
      return catalog;
    })
    .catch((err) => {
      // SEC-18: نص الخطأ في السجل — واجهة أدمن المنصة تاخد رمزًا فقط
      require('./monitor').logServerError('plan-catalog:load', err);
      st.error = 'CATALOG_LOAD_FAILED';
      st.catalog = st.catalog || defaults();
      return st.catalog;
    })
    .then((catalog) => {
      st.at = Date.now();
      st.loads += 1;
      current = catalog;
      return catalog;
    })
    .finally(() => {
      st.inflight = null;
    });
  return st.inflight;
}

/** إبطال فوري بعد أي تعديل: التغيير يبان على كل النسخة من غير انتظار الكاش */
function invalidate() {
  for (const st of liveStates) st.at = 0;
}

function catalogSync() {
  return current;
}

function statsFor(db) {
  const st = stateFor(db);
  return { loads: st.loads, cached_at: st.at, error: st.error, source: (st.catalog || current).source };
}

/** نفس أرقام statsFor لكن لآخر قاعدة قرأ منها الخادم (المحوّل المغلَّف حول القاعدة) */
function lastStats() {
  if (!lastState) return { loads: 0, cached_at: 0, error: null, source: current.source };
  return { loads: lastState.loads, cached_at: lastState.at, error: lastState.error, source: (lastState.catalog || current).source };
}

// ---------- قراءات متزامنة (المسارات الساخنة) ----------

function normalizePlanId(id) {
  const key = String(id || '').trim().toLowerCase();
  if (PLAN_IDS.includes(key)) return key;
  if (LEGACY_IDS[key]) return LEGACY_IDS[key];
  return DEFAULT_PLAN;
}

function plan(id) {
  const cat = current;
  return cat.plans[normalizePlanId(id)] || cat.plans[DEFAULT_PLAN];
}

function plans() {
  return current.plans;
}

function branchPrices() {
  return { ...current.branch_prices };
}

function graceDays() {
  const n = Number(current.grace_days);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_GRACE_DAYS;
}

function flags() {
  return current.flags || {};
}

function flagFor(key) {
  return (current.flags || {})[key] || null;
}

/** هل الوحدة مفتوحة للمحل: خطة + مفتاح عام + استثناء المحل */
function moduleEnabled(shop, module) {
  if (!MODULES.includes(module)) return false;
  const p = plan(shop && shop.plan);
  if (!p.modules.includes(module)) return false;
  const flag = flagFor(module);
  if (!flag) return true;
  if (flag.enabled === false) return false; // مفتاح إيقاف عام
  const shopId = shop && shop.id;
  if (shopId && flag.shops_disabled.includes(shopId)) return false;
  if (shopId && flag.shops_enabled.includes(shopId)) return true;
  return true;
}

// ---------- الكتابة (لوحة المنصة) ----------

function planView(id) {
  const p = plan(id);
  return { ...p, modules: p.modules.slice() };
}

/** الشكل اللي بيتبعت للوحة: بالجنيه للعرض، وبالقروش في القاعدة */
function describe(settings = {}) {
  const cat = current;
  const view = require('./moneyView');
  // السلم الفعلي اللي بيتحصّل: إعدادات المنصة لو فيها أسعار، وإلا سلم الكتالوج
  const fromSettings = Array.isArray(settings && settings.plans) ? settings.plans : [];
  const ladder = fromSettings.length
    ? Object.fromEntries(fromSettings.map((p) => [Math.floor(Number(p.branches)), Math.round(Number(p.price))]))
    : cat.branch_prices;
  return {
    plans: PLAN_IDS.map((id) => planView(id)),
    branch_prices: Object.fromEntries(Object.entries(ladder).map(([k, v]) => [k, view.optional(v)])),
    branch_prices_source: fromSettings.length ? 'settings' : 'catalog',
    grace_days: graceDays(),
    modules: MODULE_LABELS,
    module_keys: MODULES.slice(),
    source: cat.source,
    rev: cat.rev,
    updated_at: cat.updated_at,
    feature_flags: Object.values(flags()),
  };
}

/**
 * تعديل الكتالوج: بيتحقق من كل حقل، بيدمج مع الحالي، بيكتب وثيقة واحدة،
 * وبيرجّع قبل/بعد لسجل التدقيق. أي تعديل بيسري فورًا (إبطال الكاش).
 */
async function save(db, patch = {}, { env = {} } = {}) {
  await ensure(db, env);
  const before = current;
  const next = {
    rev: (Number(before.rev) || 0) + 1,
    grace_days: before.grace_days,
    branch_prices: { ...before.branch_prices },
    plans: clone(before.plans),
    updated_at: Date.now(),
  };
  const changed = [];

  if (patch.grace_days !== undefined) {
    const v = asInt(patch.grace_days, { min: 0, max: MAX_GRACE_DAYS });
    if (v === null) throw new HttpError(400, 'INVALID_GRACE_DAYS', `أيام السماح من 0 إلى ${MAX_GRACE_DAYS}`);
    next.grace_days = v;
    changed.push('grace_days');
  }
  if (patch.branch_prices !== undefined) {
    const prices = cleanBranchPrices(patch.branch_prices);
    if (!prices) throw new HttpError(400, 'INVALID_BRANCH_PRICES', 'أسعار الفروع لازم تكون أعدادًا صحيحة بالجنيه لأعداد فروع 1 إلى 3');
    next.branch_prices = { ...DEFAULT_BRANCH_PRICES, ...prices };
    changed.push('branch_prices');
  }
  if (patch.plans !== undefined) {
    const rawPlans = Array.isArray(patch.plans)
      ? Object.fromEntries(patch.plans.map((p) => [String((p && p.id) || ''), p]))
      : patch.plans;
    if (!rawPlans || typeof rawPlans !== 'object') throw new HttpError(400, 'INVALID_PLANS', 'الباقات لازم تكون قائمة أو كائنًا بمعرّفات');
    for (const [id, raw] of Object.entries(rawPlans)) {
      if (!PLAN_IDS.includes(id)) throw new HttpError(400, 'INVALID_PLAN', `خطة غير معروفة: ${id}`);
      const cleaned = cleanPlan(id, raw, next.plans[id]);
      if (!cleaned) throw new HttpError(400, 'INVALID_PLAN_FIELD', `حقل غير صالح في خطة ${id}`);
      next.plans[id] = cleaned;
    }
    changed.push('plans');
  }
  if (!changed.length) throw new HttpError(400, 'NOTHING_TO_SAVE', 'مفيش أي تغيير في الطلب');

  const existingRaw = (await db.get(DOC_COLLECTION, DOC_ID)) || {};
  await db.set(DOC_COLLECTION, DOC_ID, { ...existingRaw, ...next });
  // سلم الأسعار اللي بيتحصّل فعلًا بيفضل في إعدادات المنصة (مصدر واحد للتحصيل)؛
  // الكتالوج بيكتبه هناك وقت الحفظ بدل ما يبقى عندنا سعرين متضاربين.
  if (patch.branch_prices !== undefined) {
    const settingsRaw = (await db.get('platform_settings', 'default')) || {};
    const ladder = Object.entries(next.branch_prices)
      .map(([branches, price]) => ({ branches: Number(branches), price: Number(price) }))
      .filter((p) => Number.isInteger(p.branches) && p.branches >= 1 && Number.isFinite(p.price) && p.price > 0)
      .sort((a, b) => a.branches - b.branches);
    const priceOf = (n) => (ladder.find((p) => p.branches === n) || {}).price ?? null;
    await db.set('platform_settings', 'default', {
      ...settingsRaw,
      plans: ladder,
      monthly_price: priceOf(1),
      price_2_branches: priceOf(2),
      price_3_branches: priceOf(3),
      settings_rev: (Number(settingsRaw.settings_rev) || 0) + 1,
      updated_at: Date.now(),
    });
  }
  invalidate();
  const after = await ensure(db, { ...env, PLAN_CACHE_MS: '0' });
  return { before: snapshot(before), after: snapshot(after), changed };
}

/** مسح التعديلات والرجوع للافتراضي المدمج (بلا نشر) */
async function reset(db, { env = {} } = {}) {
  await ensure(db, env);
  const before = snapshot(current);
  // مسح الوثيقة نفسها: الافتراضي هو غيابها، فمفيش نسخة قديمة تقدر ترجع بالغلط
  if (typeof db.delete === 'function') await db.delete(DOC_COLLECTION, DOC_ID);
  else await db.set(DOC_COLLECTION, DOC_ID, {});
  invalidate();
  const after = await ensure(db, { ...env, PLAN_CACHE_MS: '0' });
  return { before, after: snapshot(after), changed: ['reset'] };
}

function snapshot(cat) {
  const view = require('./moneyView');
  return {
    plans: PLAN_IDS.map((id) => ({ ...((cat.plans || {})[id] || DEFAULT_PLANS[id]) })),
    branch_prices: Object.fromEntries(Object.entries(cat.branch_prices || DEFAULT_BRANCH_PRICES).map(([k, v]) => [k, view.optional(v)])),
    grace_days: Number(cat.grace_days),
  };
}

/** تعديل مفتاح ميزة: إيقاف عام + استثناءات محلّات */
async function saveFlag(db, key, patch = {}, { env = {} } = {}) {
  const clean = String(key || '').trim();
  if (!MODULES.includes(clean)) throw new HttpError(400, 'INVALID_FLAG', `مفتاح ميزة غير معروف: ${key}`);
  await ensure(db, env);
  const before = flagFor(clean) || { key: clean, enabled: true, shops_enabled: [], shops_disabled: [], note: '' };
  const next = {
    ...before,
    key: clean,
    updated_at: Date.now(),
  };
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') throw new HttpError(400, 'INVALID_FLAG', 'قيمة المفتاح لازم تكون true أو false');
    next.enabled = patch.enabled;
  }
  if (patch.note !== undefined) next.note = typeof patch.note === 'string' ? patch.note.slice(0, 200) : '';
  for (const field of ['shops_enabled', 'shops_disabled']) {
    if (patch[field] === undefined) continue;
    if (!Array.isArray(patch[field])) throw new HttpError(400, 'INVALID_FLAG', `${field} لازم تكون قائمة معرّفات محلات`);
    next[field] = [...new Set(patch[field].map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 500);
  }
  // المحل ما ينفعش يكون مفتوح ومقفول في نفس الوقت
  const overlap = next.shops_enabled.filter((s) => next.shops_disabled.includes(s));
  if (overlap.length) throw new HttpError(400, 'INVALID_FLAG', `محل في القائمتين: ${overlap[0]}`);
  await db.set(FLAGS_COLLECTION, clean, next);
  invalidate();
  await ensure(db, { ...env, PLAN_CACHE_MS: '0' });
  return { before, after: flagFor(clean) };
}

/** استثناء محل واحد على وحدة: on / off / null (يرجع لقاعدة الخطة) */
async function setShopFlag(db, shopId, module, mode, { env = {} } = {}) {
  const id = String(shopId || '').trim();
  if (!id) throw new HttpError(400, 'SHOP_REQUIRED', 'المحل مطلوب');
  if (!MODULES.includes(module)) throw new HttpError(400, 'INVALID_FLAG', `مفتاح ميزة غير معروف: ${module}`);
  if (![true, false, null].includes(mode)) throw new HttpError(400, 'INVALID_FLAG', 'القيمة لازم تكون on أو off أو inherit');
  await ensure(db, env);
  const before = flagFor(module) || { key: module, enabled: true, shops_enabled: [], shops_disabled: [], note: '' };
  const next = {
    ...before,
    key: module,
    shops_enabled: (before.shops_enabled || []).filter((s) => s !== id),
    shops_disabled: (before.shops_disabled || []).filter((s) => s !== id),
    updated_at: Date.now(),
  };
  if (mode === true) next.shops_enabled.push(id);
  if (mode === false) next.shops_disabled.push(id);
  await db.set(FLAGS_COLLECTION, module, next);
  invalidate();
  await ensure(db, { ...env, PLAN_CACHE_MS: '0' });
  return { before, after: flagFor(module) };
}

/** الوحدات كما تظهر لمحل: من الخطة، والمفتاح العام، واستثناء المحل */
function shopModules(shop) {
  const p = plan(shop && shop.plan);
  const out = {};
  for (const m of MODULES) {
    const flag = flagFor(m);
    const inPlan = p.modules.includes(m);
    const override = !flag || !shop || !shop.id
      ? null
      : flag.shops_disabled.includes(shop.id)
        ? false
        : flag.shops_enabled.includes(shop.id)
          ? true
          : null;
    out[m] = {
      in_plan: inPlan,
      enabled: moduleEnabled(shop, m),
      override,
      flag_enabled: !flag || flag.enabled !== false,
    };
  }
  return out;
}

module.exports = {
  MODULES,
  MODULE_LABELS,
  PLAN_IDS,
  DEFAULT_PLAN,
  LEGACY_IDS,
  DEFAULT_PLANS,
  DEFAULT_BRANCH_PRICES,
  DEFAULT_GRACE_DAYS,
  MAX_GRACE_DAYS,
  DOC_COLLECTION,
  DOC_ID,
  FLAGS_COLLECTION,
  ensure,
  invalidate,
  statsFor,
  lastStats,
  ttlOf,
  catalogSync,
  normalizePlanId,
  plan,
  plans,
  branchPrices,
  graceDays,
  flags,
  flagFor,
  moduleEnabled,
  shopModules,
  describe,
  save,
  reset,
  saveFlag,
  setShopFlag,
  buildCatalog,
  buildFlags,
  // اختبارات فقط
  _states: states,
};
