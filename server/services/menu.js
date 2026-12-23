'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const plans = require('../lib/plans');
const { asStr, asMinor, asBool, asInt, asImageUrl } = require('../lib/validate');
const moneyView = require('../lib/moneyView');
const money = require('../lib/money');

/** إعداد الولاء للعرض: قيمة النقطة قروش جوه، جنيه في الرد */
function presentLoyalty(cfg) {
  if (!cfg) return null;
  return {
    ...cfg,
    earn_per: money.isMinor(cfg.earn_per) ? money.toMajor(cfg.earn_per) : cfg.earn_per,
    redeem_value: money.isMinor(cfg.redeem_value) ? money.toMajor(cfg.redeem_value) : cfg.redeem_value,
  };
}
const adminService = require('./admin');
const menuCache = require('../lib/menuCache');
const proximity = require('./proximity');
const deliveryZones = require('./deliveryZones');
const stations = require('../lib/stations');

/** جلب مستند ينتمي للمحل — 404 إن لم يوجد أو لا يخص هذا المحل (لا نكشف الوجود) */
async function mustOwn(db, col, id, shopId) {
  if (typeof id !== 'string' || !id) throw new HttpError(404, 'NOT_FOUND', 'غير موجود');
  const doc = await db.get(col, id);
  if (!doc || doc.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'غير موجود');
  return doc;
}

async function nextSort(db, col, shopId, extraFilters = []) {
  const rows = await db.query(col, [{ field: 'shop_id', value: shopId }, ...extraFilters]);
  return rows.reduce((m, r) => Math.max(m, r.sort_order || 0), 0) + 1;
}

// ---------- التصنيفات ----------

function catFields(body, partial = false) {
  let name;
  if (partial && body.name === undefined) name = undefined;
  else {
    name = asStr(body.name, { max: 60, min: 1 });
    if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم التصنيف مطلوب');
  }
  const name_en = body.name_en === undefined ? undefined : asStr(body.name_en, { max: 60 });
  return { name, name_en: name_en === undefined ? undefined : name_en || null };
}

/**
 * تصنيف فرعي: مستوى واحد بس (تصنيف أب ← تصنيف فرعي ← أصناف).
 * undefined = ما تلمسش الأب (تعديل جزئي)، null = خليه تصنيف رئيسي.
 */
async function resolveParent(db, shopId, rawParent, { selfId = null } = {}) {
  if (rawParent === undefined) return undefined;
  if (rawParent === null || rawParent === '') return null;
  const parentId = asStr(rawParent, { max: 64 });
  if (!parentId) throw new HttpError(400, 'INVALID_PARENT', 'التصنيف الأب غير صحيح');
  if (selfId && parentId === selfId) throw new HttpError(400, 'INVALID_PARENT', 'التصنيف ما ينفعش يبقى أب لنفسه');
  const parent = await mustOwn(db, 'categories', parentId, shopId);
  if (parent.parent_id) throw new HttpError(400, 'INVALID_PARENT', 'مستوى واحد بس: التصنيف الأب لازم يكون تصنيفًا رئيسيًا');
  if (selfId) {
    const children = await db.query('categories', [
      { field: 'shop_id', value: shopId },
      { field: 'parent_id', value: selfId },
    ]);
    if (children.length) throw new HttpError(400, 'INVALID_PARENT', 'التصنيف ده تحته تصنيفات فرعية — انقلها الأول');
  }
  return parent.id;
}

async function createCategory(db, shopId, body) {
  const { name, name_en } = catFields(body);
  const parent_id = await resolveParent(db, shopId, body.parent_id);
  const sort = parent_id
    ? await nextSort(db, 'categories', shopId, [{ field: 'parent_id', value: parent_id }])
    : await nextSort(db, 'categories', shopId);
  const id = crypto.randomUUID();
  const doc = await db.set('categories', id, {
    shop_id: shopId,
    name,
    name_en: name_en ?? null,
    parent_id: parent_id ?? null,
    sort_order: sort,
    created_at: Date.now(),
  });
  menuCache.invalidate(db, shopId);
  return doc;
}

