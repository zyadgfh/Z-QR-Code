'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asMinor, asStr } = require('../lib/validate');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const idempotency = require('../lib/idempotency');
const { readGate, sameBranch } = require('../lib/floorScope');

// أنواع الدفع المعتمدة في دفتر الوردية (buckets). أي طريقة دفع في المحل بتتجمّع
// تحت نوعها، والتفاصيل (اسم الطريقة ولقطتها) بتتسجل على الحدث نفسه.
const METHODS = ['cash', 'card', 'instapay', 'wallet'];
const BUCKETS = [...METHODS, 'other'];
const paymentMethods = require('./paymentMethods');
const pointerId = (shopId, userId) => crypto.createHash('sha256').update(`${shopId}:${userId}`).digest('hex');
const asAmount = (v, allowZero = false) => {
  const n = asMinor(v);
  if (n === null || (!allowZero && n <= 0)) throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ غير صحيح');
  return n;
};
const label = (v) => {
  const text = asStr(v, { min: 2, max: 200 });
  if (!text) throw new HttpError(400, 'INVALID_DESCRIPTION', 'الوصف مطلوب (2 إلى 200 حرف)');
  return text;
};

// A fixed pointer per user ensures concurrent opens and closes serialize in Firestore.
async function readActive(tx, shopId, actor) {
  const pointer = await tx.get('finance_active_shifts', pointerId(shopId, actor.user_id));
  const shift = pointer?.shift_id ? await tx.get('finance_shifts', pointer.shift_id) : null;
  if (shift && (shift.status !== 'open' || shift.shop_id !== shopId)) throw new HttpError(409, 'SHIFT_INVALID', 'الوردية غير متاحة');
  return shift;
}
function addShiftEvent(tx, shift, event) {
  if (!shift) return;
  // وردية بلا فرع = وردية على مستوى المحل (يفتحها المالك/موظف غير مقيد بفرع) وتقبل أي فرع (FUNC-02).
  // الموظف المقيد بفرع تُفتح ورديته دائمًا على فرعه، فلا يمكنه التحصيل لفرع آخر.
  if (shift.branch_id && shift.branch_id !== (event.branch_id || null)) throw new HttpError(403, 'BRANCH_SCOPE', 'الوردية تتبع فرعًا مختلفًا');
  const totals = { cash: 0, card: 0, instapay: 0, wallet: 0, other: 0, ...(shift.totals || {}) };
  const bucket = BUCKETS.includes(event.method_kind) ? event.method_kind : BUCKETS.includes(event.method) ? event.method : 'other';
  let cashExpenses = shift.cash_expenses || 0;
  const current = money.orZero(totals[bucket]);
  if (event.type === 'payment') totals[bucket] = money.sum([current, event.amount]);
  if (event.type === 'refund') totals[bucket] = current - money.assertMinor(event.amount);
  if (event.type === 'expense' && bucket === 'cash') cashExpenses = money.sum([money.orZero(cashExpenses), event.amount]);
  tx.update('finance_shifts', shift.id, { totals, cash_expenses: cashExpenses });
}
function writeEvent(tx, shift, event) {
  addShiftEvent(tx, shift, event);
  tx.create('finance_events', crypto.randomUUID(), { ...event, shift_id: shift?.id || null });
}

