'use strict';

/**
 * سجل زيارات الزباين: صف واحد لكل جلسة ترابيزة (`customer_visits/<sessionId>`).
 *
 * مفتاح المستند هو معرّف جلسة الزبون نفسه، فأي مسح تاني لنفس الترابيزة — من نفس
 * الموبايل أو من موبايل صاحبه — بيحدّث نفس الصف. مفيش زيارة من غير جلسة مفتوحة.
 *
 * الصف مافيهوش اسم ولا رقم ولا كود الجلسة: بس الترابيزة والوقت وعدد الطلبات.
 *
 * عدد الطلبات مصدره الجلسة، مش عدّاد موازٍ: الطلب ممكن يتضاف من الكاشير أو من خريطة
 * الصالة، والعدّاد الموازي كان هيفوّت ده. القراءة بتسأل الجلسة لحد ما تتقفل، وساعتها
 * الرقم النهائي بيتثبّت على الصف (`final`) فالقراءات الجاية مابتلمسش الجلسة تاني.
 */

const { HttpError } = require('../lib/errors');
const tzLib = require('../lib/tz');
const { sameBranch } = require('../lib/floorScope');
const { cursorFromRows } = require('../lib/cursor');
const { cell } = require('../lib/csv');
const sessionsService = require('./sessions');
const ordersService = require('./orders');
const analyticsDays = require('./analyticsDays');

const COLLECTION = 'customer_visits';
const SESSIONS = 'customer_sessions';
/** تحديث «آخر ظهور» مرة في الدقيقة كفاية: ريفريش متكرر مايكلفش كتابة كل مرة */
const TOUCH_MS = 60_000;
const PAGE_DEFAULT = 50;
const PAGE_MAX = 100;
const READ_CONCURRENCY = 25;

const orderCount = (session) => sessionsService.ownOrders(session).length;

/** الجلسة المفتوحة على الترابيزة: بمعرّف الجلسة لو الجهاز معاه واحدة، وإلا برقم الترابيزة */
async function openSessionFor(db, shopId, { table, branchId = null, sessionId = null }) {
  if (sessionId) {
    const own = await sessionsService.getSession(db, shopId, sessionId);
    if (own && own.status === 'open' && String(own.table_number || '') === String(table)) return own;
  }
  const rows = await db.query(SESSIONS, [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'open' },
    { field: 'table_number', value: String(table) },
  ]);
  // حجز الترابيزة من خريطة الصالة جلسة من غير زبون لسه — الزيارة بتبدأ لما زبون يستلمها
  return rows.find((s) => sameBranch(s, branchId) && !s.floor_placeholder) || null;
}

/** تسجيل فتحة منيو على ترابيزة. بيرجّع null لو مفيش جلسة مفتوحة عليها. */
async function record(db, shopId, { table, branchId = null, sessionId = null, now = Date.now() }) {
  const session = await openSessionFor(db, shopId, { table, branchId, sessionId });
  if (!session) return null;
  return db.runTransaction(async (tx) => {
    const row = await tx.get(COLLECTION, session.id);
    if (!row) {
      return tx.create(COLLECTION, session.id, {
        shop_id: shopId,
        session_id: session.id,
        table_number: String(session.table_number),
        branch_id: session.branch_id || null,
        first_seen: now,
        last_seen: now,
        order_count: orderCount(session),
        final: false,
      });
    }
    if (now - Number(row.last_seen || 0) < TOUCH_MS) return row;
    const patch = { last_seen: now, order_count: orderCount(session) };
    tx.update(COLLECTION, session.id, patch);
    return { ...row, ...patch };
  });
}

/** عدد الطلبات وآخر ظهور من الجلسة، مع تثبيت الصف لما الجلسة تتقفل */
async function hydrate(db, row) {
  if (row.final) return row;
  const session = await db.get(SESSIONS, row.session_id);
  if (!session) {
    // الجلسة اتمسحت: الرقم المحفوظ هو آخر معلومة، ومانسألش عنها تاني
    await db.update(COLLECTION, row.id, { final: true }).catch(() => {});
    return { ...row, final: true };
  }
  const live = {
    order_count: orderCount(session),
    last_seen: Math.max(Number(row.last_seen) || 0, Number(session.last_seen_at) || 0),
  };
  if (session.status !== 'open') {
    live.final = true;
    await db.update(COLLECTION, row.id, live).catch(() => {});
  }
  return { ...row, ...live };
}