async function updateCategory(db, shopId, catId, body) {
  await mustOwn(db, 'categories', catId, shopId);
  // تعديل جزئي: الاسم اختياري هنا (مطلوب عند الإنشاء بس)، فحقل مش مرسل يفضل زي ما هو
  const { name, name_en } = catFields(body, true);
  const parent_id = await resolveParent(db, shopId, body.parent_id, { selfId: catId });
  const patch = {};
  if (name !== undefined) patch.name = name;
  if (name_en !== undefined) patch.name_en = name_en;
  if (parent_id !== undefined) patch.parent_id = parent_id;
  if (!Object.keys(patch).length) return await mustOwn(db, 'categories', catId, shopId);
  const out = await db.update('categories', catId, patch);
  menuCache.invalidate(db, shopId);
  return out;
}

/** حذف متتالٍ: التصنيف (وفرعياته) → أصنافها → مجموعات الخيارات → الخيارات */
async function deleteCategory(db, shopId, catId) {
  await mustOwn(db, 'categories', catId, shopId);
  const children = await db.query('categories', [
    { field: 'shop_id', value: shopId },
    { field: 'parent_id', value: catId },
  ]);
  for (const child of children) await deleteCategory(db, shopId, child.id);
  const items = await db.query('items', [
    { field: 'shop_id', value: shopId },
    { field: 'category_id', value: catId },
  ]);
  for (const item of items) await deleteItem(db, shopId, item.id);
  await db.delete('categories', catId);
  menuCache.invalidate(db, shopId);
}

// ---------- الأصناف ----------

function itemFields(body, partial = false, shop = null) {
  let name;
  if (partial && body.name === undefined) {
    name = undefined;
  } else {
    name = asStr(body.name, { max: 100, min: 1 });
    if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم الصنف مطلوب');
  }
  let price;
  if (partial && body.price === undefined) {
    price = undefined;
  } else {
    price = asMinor(body.price);
    if (price === null) throw new HttpError(400, 'INVALID_PRICE', 'السعر غير صحيح');
  }
  const description = body.description === undefined ? undefined : asStr(body.description, { max: 300 });
  const name_en = body.name_en === undefined ? undefined : asStr(body.name_en, { max: 100 });
  const description_en = body.description_en === undefined ? undefined : asStr(body.description_en, { max: 300 });
  const photo_url = body.photo_url === undefined ? undefined : asImageUrl(body.photo_url);
  if (body.photo_url && photo_url === null) throw new HttpError(400, 'INVALID_PHOTO_URL', 'رابط الصورة لازم يبدأ بـ https');
  // مسببات الحساسية: قائمة نصوص قصيرة اختيارية
  let allergens;
  if (body.allergens !== undefined) {
    if (body.allergens === null) allergens = [];
    else if (!Array.isArray(body.allergens) || body.allergens.length > 8) throw new HttpError(400, 'INVALID_ALLERGENS', 'مسببات الحساسية: قائمة حتى 8 عناصر');
    else allergens = body.allergens.map((a) => asStr(a, { max: 30 })).filter(Boolean);
  }
  let calories;
  if (body.calories !== undefined) {
    if (body.calories === null || body.calories === '') calories = null;
    else {
      calories = asInt(body.calories, { min: 0, max: 10000 });
      if (calories === null || calories === undefined) throw new HttpError(400, 'INVALID_CALORIES', 'السعرات غير صحيحة');
    }
  }
  let weight_g;
  if (body.weight_g !== undefined) {
    if (body.weight_g === null || body.weight_g === '') weight_g = null;
    else {
      weight_g = asInt(body.weight_g, { min: 0, max: 10000 });
      if (weight_g === null || weight_g === undefined) throw new HttpError(400, 'INVALID_WEIGHT', 'الوزن غير صحيح');
    }
  }
  // محطة التحضير (مطبخ/بار/محطة مسمّاة): لازم تكون من محطات المحل نفسها، وnull = المحطة الافتراضية
  let station;
  if (body.station !== undefined) {
    if (body.station === null || body.station === '') station = null;
    else {
      const st = asStr(body.station, { max: 24 });
      if (!st || !stations.has(shop, st)) throw new HttpError(400, 'INVALID_STATION', 'المحطة غير صحيحة — اختر من محطات المحل');
      station = st;
    }
  }
  const out2 = {
    name,
    price,
    description: description === undefined ? undefined : description || null,
    name_en: name_en === undefined ? undefined : name_en || null,
    description_en: description_en === undefined ? undefined : description_en || null,
    photo_url: photo_url === undefined ? undefined : photo_url || null,
    available: body.available === undefined ? (partial ? undefined : true) : asBool(body.available),
    sold_out: body.sold_out === undefined ? undefined : asBool(body.sold_out),
    allergens: allergens === undefined ? undefined : allergens,
    calories: calories === undefined ? undefined : calories,
    weight_g: weight_g === undefined ? undefined : weight_g,
    station: station === undefined ? undefined : station,
  };
  if (partial) for (const k of Object.keys(out2)) if (out2[k] === undefined) delete out2[k];
  return out2;
}

