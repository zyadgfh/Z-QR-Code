'use strict';

/**
 * المخزون والوصفات — طبقة واحدة بتربط الأصناف اللي في المنيو بمواد الخام.
 *
 * الفكرة: كل مادة خام (لحمة، أرز، عيش، كولا) ليها رصيد ووحدة قياس وحد أدنى.
 * الوصفة بتقول الصنف الواحد بياخد كام من كل مادة، ولما الطلب يتعمل بنخصم
 * الكميات دي من الرصيد. مفيش وصفة = مفيش خصم، والطلب بيمشي عادي.
 *
 * كل تغيير في الرصيد بيتسجل في stock_moves عشان المالك يشوف إيه اللي حصل
 * وإمتى ومين عمله. الخصم بيتم بعد تثبيت الطلب، وفشله مبيوقفش الطلب أبدًا.
 *
 * التكلفة (docs/PURCHASING.md): كل مادة ليها `stock_value` بالقروش — قيمة
 * الرصيد اللي عندها — و`unit_cost` بيتحسب منها كمتوسط مرجّح للكمية.
 * استلام أمر شراء بيزوّد قيمة الرصيد بسعر اللي اتدفع فعلًا، وبالتالي بيحرّك
 * المتوسط؛ وكل حركة سعر بتتسجل في ingredient_costs. مفيش متوسط بيحصل في
 * الخفاء: آخر سعر مدفوع محفوظ في last_unit_cost، والسجل كله معروض للمالك.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr, asInt, asMinor } = require('../lib/validate');
const money = require('../lib/money');
const suppliers = require('./suppliers');

const UNITS = ['kg', 'g', 'l', 'ml', 'piece', 'box', 'pack', 'bottle'];
const UNIT_LABEL = {
  kg: 'كجم',
  g: 'جم',
  l: 'لتر',
  ml: 'مل',
  piece: 'قطعة',
  box: 'علبة',
  pack: 'باكت',
  bottle: 'إزازة',
};
const REASONS = ['restock', 'waste', 'count', 'manual', 'order', 'cancel', 'receive', 'purchase_cancel'];
/** أسباب بيكتبها النظام نفسه: المستخدم مايختارهاش من شاشة تعديل الرصيد */
const SYSTEM_REASONS = ['order', 'cancel', 'receive', 'purchase_cancel'];
const MAX_LINES = 30;
const MAX_STOCK = 1000000;

/** رقم بثلاث خانات عشرية: الكيلو واللتر بيتقسموا */
function asQty(v, { min = 0, max = MAX_STOCK } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 1000) / 1000;
}

function fields(body, current = null) {
  const src = { ...(current || {}), ...(body || {}) };
  const name = asStr(src.name, { min: 2, max: 60 });
  if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم المادة مطلوب (2-60 حرف)');
  const name_en = asStr(src.name_en, { max: 60 }) || null;
  const unit = asStr(src.unit, { min: 1, max: 10 });
  if (!unit || !UNITS.includes(unit))
    throw new HttpError(400, 'INVALID_UNIT', `الوحدة لازم تكون واحدة من: ${UNITS.join('، ')}`);
  const stock = asQty(src.stock === undefined || src.stock === '' ? 0 : src.stock, { min: 0 });
  if (stock === null) throw new HttpError(400, 'INVALID_STOCK', 'الرصيد لازم يكون رقمًا موجبًا');
  const par_level = asQty(src.par_level === undefined || src.par_level === '' ? 0 : src.par_level, { min: 0 });
  if (par_level === null) throw new HttpError(400, 'INVALID_PAR', 'الحد الأدنى لازم يكون رقمًا موجبًا');
  // القيمة المرسلة بالجنيه ← قروش؛ والقيمة المحفوظة أصلًا بالقروش تفضل زي ما هي
  const sentCost = body && body.unit_cost;
  let unit_cost;
  if (sentCost === undefined) {
    unit_cost = money.orZero(current && current.unit_cost);
  } else {
    unit_cost = sentCost === null || sentCost === '' ? 0 : asMinor(sentCost);
  }
  if (unit_cost === null) throw new HttpError(400, 'INVALID_COST', 'سعر الوحدة غير صحيح');
  // نص المورّد القديم محفوظ للتوافق، والمورّد الفعلي بقى كيانًا له معرّف
  const supplier = asStr(src.supplier, { max: 80 }) || null;
  const supplier_id = asStr(src.supplier_id, { max: 80 }) || null;
  const note = asStr(src.note, { max: 200 }) || null;
  const active = src.active === undefined ? true : src.active !== false;
  return { name, name_en, unit, stock, par_level, unit_cost, supplier, supplier_id, note, active };
}

