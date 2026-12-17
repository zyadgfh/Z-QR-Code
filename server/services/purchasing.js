'use strict';

/**
 * أوامر الشراء — من مسودة لمورّد، لاستلام بيرفع الرصيد فعلًا.
 *
 * القواعد اللي الملف ده بيحرسها:
 *
 * 1. **الاستلام هو اللي بيرفع المخزون**، ومابيرفعش بأي طريقة تانية: بيكتب
 *    عبر `inventory.planReceipt/applyReceipt` — نفس مسار `stock_moves` اللي
 *    الطلبات والجرد بيكتبوا منه، فالتاريخ كله في مكان واحد.
 * 2. **الاستلام الجزئي مسموح**: كل سطر ليه `qty_received` و`value_received`،
 *    والأمر بيفضل `partial` لحد ما كل الكميات توصل.
 * 3. **الإلغاء بعد استلام جزئي بيرجّع الرصيد** بنفس الكمية اللي دخلت وبنفس
 *    القيمة اللي اتدفعت (`inventory.planReversal/applyReversal`)، فالمخزون
 *    بيرجع لحاله الأصلي بالظبط.
 * 4. **التكلفة بتتحرك من اللي اتدفع فعلًا**: كل سطر استلام بيسجل سعره في
 *    `ingredient_costs` وبيحدّث متوسط المادة (docs/PURCHASING.md).
 * 5. **عزل المستأجرين**: المادة والمورّد لازم يكونوا بتوع نفس المحل، وأمر
 *    الشراء بيتقرأ ويُكتب بـ`shop_id` من العضوية.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const plans = require('../lib/plans');
const { asStr, asMinor } = require('../lib/validate');
const money = require('../lib/money');
const inventory = require('./inventory');
const suppliers = require('./suppliers');

const COLLECTION = 'purchase_orders';
const COUNTERS = 'purchase_order_counters';
const STATUSES = ['draft', 'sent', 'partial', 'received', 'cancelled'];
const MAX_LINES = 50;
const MAX_QTY = 1000000;
/** آخر 40 استلام محفوظة بالتفصيل؛ الإجماليات التراكمية على السطر هي المصدر */
const MAX_RECEIPTS = 40;

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const numberFor = (seq) => `PO-${String(seq).padStart(5, '0')}`;

const STATUS_LABEL = {
  draft: 'مسودة',
  sent: 'مُرسل',
  partial: 'مستلم جزئيًا',
  received: 'مستلم',
  cancelled: 'ملغي',
};

/** سطور المسودة كما وصلت من العميل، بلا أسعار محسوبة ولا معرّفات */
function draftLines(body) {
  const raw = (body && body.lines) || [];
  if (!Array.isArray(raw) || raw.length === 0)
    throw new HttpError(400, 'INVALID_LINES', `أمر الشراء لازم يكون فيه سطر واحد على الأقل (بحد أقصى ${MAX_LINES})`);
  if (raw.length > MAX_LINES)
    throw new HttpError(400, 'INVALID_LINES', `أقصى عدد سطور في أمر الشراء ${MAX_LINES}`);
  const seen = new Set();
  const out = [];
  for (const l of raw) {
    const ingredient_id = asStr(l && l.ingredient_id, { max: 80 });
    if (!ingredient_id) throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    if (seen.has(ingredient_id)) throw new HttpError(400, 'DUPLICATE_INGREDIENT', 'المادة مكررة في أمر الشراء');
    seen.add(ingredient_id);
    const qty = inventory.asQty(l && l.qty, { min: 0.001, max: MAX_QTY });
    if (qty === null) throw new HttpError(400, 'INVALID_QTY', 'كمية السطر لازم تكون أكبر من صفر');
    const cost = l && l.unit_cost;
    const unit_cost = cost === undefined || cost === null || cost === '' ? null : asMinor(cost);
    if (unit_cost === null) throw new HttpError(400, 'INVALID_COST', 'سعر الوحدة غير صحيح');
    out.push({ ingredient_id, qty, unit_cost });
  }
  return out;
}

