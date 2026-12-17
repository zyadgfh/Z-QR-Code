'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const splitBills = require('./splitBills');
const { PLANS, sameBranch, readGate, bumpGate } = require('../lib/floorScope');

/**
 * كود الجلسة للزبون (طلب المالك 2026-12-07):
 * - أول ما الزبون يفتح المنيو بيتعملّه كود ٦ أرقام، ويظهرله مرة مع نسخ/مشاركة/حفظ.
 * - أي موبايل تاني بيدخل نفس الكود بيفتح نفس الجلسة ويلاقي طلباته ويكمل عليها.
 * - الكود بيموت نهائي لما الكاشير يقفل الحساب (status = closed) — ومفيش رجوع بعدها.
 * - ٦ أرقام لوحدها (قرار المالك) معناها لازم حد محاولات صارم: 5 محاولات غلط لكل جهاز/كافيه
 *   في 15 دقيقة، وبعدها قفل 15 دقيقة. الكود صالح لجلسة مفتوحة واحدة بس داخل الكافيه.
 */

const CODE_LEN = 6;
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const TOUCH_MS = 60 * 1000;

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 40);

function randomCode() {
  return String(crypto.randomInt(0, 10 ** CODE_LEN)).padStart(CODE_LEN, '0');
}

function normalizeCode(code) {
  const digits = String(code || '').replace(/\D/g, '');
  return digits.length === CODE_LEN ? digits : null;
}

/** مفتاح حد المحاولات: الكافيه + بصمة الجهاز/الـIP (بلا تخزين الـIP نفسه) */
function attemptKey(shopId, fingerprint) {
  return sha(`${shopId}:${String(fingerprint || 'unknown')}`);
}

async function attemptState(db, shopId, fingerprint) {
  const id = attemptKey(shopId, fingerprint);
  const row = await db.get('session_attempts', id).catch(() => null);
  if (!row) return { id, fails: 0, window_start: 0, locked_until: 0 };
  if (row.locked_until && row.locked_until > Date.now()) return { id, ...row };
  if (Date.now() - Number(row.window_start || 0) > WINDOW_MS) return { id, fails: 0, window_start: 0, locked_until: 0 };
  return { id, ...row };
}

async function noteFailure(db, shopId, fingerprint) {
  const st = await attemptState(db, shopId, fingerprint);
  const now = Date.now();
  const fails = st.fails + 1;
  const locked = fails >= MAX_FAILS ? now + LOCK_MS : 0;
  await db.set('session_attempts', st.id, {
    shop_id: shopId,
    fails,
    window_start: st.window_start || now,
    locked_until: locked,
    at: now,
  }).catch(() => {});
  return { fails, locked_until: locked };
}

async function clearFailures(db, shopId, fingerprint) {
  const id = attemptKey(shopId, fingerprint);
  await db.delete('session_attempts', id).catch(() => {});
}

function openForShop(db, shopId) {
  return db.query('customer_sessions', [
    { field: 'shop_id', value: shopId }, { field: 'status', value: 'open' },
  ]);
}

function ownOrders(s) {
  return Array.isArray(s.floor_own_order_ids) ? s.floor_own_order_ids : (s.order_ids || []);
}

function publicShape(s) {
  if (!s) return null;
  return {
    id: s.id,
    code: s.code,
    status: s.status,
    guest_name: s.guest_name || null,
    table_number: s.table_number || null,
    branch_id: s.branch_id || null,
    created_at: s.created_at,
    closed_at: s.closed_at || null,
    order_ids: ownOrders(s),
  };
}

function newRow(shopId, { name = null, phone = null, table = null, branchId = null, placeholder = false } = {}, taken = new Set()) {
  let code = null;
  for (let i = 0; i < 10; i += 1) {
    const next = randomCode();
    if (!taken.has(next)) { code = next; break; }
  }
  if (!code) throw new HttpError(503, 'SESSION_CODE_BUSY', 'تعذر إنشاء كود جلسة الآن، جرّب تاني');
  taken.add(code);
  const now = Date.now();
  return {
    id: `cs_${crypto.randomUUID()}`,
    shop_id: shopId, code, status: 'open',
    guest_name: name ? asStr(name, { min: 1, max: 40 }) : null,
    guest_phone: phone ? asStr(phone, { min: 6, max: 20 }) : null,
    table_number: table === null || table === undefined || table === '' ? null : String(table).slice(0, 12),
    branch_id: branchId || null,
    floor_placeholder: placeholder === true,
    created_at: now, last_seen_at: now, closed_at: null, order_ids: [],
  };
}

