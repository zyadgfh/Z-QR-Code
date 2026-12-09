'use strict';

/**
 * طرق الدفع — على مستويين، وممنوع يتخلطوا:
 *
 * 1) طرق اشتراك الكافيه عند المنصة (platform settings): السوبر أدمن بس بيعدلها.
 *    كل طريقة ليها أكتر من رقم/حساب، ومفيش أي رقم أو سعر ثابت في الكود.
 * 2) طرق الكاشير جوه الكافيه (shop settings): المالك، والكاشير لو عنده صلاحية payments.
 *
 * القاعدة اللي بتحمي الحسابات: الطلب والدفع بياخدوا *لقطة* (id + label + kind) وقت
 * الإنشاء. تغيير أو تعطيل طريقة بعد كده مش بيعيد كتابة تاريخ ولا بيغيّر تقرير قديم.
 */

const { asStr, isSlug } = require('../lib/validate');
const { HttpError } = require('../lib/errors');

const KINDS = ['cash', 'card', 'wallet', 'instapay', 'other'];
const MAX_METHODS = 12;
const MAX_VALUES = 5;

/** افتراضيات طرق الكاشير — للقراءة فقط لو المحل ملوش قائمة (متوافقة مع الطلبات القديمة) */
const SHOP_DEFAULTS = [
  { id: 'cash', kind: 'cash', label_ar: 'كاش', label_en: 'Cash', enabled: true, sort: 1 },
  { id: 'card', kind: 'card', label_ar: 'بطاقة', label_en: 'Card', enabled: true, sort: 2 },
  { id: 'instapay', kind: 'instapay', label_ar: 'انستاباي', label_en: 'InstaPay', enabled: true, sort: 3 },
  { id: 'wallet', kind: 'wallet', label_ar: 'محفظة إلكترونية', label_en: 'Mobile wallet', enabled: true, sort: 4 },
];

const LEGACY_KIND = { cash: 'cash', card: 'card', instapay: 'instapay', wallet: 'wallet', unpaid: 'other' };
const LEGACY_LABEL = {
  cash: ['كاش', 'Cash'],
  card: ['بطاقة', 'Card'],
  instapay: ['انستاباي', 'InstaPay'],
  wallet: ['محفظة إلكترونية', 'Mobile wallet'],
  unpaid: ['غير مدفوع', 'Unpaid'],
};