/**
 * حد أصناف الخطة المجانية بلا سباق (FUNC-12): العدّ والكتابة داخل معاملة واحدة مقفولة بوثيقة لكل محل
 * (item_limit_locks/{shopId})؛ طلبان متزامنان يتسلسلان فلا يتجاوز العدد الحد. الخطة pro تتخطى القفل.
 */
async function withFreeItemSlot(db, shopId, message, write) {
  const shop = await db.get('shops', shopId);
  // خطة بلا حد أصناف (الاحترافية) ما بتحتاجش قفل ولا قراءة إعدادات
  if (plans.limits(shop).unlimited.items) return write(null);
  const settings = await adminService.getSettings(db);
  return db.runTransaction(async (tx) => {
    const lock = await tx.get('item_limit_locks', shopId);
    const active = (await db.query('items', [{ field: 'shop_id', value: shopId }])).filter((i) => i.available !== false);
    const limitError = plans.limitError(shop, settings, 'items', active.length);
    if (limitError) {
      limitError.message = message || limitError.message;
      throw limitError;
    }
    tx.set('item_limit_locks', shopId, { shop_id: shopId, v: ((lock && lock.v) || 0) + 1, updated_at: Date.now() });
    return write(tx);
  });
}

async function createItem(db, shopId, body) {
  await mustOwn(db, 'categories', body.category_id, shopId);
  const shop = await db.get('shops', shopId);
  const fields = itemFields(body, false, shop);
  // صنف جديد من غير محطة صريحة بيروح للمحطة الافتراضية (المطبخ) — ما يفضلش بلا محطة
  if (fields.station === undefined) fields.station = stations.defaultId(shop);
  const sort = await nextSort(db, 'items', shopId, [{ field: 'category_id', value: body.category_id }]);
  const id = crypto.randomUUID();
  const doc = {
    shop_id: shopId,
    category_id: body.category_id,
    ...fields,
    sort_order: sort,
    created_at: Date.now(),
  };
  // حدود الخطة المجانية (BIZ-02): عدد الأصناف النشطة محدود على free — مفروض خادميًا وبلا سباق
  const limitMsg = 'بلغتَ حد الأصناف للخطة المجانية — أخفِ أصنافًا غير مطلوبة أو رقِّ للخطة الاحترافية';
  if (fields.available === false) {
    const hidden = await db.set('items', id, doc); // صنف مخفي لا يستهلك من الحد
    menuCache.invalidate(db, shopId);
    return hidden;
  }
  const created = await withFreeItemSlot(db, shopId, limitMsg, (tx) => (tx ? tx.create('items', id, doc) : db.set('items', id, doc)));
  menuCache.invalidate(db, shopId);
  return created;
}

async function updateItem(db, shopId, itemId, body) {
  const item = await mustOwn(db, 'items', itemId, shopId);
  // قراءة المحل عند تعديل المحطة بس (قائمة المحطات مصدر التحقق)
  const shop = body.station !== undefined ? await db.get('shops', shopId) : null;
  const fields = itemFields(body, true, shop);
  if (body.category_id !== undefined && body.category_id !== item.category_id) {
    await mustOwn(db, 'categories', body.category_id, shopId);
    fields.category_id = body.category_id;
  }
  // إظهار صنف مخفي يستهلك من حد الخطة المجانية — نفس القفل الذري
  if (fields.available === true && item.available === false) {
    const limitMsg = 'وصلت لحد الأصناف في الخطة المجانية. اخفي صنف تاني الأول أو رقّي للخطة الاحترافية';
    const shown = await withFreeItemSlot(db, shopId, limitMsg, (tx) => (tx ? (tx.update('items', itemId, fields), { ...item, ...fields }) : db.update('items', itemId, fields)));
    menuCache.invalidate(db, shopId);
    return shown;
  }
  const updated = await db.update('items', itemId, fields);
  menuCache.invalidate(db, shopId);
  return updated;
}