async function openShift(db, shopId, actor, body) {
  const opening = asAmount(body.opening_cash, true);
  const branchId = actor.branch_id || (typeof body.branch_id === 'string' && body.branch_id ? body.branch_id : null);
  if (actor.branch_id && body.branch_id && body.branch_id !== actor.branch_id) throw new HttpError(403, 'BRANCH_SCOPE', 'الفرع غير مسموح');
  if (branchId) {
    const branch = await db.get('branches', branchId);
    if (!branch || branch.shop_id !== shopId || branch.active === false) throw new HttpError(400, 'INVALID_BRANCH', 'الفرع غير صحيح');
  }
  const id = crypto.randomUUID();
  return db.runTransaction(async (tx) => {
    const current = await readActive(tx, shopId, actor);
    if (current) throw new HttpError(409, 'SHIFT_ALREADY_OPEN', 'لديك وردية مفتوحة بالفعل');
    const row = { shop_id: shopId, user_id: actor.user_id, user_name: actor.user_name, branch_id: branchId, opening_cash: opening, status: 'open', opened_at: Date.now(), totals: { cash: 0, card: 0, instapay: 0, wallet: 0 }, cash_expenses: 0 };
    tx.create('finance_shifts', id, row);
    tx.set('finance_active_shifts', pointerId(shopId, actor.user_id), { shop_id: shopId, user_id: actor.user_id, shift_id: id });
    return moneyView.of('finance_shifts', { id, ...row });
  });
}
async function activeShift(db, shopId, actor) {
  const pointer = await db.get('finance_active_shifts', pointerId(shopId, actor.user_id));
  const shift = pointer?.shift_id ? await db.get('finance_shifts', pointer.shift_id) : null;
  return shift?.shop_id === shopId && shift.status === 'open' ? shift : null;
}
/**
 * إغلاق الوردية: الفعلي اللي الكاشير عده، والمتوقع اللي الحساب طلعه، والفرق بينهم.
 * الفرق مش خطأ بيتخفي: بيتخزن زي ما هو، وبيتسجل معاه مين قفل ومين عده،
 * والملاحظة (سبب الفرق) لو كتبها. تفصيل المتوقع بيتحفظ مع الإغلاق نفسه
 * عشان مراجعة الوردية بعدين ماتعتمدش على قراءة أرقام ممكن تتغيّر.
 */
async function closeShift(db, shopId, actor, body) {
  const counted = asAmount(body.counted_cash, true);
  const rawNote = asStr(body.note, { max: 200 });
  const note = rawNote && rawNote.length >= 2 ? rawNote : null;
  return db.runTransaction(async (tx) => {
    const shift = await readActive(tx, shopId, actor);
    if (!shift) throw new HttpError(409, 'NO_OPEN_SHIFT', 'لا توجد وردية مفتوحة');
    const cashPayments = money.orZero(shift.totals?.cash);
    const cashExpenses = money.orZero(shift.cash_expenses);
    const opening = money.orZero(shift.opening_cash);
    const expected = money.sum([opening, cashPayments, -cashExpenses]);
    const patch = {
      status: 'closed',
      closed_at: Date.now(),
      closed_by: actor.user_id,
      closed_by_name: actor.user_name || null,
      counted_cash: counted,
      expected_cash: expected,
      difference: counted - expected,
      close_note: note,
      expected_breakdown: { opening_cash: opening, cash_payments: cashPayments, cash_expenses: cashExpenses },
    };
    tx.update('finance_shifts', shift.id, patch);
    tx.set('finance_active_shifts', pointerId(shopId, actor.user_id), { shop_id: shopId, user_id: actor.user_id, shift_id: null });
    return moneyView.of('finance_shifts', { ...shift, ...patch });
  });
}

/** سجل الورديات المقفولة والمفتوحة، الأحدث الأول، بترقيم بالمؤشر (opened_at) */
async function shiftHistory(db, shopId, { branchId = null, limit = 20, before = null } = {}) {
  const n = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
  const filters = [{ field: 'shop_id', value: shopId }];
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  if (typeof before === 'number' && Number.isFinite(before)) filters.push({ field: 'opened_at', op: '<', value: before });
  const rows = await db.queryOrdered('finance_shifts', filters, { orderBy: 'opened_at', direction: 'desc' });
  return moneyView.list('finance_shifts', rows.slice(0, n));
}

/**
 * وردية واحدة بتفاصيلها: حركاتها المالية، حضور الموظفين اللي اتسجل فيها،
 * والمتوقع دلوقتي (حي للوردية المفتوحة، ومحفوظ للوردية المقفولة).
 */
