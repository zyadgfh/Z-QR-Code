'use strict';

/**
 * تقسيم الفاتورة والدفع الجزئي (طلب المالك 2026-12-17).
 *
 * الفكرة: فاتورة الجلسة (الترابيزة) بتتقسّم بطريقتين:
 *   - items:   الكاشير بيوزّع أسطر الفاتورة على أجزاء، كل سطر في جزء واحد.
 *   - persons: N أجزاء متساوية على مجموع الفاتورة.
 *
 * قواعد المال (زي `server/lib/money.js`): كل مبلغ عدد صحيح بالقروش، ومجموع
 * الأجزاء لازم يساوي الفاتورة بالقرش بالظبط — مفيش قرش ضايع ولا قرش مخترع:
 *   - التقسيم المتساوي: الأساس = floor(الإجمالي ÷ N)، والباقي (أقل من N قرش)
 *     بيتوزع قرشًا لكل جزء بالترتيب من الجزء الأول. حتمي دايمًا.
 *   - التقسيم بالصنف: كل سطر بياخد قيمته، وفروق الطلب (خصم/ضريبة/توصيل/
 *     إكرامية) بتتوزع على أسطره الحية بنسبة قيمتها، والباقي بيتوزع قرشًا قرشًا
 *     بالترتيب. مجموع الأسطر = إجمالي الطلب بالظبط.
 *
 * الدفعات هي المصدر الوحيد للحقيقة: كل دفعة بتتسجل بمبلغها وطريقتها ومين
 * خدها وامتى، وتوزيعها على الأجزاء بيتحسب (waterfall) ومش بيتخزن كحقيقة
 * منفصلة — فلو الفاتورة اتغيرت بعد التقسيم (سطر اتلغى مثلًا) الحساب بيعيد
 * توزيع المدفوع على الأجزاء الجديدة ومايفضلش رقم قديم غلط.
 *
 * الأخطاء المهمة (أكواد ثابتة للواجهة والاختبارات):
 *   SPLIT_EXISTS, NO_SPLIT, SPLIT_STALE, SPLIT_UNPAID, SPLIT_OVERPAID,
 *   SPLIT_SETTLED, SPLIT_HAS_PAYMENTS, SPLIT_ORDER_PAID, SPLIT_SHARE_OVERPAID,
 *   SPLIT_LINES_MISMATCH, SPLIT_LINE_DUPLICATED, SPLIT_LINE_UNKNOWN.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const plans = require('../lib/plans');
const { asStr, asInt, asMinor } = require('../lib/validate');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const idempotency = require('../lib/idempotency');
const finance = require('./finance');
const paymentMethods = require('./paymentMethods');

const COLLECTION = 'session_splits';
const SESSIONS = 'customer_sessions';
const MODES = ['items', 'persons'];
const MAX_SHARES = 50;

const ROLES_SPLIT = ['platform_admin', 'owner', 'cashier'];
const ROLES_PAY = ['platform_admin', 'owner', 'cashier', 'staff'];
const ROLES_REFUND = ['platform_admin', 'owner', 'cashier'];

/** لقطة طريقة الدفع للطلب اللي بيتقفل بالتقسيم — مش طريقة دفع حقيقية في المحل */
const SPLIT_METHOD = { id: 'split', kind: 'split', label_ar: 'تقسيم الفاتورة', label_en: 'Split bill' };

function actorName(actor = {}) {
  return (
    (actor && actor.display_name) ||
    (actor && actor.user_name) ||
    (actor && actor.user && (actor.user.email || actor.user.id)) ||
    null
  );
}

function requireRole(actor, roles, message) {
  const role = actor && actor.role;
  if (!roles.includes(role)) throw new HttpError(403, 'ROLE_REQUIRED', message);
}

// ---------- حساب الفاتورة من الطلبات ----------

const isLiveOrder = (order) => Boolean(order) && order.status !== 'cancelled';
const isLiveLine = (line) => Boolean(line) && (line.status || 'pending') !== 'voided';

/**
 * توزيع مبلغ صحيح على أوزان بعدد صحيح، والمجموع بيطلع مطابق للمبلغ بالظبط.
 * الباقي (أقل من عدد الأوزان الموجبة) بيتوزع وحدة وحدة على الترتيب — حتمي.
 */
function distribute(amountMinor, weights) {
  const amount = money.assertMinor(amountMinor, 'split amount');
  const n = weights.length;
  const out = new Array(n).fill(0);
  if (!n) return out;
  const w = weights.map((x) => Math.max(0, money.orZero(x)));
  const totalWeight = w.reduce((a, b) => a + b, 0);
  if (!totalWeight) {
    // مفيش وزن: المبلغ كله على أول سطر بدل ما يضيع
    out[0] = amount;
    return out;
  }
  let used = 0;
  for (let i = 0; i < n; i += 1) {
    const part = Math.trunc((amount * w[i]) / totalWeight);
    out[i] = part;
    used += part;
  }
  let left = amount - used;
  const step = left >= 0 ? 1 : -1;
  let i = 0;
  let guard = 0;
  while (left !== 0 && guard < n * 2) {
    const idx = i % n;
    if (w[idx] > 0) {
      out[idx] += step;
      left -= step;
    }
    i += 1;
    guard += 1;
  }
  return out;
}