/** هل الرصيد تحت الحد الأدنى؟ */
const isLow = (row) => Number(row.par_level) > 0 && Number(row.stock) <= Number(row.par_level);

/** كمية بثلاث خانات عشرية زي ما بتتخزن */
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * قيمة الرصيد بالقروش. الوثائق القديمة مالهاش `stock_value`، فبتتحسب من
 * الكمية × سعر الوحدة — نفس الرقم اللي كان بيتعرض قبل كده.
 */
function stockValue(row) {
  if (money.isMinor(row && row.stock_value)) return row.stock_value;
  return money.mulQty(money.orZero(row && row.unit_cost), Number(row && row.stock) || 0);
}

/** متوسط تكلفة الوحدة من قيمة الرصيد؛ `null` لما الرصيد صفر (بنحتفظ بآخر تكلفة معروفة) */
function costFromValue(value, qty) {
  if (!(Number(qty) > 0)) return null;
  return money.averageCost(value, qty);
}

function shape(row, { includeCost = true } = {}) {
  const out = {
    id: row.id,
    name: row.name,
    name_en: row.name_en || null,
    unit: row.unit,
    unit_label: UNIT_LABEL[row.unit] || row.unit,
    stock: Number(row.stock) || 0,
    par_level: Number(row.par_level) || 0,
    supplier: row.supplier || null,
    supplier_id: row.supplier_id || null,
    note: row.note || null,
    active: row.active !== false,
    low: isLow(row),
    updated_at: row.updated_at || row.created_at || null,
  };
  if (includeCost) {
    out.unit_cost = money.orZero(row.unit_cost);
    // آخر سعر مدفوع فعلًا (من استلام أمر شراء) — بيتعرض جنب المتوسط
    out.last_unit_cost = money.isMinor(row.last_unit_cost) ? row.last_unit_cost : null;
    out.value = stockValue(row);
  }
  return out;
}

async function list(db, shopId, opts = {}) {
  const [rows, suppliers] = await Promise.all([
    db.query('inventory_items', [{ field: 'shop_id', value: shopId }]),
    db.query('suppliers', [{ field: 'shop_id', value: shopId }]),
  ]);
  const supById = new Map(suppliers.map((s) => [s.id, s.name]));
  const sorted = rows.sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || String(a.name).localeCompare(String(b.name), 'ar'));
  return sorted.map((r) => ({ ...shape(r, opts), supplier_name: supById.get(r.supplier_id) || null }));
}

async function byId(db, shopId, id) {
  if (typeof id !== 'string' || !id) throw new HttpError(404, 'NOT_FOUND', 'المادة غير موجودة');
  const row = await db.get('inventory_items', id);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المادة غير موجودة');
  return row;
}

async function create(db, shop, body, actor = null) {
  const clean = fields(body);
  const id = `inv_${crypto.randomUUID()}`;
  const now = Date.now();
  const row = {
    id,
    shop_id: shop.id,
    branch_id: (body && body.branch_id) || null,
    ...clean,
    // قيمة الرصيد اللي بيتحسب منها المتوسط المرجّح
    stock_value: money.mulQty(clean.unit_cost, clean.stock),
    last_unit_cost: null,
    created_at: now,
    updated_at: now,
    created_by: actor ? actor.user_id || null : null,
  };
  await db.set('inventory_items', id, row);
  if (clean.supplier_id) await suppliers.setDefaultSupplier(db, shop.id, id, clean.supplier_id);
  return shape(row);
}

async function update(db, shop, id, body, actor = null) {
  const row = await byId(db, shop.id, id);
  const clean = fields(body, row);
  const patch = { ...clean, updated_at: Date.now(), updated_by: actor ? actor.user_id || null : null };
  // الكمية أو سعر الوحدة اتغيّروا؟ قيمة الرصيد بتتقيّم من جديد بنفس السعر
  if (clean.unit_cost !== money.orZero(row.unit_cost) || clean.stock !== (Number(row.stock) || 0)) {
    patch.stock_value = money.mulQty(clean.unit_cost, clean.stock);
  }
  await db.update('inventory_items', id, patch);
  // المورّد الافتراضي بيتسجل في الاتجاهين: المادة بتشاور عليه، وهو بيعرف إنه بيوردها
  if ((clean.supplier_id || null) !== (row.supplier_id || null)) {
    await suppliers.setDefaultSupplier(db, shop.id, id, clean.supplier_id || null);
  }
  return shape({ ...row, ...patch });
}

