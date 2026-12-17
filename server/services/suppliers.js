'use strict';

/**
 * المورّدون — كيان حقيقي بدل نص حر على كل مادة.
 *
 * المادة بتشاور على مورّدها الافتراضي بـ`supplier_id`، والمورّد بيعرف المواد
 * اللي بيوردها بـ`ingredient_ids`. الاتجاهان بيتزامنوا هنا في مكان واحد
 * (`setDefaultSupplier`) عشان مايحصلش تعارض بين «مين مورّد المادة» و«مين
 * المواد بتاعة المورّد».
 *
 * نص `supplier` القديم على المادة لسه موجود ومقروء، لكنه مابقاش هو المصدر.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');

const MAX_INGREDIENTS = 200;
/** حالة أمر شراء لسه مفتوح — المورّد المرتبط بواحد منها مايتحذفش */
const OPEN_PO_STATUSES = ['draft', 'sent', 'partial'];

/** رقم هاتف مصري أو دولي: أرقام ورموز هاتف فقط */
function asPhone(v) {
  const s = asStr(v, { max: 24 });
  if (!s) return null;
  if (!/^\+?[\d\s\-()]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return s;
}

function fields(body, current = null) {
  const src = { ...(current || {}), ...(body || {}) };
  const name = asStr(src.name, { min: 2, max: 60 });
  if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم المورّد مطلوب (2-60 حرف)');
  const phone = src.phone === null || src.phone === undefined || src.phone === '' ? null : asPhone(src.phone);
  if (src.phone && phone === null) throw new HttpError(400, 'INVALID_PHONE', 'رقم تليفون المورّد غير صحيح');
  const note = src.note === null || src.note === undefined || src.note === '' ? null : asStr(src.note, { max: 200 });
  if (src.note && note === null) throw new HttpError(400, 'INVALID_NOTE', 'الملاحظة أطول من 200 حرف');
  const active = src.active === undefined ? true : src.active !== false;
  return { name, phone, note, active };
}

/** المواد المرتبطة: أسماء ووحدات + علامة المورّد الافتراضي */
function shape(row, ingredients = null, ingredientIds = null) {
  const ids = Array.isArray(ingredientIds)
    ? ingredientIds
    : Array.isArray(row.ingredient_ids)
      ? row.ingredient_ids
      : [];
  const out = {
    id: row.id,
    name: row.name,
    phone: row.phone || null,
    note: row.note || null,
    active: row.active !== false,
    ingredient_ids: ids,
    ingredients: ids
      .map((id) => ingredients && ingredients.get(id))
      .filter(Boolean)
      .map((ing) => ({
        id: ing.id,
        name: ing.name,
        unit: ing.unit,
        is_default: ing.supplier_id === row.id,
        stock: Number(ing.stock) || 0,
        par_level: Number(ing.par_level) || 0,
      })),
    created_at: row.created_at || null,
    updated_at: row.updated_at || row.created_at || null,
  };
  return out;
}

async function list(db, shopId) {
  const [rows, ingredients] = await Promise.all([
    db.query('suppliers', [{ field: 'shop_id', value: shopId }]),
    db.query('inventory_items', [{ field: 'shop_id', value: shopId }]),
  ]);
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  return rows
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'))
    .map((r) => shape(r, byId));
}

async function byId(db, shopId, id) {
  if (typeof id !== 'string' || !id) throw new HttpError(404, 'NOT_FOUND', 'المورّد غير موجود');
  const row = await db.get('suppliers', id);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المورّد غير موجود');
  return row;
}

/**
 * المواد اللي بيسلّمها المورّد. كل معرّف لازم يكون مادة في نفس المحل —
 * مادة محل تاني تترفض، مش تتخزن وتظهر لصاحبها.
 */
async function cleanIngredients(db, shopId, raw) {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) throw new HttpError(400, 'INVALID_INGREDIENTS', 'قائمة المواد غير صحيحة');
  if (raw.length > MAX_INGREDIENTS)
    throw new HttpError(400, 'INVALID_INGREDIENTS', `الحد الأقصى ${MAX_INGREDIENTS} مادة للمورّد`);
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shopId }]);
  const owned = new Set(ingredients.map((i) => i.id));
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const id = asStr(item, { max: 80 });
    if (!id || !owned.has(id))
      throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function create(db, shop, body, actor = null) {
  const clean = fields(body);
  const ingredientIds = (await cleanIngredients(db, shop.id, body && body.ingredient_ids)) || [];
  const id = `sup_${crypto.randomUUID()}`;
  const now = Date.now();
  const row = {
    id,
    shop_id: shop.id,
    ...clean,
    ingredient_ids: ingredientIds,
    created_at: now,
    updated_at: now,
    created_by: actor ? actor.user_id || null : null,
  };
  await db.set('suppliers', id, row);
  // المواد اللي المورّد ده مورّدها الافتراضي بتشاور عليه
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shop.id }]);
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  return shape(row, byId);
}