function onTable(rows, table, branchId) {
  return rows.find((s) => sameBranch(s, branchId) && String(s.table_number || '') === String(table)) || null;
}

async function openTable(db, shopId, meta = {}) {
  return db.runTransaction(async (tx) => {
    const gate = await readGate(tx, shopId, meta.branchId);
    const open = await openForShop(tx, shopId);
    const current = meta.table ? onTable(open, meta.table, meta.branchId) : null;
    if (current) {
      if (current.floor_placeholder && !meta.placeholder) {
        const patch = {
          floor_placeholder: false,
          guest_name: meta.name ? asStr(meta.name, { min: 1, max: 40 }) : null,
          guest_phone: meta.phone ? asStr(meta.phone, { min: 6, max: 20 }) : null,
          last_seen_at: Date.now(),
        };
        tx.update('customer_sessions', current.id, patch);
        return { session: { ...current, ...patch }, created: true };
      }
      return { session: current, created: false };
    }
    const session = newRow(shopId, meta, new Set(open.map((s) => String(s.code))));
    tx.create('customer_sessions', session.id, session);
    bumpGate(tx, gate, shopId, meta.branchId);
    return { session, created: true };
  });
}

async function findOpenByTable(db, shopId, table, branchId = null) {
  if (table === null || table === undefined || table === '') return null;
  return onTable(await openForShop(db, shopId), table, branchId);
}

async function createSession(db, shopId, meta) {
  return (await openTable(db, shopId, meta)).session;
}

async function getSession(db, shopId, sessionId) {
  const row = await db.get('customer_sessions', sessionId).catch(() => null);
  if (!row || row.shop_id !== shopId) return null;
  return { ...row, id: sessionId };
}

/** فتح الجلسة بالكود من أي جهاز — مع حد المحاولات */
async function openByCode(db, shopId, code, fingerprint) {
  const st = await attemptState(db, shopId, fingerprint);
  if (st.locked_until && st.locked_until > Date.now()) {
    throw new HttpError(429, 'SESSION_LOCKED', 'محاولات كتير غلط. جرّب تاني بعد ربع ساعة.');
  }
  const normalized = normalizeCode(code);
  if (!normalized) {
    await noteFailure(db, shopId, fingerprint);
    throw new HttpError(400, 'INVALID_SESSION_CODE', 'كود الجلسة 6 أرقام');
  }
  const rows = await db.query('customer_sessions', [
    { field: 'shop_id', value: shopId },
    { field: 'code', value: normalized },
  ]);
  const session = rows.find((s) => s.status === 'open') || null;
  if (!session) {
    await noteFailure(db, shopId, fingerprint);
    throw new HttpError(404, 'SESSION_NOT_FOUND', 'الكود مش صالح أو الجلسة اتقفلت');
  }
  await clearFailures(db, shopId, fingerprint);
  await db.update('customer_sessions', session.id, { last_seen_at: Date.now() }).catch(() => {});
  return session;
}

// Read the shared bill separately from the physical guest session. Only the
// cashier sees the combined list: one guest's code never exposes another's orders.
async function billRoot(db, session) {
  if (!session.floor_root_id || session.floor_root_id === session.id) return session;
  const root = await db.get('customer_sessions', session.floor_root_id);
  if (!root || root.shop_id !== session.shop_id || !sameBranch(root, session.branch_id)
    || root.floor_group_id !== session.floor_group_id || !root.floor_member_ids?.includes(session.id)) {
    throw new HttpError(409, 'FLOOR_GROUP_CHANGED', 'مجموعة الترابيزات اتغيّرت. حدّث الخريطة');
  }
  return root;
}