async function deleteItem(db, shopId, itemId) {
  await mustOwn(db, 'items', itemId, shopId);
  const groups = await db.query('option_groups', [
    { field: 'shop_id', value: shopId },
    { field: 'item_id', value: itemId },
  ]);
  for (const g of groups) {
    const opts = await db.query('options', [{ field: 'group_id', value: g.id }]);
    for (const o of opts) await db.delete('options', o.id);
    await db.delete('option_groups', g.id);
  }
  await db.delete('items', itemId);
  menuCache.invalidate(db, shopId);
}

// ---------- مجموعات الخيارات (أحجام / إضافات) + الخيارات ----------

function groupFields(body) {
  const name = asStr(body.name, { max: 60, min: 1 });
  if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم المجموعة مطلوب');
  const selection = body.selection === 'multi' ? 'multi' : 'single';
  const required = body.required === true;
  const name_en = body.name_en === undefined ? undefined : asStr(body.name_en, { max: 60 });
  if (!Array.isArray(body.options) || body.options.length < 1 || body.options.length > 20)
    throw new HttpError(400, 'INVALID_OPTIONS', 'المجموعة تحتاج خيارًا واحدًا على الأقل (حتى 20)');
  const options = body.options.map((o) => {
    const on = asStr(o && o.name, { max: 60, min: 1 });
    if (!on) throw new HttpError(400, 'INVALID_OPTIONS', 'اسم الخيار مطلوب');
    const delta = o.price_delta === undefined ? 0 : asMinor(o.price_delta);
    if (delta === null) throw new HttpError(400, 'INVALID_PRICE', 'فرق سعر الخيار غير صحيح');
    const o_en = asStr(o && o.name_en, { max: 60 });
    return { name: on, name_en: o_en || null, price_delta: delta };
  });
  return { name, name_en: name_en === undefined ? undefined : name_en || null, selection, required, options };
}

/** إنشاء/تحديث مجموعة خيارات بخياراتها (استبدال كامل للخيارات عند التحديث) */
async function saveGroup(db, shopId, itemId, groupId, body) {
  const item = await mustOwn(db, 'items', itemId, shopId);
  const { name, name_en, selection, required, options } = groupFields(body);
  const now = Date.now();

  let gid = groupId;
  if (gid) {
    const existing = await mustOwn(db, 'option_groups', gid, shopId);
    if (existing.item_id !== item.id) throw new HttpError(404, 'NOT_FOUND', 'غير موجود');
    await db.update('option_groups', gid, { name, name_en: name_en ?? null, selection, required });
    const old = await db.query('options', [{ field: 'group_id', value: gid }]);
    for (const o of old) await db.delete('options', o.id);
  } else {
    gid = crypto.randomUUID();
    const sort = await nextSort(db, 'option_groups', shopId, [{ field: 'item_id', value: item.id }]);
    await db.set('option_groups', gid, {
      shop_id: shopId,
      item_id: item.id,
      name,
      name_en: name_en ?? null,
      selection,
      required,
      sort_order: sort,
      created_at: now,
    });
  }
  const createdOptions = [];
  let i = 0;
  for (const o of options) {
    const doc = await db.set('options', crypto.randomUUID(), {
      shop_id: shopId,
      group_id: gid,
      item_id: item.id,
      name: o.name,
      name_en: o.name_en,
      price_delta: o.price_delta,
      sort_order: ++i,
    });
    createdOptions.push({ id: doc.id, name: doc.name, name_en: doc.name_en, price_delta: doc.price_delta });
  }
  const group = await db.get('option_groups', gid);
  menuCache.invalidate(db, shopId);
  return { ...group, options: createdOptions };
}

async function deleteGroup(db, shopId, groupId) {
  const group = await mustOwn(db, 'option_groups', groupId, shopId);
  const opts = await db.query('options', [{ field: 'group_id', value: group.id }]);
  for (const o of opts) await db.delete('options', o.id);
  await db.delete('option_groups', group.id);
  menuCache.invalidate(db, shopId);
}

// ---------- القراءة ----------