/** تقسيم متساوٍ: الأساس + قرش للجزء الأول لكل قرش باقٍ — المجموع مضبوط */
function equalShares(totalMinor, people) {
  const total = money.assertMinor(totalMinor, 'bill total');
  const n = Math.max(1, Math.min(MAX_SHARES, Math.trunc(Number(people) || 1)));
  const base = money.divFloor(total, n);
  const remainder = money.sum([total, -money.mul(base, n)]);
  return Array.from({ length: n }, (_, index) => base + (index < remainder ? 1 : 0));
}

/**
 * حساب فاتورة طلب واحد: أسطره الحية + فروق الطلب موزعة عليها.
 * السطر الملغي خارج الحساب تمامًا (لا قيمته ولا نصيبه من الفروق).
 */
function orderBill(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const live = [];
  items.forEach((line, index) => {
    if (isLiveLine(line)) live.push({ line, index });
  });
  if (!live.length) return { total: 0, lines: [] };
  const lineSum = money.sum(live.map((x) => money.orZero(x.line.line_total)));
  // فروق الطلب: خصم الكود ونقاط الولاء بالسالب، والتوصيل والضريبة والإكرامية بالموجب.
  // لما مفيش أسطر ملغية المجموع ده بيساوي `order.total` بالظبط.
  const adjustments = money.sum([
    -money.orZero(order.discount_amount),
    -money.orZero(order.loyalty_discount),
    money.orZero(order.delivery_fee),
    money.orZero(order.tax_total),
    money.orZero(order.tip),
  ]);
  const total = Math.max(0, money.sum([lineSum, adjustments]));
  const parts = distribute(money.sum([total, -lineSum]), live.map((x) => money.orZero(x.line.line_total)));
  const lines = live.map((x, i) => ({
    order_id: order.id,
    line_index: x.index,
    name: x.line.name || '',
    qty: Number(x.line.qty) || 1,
    amount: money.sum([money.orZero(x.line.line_total), parts[i]]),
  }));
  return { total, lines };
}

/** فاتورة مجموعة طلبات (الجلسة كلها) — نفس الحساب، مجموع الأسطر = مجموع الطلبات */
function billFrom(orders) {
  const lines = [];
  let total = 0;
  for (const order of orders || []) {
    const part = orderBill(order);
    total = money.sum([total, part.total]);
    lines.push(...part.lines);
  }
  return { orders: (orders || []).slice(), lines, total };
}

async function readOrders(dbOrTx, shopId, orderIds) {
  const out = [];
  for (const id of orderIds || []) {
    const order = await dbOrTx.get('orders', id);
    if (order && order.shop_id === shopId && isLiveOrder(order)) out.push(order);
  }
  return out;
}

async function billOf(db, shopId, session) {
  const orders = await readOrders(db, shopId, session.order_ids);
  return billFrom(orders);
}

