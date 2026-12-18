'use strict';

/**
 * خطط الاشتراك: واجهة متزامنة فوق كتالوج الباقات (lib/planCatalog).
 *
 * القاعدة اللي بتحكم الملف ده: الحدود والوحدات ما بتييجيش أبدًا من جسم الطلب.
 * الخطة بتتقرأ من وثيقة المحل في القاعدة، والحدود بتتحسب من الكتالوج (اللي بقى
 * بيانات في Firestore بدل ثابت في الكود)، وأي مسار بيطلب حاجة مش في الخطة
 * بيرجع 402 بكود مفهوم + تفاصيل الواجهة ترسمها كدعوة ترقية.
 *
 * الكتالوج بيتحدّث من لوحة المنصة بلا نشر؛ القراءة هنا متزامنة من الكاش
 * القصير في planCatalog، فالوظائف اللي بتنادي planOf/limits مش محتاجة await.
 *
 * التجربة (`free`) بتفتح كل الوحدات عشان صاحب الكافيه يجرّب المنتج كله 7 أيام،
 * بس بحدود عددية ضيقة (فرع واحد، موظفين 5، وأصناف/طلبات من إعدادات المنصة).
 */

const catalog = require('./planCatalog');

const MODULES = catalog.MODULES;
const MODULE_LABELS = catalog.MODULE_LABELS;
const PLAN_IDS = catalog.PLAN_IDS;
const DEFAULT_PLAN = catalog.DEFAULT_PLAN;

function normalizePlan(id) {
  return catalog.normalizePlanId(id);
}

function planOf(shop) {
  return catalog.plan(shop && shop.plan);
}

function isValidPlan(id) {
  const key = String(id || '').trim().toLowerCase();
  return PLAN_IDS.includes(key) || Boolean(catalog.LEGACY_IDS[key]);
}

/**
 * خطط الترقية اللي فيها وحدة معيّنة — للاقتراح في رسالة الترقية.
 * خطة التجربة مستبعدة: صاحب المحل عليها بالفعل، فاقتراحها مش ترقية.
 */
function plansWith(module) {
  return PLAN_IDS.filter((id) => id !== DEFAULT_PLAN && planOf({ plan: id }).modules.includes(module));
}

/**
 * حدود المحل الفعلية. حدود الفروع: `shop.branch_limit` لو الأدمن حددها صراحةً
 * (باقة اتعملت لها مراجعة دفع)، وإلا عدد فروع الخطة.
 */
function limits(shop, settings = {}) {
  const plan = planOf(shop);
  const explicitBranches = Math.floor(Number(shop && shop.branch_limit));
  const branches = Number.isInteger(explicitBranches) && explicitBranches >= 1 ? explicitBranches : plan.branches;
  // خطة التجربة بتاخد حدودها العددية من إعدادات المنصة؛ الخطط المدفوعة من الكتالوج
  const fromSettings = plan.id === 'free';
  const items = plan.items === null && fromSettings
    ? Math.max(1, Math.floor(Number(settings.free_item_limit) || 50))
    : plan.items;
  const orders = plan.orders_per_month === null && fromSettings
    ? Math.max(1, Math.floor(Number(settings.free_order_limit) || 200))
    : plan.orders_per_month;
  const modules = Object.fromEntries(MODULES.map((m) => [m, plan.modules.includes(m)]));
  return {
    plan: plan.id,
    plan_name_ar: plan.name_ar,
    plan_name_en: plan.name_en,
    branches,
    staff: plan.staff,
    items,
    orders_per_month: orders,
    modules,
    // `null` = بلا حد (الواجهة بتكتب «بلا حد» بدل رقم)
    unlimited: {
      branches: false,
      staff: plan.staff === null,
      items: items === null,
      orders_per_month: orders === null,
    },
  };
}

/** الوحدة مفتوحة؟ خطة المحل + مفتاح الميزة العام + استثناء المحل (planCatalog) */
function hasModule(shop, module) {
  return catalog.moduleEnabled(shop, module);
}

function moduleLabel(module, lang = 'ar') {
  const label = MODULE_LABELS[module];
  return label ? label[lang] || label.ar : module;
}

/** خطأ ترقية: 402 + كود + تفاصيل ترسمها الواجهة كدعوة ترقية لا كخطأ عام */
function upgradeError(code, message, details) {
  const { HttpError } = require('./errors');
  return new HttpError(402, code, message, { upgrade: true, ...details });
}

/** الوحدة مقفولة على خطة المحل → 402 FEATURE_LOCKED */
function assertModule(shop, module) {
  if (hasModule(shop, module)) return;
  const plan = planOf(shop);
  const label = moduleLabel(module, 'ar');
  const flag = catalog.flagFor(module);
  const offByFlag = Boolean(flag && flag.enabled === false) || Boolean(shop && shop.id && flag && flag.shops_disabled.includes(shop.id));
  throw upgradeError(
    'FEATURE_LOCKED',
    offByFlag
      ? `${label} متوقفة مؤقتًا على المنصة — كلّم الدعم لو محتاجها`
      : `${label} مش متاحة في ${plan.name_ar} — ترقّي الخطة عشان تفتحها`,
    {
      feature: module,
      feature_label: label,
      plan: plan.id,
      plans: plansWith(module),
      ...(offByFlag ? { disabled_by_platform: true } : {}),
    }
  );
}

/** نفس الفحص لكن من معرّف محل (يقرأ المحل من الكاش القصير لو متاح) */
async function assertShopModule(db, shopId, module) {
  const shop = await db.get('shops', shopId);
  if (!shop) return; // المسار نفسه بيرمي 404 لو المحل مش موجود
  assertModule(shop, module);
}

/** حد رقمي: بيرجع الخطأ جاهز أو null */
function limitError(shop, settings, key, used) {
  const lim = limits(shop, settings);
  const max = lim[key];
  if (max === null || max === undefined) return null;
  if (Number(used) < max) return null;
  const label = { branches: 'الفروع', staff: 'حسابات الموظفين', items: 'الأصناف', orders_per_month: 'الطلبات الشهرية' }[key] || key;
  const code = { branches: 'BRANCH_LIMIT', staff: 'STAFF_LIMIT', items: 'PLAN_LIMIT', orders_per_month: 'PLAN_LIMIT' }[key] || 'PLAN_LIMIT';
  const message = {
    branches: 'يرجى ترقية الخطة لإضافة فروع جديدة',
    staff: `وصلت حد حسابات الموظفين في ${lim.plan_name_ar} (${max}) — ترقّي الخطة عشان تضيف موظف`,
    items: `وصلت حد الأصناف في ${lim.plan_name_ar} (${max}) — ترقّي الخطة عشان تضيف صنف`,
    orders_per_month: `وصلت حد الطلبات الشهري في ${lim.plan_name_ar} (${max}) — الطلبات هتترفض لحد الترقية أو بداية الشهر`,
  }[key] || 'تم الوصول لحد الخطة';
  return upgradeError(code, message, { limit: key, max, used: Number(used), plan: lim.plan });
}

module.exports = {
  MODULES,
  MODULE_LABELS,
  PLAN_IDS,
  DEFAULT_PLAN,
  normalizePlan,
  isValidPlan,
  planOf,
  plansWith,
  limits,
  hasModule,
  moduleLabel,
  upgradeError,
  assertModule,
  assertShopModule,
  limitError,
};

// `PLANS` بيفضل متاحًا للتوافق، لكنه قراءة حيّة من الكتالوج مش ثابت في الكود
Object.defineProperty(module.exports, 'PLANS', {
  enumerable: true,
  get: () => catalog.plans(),
});