/** تحويل سطور المسودة لسطور أمر شراء كاملة، مع التحقق إن كل مادة بتاعة المحل */
function buildLines(raw, ingredients) {
  return raw.map((l) => {
    const ing = ingredients.get(l.ingredient_id);
    if (!ing) throw new HttpError(400, 'INVALID_INGREDIENT', 'إحدى المواد غير موجودة في مخزون هذا المحل');
    return {
      line_id: `pol_${crypto.randomUUID()}`,
      ingredient_id: ing.id,
      ingredient_name: ing.name,
      unit: ing.unit,
      qty: l.qty,
      unit_cost: l.unit_cost,
      line_total: money.mulQty(l.unit_cost, l.qty),
      qty_received: 0,
      value_received: 0,
    };
  });
}

const totalOf = (lines) => money.sum((lines || []).map((l) => money.assertMinor(l.line_total, 'line_total')));

function shape(row, opts = {}) {
  const lines = (row.lines || []).map((l) => {
    const qty = Number(l.qty) || 0;
    const received = Number(l.qty_received) || 0;
    return {
      line_id: l.line_id,
      ingredient_id: l.ingredient_id,
      ingredient_name: l.ingredient_name,
      unit: l.unit,
      qty,
      unit_cost: money.orZero(l.unit_cost),
      line_total: money.orZero(l.line_total),
      qty_received: received,
      remaining: round3(Math.max(0, qty - received)),
      value_received: money.orZero(l.value_received),
      complete: received + 1e-9 >= qty,
    };
  });
  const out = {
    id: row.id,
    number: row.number,
    supplier_id: row.supplier_id,
    supplier_name: row.supplier_name || null,
    supplier_phone: row.supplier_phone || null,
    status: row.status,
    status_label: STATUS_LABEL[row.status] || row.status,
    lines,
    total: money.orZero(row.total),
    received_value: money.sum(lines.map((l) => l.value_received)),
    note: row.note || null,
    receipts: (row.receipts || []).map((r) => ({
      id: r.id,
      at: r.at,
      by_name: r.by_name || null,
      lines: (r.lines || []).map((l) => ({
        ingredient_id: l.ingredient_id,
        ingredient_name: l.ingredient_name,
        qty: Number(l.qty) || 0,
        unit: l.unit,
        unit_cost: money.orZero(l.unit_cost),
        value: money.orZero(l.value),
      })),
    })),
    created_at: row.created_at || null,
    created_by_name: row.created_by_name || null,
    sent_at: row.sent_at || null,
    received_at: row.received_at || null,
    cancelled_at: row.cancelled_at || null,
    stock_reversed: row.stock_reversed === true,
    updated_at: row.updated_at || row.created_at || null,
  };
  if (opts.withIngredients) {
    const map = opts.ingredients || new Map();
    out.lines = out.lines.map((l) => {
      const ing = map.get(l.ingredient_id);
      return {
        ...l,
        unit_label: ing ? inventory.UNIT_LABEL[ing.unit] || ing.unit : l.unit,
        stock: ing ? Number(ing.stock) || 0 : null,
        par_level: ing ? Number(ing.par_level) || 0 : null,
        low: ing ? inventory.isLow(ing) : false,
      };
    });
  }
  return out;
}

async function ingredientsOf(db, shopId) {
  const rows = await db.query('inventory_items', [{ field: 'shop_id', value: shopId }]);
  return new Map(rows.map((r) => [r.id, r]));
}

async function list(db, shopId, { status = null, limit = 60 } = {}) {
  const [rows, ingredients] = await Promise.all([
    db.query(COLLECTION, [{ field: 'shop_id', value: shopId }]),
    ingredientsOf(db, shopId),
  ]);
  const wanted = status && STATUSES.includes(status) ? rows.filter((r) => r.status === status) : rows;
  const sorted = wanted.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const size = Math.max(1, Math.min(200, Number(limit) || 60));
  return sorted.slice(0, size).map((r) => shape(r, { withIngredients: true, ingredients }));
}

/** ملخص للصفحة: كم أمر مفتوح، وقيمة اللي لسه مستحق وقيمة اللي دخل */
function summary(rows) {
  const open = rows.filter((r) => ['draft', 'sent', 'partial'].includes(r.status));
  return {
    open: open.length,
    draft: rows.filter((r) => r.status === 'draft').length,
    partial: rows.filter((r) => r.status === 'partial').length,
    ordered_value: money.sum(open.map((r) => money.orZero(r.total))),
    received_value: money.sum(open.map((r) => money.orZero(r.received_value))),
  };
}