/** بصمة الفاتورة: أي تغيير في الأسطر أو الإجمالي بيغيّرها (للتدقيق) */
function fingerprint(bill) {
  const rows = bill.lines
    .map((l) => `${l.order_id}:${l.line_index}:${l.amount}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(`${bill.total}|${rows}`).digest('hex').slice(0, 32);
}

// ---------- توزيع الدفعات على الأجزاء ----------

/**
 * توزيع دفعات على أجزاء (waterfall):
 *   - الدفعة اللي ليها `share_index` بتتحسب على الجزء ده الأول لو فيه سعة.
 *   - الباقي بيكمل على الأجزاء بالترتيب من أول جزء فيه سعة.
 *   - الزيادة عن الفاتورة كلها بتتجمع في `overflow` (دفع زيادة).
 * الدالة نقية: نفس المدفوعات ونفس الأجزاء = نفس التوزيع دايمًا.
 */
function allocate(amounts, nets) {
  const paid = amounts.map(() => 0);
  const covers = nets.map(() => []);
  let overflow = 0;
  let cursor = 0;
  const put = (index, amount, out) => {
    paid[index] = money.sum([paid[index], amount]);
    out.push({ share_index: index, amount });
  };
  nets.forEach((entry, pi) => {
    let left = Math.max(0, money.orZero(entry && entry.net));
    const out = covers[pi];
    const want = entry && Number.isInteger(entry.share_index) ? entry.share_index : null;
    if (want !== null && amounts[want] !== undefined && left > 0) {
      const capacity = amounts[want] - paid[want];
      if (capacity > 0) {
        const take = Math.min(capacity, left);
        put(want, take, out);
        left -= take;
      }
    }
    let attempts = 0;
    while (left > 0) {
      if (cursor >= amounts.length) cursor = 0;
      const capacity = amounts[cursor] - paid[cursor];
      if (capacity <= 0) {
        cursor += 1;
        attempts += 1;
        if (attempts > amounts.length) break;
        continue;
      }
      attempts = 0;
      const take = Math.min(capacity, left);
      put(cursor, take, out);
      left -= take;
      if (paid[cursor] >= amounts[cursor]) cursor += 1;
    }
    if (left > 0) overflow = money.sum([overflow, left]);
  });
  return { paid, covers, overflow };
}

/** أجزاء التقسيم الحالية مقابل الفاتورة الحالية — بيتحسب كل مرة من جديد */
function sharesOf(split, bill) {
  if (split.mode === 'persons') {
    const amounts = equalShares(bill.total, split.people);
    return {
      shares: amounts.map((amount, index) => ({ index, label: String(index + 1), amount, lines: [] })),
      missing: [],
      duplicated: false,
    };
  }
  const byKey = new Map(bill.lines.map((l) => [`${l.order_id}:${l.line_index}`, l]));
  const covered = new Set();
  let duplicated = false;
  const shares = (split.shares || []).map((share, index) => {
    let amount = 0;
    const lines = [];
    for (const ref of share.lines || []) {
      const key = `${ref.order_id}:${ref.line_index}`;
      const line = byKey.get(key);
      // سطر اتلغى أو طلب اتلغى: مش في الفاتورة الحية، فقيمته صفر
      if (!line) continue;
      if (covered.has(key)) duplicated = true;
      covered.add(key);
      amount = money.sum([amount, line.amount]);
      lines.push(line);
    }
    return { index, label: share.label || String(index + 1), amount, lines };
  });
  const missing = bill.lines.filter((l) => !covered.has(`${l.order_id}:${l.line_index}`));
  return { shares, missing, duplicated };
}

/**
 * الحالة المحسوبة للتقسيم: الأجزاء بمبالغها ومدفوعها، الدفعات بتوزيعها،
 * والمتبقي والزيادة وأسباب «التقسيم بايت» (لو الفاتورة اتغيرت).
 */
function computeSplit(split, bill) {
  const info = sharesOf(split, bill);
  const shares = info.shares;
  const payments = (split.payments || []).map((p) => ({
    id: p.id,
    share_index: Number.isInteger(p.share_index) ? p.share_index : null,
    amount: money.orZero(p.amount),
    refunded: money.orZero(p.refunded),
    net: money.sum([money.orZero(p.amount), -money.orZero(p.refunded)]),
    method: p.method || null,
    method_kind: p.method_kind || 'other',
    method_snapshot: p.method_snapshot || null,
    by_user_id: p.by_user_id || null,
    by_name: p.by_name || null,
    at: p.at || null,
    note: p.note || '',
    refunds: (p.refunds || []).map((r) => ({
      amount: money.orZero(r.amount),
      by_name: r.by_name || null,
      at: r.at || null,
      reason: r.reason || '',
    })),
  }));
  const nets = payments.map((p) => ({ net: p.net, share_index: p.share_index }));
  const alloc = allocate(shares.map((s) => s.amount), nets);
  const total = money.sum(shares.map((s) => s.amount));
  const paidTotal = money.sum(alloc.paid);
  const outstanding = Math.max(0, money.sum([total, -paidTotal]));
  const overpaid = alloc.overflow;
  const reasons = [];
  if (info.duplicated) reasons.push('duplicate_lines');
  if (info.missing.length) reasons.push('uncovered_lines');
  return {
    shares: shares.map((s, i) => ({
      ...s,
      paid: alloc.paid[i],
      outstanding: Math.max(0, s.amount - alloc.paid[i]),
    })),
    payments: payments.map((p, i) => ({ ...p, covers: alloc.covers[i] })),
    total,
    paidTotal,
    outstanding,
    overpaid,
    missing: info.missing,
    stale: reasons.length > 0,
    stale_reason: reasons[0] || null,
  };
}

/** الشكل اللي بيتبعت للواجهة (جنيه على الحدود، قروش جوه) */
function presentSplit(split, computed) {
  const settled = split.status === 'settled' || (computed.outstanding === 0 && computed.overpaid === 0 && !computed.stale);
  return {
    id: split.id,
    session_id: split.session_id,
    mode: split.mode,
    status: split.status,
    people: split.people || null,
    table_number: split.table_number || null,
    created_at: split.created_at || null,
    created_by: split.created_by || null,
    updated_at: split.updated_at || null,
    settled_at: split.settled_at || null,
    total: moneyView.amount(computed.total),
    bill_total: moneyView.amount(split.bill_total || computed.total),
    paid: moneyView.amount(computed.paidTotal),
    outstanding: moneyView.amount(computed.outstanding),
    overpaid: moneyView.amount(computed.overpaid),
    settled,
    stale: computed.stale,
    stale_reason: computed.stale_reason,
    shares: computed.shares.map((s) => ({
      index: s.index,
      label: s.label,
      amount: moneyView.amount(s.amount),
      paid: moneyView.amount(s.paid),
      outstanding: moneyView.amount(s.outstanding),
      lines: s.lines.map((l) => ({
        order_id: l.order_id,
        line_index: l.line_index,
        name: l.name,
        qty: l.qty,
        amount: moneyView.amount(l.amount),
      })),
    })),
    payments: computed.payments.map((p) => ({
      id: p.id,
      share_index: p.share_index,
      amount: moneyView.amount(p.amount),
      refunded: moneyView.amount(p.refunded),
      net: moneyView.amount(p.net),
      method: p.method,
      method_kind: p.method_kind,
      method_label_ar: (p.method_snapshot && p.method_snapshot.label_ar) || p.method || '',
      method_label_en: (p.method_snapshot && p.method_snapshot.label_en) || p.method || '',
      by_name: p.by_name,
      at: p.at,
      note: p.note,
      covers: p.covers.map((c) => ({ share_index: c.share_index, amount: moneyView.amount(c.amount) })),
      refunds: p.refunds.map((r) => ({ amount: moneyView.amount(r.amount), by_name: r.by_name, at: r.at, reason: r.reason })),
    })),
  };
}

/** ملخص للتقسيم لصف في قائمة الجلسات (قراءة وثيقة واحدة) */
function summaryOf(split) {
  if (!split || split.status === 'cancelled') return null;
  const total = money.orZero(split.bill_total);
  const paid = money.sum((split.payments || []).map((p) => money.sum([money.orZero(p.amount), -money.orZero(p.refunded)])));
  return {
    id: split.id,
    mode: split.mode,
    status: split.status,
    total: moneyView.amount(total),
    paid: moneyView.amount(paid),
    outstanding: moneyView.amount(Math.max(0, money.sum([total, -paid]))),
  };
}

// ---------- العمليات ----------

// The floor map shares the same bill and payment math as the split screen.
async function floorSummary(db, shopId, session) {
  const bill = await billOf(db, shopId, session);
  const split = session.active_split_id ? await db.get(COLLECTION, session.active_split_id) : null;
  const computed = split && split.shop_id === shopId && split.status !== 'cancelled' ? computeSplit(split, bill) : null;
  const unpaid = bill.total > 0 && bill.orders.some((o) => o.payment_status !== 'paid' && o.payment_status !== 'refunded');
  return {
    total: bill.total,
    unpaid,
    orderCount: bill.orders.length,
    openOrderCount: bill.orders.filter((o) => o.status !== 'done').length,
    revision: `${fingerprint(bill)}:${computed ? split.revision || 0 : 0}`,
    split: computed ? {
      mode: split.mode, status: split.status,
      total: moneyView.amount(computed.total), paid: moneyView.amount(computed.paidTotal),
      outstanding: moneyView.amount(computed.outstanding),
    } : null,
    waiting: computed ? computed.outstanding > 0 || computed.overpaid > 0 || computed.stale
      : bill.total > 0 && unpaid && bill.orders.every((o) => o.status === 'done'),
  };
}

function assertBillSession(session, shopId, actor = {}) {
  if (!session || session.shop_id !== shopId || (actor.branch_id && actor.branch_id !== session.branch_id))
    throw new HttpError(404, 'SESSION_NOT_FOUND', 'الجلسة غير موجودة');
  if (session.floor_root_id && session.floor_root_id !== session.id)
    throw new HttpError(409, 'FLOOR_BILL_MOVED', 'الفاتورة اتجمعت مع ترابيزات تانية. افتحها من خريطة الصالة');
  return session;
}

async function mustSession(db, shopId, sessionId, actor) {
  return assertBillSession(await db.get(SESSIONS, sessionId), shopId, actor);
}

/** شاشة الكاشير: الفاتورة الحية + التقسيم الحالي (لو موجود) */
async function view(db, shopId, sessionId, actor) {
  const session = await mustSession(db, shopId, sessionId, actor);
  const bill = await billOf(db, shopId, session);
  const split = session.active_split_id ? await db.get(COLLECTION, session.active_split_id) : null;
  const live = split && split.status !== 'cancelled' ? split : null;
  return {
    session: {
      id: session.id,
      code: session.code || null,
      table_number: session.table_number || null,
      status: session.status,
      guest_name: session.guest_name || null,
    },
    bill: {
      total: moneyView.amount(bill.total),
      orders: bill.orders.length,
      lines: bill.lines.map((l) => ({
        order_id: l.order_id,
        line_index: l.line_index,
        name: l.name,
        qty: l.qty,
        amount: moneyView.amount(l.amount),
      })),
    },
    split: live ? presentSplit(live, computeSplit(live, bill)) : null,
  };
}

/** ملخص التقسيم لجلسة واحدة — بلا قراءة طلبات، للقوائم */
async function summary(db, shopId, session) {
  if (!session || !session.active_split_id) return null;
  const split = await db.get(COLLECTION, session.active_split_id);
  if (!split || split.shop_id !== shopId) return null;
  return summaryOf(split);
}

function parseShares(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_SHARES)
    throw new HttpError(400, 'INVALID_SPLIT_SHARES', `التقسيم يحتاج من 1 لـ ${MAX_SHARES} جزء`);
  return raw.map((share) => {
    const lines = Array.isArray(share && share.lines) ? share.lines : [];
    if (!lines.length) throw new HttpError(400, 'INVALID_SPLIT_SHARES', 'كل جزء لازم يكون فيه صنف واحد على الأقل');
    const refs = lines.map((ref) => {
      const orderId = asStr(ref && ref.order_id, { min: 1, max: 60 });
      const lineIndex = asInt(ref && ref.line_index, { min: 0, max: 500 });
      if (!orderId || lineIndex === null) throw new HttpError(400, 'INVALID_SPLIT_LINES', 'مرجع الصنف في التقسيم غير صحيح');
      return { order_id: orderId, line_index: lineIndex };
    });
    return { label: asStr(share && share.label, { max: 40 }) || null, lines: refs };
  });
}

/** يتحقق إن الأجزاء بتغطي كل أسطر الفاتورة مرة واحدة بالظبط */
function requireCoverage(shares, bill) {
  const live = new Set(bill.lines.map((l) => `${l.order_id}:${l.line_index}`));
  const seen = new Set();
  for (const share of shares) {
    for (const ref of share.lines) {
      const key = `${ref.order_id}:${ref.line_index}`;
      if (!live.has(key))
        throw new HttpError(400, 'SPLIT_LINE_UNKNOWN', 'فيه صنف في التقسيم مش موجود في الفاتورة الحية (أو اتلغى)');
      if (seen.has(key))
        throw new HttpError(400, 'SPLIT_LINE_DUPLICATED', 'الصنف نفسه متكرر في أكتر من جزء');
      seen.add(key);
    }
  }
  if (seen.size !== live.size)
    throw new HttpError(400, 'SPLIT_LINES_MISMATCH', 'التقسيم لازم يغطي كل أصناف الفاتورة — مفيش سطر من غير جزء');
}

/**
 * إنشاء تقسيم على جلسة. تقسيم واحد شغال لكل جلسة: المحاولة التانية بترجع
 * SPLIT_EXISTS، والمعرّف مشتق من رقم الجلسة وتسلسل التقسيمات فمحاولتان
 * متزامنتان ما ينجحوش مع بعض.
 */
async function createSplit(db, shopId, sessionId, body = {}, actor = {}) {
  requireRole(actor, ROLES_SPLIT, 'تقسيم الفاتورة يحتاج دور الكاشير');
  await plans.assertShopModule(db, shopId, 'split_bill');
  const mode = String(body.mode || '');
  if (!MODES.includes(mode)) throw new HttpError(400, 'INVALID_SPLIT_MODE', 'طريقة التقسيم لازم تكون items أو persons');

  let people = 0;
  let sharesInput = null;
  if (mode === 'persons') {
    people = asInt(body.people, { min: 1, max: MAX_SHARES });
    if (!people) throw new HttpError(400, 'INVALID_SPLIT_PEOPLE', `عدد الأفراد لازم يكون من 1 لـ ${MAX_SHARES}`);
  } else {
    sharesInput = parseShares(body.shares);
  }

  const session = await mustSession(db, shopId, sessionId, actor);
  if (session.status !== 'open') throw new HttpError(409, 'SESSION_CLOSED', 'الجلسة مقفولة — مفيش تقسيم بعد الإقفال');
  const bill = await billOf(db, shopId, session);
  if (!bill.lines.length || bill.total <= 0) throw new HttpError(400, 'EMPTY_BILL', 'مفيش حساب على الجلسة دي');
  if (mode === 'items') requireCoverage(sharesInput, bill);
  // طلب مدفوع على الجلسة معناه إن الفلوس دخلت مرة: التقسيم بعدها هيدفع مرتين
  if (bill.orders.some((o) => o.payment_status === 'paid'))
    throw new HttpError(409, 'SPLIT_ORDER_PAID', 'فيه طلب مدفوع على الجلسة — استرده الأول قبل التقسيم');

  const now = Date.now();
  const created = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(SESSIONS, sessionId);
    assertBillSession(fresh, shopId, actor);
    if (fresh.status !== 'open') throw new HttpError(409, 'SESSION_CLOSED', 'الجلسة مقفولة — مفيش تقسيم بعد الإقفال');
    const active = fresh.active_split_id ? await tx.get(COLLECTION, fresh.active_split_id) : null;
    if (active && active.status === 'open')
      throw new HttpError(409, 'SPLIT_EXISTS', 'الفاتورة متقسمة بالفعل — ألغي التقسيم الحالي الأول');

    const orders = await readOrders(tx, shopId, fresh.order_ids);
    const liveBill = billFrom(orders);
    if (liveBill.orders.some((o) => o.payment_status === 'paid'))
      throw new HttpError(409, 'SPLIT_ORDER_PAID', 'فيه طلب مدفوع على الجلسة — استرده الأول قبل التقسيم');
    if (!liveBill.lines.length || liveBill.total <= 0) throw new HttpError(400, 'EMPTY_BILL', 'مفيش حساب على الجلسة دي');
    if (mode === 'items') requireCoverage(sharesInput, liveBill);

    const seq = Number.isInteger(fresh.split_seq) ? fresh.split_seq + 1 : 1;
    const id = `sp_${String(sessionId).slice(0, 40)}_${seq}`;
    const computed = computeSplit(
      {
        mode,
        people,
        shares: mode === 'items' ? sharesInput : [],
        payments: [],
      },
      liveBill
    );
    const doc = {
      shop_id: shopId,
      session_id: sessionId,
      table_number: fresh.table_number || null,
      branch_id: fresh.branch_id || null,
      mode,
      people: mode === 'persons' ? people : null,
      shares: computed.shares.map((s) => ({ label: s.label, amount: s.amount, lines: s.lines.map((l) => ({ order_id: l.order_id, line_index: l.line_index })) })),
      bill_total: liveBill.total,
      bill_fingerprint: fingerprint(liveBill),
      status: 'open',
      payments: [],
      seq,
      revision: 1,
      created_at: now,
      created_by: actorName(actor),
      updated_at: now,
    };
    tx.create(COLLECTION, id, doc);
    tx.update(SESSIONS, sessionId, { active_split_id: id, split_seq: seq });
    return { ...doc, id };
  });
  return view(db, shopId, sessionId, actor);
}

/** إلغاء تقسيم لسه ما اتحصلش عليه فلوس — بعد التحصيل لازم استرداد الأول */
async function cancelSplit(db, shopId, sessionId, actor = {}) {
  requireRole(actor, ROLES_SPLIT, 'إلغاء التقسيم يحتاج دور الكاشير');
  await plans.assertShopModule(db, shopId, 'split_bill');
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const session = await tx.get(SESSIONS, sessionId);
    assertBillSession(session, shopId, actor);
    const split = session.active_split_id ? await tx.get(COLLECTION, session.active_split_id) : null;
    if (!split || split.status === 'cancelled') throw new HttpError(409, 'NO_SPLIT', 'مفيش تقسيم شغال على الفاتورة دي');
    const netPaid = money.sum((split.payments || []).map((p) => money.sum([money.orZero(p.amount), -money.orZero(p.refunded)])));
    if (netPaid > 0)
      throw new HttpError(409, 'SPLIT_HAS_PAYMENTS', 'فيه دفعات متسجلة على التقسيم — استردها الأول وبعدين ألغِ التقسيم');
    tx.update(COLLECTION, split.id, {
      status: 'cancelled',
      cancelled_at: now,
      cancelled_by: actorName(actor),
      updated_at: now,
      revision: (split.revision || 1) + 1,
    });
    tx.update(SESSIONS, sessionId, { active_split_id: null });
  });
  return view(db, shopId, sessionId, actor);
}

/**
 * تحصيل دفعة جزئية على تقسيم. الدفعة بتتسجل بمبلغها وطريقتها ومين خدها
 * وامتى، وبتتحسب على الجزء المطلوب (أو على أول جزء فيه سعة)، وبتروح لدفتر
 * الوردية كدفعة زي أي تحصيل تاني. لما الفاتورة تكتمل، طلبات الجلسة بتتعلّم
 * مدفوعة مرة واحدة (من غير حدث مالي تاني، عشان الصندوق مايتحسبش مرتين).
 */
async function pay(db, shopId, sessionId, body = {}, actor = {}) {
  requireRole(actor, ROLES_PAY, 'تحصيل دفعة يحتاج دور الكاشير');
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  plans.assertModule(shop, 'split_bill');
  const amount = asMinor(body.amount);
  if (amount === null || amount <= 0) throw new HttpError(400, 'INVALID_AMOUNT', 'المبلغ غير صحيح');
  const wantedMethod = String(body.method || '');
  const hit = paymentMethods.shopFind(shop, wantedMethod);
  const legacyKind = finance.METHODS.includes(wantedMethod) ? wantedMethod : null;
  if (!hit && !legacyKind) throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'طريقة الدفع غير صحيحة');
  const methodId = hit ? hit.id : legacyKind;
  const methodKind = hit ? hit.kind : legacyKind;
  const methodSnapshot = hit
    ? paymentMethods.snapshotOf(hit)
    : {
        id: legacyKind,
        kind: legacyKind,
        label_ar: paymentMethods.labelOf(shop, legacyKind, 'ar'),
        label_en: paymentMethods.labelOf(shop, legacyKind, 'en'),
      };
  const rawShare = body.share_index;
  let shareIndex = null;
  if (rawShare !== undefined && rawShare !== null && rawShare !== '') {
    shareIndex = asInt(rawShare, { min: 0, max: MAX_SHARES - 1 });
    if (shareIndex === null) throw new HttpError(400, 'INVALID_SHARE', 'رقم الجزء غير صحيح');
  }
  const note = asStr(body.note, { max: 120 }) || '';

  const scope = `split-payment:${sessionId}`;
  const key = idempotency.normalizeKey(body.idempotency_key);
  if (key) {
    const prior = await idempotency.replay(db, scope, shopId, key);
    if (prior) return prior;
  }

  const run = () =>
    db.runTransaction(async (tx) => {
      const session = await tx.get(SESSIONS, sessionId);
      assertBillSession(session, shopId, actor);
      if (session.status !== 'open') throw new HttpError(409, 'SESSION_CLOSED', 'الجلسة مقفولة — مفيش تحصيل عليها');
      const split = session.active_split_id ? await tx.get(COLLECTION, session.active_split_id) : null;
      if (!split || split.status === 'cancelled') throw new HttpError(409, 'NO_SPLIT', 'مفيش تقسيم على الفاتورة دي');
      const orders = await readOrders(tx, shopId, session.order_ids);
      const shift = await finance.readActive(tx, shopId, actor);

      const bill = billFrom(orders);
      const before = computeSplit(split, bill);
      if (before.stale)
        throw new HttpError(409, 'SPLIT_STALE', 'الفاتورة اتغيرت بعد التقسيم (فيه سطر جديد) — أعد التقسيم الأول');
      if (before.overpaid > 0)
        throw new HttpError(409, 'SPLIT_OVERPAID', `المدفوع أكبر من الفاتورة بـ ${money.format(before.overpaid)} — استرد الزيادة`);
      if (before.outstanding <= 0) throw new HttpError(409, 'SPLIT_SETTLED', 'الفاتورة متسدة بالكامل');
      if (amount > before.outstanding)
        throw new HttpError(409, 'SPLIT_AMOUNT_TOO_LARGE', `أقصى دفعة دلوقتي ${money.format(before.outstanding)} — المتبقي على الفاتورة`);
      if (shareIndex !== null) {
        const share = before.shares[shareIndex];
        if (!share) throw new HttpError(400, 'INVALID_SHARE', 'رقم الجزء غير صحيح');
        if (share.outstanding < amount)
          throw new HttpError(409, 'SPLIT_SHARE_OVERPAID', `المتبقي على الجزء ${shareIndex + 1} هو ${money.format(share.outstanding)}`);
      }
      if (bill.orders.some((o) => o.payment_status === 'paid'))
        throw new HttpError(409, 'SPLIT_ORDER_PAID', 'فيه طلب مدفوع على الجلسة — استرده الأول');

      const now = Date.now();
      const payment = {
        id: crypto.randomUUID(),
        amount,
        share_index: shareIndex,
        method: methodId,
        method_kind: methodKind,
        method_snapshot: methodSnapshot,
        by_user_id: (actor && actor.user_id) || null,
        by_name: actorName(actor),
        at: now,
        note,
        refunded: 0,
        refunds: [],
      };
      const payments = [...(split.payments || []), payment];
      const after = computeSplit({ ...split, payments }, bill);
      const settled = after.outstanding === 0 && after.overpaid === 0;
      const patch = {
        payments,
        bill_total: bill.total,
        bill_fingerprint: fingerprint(bill),
        updated_at: now,
        revision: (split.revision || 1) + 1,
        status: settled ? 'settled' : 'open',
        settled_at: settled ? now : null,
      };
      tx.update(COLLECTION, split.id, patch);
      finance.writeEvent(tx, shift, {
        shop_id: shopId,
        branch_id: session.branch_id || split.branch_id || null,
        user_id: (actor && actor.user_id) || null,
        user_name: actorName(actor),
        type: 'payment',
        order_id: null,
        session_id: sessionId,
        split_id: split.id,
        payment_id: payment.id,
        amount,
        method: methodId,
        method_kind: methodKind,
        method_snapshot: methodSnapshot,
        description: shareIndex === null ? 'دفعة جزئية على فاتورة مقسمة' : `دفعة على الجزء ${shareIndex + 1} من فاتورة مقسمة`,
        created_at: now,
      });
      if (settled) {
        for (const order of bill.orders) {
          if (order.payment_status === 'paid') continue;
          tx.update('orders', order.id, {
            shop_id: shopId,
            payment_status: 'paid',
            payment_method: SPLIT_METHOD.id,
            payment_kind: SPLIT_METHOD.kind,
            payment_snapshot: SPLIT_METHOD,
            paid_at: now,
            paid_by: (actor && actor.user_id) || null,
            payment_shift_id: shift ? shift.id : null,
            split_bill_id: split.id,
          });
        }
      }
      const response = {
        ok: true,
        payment_id: payment.id,
        split_id: split.id,
        settled,
        outstanding: moneyView.amount(after.outstanding),
        paid: moneyView.amount(after.paidTotal),
        total: moneyView.amount(after.total),
        shift_id: shift ? shift.id : null,
      };
      idempotency.record(tx, scope, shopId, key, response, now);
      return response;
    });

  try {
    return await run();
  } catch (err) {
    if (key && idempotency.isAlreadyExists(err)) {
      const prior = await idempotency.replay(db, scope, shopId, key);
      if (prior) return prior;
      throw new HttpError(409, 'PAYMENT_IN_FLIGHT', 'الدفعة قيد التنفيذ بالفعل — أعد المحاولة بعد لحظات');
    }
    throw err;
  }
}

/**
 * استرداد دفعة (أو جزء منها): بيرجّع المبلغ من الجزء اللي اتدفع عليه،
 * وبيسجّل مين استرد وامتى وليه، وبيرجّع الدفعة للصندوق كاسترداد.
 * لو الفاتورة كانت متسدة، بترجع مفتوحة تاني وطلباتها بترجع «غير مدفوعة».
 */
async function refundPayment(db, shopId, sessionId, paymentId, body = {}, actor = {}) {
  requireRole(actor, ROLES_REFUND, 'استرداد دفعة يحتاج دور الكاشير');
  await plans.assertShopModule(db, shopId, 'split_bill');
  const reason = asStr(body.reason, { min: 2, max: 200 });
  if (!reason) throw new HttpError(400, 'REASON_REQUIRED', 'اكتب سبب الاسترداد (حرفان على الأقل)');
  if (typeof paymentId !== 'string' || !paymentId) throw new HttpError(400, 'INVALID_PAYMENT', 'رقم الدفعة غير صحيح');

  return db.runTransaction(async (tx) => {
    const session = await tx.get(SESSIONS, sessionId);
    assertBillSession(session, shopId, actor);
    const split = session.active_split_id ? await tx.get(COLLECTION, session.active_split_id) : null;
    if (!split || split.status === 'cancelled') throw new HttpError(409, 'NO_SPLIT', 'مفيش تقسيم على الفاتورة دي');
    const orders = await readOrders(tx, shopId, session.order_ids);
    const shift = await finance.readActive(tx, shopId, actor);

    const payments = (split.payments || []).map((p) => ({ ...p, refunds: Array.isArray(p.refunds) ? p.refunds.slice() : [] }));
    const index = payments.findIndex((p) => p.id === paymentId);
    if (index < 0) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'الدفعة غير موجودة على التقسيم ده');
    const payment = payments[index];
    const refundable = money.sum([money.orZero(payment.amount), -money.orZero(payment.refunded)]);
    if (refundable <= 0) throw new HttpError(409, 'ALREADY_REFUNDED', 'الدفعة مستردة بالكامل');

    let amount = refundable;
    if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
      const asked = asMinor(body.amount);
      if (asked === null || asked <= 0) throw new HttpError(400, 'INVALID_AMOUNT', 'مبلغ الاسترداد غير صحيح');
      if (asked > refundable) throw new HttpError(409, 'REFUND_TOO_LARGE', `أقصى مبلغ للاسترداد ${money.format(refundable)}`);
      amount = asked;
    }

    const now = Date.now();
    payment.refunded = money.sum([money.orZero(payment.refunded), amount]);
    payment.refunds = [
      ...(payment.refunds || []),
      { amount, by_user_id: (actor && actor.user_id) || null, by_name: actorName(actor), at: now, reason },
    ];
    payments[index] = payment;

    const bill = billFrom(orders);
    const after = computeSplit({ ...split, payments }, bill);
    const settled = after.outstanding === 0 && after.overpaid === 0;
    const wasSettled = split.status === 'settled';
    const patch = {
      payments,
      bill_total: bill.total,
      bill_fingerprint: fingerprint(bill),
      updated_at: now,
      revision: (split.revision || 1) + 1,
      status: settled ? 'settled' : 'open',
      settled_at: settled ? split.settled_at || now : null,
    };
    tx.update(COLLECTION, split.id, patch);
    finance.writeEvent(tx, shift, {
      shop_id: shopId,
      branch_id: session.branch_id || split.branch_id || null,
      user_id: (actor && actor.user_id) || null,
      user_name: actorName(actor),
      type: 'refund',
      order_id: null,
      session_id: sessionId,
      split_id: split.id,
      payment_id: payment.id,
      amount,
      method: payment.method || null,
      method_kind: payment.method_kind || 'other',
      method_snapshot: payment.method_snapshot || null,
      description: reason,
      created_at: now,
    });
    // الفاتورة رجعت مفتوحة: الطلبات ما تفضلش «مدفوعة» وهي مش مدفوعة
    if (wasSettled && !settled) {
      for (const order of bill.orders) {
        if (order.payment_status !== 'paid') continue;
        tx.update('orders', order.id, {
          shop_id: shopId,
          payment_status: 'unpaid',
          paid_at: null,
          paid_by: null,
          payment_shift_id: null,
        });
      }
    }
    return {
      ok: true,
      payment_id: payment.id,
      refunded: moneyView.amount(amount),
      split_id: split.id,
      settled,
      outstanding: moneyView.amount(after.outstanding),
      paid: moneyView.amount(after.paidTotal),
      total: moneyView.amount(after.total),
    };
  });
}

/**
 * إعادة حساب تقسيم بعد تغيّر في طلب (سطر اتلغى، طلب اتلغى): الأجزاء
 * بمبالغها الجديدة بتتحفظ، والمدفوع بيتوزع من جديد — التقسيم ما يفضلش
 * بأرقام قديمة بعد ما الفاتورة اتغيرت.
 */
async function reconcileSession(db, shopId, sessionId) {
  return db.runTransaction(async (tx) => {
    const session = await tx.get(SESSIONS, sessionId);
    if (!session || session.shop_id !== shopId) return null;
    const split = session.active_split_id ? await tx.get(COLLECTION, session.active_split_id) : null;
    if (!split || split.status === 'cancelled') return null;
    const orders = await readOrders(tx, shopId, session.order_ids);
    const bill = billFrom(orders);
    const computed = computeSplit(split, bill);
    const now = Date.now();
    tx.update(COLLECTION, split.id, {
      shares: computed.shares.map((s) => ({
        label: s.label,
        amount: s.amount,
        lines: s.lines.map((l) => ({ order_id: l.order_id, line_index: l.line_index })),
      })),
      bill_total: bill.total,
      bill_fingerprint: fingerprint(bill),
      updated_at: now,
      revision: (split.revision || 1) + 1,
    });
    return { split_id: split.id, total: bill.total, outstanding: computed.outstanding };
  });
}

/** يُنادى بعد أي تغيير في طلب: الجلسات المفتوحة اللي فيها الطلب ده بتتعاد حسابتها */
async function reconcileOrder(db, shopId, orderId) {
  if (!orderId) return [];
  const open = await db.query(SESSIONS, [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
  ]);
  const owning = open.filter((s) => s.active_split_id && Array.isArray(s.order_ids) && s.order_ids.includes(String(orderId)));
  const out = [];
  for (const session of owning) {
    const result = await reconcileSession(db, shopId, session.id).catch(() => null);
    if (result) out.push(result);
  }
  return out;
}

/**
 * حارس الإقفال: جلسة عليها تقسيم بجزء غير مدفوع ما تتقفلش، بخطأ مفهوم.
 * جلسة من غير تقسيم بترجع null — سلوك الإقفال القديم ما اتغيرش.
 */
async function assertClosable(db, shopId, sessionId) {
  const session = await db.get(SESSIONS, sessionId);
  if (!session || session.shop_id !== shopId) return null;
  if (!session.active_split_id) return null;
  const split = await db.get(COLLECTION, session.active_split_id);
  if (!split || split.status === 'cancelled') return null;
  const bill = await billOf(db, shopId, session);
  const computed = computeSplit(split, bill);
  if (computed.stale)
    throw new HttpError(409, 'SPLIT_STALE', 'الفاتورة اتغيرت بعد التقسيم — أعد التقسيم قبل الإقفال');
  if (computed.overpaid > 0)
    throw new HttpError(409, 'SPLIT_OVERPAID', `المدفوع أكبر من الفاتورة بـ ${money.format(computed.overpaid)} — استرد الزيادة قبل الإقفال`);
  if (computed.outstanding > 0)
    throw new HttpError(409, 'SPLIT_UNPAID', `فيه ${money.format(computed.outstanding)} لسه غير مدفوعة على التقسيم — اكمل التحصيل أو ألغي التقسيم`);
  return presentSplit(split, computed);
}

module.exports = {
  COLLECTION,
  MODES,
  MAX_SHARES,
  SPLIT_METHOD,
  distribute,
  equalShares,
  orderBill,
  billFrom,
  allocate,
  computeSplit,
  view,
  summary,
  floorSummary,
  summaryOf,
  createSplit,
  cancelSplit,
  pay,
  refundPayment,
  reconcileSession,
  reconcileOrder,
  assertClosable,
};