/** حذف مادة: ممنوع لو داخلة في وصفة، عشان الوصفات متتكسرش من غير ما حد ياخد باله */
async function remove(db, shop, id) {
  const row = await byId(db, shop.id, id);
  const recipes = await db.query('recipes', [{ field: 'shop_id', value: shop.id }]);
  const usedIn = recipes.filter((r) => (r.lines || []).some((l) => l.ingredient_id === id));
  if (usedIn.length)
    throw new HttpError(
      409,
      'INGREDIENT_IN_USE',
      `المادة مستخدمة في ${usedIn.length} وصفة — شيلها من الوصفات الأول`
    );
  await db.delete('inventory_items', row.id);
  return { id: row.id, deleted: true };
}

/** تسجيل حركة مخزون — كل تغيير بيعدي من هنا */
function moveDoc({ shopId, ingredient, delta, stockAfter, reason, actor, orderId = null, purchaseOrderId = null, note = null }) {
  return {
    id: `mov_${crypto.randomUUID()}`,
    shop_id: shopId,
    ingredient_id: ingredient.id,
    ingredient_name: ingredient.name,
    unit: ingredient.unit,
    delta: Math.round(delta * 1000) / 1000,
    stock_after: Math.round(stockAfter * 1000) / 1000,
    reason,
    order_id: orderId,
    purchase_order_id: purchaseOrderId,
    note: note || null,
    user_id: actor ? actor.user_id || null : null,
    user_name: actor ? actor.user_name || null : null,
    created_at: Date.now(),
  };
}

/**
 * جرد/إضافة/هالك: بياخد الرصيد الفعلي اللي عدّه المالك، ويحسب الفرق بنفسه.
 * reason: restock | waste | count | manual
 */
async function setStock(db, shop, id, body, actor = null) {
  const row = await byId(db, shop.id, id);
  const target = asQty(body && body.stock, { min: 0 });
  if (target === null) throw new HttpError(400, 'INVALID_STOCK', 'الرصيد لازم يكون رقمًا موجبًا');
  const reason = asStr(body && body.reason, { max: 20 }) || 'count';
  if (!REASONS.includes(reason) || SYSTEM_REASONS.includes(reason))
    throw new HttpError(400, 'INVALID_REASON', 'سبب التعديل غير صحيح');
  const delta = round3(target - (Number(row.stock) || 0));
  const note = asStr(body && body.note, { max: 200 }) || null;
  const now = Date.now();
  // الجرد بيقيّم الرصيد المتبقي بنفس تكلفة الوحدة الحالية
  const value = money.mulQty(money.orZero(row.unit_cost), target);
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get('inventory_items', row.id);
    if (!fresh || fresh.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'المادة غير موجودة');
    tx.update('inventory_items', row.id, { shop_id: shop.id, stock: target, stock_value: value, updated_at: now, updated_by: actor ? actor.user_id || null : null });
    tx.create('stock_moves', `mov_${crypto.randomUUID()}`, moveDoc({ shopId: shop.id, ingredient: fresh, delta, stockAfter: target, reason, actor, note }));
  });
  return shape({ ...row, stock: target, stock_value: value, updated_at: now });
}

