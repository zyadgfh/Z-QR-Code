'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const splitBills = require('./splitBills');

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

/** كود فريد بين الجلسات المفتوحة في نفس الكافيه — 10 محاولات قبل الاستسلام */
async function uniqueCode(db, shopId) {
  const open = await db.query('customer_sessions', [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
  ]);
  const taken = new Set(open.map((s) => String(s.code)));
  for (let i = 0; i < 10; i += 1) {
    const code = randomCode();
    if (!taken.has(code)) return code;
  }
  throw new HttpError(503, 'SESSION_CODE_BUSY', 'تعذر إنشاء كود جلسة الآن، جرّب تاني');
}

function publicShape(s) {
  if (!s) return null;
  return {
    id: s.id,
    code: s.code,
    status: s.status,
    guest_name: s.guest_name || null,
    table_number: s.table_number || null,
    created_at: s.created_at,
    closed_at: s.closed_at || null,
    order_ids: Array.isArray(s.order_ids) ? s.order_ids : [],
  };
}

/** جلسة مفتوحة على نفس الترابيزة — ترابيزة واحدة = جلسة واحدة مفتوحة */
async function findOpenByTable(db, shopId, table) {
  if (table === null || table === undefined || table === '') return null;
  const rows = await db.query('customer_sessions', [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
  ]);
  return rows.find((s) => String(s.table_number || '') === String(table)) || null;
}

/** إنشاء جلسة جديدة لجهاز الزبون */
async function createSession(db, shopId, { name = null, phone = null, table = null } = {}) {
  const now = Date.now();
  const code = await uniqueCode(db, shopId);
  const id = `cs_${crypto.randomUUID()}`;
  const doc = {
    shop_id: shopId,
    code,
    status: 'open',
    guest_name: name ? asStr(name, { min: 1, max: 40 }) : null,
    guest_phone: phone ? asStr(phone, { min: 6, max: 20 }) : null,
    table_number: table === null || table === undefined || table === '' ? null : String(table).slice(0, 12),
    created_at: now,
    last_seen_at: now,
    closed_at: null,
    order_ids: [],
  };
  await db.create('customer_sessions', id, doc);
  return { ...doc, id };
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

/** ربط طلب بالجلسة — idempotent */
async function attachOrder(db, shopId, sessionId, orderId) {
  if (!sessionId || !orderId) return null;
  const session = await getSession(db, shopId, sessionId);
  if (!session || session.status !== 'open') return null;
  const ids = Array.isArray(session.order_ids) ? session.order_ids : [];
  if (ids.includes(orderId)) return session;
  const next = [...ids, orderId];
  await db.update('customer_sessions', sessionId, { order_ids: next, last_seen_at: Date.now() });
  return { ...session, order_ids: next };
}

/** إغلاق نهائي: بعد المحاسبة ومغادرة الزبون. الكود مايتفتحش تاني أبدًا */
async function closeSession(db, shopId, sessionId, { reason = 'settled' } = {}) {
  const session = await getSession(db, shopId, sessionId);
  if (!session) throw new HttpError(404, 'SESSION_NOT_FOUND', 'الجلسة غير موجودة');
  if (session.status === 'closed') return session;
  // حارس التقسيم: ترابيزة عليها جزء غير مدفوع ما تتقفلش (SPLIT_UNPAID).
  // الجلسة اللي من غير تقسيم بتمر زي ما هي — سلوك الإقفال القديم ما اتغيرش.
  await splitBills.assertClosable(db, shopId, sessionId);
  const now = Date.now();
  await db.update('customer_sessions', sessionId, { status: 'closed', closed_at: now, close_reason: reason });
  return { ...session, status: 'closed', closed_at: now };
}

/** إغلاق كل جلسات طاولة/كافيه عند تصفية الحساب */
async function closeShopSessions(db, shopId, reason = 'settled') {
  const open = await db.query('customer_sessions', [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
  ]);
  const now = Date.now();
  await Promise.allSettled(open.map((s) => db.update('customer_sessions', s.id, { status: 'closed', closed_at: now, close_reason: reason })));
  return open.length;
}

/** إغلاق الجلسة التي تحمل هذا الطلب — يُنادى عند التسليم/تصفية الحساب */
async function closeByOrder(db, shopId, orderId, reason = 'settled') {
  if (!orderId) return 0;
  const open = await db.query('customer_sessions', [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
  ]);
  const owning = open.filter((s) => Array.isArray(s.order_ids) && s.order_ids.includes(String(orderId)));
  const now = Date.now();
  await Promise.allSettled(owning.map((s) => db.update('customer_sessions', s.id, { status: 'closed', closed_at: now, close_reason: reason })));
  return owning.length;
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