/** قائمة كاملة للوحة التحكم (تشمل غير المتاح) */
async function listFull(db, shopId) {
  const [categories, items, groups, options] = await Promise.all([
    db.query('categories', [{ field: 'shop_id', value: shopId }]),
    db.query('items', [{ field: 'shop_id', value: shopId }]),
    db.query('option_groups', [{ field: 'shop_id', value: shopId }]),
    db.query('options', [{ field: 'shop_id', value: shopId }]),
  ]);
  const sort = (a, b) => (a.sort_order || 0) - (b.sort_order || 0);
  categories.sort(sort);
  items.sort(sort);
  groups.sort(sort);
  const optionsByGroup = new Map();
  for (const o of options.sort(sort)) {
    if (!optionsByGroup.has(o.group_id)) optionsByGroup.set(o.group_id, []);
    optionsByGroup.get(o.group_id).push({ id: o.id, name: o.name, name_en: o.name_en, price_delta: o.price_delta });
  }
  const groupsByItem = new Map();
  for (const g of groups) {
    if (!groupsByItem.has(g.item_id)) groupsByItem.set(g.item_id, []);
    groupsByItem.get(g.item_id).push({
      id: g.id,
      name: g.name,
      name_en: g.name_en,
      selection: g.selection,
      required: g.required,
      options: optionsByGroup.get(g.id) || [],
    });
  }
  // العرض على الحدود: السعر وفرق الخيار قروش جوه، جنيه في الرد
  const presentOptions = (options) => (options || []).map((o) => ({ ...o, price_delta: moneyView.amount(o.price_delta) }));
  const presentItem = (item) => ({
    ...item,
    price: moneyView.amount(item.price),
    groups: (item.groups || []).map((g) => ({ ...g, options: presentOptions(g.options) })),
  });
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, name_en: c.name_en, parent_id: c.parent_id || null, sort_order: c.sort_order })),
    items: items.map((i) => presentItem({
      id: i.id,
      category_id: i.category_id,
      name: i.name,
      name_en: i.name_en,
      description: i.description,
      description_en: i.description_en ?? null,
      price: i.price,
      photo_url: i.photo_url,
      available: i.available !== false,
      sold_out: i.sold_out === true,
      allergens: i.allergens || [],
      calories: i.calories ?? null,
      weight_g: i.weight_g ?? null,
      station: i.station || null,
      groups: groupsByItem.get(i.id) || [],
    })),
  };
}

/** بناء المنيو العام — الأصناف المتاحة فقط */
async function buildPublicMenu(db, slug) {
  const shops = require('./shops');
  const branches = require('./branches');
  const shop = await shops.findBySlug(db, slug);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  // مسودة إعداد (البند 3): المنيو ما يظهرش للجمهور قبل النشر — الغياب = منشور
  if (shop.published === false) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const shopStatus = shops.statusOf(shop);
  if (require('../lib/subscriptionState').isBlocked(shopStatus)) {
    // سبب عام للزبون («المنيو مش متاح دلوقتي») — مش تفاصيل اشتراك المحل
    return { shopId: shop.id, body: { open: false, reason: 'locked', shop: { slug: shop.slug, name: shop.name, logo_url: shop.logo_url } } };
  }
  // مواعيد العمل (F-05): خارج الدوام → منيو يظهر لكن الطلبات مغلقة
  const openNow = shops.isOpenNow(shop);
  // المنيو والفروع قراءات مستقلة عن بعضها: تتبعت مع بعض في موجة واحدة بدل موجتين
  // متتاليتين. الفروع كانت بتستنى المنيو تخلص، وده كان أكبر جزء من ثانية على cache miss.
  const [full, branchList] = await Promise.all([listFull(db, shop.id), branches.listPublic(db, shop.id)]);
  const body = {
    open: openNow,
    reason: openNow ? undefined : 'closed_hours',
    shop: {
      slug: shop.slug,
      name: shop.name,
      tagline: shop.tagline || null,
      phone: shop.phone || null,
      menu_language: shop.menu_language,
      currency: shop.currency || 'EGP',
      logo_url: shop.logo_url,
      cover_url: shop.cover_url || null,
      table_count: shop.table_count,
      default_eta_minutes: shop.default_eta_minutes || 15,
      delivery_fee: moneyView.amount(shop.delivery_fee ?? 0),
      // مناطق التوصيل: أسماء ورسوم بس — الحساب والحسم على الخادم وقت الطلب
      delivery: deliveryZones.publicProjection(shop),
      theme: shop.theme || null,
      brand_color: shop.brand_color || null,
      social: shop.social || null,
      hours: shop.hours || null,
      // الولاء (F-17): الإعداد العام للعرض — الاحتساب خادمي حصريًا
      loyalty: presentLoyalty(await require('./loyalty').getConfig(db, shop)),
      // عرض «قريب منك»: مكان المحل ونصف القطر بس — الزبون بيحسب المسافة على جهازه
      proximity: proximity.publicProjection(shop),
    },
    // الفروع النشطة (F-04) — يختار الزبون فرعه قبل الطلب
    branches: branchList,
    categories: full.categories,
    // النافد اليوم يظهر معتيمًا (sold_out) والمخفي نهائيًا يختفي (available=false)
    items: full.items
      .filter((i) => i.available !== false)
      .map((i) => ({ ...i, sold_out: i.sold_out === true })),
  };
  return { shopId: shop.id, body };
}