async function moves(db, shopId, { limit = 50 } = {}) {
  const rows = await db.query('stock_moves', [{ field: 'shop_id', value: shopId }]);
  return rows
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

/** الوصفات: كل صنف منيو وليه سطور مواد خام */
async function listRecipes(db, shopId) {
  const [recipes, ingredients] = await Promise.all([
    db.query('recipes', [{ field: 'shop_id', value: shopId }]),
    db.query('inventory_items', [{ field: 'shop_id', value: shopId }]),
  ]);
  const byIdMap = new Map(ingredients.map((i) => [i.id, i]));
  return recipes.map((r) => {
    const lines = (r.lines || []).map((l) => {
      const ing = byIdMap.get(l.ingredient_id) || null;
      return {
        ingredient_id: l.ingredient_id,
        qty: Number(l.qty) || 0,
        name: ing ? ing.name : null,
        unit: ing ? ing.unit : null,
        unit_label: ing ? UNIT_LABEL[ing.unit] || ing.unit : null,
        unit_cost: ing ? money.orZero(ing.unit_cost) : 0,
        missing: !ing,
        line_cost: Math.round((Number(l.qty) || 0) * (ing ? money.orZero(ing.unit_cost) : 0)),
      };
    });
    return {
      item_id: r.item_id,
      lines,
      cost: money.sum(lines.map((l) => l.line_cost)),
      updated_at: r.updated_at || null,
    };
  });
}

function recipeLines(body, ingredientIds) {
  const raw = (body && body.lines) || [];
  if (!Array.isArray(raw) || raw.length > MAX_LINES)
    throw new HttpError(400, 'INVALID_LINES', `الوصفة لازم تكون قائمة بحد أقصى ${MAX_LINES} سطرًا`);
  const seen = new Set();
  const lines = [];
  for (const l of raw) {
    const ingredient_id = asStr(l && l.ingredient_id, { max: 60 });
    if (!ingredient_id || !ingredientIds.has(ingredient_id))
      throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    if (seen.has(ingredient_id)) throw new HttpError(400, 'DUPLICATE_INGREDIENT', 'المادة مكررة في الوصفة');
    seen.add(ingredient_id);
    const qty = asQty(l && l.qty, { min: 0.001, max: 100000 });
    if (qty === null) throw new HttpError(400, 'INVALID_QTY', 'كمية المادة لازم تكون أكبر من صفر');
    lines.push({ ingredient_id, qty });
  }
  return lines;
}

async function setRecipe(db, shop, itemId, body, actor = null) {
  const id = asStr(itemId, { max: 60 });
  if (!id) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود');
  const item = await db.get('items', id);
  if (!item || item.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود في هذا المحل');
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shop.id }]);
  const lines = recipeLines(body, new Set(ingredients.map((i) => i.id)));
  const existing = await db.query('recipes', [
    { field: 'shop_id', value: shop.id },
    { field: 'item_id', value: id },
  ]);
  const now = Date.now();
  if (!lines.length) {
    for (const r of existing) await db.delete('recipes', r.id);
    return { item_id: id, lines: [], cost: 0, updated_at: now };
  }
  const doc = {
    shop_id: shop.id,
    item_id: id,
    lines,
    updated_at: now,
    updated_by: actor ? actor.user_id || null : null,
  };
  if (existing.length) await db.set('recipes', existing[0].id, { ...doc, id: existing[0].id, created_at: existing[0].created_at || now });
  else await db.set('recipes', `rec_${crypto.randomUUID()}`, { ...doc, created_at: now });
  const all = await listRecipes(db, shop.id);
  return all.find((r) => r.item_id === id) || { item_id: id, lines: [], cost: 0, updated_at: now };
}

async function removeRecipe(db, shop, itemId) {
  const id = asStr(itemId, { max: 60 });
  const existing = await db.query('recipes', [
    { field: 'shop_id', value: shop.id },
    { field: 'item_id', value: id },
  ]);
  if (!existing.length) throw new HttpError(404, 'NOT_FOUND', 'مفيش وصفة للصنف ده');
  for (const r of existing) await db.delete('recipes', r.id);
  return { item_id: id, deleted: true };
}

/** ملخص سريع للوحة التحكم */
function summary(rows) {
  const low = rows.filter(isLow);
  return {
    items: rows.length,
    low: low.length,
    out: rows.filter((r) => Number(r.stock) <= 0).length,
    // مجموع قيم الرصيد المخزّنة نفسها (`value` اللي shape بيحسبها من stock_value)،
    // مش كمية × متوسط مقرّب — الحساب ده كان بيطلع فرق قروش عن مجموع الصفوف
    value: money.sum(rows.map((r) => (money.isMinor(r.value) ? r.value : stockValue(r)))),
    low_names: low.slice(0, 5).map((r) => r.name),
  };
}

/** الكميات المطلوبة من المخزون لطلب معيّن، حسب الوصفات */
async function requirementsFor(db, shopId, orderItems) {
  const recipes = await db.query('recipes', [{ field: 'shop_id', value: shopId }]);
  if (!recipes.length) return new Map();
  const byItem = new Map(recipes.map((r) => [r.item_id, r]));
  const need = new Map();
  for (const line of orderItems || []) {
    const rec = byItem.get(line.item_id);
    if (!rec) continue;
    for (const l of rec.lines || []) {
      const qty = Number(l.qty);
      if (!l.ingredient_id || !(qty > 0)) continue;
      const total = qty * (Number(line.qty) || 1);
      need.set(l.ingredient_id, Math.round(((need.get(l.ingredient_id) || 0) + total) * 1000) / 1000);
    }
  }
  return need;
}