async function hydrateAll(db, rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += READ_CONCURRENCY) {
    out.push(...await Promise.all(rows.slice(i, i + READ_CONCURRENCY).map((r) => hydrate(db, r))));
  }
  return out;
}

function view(row) {
  return {
    id: row.id,
    table_number: row.table_number,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
    order_count: Number(row.order_count) || 0,
    open: row.final !== true,
  };
}

const isDay = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** `from`..`to` أيام كاملة بتوقيت المحل (شاملة الطرفين). من غيرهم = النهارده. */
function range(shop, { from, to } = {}, now = Date.now()) {
  const tz = tzLib.shopTz(shop);
  const today = tzLib.dayKey(now, tz);
  const a = from === undefined || from === '' ? today : from;
  const b = to === undefined || to === '' ? today : to;
  if (!isDay(a) || !isDay(b) || a > b)
    throw new HttpError(400, 'INVALID_RANGE', 'اختار فترة صحيحة: من وإلى بصيغة YYYY-MM-DD');
  const start = analyticsDays.buildRange(now, tz, a, a).start;
  const end = analyticsDays.buildRange(now, tz, b, b).end;
  return { tz, from: a, to: b, start, end };
}

const filtersFor = (shopId, r) => [
  { field: 'shop_id', value: shopId },
  { field: 'first_seen', op: '>=', value: r.start },
  { field: 'first_seen', op: '<', value: r.end },
];
const ORDER = { orderBy: 'first_seen', direction: 'desc' };

async function list(db, shop, { from, to, limit, cursor } = {}) {
  const r = range(shop, { from, to });
  const size = Math.max(1, Math.min(PAGE_MAX, Math.floor(Number(limit)) || PAGE_DEFAULT));
  const filters = filtersFor(shop.id, r);
  const [total, rows] = await Promise.all([
    db.count(COLLECTION, filters),
    db.queryOrdered(COLLECTION, filters, { ...ORDER, limit: size, after: cursor || undefined }),
  ]);
  return {
    from: r.from,
    to: r.to,
    timezone: r.tz,
    total,
    items: (await hydrateAll(db, rows)).map(view),
    next_cursor: cursorFromRows(rows, 'first_seen', size),
  };
}

const HEADER = ['الترابيزة', 'أول ظهور', 'آخر ظهور', 'عدد الطلبات', 'الحالة', 'رقم الزيارة'];

/** تاريخ ووقت بتوقيت المحل بصيغة بتترتب وبيفهمها Excel (مش أرقام عربية-هندية) */
function stamp(ms, tz) {
  const p = tzLib.zonedParts(ms, tz);
  const two = (n) => String(n).padStart(2, '0');
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/** تصدير متدفق بنفس حدود تصدير الطلبات: عدّ الأول، و413 صريح لو الفترة أكبر من السقف */
async function streamCsv(db, env, res, shop, query) {
  const r = range(shop, query);
  const filters = filtersFor(shop.id, r);
  const { maxRows, batch } = ordersService.exportLimits(env);
  const total = await db.count(COLLECTION, filters);
  if (total > maxRows)
    throw new HttpError(413, 'EXPORT_TOO_LARGE', `الفترة دي فيها ${total} زيارة، وأقصى تصدير في الملف الواحد ${maxRows}. قسّمها على فترات أصغر وجرب تاني.`);
  res.set('content-type', 'text/csv; charset=utf-8');
  res.set('content-disposition', `attachment; filename="visits-${r.from}-${r.to}.csv"`);
  res.set('cache-control', 'no-store');
  res.set('x-export-rows', String(total));
  let aborted = false;
  res.on('close', () => { aborted = true; });
  res.write('\uFEFF' + HEADER.map(cell).join(','));
  let after = null;
  for (let sent = 0; sent < maxRows && !aborted;) {
    const take = Math.min(batch, maxRows - sent);
    const rows = await db.queryOrdered(COLLECTION, filters, { ...ORDER, limit: take, after: after || undefined });
    for (const row of (await hydrateAll(db, rows)).map(view)) {
      const line = [row.table_number, stamp(row.first_seen, r.tz), stamp(row.last_seen, r.tz), row.order_count, row.open ? 'مفتوحة' : 'اتقفلت', row.id.slice(-8)];
      res.write('\r\n' + line.map(cell).join(','));
    }
    sent += rows.length;
    if (rows.length < take) break;
    const last = rows[rows.length - 1];
    after = { value: last.first_seen, id: last.id };
  }
  if (!aborted) res.end();
}

module.exports = { COLLECTION, TOUCH_MS, record, list, streamCsv };
