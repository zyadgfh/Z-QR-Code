'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const branchPlans = require('../lib/branchPlans');

// ---------- الفروع (F-04) — كيان تحت المحل، فاتورة اشتراك واحدة للمحل الأم ----------

async function listForShop(db, shopId) {
  const rows = await db.query('branches', [{ field: 'shop_id', value: shopId }]);
  return rows.sort((a, b) => a.created_at - b.created_at);
}

/** النسخة العامة للزبون: الفروع النشطة فقط بأقل الحقول */
async function listPublic(db, shopId) {
  const rows = await db.query('branches', [{ field: 'shop_id', value: shopId }]);
  return rows
    .filter((b) => b.active !== false)
    .sort((a, b) => a.created_at - b.created_at)
    .map((b) => ({ id: b.id, name: b.name, address: b.address || null, phone: b.phone || null }));
}

async function byId(db, shopId, branchId) {
  const row = await db.get('branches', branchId);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الفرع غير موجود');
  return row;
}

async function create(db, shopId, body) {
  // the branch package decides how many branches a cafe may have (1 during the trial)
  const [existing, shop] = await Promise.all([
    db.query('branches', [{ field: 'shop_id', value: shopId }]),
    db.get('shops', shopId),
  ]);
  const limit = branchPlans.branchLimit(shop);
  if (existing.length >= limit)
    throw new HttpError(402, 'BRANCH_LIMIT', 'يرجى ترقية الخطة لإضافة فروع جديدة');
  const name = asStr(body && body.name, { min: 2, max: 60 });
  if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم الفرع مطلوب (2-60 حرف)');
  const id = `br_${crypto.randomUUID().slice(0, 8)}`;
  const row = {
    id,
    shop_id: shopId,
    name,
    address: asStr(body && body.address, { min: 0, max: 200 }) || null,
    phone: asStr(body && body.phone, { min: 0, max: 20 }) || null,
    active: (body && body.active) !== false,
    created_at: Date.now(),
  };
  await db.set('branches', id, row);
  require('../lib/menuCache').invalidate(db, shopId);
  return row;
}

/** تحديث جزئي: الاسم/العنوان/الهاتف/التفعيل — كل حقل اختياري */
async function patchBranch(db, shopId, branchId, patch) {
  await byId(db, shopId, branchId);
  const out = {};
  if (patch && patch.name !== undefined) {
    const name = asStr(patch.name, { min: 2, max: 60 });
    if (!name) throw new HttpError(400, 'INVALID_NAME', 'اسم الفرع مطلوب (2-60 حرف)');
    out.name = name;
  }
  if (patch && patch.address !== undefined) out.address = asStr(patch.address, { min: 0, max: 200 }) || null;
  if (patch && patch.phone !== undefined) out.phone = asStr(patch.phone, { min: 0, max: 20 }) || null;
  if (patch && patch.active !== undefined) out.active = patch.active === true;
  const updated = await db.update('branches', branchId, out);
  require('../lib/menuCache').invalidate(db, shopId);
  return updated;
}

async function remove(db, shopId, branchId) {
  await byId(db, shopId, branchId);
  // لا نترك موظفين أو ورديات مفتوحة تشير لفرع محذوف (FUNC-07). الطلبات القديمة تحتفظ
  // بـ branch_name للتقارير. البديل الآمن للإيقاف المؤقت: active=false.
  const [staff, openShifts] = await Promise.all([
    db.query('memberships', [{ field: 'shop_id', value: shopId }, { field: 'branch_id', value: branchId }]),
    db.query('finance_shifts', [{ field: 'shop_id', value: shopId }, { field: 'branch_id', value: branchId }, { field: 'status', value: 'open' }]),
  ]);
  if (staff.length)
    throw new HttpError(409, 'BRANCH_HAS_STAFF', `انقل أو احذف موظفي الفرع أولًا (${staff.length}) — أو أوقف الفرع بدل حذفه`);
  if (openShifts.length)
    throw new HttpError(409, 'BRANCH_HAS_OPEN_SHIFT', 'أغلق ورديات الفرع المفتوحة قبل حذفه');
  await db.delete('branches', branchId);
  require('../lib/menuCache').invalidate(db, shopId);
  return { ok: true };
}

module.exports = { listForShop, listPublic, byId, create, patchBranch, remove };