async function readOrderTarget(tx, shopId, table, branchId, { paid = false } = {}) {
  if (!table) return null;
  const gate = await readGate(tx, shopId, branchId);
  const plan = await tx.get(PLANS, gate.key);
  if (!plan && !gate.doc) return null; // no existing table sessions or floor plan at this location
  const open = await openForShop(tx, shopId);
  const matches = open.filter((s) => sameBranch(s, branchId) && Number(s.table_number || 0) === table);
  if (matches.length > 1) throw new HttpError(409, 'FLOOR_TABLE_SESSIONS', 'الترابيزة عليها أكتر من جلسة. راجع الكاشير');
  // Existing visits and merged tables take orders immediately. A saved plan
  // also opens empty configured tables automatically for orders from old clients.
  if (!matches.length && !plan) return null;
  const session = matches[0] || newRow(shopId, { table, branchId, placeholder: true }, new Set(open.map((s) => String(s.code))));
  const root = await billRoot(tx, session);
  const split = root.active_split_id ? await tx.get(splitBills.COLLECTION, root.active_split_id) : null;
  if (root.floor_root_id && split?.status === 'settled')
    throw new HttpError(409, 'FLOOR_BILL_SETTLED', 'الحساب المشترك مدفوع. اطلب من الكاشير يقفله قبل أي طلب جديد');
  if (paid && (root.floor_root_id || root.active_split_id))
    throw new HttpError(409, 'FLOOR_SHARED_BILL', 'سجّل الطلب كغير مدفوع وحصّله مع حساب الترابيزة');
  return { session, root, gate, isNew: !matches.length };
}

function appendOrder(tx, target, orderId, now) {
  const { session, root } = target;
  const ids = [...new Set([...ownOrders(session), orderId])];
  const ownPatch = { order_ids: ids, last_seen_at: now };
  if (target.isNew) {
    tx.create('customer_sessions', session.id, { ...session, ...ownPatch });
    bumpGate(tx, target.gate, session.shop_id, session.branch_id);
  } else if (root.id !== session.id) {
    tx.update('customer_sessions', session.id, ownPatch);
    tx.update('customer_sessions', root.id, { order_ids: [...new Set([...(root.order_ids || []), orderId])], last_seen_at: now });
  } else if (session.floor_root_id) {
    tx.update('customer_sessions', session.id, {
      floor_own_order_ids: ids, order_ids: [...new Set([...(root.order_ids || []), orderId])], last_seen_at: now,
    });
  } else {
    tx.update('customer_sessions', session.id, ownPatch);
  }
  // This return value is used only by the guest endpoint. Never send the pool.
  return { ...session, ...ownPatch, floor_own_order_ids: null };
}