/**
 * خصم مكونات الطلب بعد تثبيته. best-effort بالكامل: أي خطأ بيتكتب في اللوج
 * والطلب بيفضل قائم. مفيش وصفة = مفيش خصم.
 */
async function applyOrderDeduction(db, shop, orderId, orderItems, opts = {}) {
  try {
    const need = await requirementsFor(db, shop.id, orderItems);
    if (!need.size) return { applied: 0 };
    const already = await db.query('stock_moves', [
      { field: 'shop_id', value: shop.id },
      { field: 'order_id', value: orderId },
    ]);
    if (already.some((m) => m.reason === 'order')) return { applied: 0, duplicate: true };
    let applied = 0;
    await db.runTransaction(async (tx) => {
      const docs = [];
      for (const id of need.keys()) docs.push([id, await tx.get('inventory_items', id)]);
      const now = Date.now();
      const taken = [];
      for (const [id, doc] of docs) {
        if (!doc || doc.shop_id !== shop.id) continue;
        const delta = -need.get(id);
        const stock = round3((Number(doc.stock) || 0) + delta);
        // اللي خرج من الرف بيخرج بقيمته هو كمان، فمتوسط التكلفة بيفضل زي ما هو
        const value = Math.max(0, stockValue(doc) - money.mulQty(money.orZero(doc.unit_cost), need.get(id)));
        tx.update('inventory_items', id, { shop_id: shop.id, stock, stock_value: value, updated_at: now });
        tx.create('stock_moves', `mov_${crypto.randomUUID()}`, moveDoc({
          shopId: shop.id,
          ingredient: doc,
          delta,
          stockAfter: stock,
          reason: 'order',
          actor: opts.actor || null,
          orderId,
        }));
        taken.push({ ingredient_id: id, qty: need.get(id) });
        applied += 1;
      }
      // إيصال الخصم على الطلب نفسه: الإرجاع بعد كده بيقرأ من هنا، مش من الوصفة
      if (taken.length) tx.update('orders', orderId, { stock_taken: taken, stock_applied_at: now });
    });
    return { applied };
  } catch (e) {
    if (typeof opts.log === 'function') opts.log(e);
    return { applied: 0, error: e && e.message };
  }
}

/**
 * رجّع الكميات لو الطلب اتلغى — مرة واحدة بس، وبالظبط اللي اتخصم.
 * المصدر هو stock_taken اللي اتكتب على الطلب وقت الخصم، مش الوصفة الحالية،
 * عشان تعديل الوصفة بعد الطلب ميزوّدش الرصيد. طلب قديم بلا سجل: مفيش إرجاع.
 */
async function restoreOrderStock(db, shop, order, opts = {}) {
  try {
    const doc = typeof order === 'string' ? await db.get('orders', order) : order;
    const orderId = doc && doc.id;
    if (!orderId) return { restored: 0, reason: 'no_order' };
    const taken = (Array.isArray(doc.stock_taken) ? doc.stock_taken : []).filter(
      (l) => l && l.ingredient_id && Number(l.qty) > 0
    );
    if (!taken.length) return { restored: 0, reason: 'no_record' };
    const already = await db.query('stock_moves', [
      { field: 'shop_id', value: shop.id },
      { field: 'order_id', value: orderId },
    ]);
    if (already.some((m) => m.reason === 'cancel')) return { restored: 0, duplicate: true };
    if (!already.some((m) => m.reason === 'order')) return { restored: 0, reason: 'nothing_taken' };
    let restored = 0;
    await db.runTransaction(async (tx) => {
      const docs = [];
      for (const l of taken) docs.push([l, await tx.get('inventory_items', l.ingredient_id)]);
      const now = Date.now();
      for (const [l, ing] of docs) {
        if (!ing || ing.shop_id !== shop.id) continue;
        const delta = round3(Number(l.qty));
        const stock = round3((Number(ing.stock) || 0) + delta);
        const value = stockValue(ing) + money.mulQty(money.orZero(ing.unit_cost), delta);
        tx.update('inventory_items', ing.id, { shop_id: shop.id, stock, stock_value: value, updated_at: now });
        tx.create('stock_moves', `mov_${crypto.randomUUID()}`, moveDoc({
          shopId: shop.id,
          ingredient: ing,
          delta,
          stockAfter: stock,
          reason: 'cancel',
          actor: opts.actor || null,
          orderId,
        }));
        restored += 1;
      }
    });
    return { restored };
  } catch (e) {
    if (typeof opts.log === 'function') opts.log(e);
    return { restored: 0, error: e && e.message };
  }
}