async function update(db, shop, id, body, actor = null) {
  const row = await byId(db, shop.id, id);
  const clean = fields(body, row);
  const patch = { ...clean, updated_at: Date.now(), updated_by: actor ? actor.user_id || null : null };
  const nextIngredients = await cleanIngredients(db, shop.id, body && body.ingredient_ids);
  if (nextIngredients) {
    patch.ingredient_ids = nextIngredients;
    // مادة اتشالت من قائمة المورّد ومكانها هو الافتراضي؟ الافتراضي بيتشال معاها
    const removed = (row.ingredient_ids || []).filter((x) => !nextIngredients.includes(x));
    if (removed.length) {
      const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shop.id }]);
      for (const ing of ingredients) {
        if (ing.supplier_id === row.id && removed.includes(ing.id)) {
          await db.update('inventory_items', ing.id, { supplier_id: null, updated_at: Date.now() });
        }
      }
    }
  }
  await db.update('suppliers', id, patch);
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shop.id }]);
  return shape({ ...row, ...patch }, new Map(ingredients.map((i) => [i.id, i])));
}

/**
 * حذف مورّد: ممنوع لو مرتبط بأمر شراء لسه مفتوح (نمسحه وفجأة أمر شغّال
 * بيشاور على العدم). أوامر الشراء القديمة محفوظة باسم المورّد وقت إنشائها.
 */
async function remove(db, shop, id) {
  const row = await byId(db, shop.id, id);
  const orders = await db.query('purchase_orders', [{ field: 'shop_id', value: shop.id }]);
  const open = orders.filter((o) => o.supplier_id === id && OPEN_PO_STATUSES.includes(o.status));
  if (open.length)
    throw new HttpError(409, 'SUPPLIER_IN_USE', `المورّد مرتبط بـ${open.length} أمر شراء لسه مفتوح — اقفله الأول`);
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shop.id }]);
  for (const ing of ingredients) {
    if (ing.supplier_id === id) await db.update('inventory_items', ing.id, { supplier_id: null, updated_at: Date.now() });
  }
  await db.delete('suppliers', id);
  return { id, deleted: true };
}

/**
 * المورّد الافتراضي لمادة: بيحدّث الطرفين مرة واحدة.
 * `supplierId = null` معناه «مفيش مورّد افتراضي» والمادة بتتشال من قائمة القديم.
 */
async function setDefaultSupplier(db, shopId, ingredientId, supplierId) {
  const ing = await db.get('inventory_items', ingredientId);
  if (!ing || ing.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المادة غير موجودة');
  const oldId = ing.supplier_id || null;
  const next = supplierId || null;
  if (oldId === next) return { supplier_id: next };
  if (oldId) {
    const old = await db.get('suppliers', oldId);
    if (old && old.shop_id === shopId) {
      await db.update('suppliers', old.id, {
        ingredient_ids: (old.ingredient_ids || []).filter((x) => x !== ingredientId),
        updated_at: Date.now(),
      });
    }
  }
  if (next) {
    const sup = await db.get('suppliers', next);
    if (!sup || sup.shop_id !== shopId) throw new HttpError(400, 'INVALID_SUPPLIER', 'المورّد غير موجود في هذا المحل');
    const ids = new Set(sup.ingredient_ids || []);
    ids.add(ingredientId);
    await db.update('suppliers', sup.id, { ingredient_ids: [...ids], updated_at: Date.now() });
  }
  await db.update('inventory_items', ingredientId, { supplier_id: next, updated_at: Date.now() });
  return { supplier_id: next };
}

module.exports = {
  MAX_INGREDIENTS,
  OPEN_PO_STATUSES,
  asPhone,
  fields,
  shape,
  list,
  byId,
  create,
  update,
  remove,
  setDefaultSupplier,
};