/** قائمة العميل العامة — الأصناف المتاحة فقط (كاش قصير في ذاكرة النسخة) */
async function publicMenu(db, slug) {
  return menuCache.cached(db, String(slug || ''), () => buildPublicMenu(db, slug));
}

/** استيراد منيو CSV (F-13): تحقق صف-بصف، صف خاطئ لا يفشل الملف، معاينة قبل الاعتماد */
async function importMenu(db, shopId, csvText, { dry_run = false } = {}) {
  const { parseCsv } = require('../lib/csv');
  const rows = parseCsv(String(csvText || ''));
  if (!rows.length) throw new HttpError(400, 'EMPTY_CSV', 'الملف فارغ');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const need = ['name', 'price', 'category'];
  for (const n of need) {
    if (!header.includes(n)) throw new HttpError(400, 'BAD_HEADER', `الرأس يجب أن يتضمن: ${need.join(', ')}`);
  }
  const col = (r, name) => {
    const i = header.indexOf(name);
    return i >= 0 ? (r[i] || '').trim() : '';
  };
  // خريطة التصنيفات الموجودة بالاسم
  const cats = await db.query('categories', [{ field: 'shop_id', value: shopId }]);
  const byName = new Map(cats.map((c) => [c.name.trim(), c.id]));
  let createdCategories = 0;
  let createdItems = 0;
  const errors = [];
  for (let ri = 1; ri < rows.length; ri++) {
    const r = rows[ri];
    if (!r.some((c) => c && c.trim())) continue; // صف فارغ يُتجاهل
    try {
      const catName = col(r, 'category');
      if (!catName) throw new Error('التصنيف مطلوب');
      let catId = byName.get(catName);
      if (!catId) {
        if (dry_run) {
          errors.push({ row: ri + 1, error: `سيُنشأ تصنيف جديد: ${catName}` });
          catId = null;
        } else {
          const cat = await createCategory(db, shopId, { name: catName });
          catId = cat.id;
          byName.set(catName, catId);
          createdCategories += 1;
        }
      }
      if (catId || dry_run) {
        const nameVal = col(r, 'name');
        const priceVal = col(r, 'price');
        if (dry_run) {
          // المعاينة الجافة تتحقق من الحقول الأساسية بلا كتابة
          if (!asStr(nameVal, { max: 100, min: 1 })) throw new Error('اسم الصنف مطلوب');
          if (asMinor(priceVal) === null) throw new Error('السعر غير صحيح');
        }
        const body = {
          category_id: catId,
          name: nameVal,
          price: asMinor(priceVal),
        };
        const nen = col(r, 'name_en');
        if (nen) body.name_en = nen;
        const d = col(r, 'description');
        if (d) body.description = d;
        const den = col(r, 'description_en');
        if (den) body.description_en = den;
        const cal = col(r, 'calories');
        if (cal) body.calories = Number(cal);
        const wg = col(r, 'weight_g');
        if (wg) body.weight_g = Number(wg);
        const al = col(r, 'allergens');
        if (al) body.allergens = al.split('|').map((x) => x.trim()).filter(Boolean);
        if (col(r, 'sold_out').toLowerCase() === 'yes') body.sold_out = true;
        if (!dry_run) {
          await createItem(db, shopId, body); // 402 PLAN_LIMIT يتحول لخطأ الصف
          createdItems += 1;
        }
      }
    } catch (e) {
      errors.push({ row: ri + 1, error: (e && e.message) || 'خطأ غير معروف' });
    }
  }
  if (!dry_run) menuCache.invalidate(db, shopId);
  return { ok: true, dry_run: dry_run === true, created_categories: createdCategories, created_items: createdItems, errors };
}

module.exports = {
  importMenu,
  mustOwn,
  createCategory,
  updateCategory,
  deleteCategory,
  createItem,
  updateItem,
  deleteItem,
  saveGroup,
  deleteGroup,
  listFull,
  publicMenu,
  // إبطال كاش المنيو العام من الخارج (نشر مسودة إعداد — البند 3)
  invalidateCache: (db, shopId) => menuCache.invalidate(db, shopId),
};