/**
 * تعديل مخزون طلب بعد إرساله: الفرق الصافي بين الأسطر المضافة والملغاة/المنقوصة.
 * نفس مسار الخصم الواحد: معاملة واحدة، وحركة لكل مادة بسبب `order_edit` ورقم تعديل،
 * فالحركة بتتكرر مرة واحدة بس مهما أعاد النداء. سطر اتشال بيرجّع مكوناته،
 * وسطر اتزود بيخصمها، وstock_taken على الطلب بيتحدّث بالصافي عشان الإلغاء بعد كده يرجّع الصح.
 */
async function applyOrderEdit(db, shop, order, { added = [], removed = [] } = {}, opts = {}) {
  try {
    const orderId = order && order.id;
    if (!orderId) return { applied: 0, reason: 'no_order' };
    const editSeq = Math.max(1, Math.floor(Number(opts.editSeq) || 1));
    const addNeed = await requirementsFor(db, shop.id, added);
    const removeNeed = await requirementsFor(db, shop.id, removed);
    const net = new Map();
    for (const [id, qty] of addNeed) net.set(id, (net.get(id) || 0) + qty);
    for (const [id, qty] of removeNeed) net.set(id, (net.get(id) || 0) - qty);
    const live = [...net.entries()].filter(([, qty]) => Math.abs(qty) > 0.0005);
    if (!live.length) return { applied: 0 };

    const moves = await db.query('stock_moves', [
      { field: 'shop_id', value: shop.id },
      { field: 'order_id', value: orderId },
    ]);
    if (moves.some((m) => m.reason === 'order_edit' && (m.edit_seq || 0) === editSeq)) {
      return { applied: 0, duplicate: true };
    }

    let applied = 0;
    await db.runTransaction(async (tx) => {
      const docs = [];
      for (const [id] of live) docs.push([id, await tx.get('inventory_items', id)]);
      const now = Date.now();
      const taken = (Array.isArray(order.stock_taken) ? order.stock_taken : []).map((l) => ({ ...l }));
      for (const [id, delta] of live) {
        const doc = docs.find((d) => d[0] === id)[1];
        if (!doc || doc.shop_id !== shop.id) continue;
        const stock = round3((Number(doc.stock) || 0) - delta);
        const value = Math.max(0, stockValue(doc) - money.mulQty(money.orZero(doc.unit_cost), delta));
        tx.update('inventory_items', id, { shop_id: shop.id, stock, stock_value: value, updated_at: now });
        tx.create('stock_moves', `mov_${crypto.randomUUID()}`, {
          ...moveDoc({
            shopId: shop.id,
            ingredient: doc,
            delta: -delta,
            stockAfter: stock,
            reason: 'order_edit',
            actor: opts.actor || null,
            orderId,
            note: `edit ${editSeq}`,
          }),
          edit_seq: editSeq,
        });
        const hit = taken.find((l) => l.ingredient_id === id);
        if (hit) hit.qty = round3(Number(hit.qty) + delta);
        else taken.push({ ingredient_id: id, qty: round3(delta) });
        applied += 1;
      }
      const kept = taken.filter((l) => Number(l.qty) > 0.0005);
      tx.update('orders', orderId, { stock_taken: kept, stock_applied_at: now });
    });
    return { applied };
  } catch (e) {
    if (typeof opts.log === 'function') opts.log(e);
    return { applied: 0, error: e && e.message };
  }
}

/**
 * سجل التكلفة: كل تغيير في سعر المادة، بكميته وبالسعر اللي اتدفع فعلًا.
 * ده اللي بيخلي «المادة اتشرت بسعرين» مقروءًا بدل ما يكون متوسطًا صامتًا.
 */