async function shiftDetail(db, shopId, shiftId, { branchId = null } = {}) {
  const shift = await db.get('finance_shifts', shiftId);
  if (!shift || shift.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الوردية غير موجودة');
  if (branchId && shift.branch_id !== branchId) throw new HttpError(404, 'NOT_FOUND', 'الوردية غير موجودة');
  const [events, attendance] = await Promise.all([
    db.query('finance_events', [{ field: 'shop_id', value: shopId }, { field: 'shift_id', value: shiftId }]),
    require('./attendance').forShift(db, shopId, shiftId),
  ]);
  events.sort((a, b) => a.created_at - b.created_at);
  const expected = shift.status === 'open'
    ? money.sum([money.orZero(shift.opening_cash), money.orZero(shift.totals?.cash), -money.orZero(shift.cash_expenses)])
    : money.orZero(shift.expected_cash);
  return {
    shift: moneyView.of('finance_shifts', shift),
    expected_cash: moneyView.amount(expected),
    difference_preview: moneyView.amount(expected - money.orZero(shift.counted_cash)),
    events: moneyView.list('finance_events', events.slice(-200)),
    attendance,
  };
}
async function expense(db, shopId, actor, body, pettyOnly = false) {
  const amount = asAmount(body.amount);
  const description = label(body.description);
  // طريقة المصروف لازم تكون من طرق المحل المفعّلة — الخادم هو اللي بيتحقق، مش الواجهة
  const shopDoc = await db.get('shops', shopId);
  const hit = paymentMethods.shopFind(shopDoc, body.method || 'cash');
  const legacyKind = METHODS.includes(String(body.method || '')) ? String(body.method) : null;
  if (!hit && !legacyKind) throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'طريقة الدفع غير صحيحة');
  const method = hit ? hit.id : legacyKind;
  const methodKind = hit ? hit.kind : legacyKind;
  if (pettyOnly && methodKind !== 'cash') throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'المصروف النثري كاش فقط');
  const requestedBranch = typeof body.branch_id === 'string' && body.branch_id ? body.branch_id : null;
  if (actor.branch_id && requestedBranch && requestedBranch !== actor.branch_id) throw new HttpError(403, 'BRANCH_SCOPE', 'الفرع غير مسموح');
  if (requestedBranch) {
    const branch = await db.get('branches', requestedBranch);
    if (!branch || branch.shop_id !== shopId) throw new HttpError(400, 'INVALID_BRANCH', 'الفرع غير صحيح');
  }
  const id = crypto.randomUUID();
  return db.runTransaction(async (tx) => {
    const shift = await readActive(tx, shopId, actor);
    if (pettyOnly && !shift) throw new HttpError(409, 'NO_OPEN_SHIFT', 'المصروف النثري يحتاج وردية مفتوحة');
    const branchId = actor.branch_id || requestedBranch || shift?.branch_id || null;
    const event = { shop_id: shopId, branch_id: branchId, user_id: actor.user_id, user_name: actor.user_name, type: 'expense', amount, method, method_kind: methodKind, method_snapshot: paymentMethods.snapshotOf(hit), description, created_at: Date.now() };
    addShiftEvent(tx, shift, event);
    tx.create('finance_events', id, { ...event, shift_id: shift?.id || null });
    return moneyView.of('finance_events', { id, ...event, shift_id: shift?.id || null });
  });
}
async function payOrder(db, shopId, actor, orderId, method, idempotencyKey = null) {
  const shopDoc = await db.get('shops', shopId);
  const hit = paymentMethods.shopFind(shopDoc, method);
  const legacyKind = METHODS.includes(String(method || '')) ? String(method) : null;
  if (!hit && !legacyKind) throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'طريقة الدفع غير صحيحة');
  const methodId = hit ? hit.id : legacyKind;
  const methodKind = hit ? hit.kind : legacyKind;
  const methodSnapshot = hit ? paymentMethods.snapshotOf(hit) : null;
  // إعادة المحاولة بنفس المفتاح = نفس الرد الأصلي، بلا خصم تاني (D5)
  const scope = `payment:${orderId}`;
  const key = idempotency.normalizeKey(idempotencyKey);
  if (key) {
    const prior = await idempotency.replay(db, scope, shopId, key);
    if (prior) return prior;
  }
  const runPayment = () => db.runTransaction(async (tx) => {
    const order = await tx.get('orders', orderId);
    const shift = await readActive(tx, shopId, actor);
    if (!order || order.shop_id !== shopId || (actor.branch_id && order.branch_id !== actor.branch_id)) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
    if (order.payment_status === 'paid' || order.payment_status === 'refunded') throw new HttpError(409, 'ALREADY_PAID', 'تمت معالجة الدفع مسبقًا');
    if (order.table_number && (await readGate(tx, shopId, order.branch_id)).doc?.has_groups) {
      const open = await tx.query('customer_sessions', [
        { field: 'shop_id', value: shopId }, { field: 'status', value: 'open' },
      ]);
      if (open.some((s) => s.floor_member_ids && sameBranch(s, order.branch_id) && s.order_ids?.includes(orderId)))
        throw new HttpError(409, 'FLOOR_SHARED_BILL', 'الطلب على حساب مشترك. حصّله من خريطة الصالة');
    }
    const now = Date.now();
    const event = { shop_id: shopId, branch_id: order.branch_id || null, user_id: actor.user_id, user_name: actor.user_name, type: 'payment', order_id: orderId, amount: order.total, tax: order.tax_total || 0, tip: order.tip || 0, method: methodId, method_kind: methodKind, method_snapshot: methodSnapshot, created_at: now };
    addShiftEvent(tx, shift, event);
    tx.create('finance_events', crypto.randomUUID(), { ...event, shift_id: shift?.id || null });
    tx.update('orders', orderId, { shop_id: shopId, payment_status: 'paid', payment_method: methodId, payment_kind: methodKind, payment_snapshot: methodSnapshot, paid_at: now, paid_by: actor.user_id, payment_shift_id: shift?.id || null });
    const result = { ok: true, payment_status: 'paid', shift_id: shift?.id || null };
    // المفتاح بيتكتب مع الدفعة في نفس المعاملة: محاولتان متزامنتان ما يخصموش مرتين
    idempotency.record(tx, scope, shopId, key, result, now);
    return result;
  });
  try {
    return await runPayment();
  } catch (err) {
    if (key && idempotency.isAlreadyExists(err)) {
      const prior = await idempotency.replay(db, scope, shopId, key);
      if (prior) return prior;
      throw new HttpError(409, 'PAYMENT_IN_FLIGHT', 'الدفعة قيد التنفيذ بالفعل — أعد المحاولة بعد لحظات');
    }
    throw err;
  }
}
async function refundOrder(db, shopId, actor, orderId, body, env = process.env) {
  const description = label(body.description);
  const reversal = require('./orderReversal');
  const pre = await db.get('orders', orderId);
  const prepared = pre && pre.shop_id === shopId ? await reversal.prepare(db, pre) : { discountId: null };
  return db.runTransaction(async (tx) => {
    const order = await tx.get('orders', orderId);
    const shift = await readActive(tx, shopId, actor);
    // عكس النقاط وعدّاد الخصم في نفس المعاملة (FUNC-03) — القراءات قبل أي كتابة
    const benefits = order && order.shop_id === shopId ? await reversal.readTx(tx, order, prepared, env) : null;
    if (!order || order.shop_id !== shopId || (actor.branch_id && order.branch_id !== actor.branch_id)) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
    if (order.payment_status === 'paid' && order.split_bill_id)
      throw new HttpError(409, 'SPLIT_REFUND_REQUIRED', 'استرد الدفعة من فاتورة الجلسة، مش من الطلب لوحده');
    const refundKind = order.payment_kind || (METHODS.includes(order.payment_method) ? order.payment_method : null);
    if (order.payment_status !== 'paid' || !refundKind) throw new HttpError(409, 'NOT_PAID', 'الطلب غير مدفوع أو مسترد بالفعل');
    if (!order.paid_by) throw new HttpError(409, 'LEGACY_PAYMENT', 'لا يمكن استرداد دفعة سابقة لإنشاء السجل المالي من هنا');
    const now = Date.now();
    const event = { shop_id: shopId, branch_id: order.branch_id || null, user_id: actor.user_id, user_name: actor.user_name, type: 'refund', order_id: orderId, amount: order.total, tax: order.tax_total || 0, tip: order.tip || 0, method: order.payment_method, method_kind: refundKind, method_snapshot: order.payment_snapshot || null, description, created_at: now };
    addShiftEvent(tx, shift, event);
    tx.create('finance_events', crypto.randomUUID(), { ...event, shift_id: shift?.id || null });
    tx.update('orders', orderId, { shop_id: shopId, payment_status: 'refunded', refunded_at: now, refunded_by: actor.user_id, refund_reason: description, ...reversal.writeTx(tx, order, benefits, now) });
    return { ok: true, amount: moneyView.amount(order.total), method: order.payment_method };
  });
}
async function report(db, shopId, branchId, days) {
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const n = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const since = Date.now() - n * 86400000;
  const filters = [{ field: 'shop_id', value: shopId }];
  const [allEvents, allShifts] = await Promise.all([db.queryOrdered('finance_events', [...filters, { field: 'created_at', op: '>=', value: since }], { orderBy: 'created_at', direction: 'desc' }), db.query('finance_shifts', filters)]);
  const events = allEvents.filter(e => e.created_at >= since && (!branchId || e.branch_id === branchId)).sort((a, b) => b.created_at - a.created_at);
  const shifts = allShifts.filter(s => (!branchId || s.branch_id === branchId) && (s.opened_at >= since || s.status === 'open')).sort((a, b) => b.opened_at - a.opened_at);
  const totals = { payments: 0, refunds: 0, expenses: 0, tax: 0, tips: 0, cash: 0, card: 0, instapay: 0, wallet: 0, other: 0, unassigned_payments: 0 };
  for (const e of events) {
    if (e.type === 'expense') totals.expenses += e.amount;
    if (e.type === 'payment' || e.type === 'refund') {
      const sign = e.type === 'payment' ? 1 : -1;
      totals[e.type === 'payment' ? 'payments' : 'refunds'] += e.amount;
      const bucket = BUCKETS.includes(e.method_kind) ? e.method_kind : BUCKETS.includes(e.method) ? e.method : 'other';
      totals[bucket] += sign * e.amount;
      totals.tax += sign * (e.tax || 0);
      totals.tips += sign * (e.tip || 0);
      if (e.type === 'payment' && !e.shift_id) totals.unassigned_payments += e.amount;
    }
  }
  totals.net_sales = totals.payments - totals.refunds - totals.tax - totals.tips;
  totals.operating_result = totals.net_sales - totals.expenses;
  // العرض على الحدود: القروش جوه، الجنيه في الرد
  const wireTotals = {};
  for (const [key, value] of Object.entries(totals)) wireTotals[key] = moneyView.amount(value);
  return {
    days: n,
    since,
    currency: shop.currency || 'EGP',
    branch_id: branchId || null,
    totals: wireTotals,
    events: moneyView.list('finance_events', events.slice(0, 200)),
    shifts: moneyView.list('finance_shifts', shifts.slice(0, 100)),
  };
}
module.exports = { METHODS, BUCKETS, readActive, writeEvent, openShift, activeShift, closeShift, shiftHistory, shiftDetail, expense, payOrder, refundOrder, report };