async function byId(db, shopId, id) {
  if (typeof id !== 'string' || !id) throw new HttpError(404, 'NOT_FOUND', 'أمر الشراء غير موجود');
  const row = await db.get(COLLECTION, id);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'أمر الشراء غير موجود');
  return row;
}

async function detail(db, shopId, id) {
  const row = await byId(db, shopId, id);
  return shape(row, { withIngredients: true, ingredients: await ingredientsOf(db, shopId) });
}

async function create(db, shop, body, actor = null) {
  plans.assertModule(shop, 'purchasing');
  const supplierId = asStr(body && body.supplier_id, { max: 80 });
  if (!supplierId) throw new HttpError(400, 'INVALID_SUPPLIER', 'اختر المورّد');
  const supplier = await suppliers.byId(db, shop.id, supplierId);
  const ingredients = await ingredientsOf(db, shop.id);
  const lines = buildLines(draftLines(body), ingredients);
  const note = asStr(body && body.note, { max: 300 }) || null;
  const now = Date.now();
  const id = `po_${crypto.randomUUID()}`;
  const doc = {
    id,
    shop_id: shop.id,
    number: null,
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    supplier_phone: supplier.phone || null,
    status: 'draft',
    lines,
    total: totalOf(lines),
    receipts: [],
    note,
    created_at: now,
    updated_at: now,
    created_by: actor ? actor.user_id || null : null,
    created_by_name: actor ? actor.user_name || null : null,
    sent_at: null,
    received_at: null,
    cancelled_at: null,
    stock_reversed: false,
  };
  // الرقم تسلسلي لكل محل من عدّاد داخل نفس المعاملة، زي أرقام الفواتير
  await db.runTransaction(async (tx) => {
    const counter = await tx.get(COUNTERS, shop.id);
    const seq = (counter && Number(counter.seq)) || 0;
    tx.set(COUNTERS, shop.id, { shop_id: shop.id, seq: seq + 1, updated_at: now });
    tx.create(COLLECTION, id, { ...doc, number: numberFor(seq + 1) });
  });
  const saved = await db.get(COLLECTION, id);
  return shape(saved, { withIngredients: true, ingredients });
}

/** تعديل المسودة فقط: بعد الإرسال الأسعار والكميات بتتغير بالاستلام، لا بالكتابة فوقها */
async function update(db, shop, id, body, actor = null) {
  plans.assertModule(shop, 'purchasing');
  const row = await byId(db, shop.id, id);
  if (row.status !== 'draft')
    throw new HttpError(409, 'PO_NOT_DRAFT', 'أمر الشراء اتأرسل خلاص — التعديل متاح للمسودة فقط');
  const supplierId = asStr(body && body.supplier_id, { max: 80 }) || row.supplier_id;
  const supplier = await suppliers.byId(db, shop.id, supplierId);
  const ingredients = await ingredientsOf(db, shop.id);
  const lines = buildLines(draftLines({ lines: body && body.lines !== undefined ? body.lines : row.lines }), ingredients);
  const note = body && body.note !== undefined ? asStr(body.note, { max: 300 }) || null : row.note || null;
  const patch = {
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    supplier_phone: supplier.phone || null,
    lines,
    total: totalOf(lines),
    note,
    updated_at: Date.now(),
    updated_by: actor ? actor.user_id || null : null,
  };
  await db.update(COLLECTION, id, patch);
  return shape({ ...row, ...patch }, { withIngredients: true, ingredients });
}

async function send(db, shop, id, actor = null) {
  plans.assertModule(shop, 'purchasing');
  const row = await byId(db, shop.id, id);
  if (row.status === 'sent') return detail(db, shop.id, id);
  if (row.status !== 'draft')
    throw new HttpError(409, 'PO_NOT_DRAFT', 'الإرسال متاح للمسودة فقط');
  if (!row.lines || !row.lines.length)
    throw new HttpError(400, 'INVALID_LINES', 'أمر الشراء مفيش فيه سطور');
  const now = Date.now();
  await db.update(COLLECTION, id, {
    status: 'sent',
    sent_at: now,
    updated_at: now,
    sent_by: actor ? actor.user_id || null : null,
  });
  return detail(db, shop.id, id);
}