/** Legacy two-step attachment (older clients). Works for merged tables too. */
async function attachOrder(db, shopId, sessionId, orderId) {
  return db.runTransaction(async (tx) => {
    const [session, order] = await Promise.all([tx.get('customer_sessions', sessionId), tx.get('orders', orderId)]);
    if (!session || session.shop_id !== shopId || session.status !== 'open')
      throw new HttpError(409, 'SESSION_CLOSED', 'الجلسة اتقفلت، امسح الكود تاني');
    if (!order || order.shop_id !== shopId)
      throw new HttpError(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود');
    if (order.guest_session_id && order.guest_session_id !== session.id)
      throw new HttpError(409, 'ORDER_IN_OTHER_SESSION', 'الطلب ده على جلسة تانية');
    if (ownOrders(session).includes(orderId)) return session;
    if (!sameBranch(order, session.branch_id) || String(order.table_number || '') !== String(session.table_number || ''))
      throw new HttpError(409, 'ORDER_SESSION_TABLE', 'الطلب مش على نفس الترابيزة أو الفرع');
    const others = await openForShop(tx, shopId);
    if (others.some((s) => s.id !== session.id && ownOrders(s).includes(orderId)))
      throw new HttpError(409, 'ORDER_IN_OTHER_SESSION', 'الطلب ده على جلسة تانية');
    const root = await billRoot(tx, session);
    const split = root.active_split_id ? await tx.get(splitBills.COLLECTION, root.active_split_id) : null;
    if (root.floor_root_id && split?.status === 'settled')
      throw new HttpError(409, 'FLOOR_BILL_SETTLED', 'الحساب المشترك مدفوع. اقفله قبل أي طلب جديد');
    if (order.payment_status === 'paid' && (root.floor_root_id || root.active_split_id))
      throw new HttpError(409, 'FLOOR_SPLIT_ACTIVE', 'لا يمكن إضافة طلب مدفوع إلى تقسيم مفتوح');
    tx.update('orders', orderId, { guest_session_id: session.id });
    return appendOrder(tx, { session, root }, orderId, Date.now());
  });
}

/** إغلاق نهائي لكل الترابيزات على نفس الفاتورة وفي معاملة واحدة. */
async function closeSession(db, shopId, sessionId, { reason = 'settled', guest = false, canCloseGroup = true, branchId = null, expectedGroup } = {}) {
  return db.runTransaction(async (tx) => {
    const session = await tx.get('customer_sessions', sessionId);
    if (!session || session.shop_id !== shopId || (branchId && !sameBranch(session, branchId)))
      throw new HttpError(404, 'SESSION_NOT_FOUND', 'الجلسة غير موجودة');
    if (session.status === 'closed') return session;
    if ((guest || !canCloseGroup) && session.floor_root_id)
      throw new HttpError(guest ? 409 : 403, 'FLOOR_CASHIER_CLOSE_ONLY', 'اطلب من الكاشير يقفل الحساب المشترك');
    if (expectedGroup !== undefined && expectedGroup !== (session.floor_group_id || null))
      throw new HttpError(409, 'FLOOR_GROUP_CHANGED', 'مجموعة الترابيزات اتغيّرت. حدّث الخريطة');
    const root = await billRoot(tx, session);
    const members = root.floor_member_ids
      ? await Promise.all(root.floor_member_ids.map((id) => tx.get('customer_sessions', id))) : [root];
    if (members.some((s) => !s || s.shop_id !== shopId || !sameBranch(s, root.branch_id)
      || (s.floor_group_id || null) !== (root.floor_group_id || null)))
      throw new HttpError(409, 'FLOOR_GROUP_CHANGED', 'مجموعة الترابيزات اتغيّرت. حدّث الخريطة');
    const settled = await splitBills.assertClosable(tx, shopId, root.id);
    if (root.floor_root_id && !settled && (await splitBills.floorSummary(tx, shopId, root)).unpaid)
      throw new HttpError(409, 'FLOOR_BILL_UNPAID', 'حصّل الحساب المشترك من شاشة الفاتورة قبل الإقفال');
    const patch = { status: 'closed', closed_at: Date.now(), close_reason: reason };
    for (const s of members) tx.update('customer_sessions', s.id, patch);
    return { ...session, ...patch };
  });
}

async function closeShopSessions(db, shopId, reason = 'settled') {
  const open = await openForShop(db, shopId);
  const roots = open.filter((s) => !s.floor_root_id || s.floor_root_id === s.id);
  const closed = await Promise.allSettled(roots.map((s) => closeSession(db, shopId, s.id, { reason })));
  return closed.filter((r) => r.status === 'fulfilled').length;
}

async function closeByOrder(db, shopId, orderId, reason = 'settled') {
  if (!orderId) return 0;
  const open = await openForShop(db, shopId);
  const roots = open.filter((s) => (!s.floor_root_id || s.floor_root_id === s.id) && s.order_ids?.includes(String(orderId)));
  const closed = await Promise.allSettled(roots.map((s) => closeSession(db, shopId, s.id, { reason })));
  return closed.filter((r) => r.status === 'fulfilled').length;
}

async function touch(db, sessionId) {
  const row = await db.get('customer_sessions', sessionId).catch(() => null);
  if (!row || row.status !== 'open') return;
  if (Date.now() - Number(row.last_seen_at || 0) < TOUCH_MS) return;
  await db.update('customer_sessions', sessionId, { last_seen_at: Date.now() }).catch(() => {});
}

module.exports = {
  CODE_LEN,
  MAX_FAILS,
  normalizeCode,
  publicShape,
  ownOrders,
  newRow,
  openForShop,
  openTable,
  readOrderTarget,
  appendOrder,
  createSession,
  getSession,
  findOpenByTable,
  openByCode,
  attachOrder,
  closeSession,
  closeShopSessions,
  closeByOrder,
  touch,
};