function slugId(raw, fallbackPrefix = 'pm') {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
  return isSlug(s) ? s : `${fallbackPrefix}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeValues(input) {
  const arr = Array.isArray(input)
    ? input
    : input === undefined || input === null || input === ''
      ? []
      : String(input).split(/[,\n]/);
  const out = [];
  for (const raw of arr) {
    const v = asStr(raw, { max: 80 });
    if (!v) continue;
    if (!out.includes(v)) out.push(v);
    if (out.length >= MAX_VALUES) break;
  }
  return out;
}

/**
 * تطبيع قائمة طرق دفع (من إعدادات المنصة أو من المحل).
 * بيرفع HttpError بأكواد واضحة بدل ما يقبل قائمة مكسورة.
 */
function normalizeList(input, { requireCash = false } = {}) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new HttpError(400, 'INVALID_METHODS', 'قائمة طرق الدفع لازم تكون مصفوفة');
  if (input.length > MAX_METHODS) throw new HttpError(400, 'TOO_MANY_METHODS', `أقصى عدد طرق دفع ${MAX_METHODS}`);
  const seen = new Set();
  const out = [];
  input.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new HttpError(400, 'INVALID_METHOD', 'طريقة دفع غير صالحة');
    const label_ar = asStr(raw.label_ar, { min: 2, max: 40 });
    if (!label_ar) throw new HttpError(400, 'INVALID_METHOD_LABEL', 'اسم الطريقة بالعربي مطلوب (2-40 حرف)');
    const label_en = asStr(raw.label_en, { max: 40 }) || label_ar;
    const kind = KINDS.includes(String(raw.kind)) ? String(raw.kind) : 'other';
    let id = raw.id ? slugId(raw.id) : slugId(label_en || label_ar);
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    out.push({
      id,
      kind,
      label_ar,
      label_en,
      values: normalizeValues(raw.values),
      note_ar: asStr(raw.note_ar, { max: 200 }) || '',
      note_en: asStr(raw.note_en, { max: 200 }) || '',
      enabled: raw.enabled !== false,
      sort: Number.isFinite(Number(raw.sort)) ? Number(raw.sort) : i + 1,
    });
  });
  if (requireCash && !out.some((m) => m.enabled && m.kind === 'cash')) {
    throw new HttpError(400, 'CASH_REQUIRED', 'لازم طريقة دفع واحدة على الأقل من نوع كاش');
  }
  return out.sort((a, b) => a.sort - b.sort);
}

/** طرق المحل الفعلية: من وثيقة المحل، أو الافتراضيات للقراءة لو مش متسجلة */
function shopList(shop) {
  const raw = shop && Array.isArray(shop.payment_methods) ? shop.payment_methods : null;
  if (!raw || !raw.length) return SHOP_DEFAULTS.map((m) => ({ ...m }));
  return raw.map((m, i) => ({
    id: m.id,
    kind: KINDS.includes(m.kind) ? m.kind : 'other',
    label_ar: m.label_ar || m.id,
    label_en: m.label_en || m.label_ar || m.id,
    enabled: m.enabled !== false,
    sort: Number(m.sort) || i + 1,
  }));
}

function shopFind(shop, id, { enabledOnly = true } = {}) {
  const want = String(id || '');
  const hit = shopList(shop).find((m) => m.id === want);
  if (!hit) return null;
  if (enabledOnly && hit.enabled === false) return null;
  return hit;
}

/** لقطة ثابتة تتسجل على الطلب/طلب الدفع — مش بتتغير لو الطريقة اتعدلت بعدين */
function snapshotOf(method) {
  if (!method) return null;
  return { id: method.id, kind: method.kind, label_ar: method.label_ar, label_en: method.label_en };
}

/** نوع طريقة الدفع: للطلبات القديمة اللي مخزّنة نص زي 'cash' أو 'instapay' */
function kindOf(shop, methodId) {
  const hit = shopFind(shop, methodId, { enabledOnly: false });
  if (hit) return hit.kind;
  return LEGACY_KIND[String(methodId || '')] || 'other';
}

function labelOf(shop, methodId, lang = 'ar') {
  const hit = shopFind(shop, methodId, { enabledOnly: false });
  if (hit) return lang === 'en' ? hit.label_en : hit.label_ar;
  const legacy = LEGACY_LABEL[String(methodId || '')];
  if (legacy) return lang === 'en' ? legacy[1] : legacy[0];
  return String(methodId || '');
}

// ---------- إعدادات المنصة (اشتراك الكافيه) ----------

function platformMethods(settings) {
  const raw = settings && Array.isArray(settings.payment_methods) ? settings.payment_methods : [];
  return raw.map((m, i) => ({
    id: m.id,
    kind: KINDS.includes(m.kind) ? m.kind : 'other',
    label_ar: m.label_ar || m.id,
    label_en: m.label_en || m.label_ar || m.id,
    values: Array.isArray(m.values) ? m.values.slice() : [],
    note_ar: m.note_ar || '',
    note_en: m.note_en || '',
    enabled: m.enabled !== false,
    sort: Number(m.sort) || i + 1,
  }));
}

function platformEnabledMethods(settings) {
  return platformMethods(settings).filter((m) => m.enabled);
}

function platformFind(settings, id) {
  return platformEnabledMethods(settings).find((m) => m.id === String(id || '')) || null;
}

module.exports = {
  KINDS,
  MAX_METHODS,
  MAX_VALUES,
  SHOP_DEFAULTS,
  LEGACY_KIND,
  normalizeList,
  normalizeValues,
  shopList,
  shopFind,
  snapshotOf,
  kindOf,
  labelOf,
  platformMethods,
  platformEnabledMethods,
  platformFind,
};