function costDoc({ shopId, ingredient, kind, qty, unitCost, value, costAfter, purchaseOrderId = null, actor = null, note = null }) {
  return {
    id: `cost_${crypto.randomUUID()}`,
    shop_id: shopId,
    ingredient_id: ingredient.id,
    ingredient_name: ingredient.name,
    unit: ingredient.unit,
    kind,
    qty: round3(qty),
    unit_cost: money.assertMinor(unitCost),
    value: money.assertMinor(value),
    cost_after: money.assertMinor(costAfter),
    purchase_order_id: purchaseOrderId,
    note: note || null,
    user_id: actor ? actor.user_id || null : null,
    user_name: actor ? actor.user_name || null : null,
    created_at: Date.now(),
  };
}

/**
 * قراءة مواد الاستلام جوه المعاملة (القراءات قبل الكتابات) وحساب الرصيد
 * والتكلفة الجديدة لكل مادة. مفيش كتابة هنا — `applyReceipt` بيكتب.
 *
 * التكلفة الجديدة = (قيمة الرصيد الحالي + قيمة المستلم) ÷ (الرصيد + المستلم)،
 * مقرّبة لقرش كامل بنصف لفوق — كلها أعداد صحيحة (money.averageCost).
 */
async function planReceipt(tx, shopId, lines) {
  const plan = [];
  for (const l of lines || []) {
    const ingredientId = asStr(l && l.ingredient_id, { max: 80 });
    if (!ingredientId) throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    const doc = await tx.get('inventory_items', ingredientId);
    if (!doc || doc.shop_id !== shopId)
      throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    const qty = asQty(l.qty, { min: 0.001, max: MAX_STOCK });
    if (qty === null) throw new HttpError(400, 'INVALID_QTY', 'الكمية المستلمة لازم تكون أكبر من صفر');
    if (!money.isMinor(l.unit_cost)) throw new HttpError(400, 'INVALID_COST', 'سعر الوحدة غير صحيح');
    const unitCost = money.assertMinor(l.unit_cost, 'unit_cost');
    const stock = round3((Number(doc.stock) || 0) + qty);
    const value = stockValue(doc) + money.mulQty(unitCost, qty);
    const cost = costFromValue(value, stock);
    plan.push({
      doc,
      qty,
      unitCost,
      addedValue: money.mulQty(unitCost, qty),
      stock,
      value,
      cost: cost === null ? unitCost : cost,
    });
  }
  return plan;
}

/** كتابة الاستلام: الرصيد + حركة مخزون بنفس مسار الحركة المعتاد + سطر في سجل التكلفة */
function applyReceipt(tx, shopId, plan, meta = {}) {
  const now = Date.now();
  const applied = [];
  for (const e of plan) {
    tx.update('inventory_items', e.doc.id, {
      shop_id: shopId,
      stock: e.stock,
      stock_value: e.value,
      unit_cost: e.cost,
      last_unit_cost: e.unitCost,
      updated_at: now,
      updated_by: meta.actor ? meta.actor.user_id || null : null,
    });
    tx.create('stock_moves', `mov_${crypto.randomUUID()}`, moveDoc({
      shopId,
      ingredient: e.doc,
      delta: e.qty,
      stockAfter: e.stock,
      reason: 'receive',
      actor: meta.actor || null,
      purchaseOrderId: meta.purchase_order_id || null,
      note: meta.note || null,
    }));
    tx.create('ingredient_costs', `cost_${crypto.randomUUID()}`, costDoc({
      shopId,
      ingredient: e.doc,
      kind: 'receipt',
      qty: e.qty,
      unitCost: e.unitCost,
      value: e.addedValue,
      costAfter: e.cost,
      purchaseOrderId: meta.purchase_order_id || null,
      actor: meta.actor || null,
      note: meta.note || null,
    }));
    applied.push({
      ingredient_id: e.doc.id,
      ingredient_name: e.doc.name,
      unit: e.doc.unit,
      qty: e.qty,
      unit_cost: e.unitCost,
      value: e.addedValue,
      cost_after: e.cost,
    });
  }
  return applied;
}

/**
 * عكس استلام اتلغى: الرصيد بيرجع، والقيمة بتخرج بنفس السعر اللي اتدفع.
 * الكمية ممكن توصل لصفر أو أقل لو البضاعة اتستهلكت قبل الإلغاء — بنسجّل
 * الحقيقة زي ما هي، ومفيش متوسط بيتقري من رصيد سالب.
 */