/**
 * استلام كميات — كلي أو جزئي.
 * body.lines: [{ line_id | ingredient_id, qty, unit_cost? }]
 * `unit_cost` اختياري: السعر اللي اتدفع فعلًا لو مختلف عن سعر الأمر.
 */
async function receive(db, shop, id, body, actor = null) {
  plans.assertModule(shop, 'purchasing');
  const row = await byId(db, shop.id, id);
  if (row.status === 'draft')
    throw new HttpError(409, 'PO_NOT_SENT', 'أمر الشراء مسودة — ابعته للمورّد الأول وبعدين استلم');
  if (row.status === 'received' || row.status === 'cancelled')
    throw new HttpError(409, 'PO_CLOSED', `أمر الشراء ${STATUS_LABEL[row.status]} — مفيش استلام عليه`);
  const raw = (body && body.lines) || [];
  if (!Array.isArray(raw) || raw.length === 0)
    throw new HttpError(400, 'INVALID_LINES', 'حدّد الكميات اللي وصلت');

  const now = Date.now();
  const receiptId = `por_${crypto.randomUUID()}`;
  await db.runTransaction(async (tx) => {
    // القراءات كلها الأول (عقد معاملات Firestore)
    const fresh = await tx.get(COLLECTION, id);
    if (!fresh || fresh.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'أمر الشراء غير موجود');
    if (fresh.status === 'draft')
      throw new HttpError(409, 'PO_NOT_SENT', 'أمر الشراء مسودة — ابعته للمورّد الأول وبعدين استلم');
    if (fresh.status === 'received' || fresh.status === 'cancelled')
      throw new HttpError(409, 'PO_CLOSED', `أمر الشراء ${STATUS_LABEL[fresh.status]} — مفيش استلام عليه`);

    const byLine = new Map((fresh.lines || []).map((l) => [l.line_id, l]));
    const byIngredient = new Map((fresh.lines || []).map((l) => [l.ingredient_id, l]));
    const requests = [];
    const seen = new Set();
    for (const r of raw) {
      const key = asStr(r && (r.line_id || r.ingredient_id), { max: 80 });
      const line = byLine.get(key) || byIngredient.get(key);
      if (!line) throw new HttpError(400, 'INVALID_LINE', 'سطر غير موجود في أمر الشراء');
      if (seen.has(line.line_id)) throw new HttpError(400, 'DUPLICATE_LINE', 'السطر مكرر في نفس الاستلام');
      seen.add(line.line_id);
      const qty = inventory.asQty(r && r.qty, { min: 0.001, max: MAX_QTY });
      if (qty === null) throw new HttpError(400, 'INVALID_QTY', 'الكمية المستلمة لازم تكون أكبر من صفر');
      const remaining = round3(Number(line.qty) - Number(line.qty_received || 0));
      if (qty > remaining + 1e-9)
        throw new HttpError(409, 'OVER_RECEIPT', `الكمية أكبر من المتبقي في السطر (${remaining})`);
      const cost = r && r.unit_cost;
      const unit_cost = cost === undefined || cost === null || cost === '' ? money.orZero(line.unit_cost) : asMinor(cost);
      if (unit_cost === null) throw new HttpError(400, 'INVALID_COST', 'سعر الوحدة غير صحيح');
      requests.push({ line, qty, unit_cost });
    }

    const plan = await inventory.planReceipt(
      tx,
      shop.id,
      requests.map((r) => ({ ingredient_id: r.line.ingredient_id, qty: r.qty, unit_cost: r.unit_cost }))
    );
    const applied = inventory.applyReceipt(tx, shop.id, plan, {
      actor,
      purchase_order_id: id,
      note: `استلام ${fresh.number || ''}`.trim(),
    });
    const appliedById = new Map(applied.map((a) => [a.ingredient_id, a]));

    const lines = (fresh.lines || []).map((l) => {
      const req = requests.find((r) => r.line.line_id === l.line_id);
      if (!req) return l;
      const done = appliedById.get(l.ingredient_id);
      const value = money.mulQty(req.unit_cost, req.qty);
      return {
        ...l,
        qty_received: round3(Number(l.qty_received || 0) + req.qty),
        value_received: money.orZero(l.value_received) + value,
        // آخر سعر اتدفع فعلًا على السطر — بيفضل ظاهر حتى لو المتوسط اتحرك
        unit_cost: l.unit_cost,
        cost_after: done ? done.cost_after : money.orZero(l.cost_after),
      };
    });
    const allDone = lines.every((l) => round3(Number(l.qty_received)) + 1e-9 >= round3(Number(l.qty)));
    const receipt = {
      id: receiptId,
      at: now,
      by: actor ? actor.user_id || null : null,
      by_name: actor ? actor.user_name || null : null,
      lines: requests.map((r) => ({
        ingredient_id: r.line.ingredient_id,
        ingredient_name: r.line.ingredient_name,
        unit: r.line.unit,
        qty: r.qty,
        unit_cost: r.unit_cost,
        value: money.mulQty(r.unit_cost, r.qty),
      })),
    };
    const receipts = [...(fresh.receipts || []), receipt].slice(-MAX_RECEIPTS);

    tx.update(COLLECTION, id, {
      lines,
      receipts,
      status: allDone ? 'received' : 'partial',
      received_at: allDone ? now : fresh.received_at || null,
      updated_at: now,
      received_by: actor ? actor.user_id || null : null,
    });
  });
  return detail(db, shop.id, id);
}

