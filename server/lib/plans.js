'use strict';

/**
 * خطط الاشتراك: تعريف واحد في مكان واحد، وكل حد بيتفرض من هنا على الخادم.
 *
 * القاعدة اللي بتحكم الملف ده: الحدود والوحدات ما بتييجيش أبدًا من جسم الطلب.
 * الخطة بتتقرأ من وثيقة المحل في القاعدة، والحدود بتتحسب من الجدول ده، وأي مسار
 * بيطلب حاجة مش في الخطة بيرجع 402 بكود مفهوم + تفاصيل الواجهة ترسمها كدعوة ترقية.
 *
 * التجربة (`free`) بتفتح كل الوحدات عشان صاحب الكافيه يجرّب المنتج كله 7 أيام،
 * بس بحدود عددية ضيقة (فرع واحد، موظفين 2، أصناف 50، 200 طلب/شهر).
 */

const MODULES = ['reports', 'split_bill', 'floor_map', 'purchasing'];

const MODULE_LABELS = {
  reports: { ar: 'تقارير الفترات', en: 'Period reports' },
  split_bill: { ar: 'تقسيم الفاتورة', en: 'Split bill' },
  floor_map: { ar: 'خريطة الصالة', en: 'Floor plan' },
  purchasing: { ar: 'أوامر الشراء', en: 'Purchase orders' },
};

/**
 * الحدود: `null` معناه بلا حد.
 * `items` و`orders_per_month` في خطة التجربة بيتقروا من إعدادات المنصة
 * (`free_item_limit` / `free_order_limit`) — نفس الأرقام اللي كانت شغالة قبل الخطط.
 */
const PLANS = {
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

const PLAN_IDS = Object.keys(PLANS);
const DEFAULT_PLAN = 'free';
/** أسماء قديمة كانت في الكود/الوثائق — بتتحول للخطة المقابلة بدل ما ترفض */
const LEGACY_IDS = { basic: 'starter', business: 'pro', trial: 'free', paid: 'pro' };

function normalizePlan(id) {
  const key = String(id || '').trim().toLowerCase();
  if (PLANS[key]) return key;
  if (LEGACY_IDS[key]) return LEGACY_IDS[key];
  return DEFAULT_PLAN;
}

function planOf(shop) {
  return PLANS[normalizePlan(shop && shop.plan)];
}

function isValidPlan(id) {
  const key = String(id || '').trim().toLowerCase();
  return Boolean(PLANS[key] || LEGACY_IDS[key]);
}

/**
 * خطط الترقية اللي فيها وحدة معيّنة — للاقتراح في رسالة الترقية.
 * خطة التجربة مستبعدة: صاحب المحل عليها بالفعل، فاقتراحها مش ترقية.
 */
function plansWith(module) {
  return PLAN_IDS.filter((id) => id !== DEFAULT_PLAN && PLANS[id].modules.includes(module));
}

/**
 * حدود المحل الفعلية. حدود الفروع: `shop.branch_limit` لو الأدمن حددها صراحةً
 * (باقة اتعملت لها مراجعة دفع)، وإلا عدد فروع الخطة.
 */
function limits(shop, settings = {}) {
  const plan = planOf(shop);
  const explicitBranches = Math.floor(Number(shop && shop.branch_limit));
  const branches = Number.isInteger(explicitBranches) && explicitBranches >= 1 ? explicitBranches : plan.branches;
  // خطة التجربة بتاخد حدودها العددية من إعدادات المنصة؛ الخطط المدفوعة من الجدول فوق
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

function hasModule(shop, module) {
  return planOf(shop).modules.includes(module);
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
  throw upgradeError(
    'FEATURE_LOCKED',
    `${label} مش متاحة في ${plan.name_ar} — ترقّي الخطة عشان تفتحها`,
    {
      feature: module,
      feature_label: label,
      plan: plan.id,
      plans: plansWith(module),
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
  PLANS,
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