async function planReversal(tx, shopId, lines) {
  const plan = [];
  for (const l of lines || []) {
    const ingredientId = asStr(l && l.ingredient_id, { max: 80 });
    if (!ingredientId) continue;
    const doc = await tx.get('inventory_items', ingredientId);
    if (!doc || doc.shop_id !== shopId) continue;
    const qty = asQty(l.qty, { min: 0.001, max: MAX_STOCK });
    if (qty === null) continue;
    // القيمة اللي خرجت بتتحدد باللي اتدفع فعلًا لو معروف، مش بسعر الوحدة الحالي
    const removedValue = money.isMinor(l.value) ? l.value : money.mulQty(money.isMinor(l.unit_cost) ? l.unit_cost : money.orZero(doc.unit_cost), qty);
    const unitCost = money.isMinor(l.unit_cost)
      ? l.unit_cost
      : money.isMinor(l.value)
        ? money.averageCost(l.value, qty)
        : money.orZero(doc.unit_cost);
    const stock = round3((Number(doc.stock) || 0) - qty);
    const value = Math.max(0, stockValue(doc) - removedValue);
    const cost = costFromValue(value, stock);
    plan.push({
      doc,
      qty,
      unitCost,
      removedValue,
      stock,
      value,
      // رصيد صفر أو سالب: بنحتفظ بآخر تكلفة معروفة بدل ما نصفّرها
      cost: cost === null ? money.orZero(doc.unit_cost) : cost,
    });
  }
  return plan;
}

function applyReversal(tx, shopId, plan, meta = {}) {
  const now = Date.now();
  const applied = [];
  for (const e of plan) {
    tx.update('inventory_items', e.doc.id, {
      shop_id: shopId,
      stock: e.stock,
      stock_value: e.value,
      unit_cost: e.cost,
      updated_at: now,
      updated_by: meta.actor ? meta.actor.user_id || null : null,
    });
    tx.create('stock_moves', `mov_${crypto.randomUUID()}`, moveDoc({
      shopId,
      ingredient: e.doc,
      delta: -e.qty,
      stockAfter: e.stock,
      reason: 'purchase_cancel',
      actor: meta.actor || null,
      purchaseOrderId: meta.purchase_order_id || null,
      note: meta.note || null,
    }));
    tx.create('ingredient_costs', `cost_${crypto.randomUUID()}`, costDoc({
      shopId,
      ingredient: e.doc,
      kind: 'cancel',
      qty: -e.qty,
      unitCost: e.unitCost,
      value: -e.removedValue,
      costAfter: e.cost,
      purchaseOrderId: meta.purchase_order_id || null,
      actor: meta.actor || null,
      note: meta.note || null,
    }));
    applied.push({
      ingredient_id: e.doc.id,
      ingredient_name: e.doc.name,
      unit: e.doc.unit,
      qty: e.qty,
      unit_cost: e.unitCost,
      value: e.removedValue,
      cost_after: e.cost,
    });
  }
  return applied;
}

/** استلام في معاملة واحدة — للاستخدام خارج أوامر الشراء (استلام مباشر) */
async function receiveIntoStock(db, shop, lines, meta = {}) {
  return db.runTransaction(async (tx) => applyReceipt(tx, shop.id, await planReceipt(tx, shop.id, lines), meta));
}

/** عكس استلام في معاملة واحدة */
async function reverseReceivedStock(db, shop, lines, meta = {}) {
  return db.runTransaction(async (tx) => applyReversal(tx, shop.id, await planReversal(tx, shop.id, lines), meta));
}

/** سجل تكلفة مادة: من الأحدث للأقدم */
async function listCosts(db, shopId, ingredientId, { limit = 50 } = {}) {
  const rows = await db.query('ingredient_costs', [
    { field: 'shop_id', value: shopId },
    { field: 'ingredient_id', value: ingredientId },
  ]);
  return rows
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

module.exports = {
  UNITS,
  UNIT_LABEL,
  REASONS,
  asQty,
  shape,
  isLow,
  list,
  byId,
  create,
  update,
  remove,
  setStock,
  moves,
  listRecipes,
  setRecipe,
  removeRecipe,
  summary,
  requirementsFor,
  applyOrderDeduction,
  applyOrderEdit,
  restoreOrderStock,
  stockValue,
  planReceipt,
  applyReceipt,
  planReversal,
  applyReversal,
  receiveIntoStock,
  reverseReceivedStock,
  listCosts,
};