/**
 * إلغاء: بيرجّع كل كمية اتستلمت فعلًا (لو فيه) وبيقفل الأمر.
 * أمر استُلم بالكامل مايتلغيش — ده إرجاع بضاعة، مش إلغاء طلب.
 */
async function cancel(db, shop, id, body, actor = null) {
  plans.assertModule(shop, 'purchasing');
  const row = await byId(db, shop.id, id);
  if (row.status === 'cancelled')
    throw new HttpError(409, 'PO_CANCELLED', 'أمر الشراء ملغي بالفعل');
  if (row.status === 'received')
    throw new HttpError(409, 'PO_RECEIVED', 'أمر الشراء استُلم بالكامل — الإلغاء متاح قبل الاستلام الكامل فقط');
  const reason = asStr(body && body.reason, { max: 200 }) || null;
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(COLLECTION, id);
    if (!fresh || fresh.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'أمر الشراء غير موجود');
    if (fresh.status === 'cancelled') throw new HttpError(409, 'PO_CANCELLED', 'أمر الشراء ملغي بالفعل');
    if (fresh.status === 'received')
      throw new HttpError(409, 'PO_RECEIVED', 'أمر الشراء استُلم بالكامل — الإلغاء متاح قبل الاستلام الكامل فقط');

    // اللي دخل المخزون فعلًا بيرجع بالكمية والقيمة اللي دخلت بيهم
    const receivedLines = (fresh.lines || []).filter((l) => Number(l.qty_received) > 0);
    let reversed = false;
    if (receivedLines.length) {
      const plan = await inventory.planReversal(
        tx,
        shop.id,
        receivedLines.map((l) => ({
          ingredient_id: l.ingredient_id,
          qty: Number(l.qty_received),
          value: money.orZero(l.value_received),
        }))
      );
      inventory.applyReversal(tx, shop.id, plan, {
        actor,
        purchase_order_id: id,
        note: `إلغاء ${fresh.number || ''}${reason ? ` — ${reason}` : ''}`.trim(),
      });
      reversed = true;
    }
    tx.update(COLLECTION, id, {
      status: 'cancelled',
      cancelled_at: now,
      cancel_reason: reason,
      stock_reversed: reversed,
      updated_at: now,
      cancelled_by: actor ? actor.user_id || null : null,
    });
  });
  return detail(db, shop.id, id);
}

/** حذف المسودة — أمر اتأرسل أو اتستلم بيتمسحش، بيتلغي */
async function remove(db, shop, id) {
  plans.assertModule(shop, 'purchasing');
  const row = await byId(db, shop.id, id);
  if (row.status !== 'draft')
    throw new HttpError(409, 'PO_NOT_DRAFT', 'المسودة فقط هي اللي بتتحذف — الأمر المُرسل بيتلغى');
  await db.delete(COLLECTION, id);
  return { id, deleted: true };
}

module.exports = {
  COLLECTION,
  STATUSES,
  STATUS_LABEL,
  MAX_LINES,
  shape,
  summary,
  list,
  byId,
  detail,
  create,
  update,
  send,
  receive,
  cancel,
  remove,
};
