'use strict';

/**
 * تذاكر المحطات: كل طلب بيتفرّع لتذاكر، تذكرة لكل محطة فيها أسطرها بس.
 *
 * ليه وثيقة مستقلة؟ لأن شاشة المطبخ محتاجة تعرف «التذكرة دي فتحت امتى» و«المحطة
 * دي خلّصت ولا لسه» من غير ما تعيد بناء ده من الطلب في كل قراءة، ولأن مؤقت
 * التذكرة لازم يبدأ من لحظة قبول الطلب مش من لحظة إنشائه (الطلب ممكن يقعد
 * مستني الكاشير دقايق).
 *
 * الحالة:
 *   open   → التذكرة فتحت وفيها سطر واحد على الأقل لسه محتاج شغل
 *   ready  → كل أسطرها جاهزة/متسلّمة (المحطة خلّصت اللي عليها)
 *   done   → كل أسطرها اتسلّمت أو اتلغت
 * التذكرة ما بتتشالش: الإلغاء بيسدّ أسطرها، فسجل اليوم يفضل كامل.
 */

const crypto = require('crypto');
const stations = require('../lib/stations');

const COLLECTION = 'kitchen_tickets';
const DEFAULT_TARGET_MINUTES = 15;
const MAX_TARGET_MINUTES = 120;
const LIST_LIMIT = 50;

function ticketId(orderId, station) {
  return `kt_${String(orderId).slice(0, 24)}_${station}`;
}

/** الدقايق المستهدفة للمحطة: من إعدادات المحل، وإلا الافتراضي */
function targetFor(shop, station) {
  const hit = stations.listOf(shop).find((s) => s.id === station);
  const raw = hit && Number(hit.target_minutes);
  const n = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_TARGET_MINUTES;
  return Math.max(1, Math.min(MAX_TARGET_MINUTES, n));
}

/** أسطر الطلب الحيّة (غير الملغاة) مجمّعة بالمحطة */
function groupLines(order) {
  const byStation = new Map();
  (order.items || []).forEach((line, index) => {
    if (!line) return;
    const status = line.status || 'pending';
    if (status === 'voided') return;
    const station = line.station || 'kitchen';
    if (!byStation.has(station)) byStation.set(station, []);
    byStation.get(station).push({
      index,
      item_id: line.item_id || null,
      name: line.name,
      name_en: line.name_en || null,
      qty: Number(line.qty) || 1,
      note: line.note || null,
      options: (line.options || []).map((o) => o.option_name).filter(Boolean),
      status,
    });
  });
  return byStation;
}

/** حالة التذكرة من أسطرها */
function statusOf(lines) {
  const live = (lines || []).filter((l) => l.status !== 'voided');
  if (!live.length) return 'done';
  if (live.every((l) => l.status === 'served')) return 'done';
  if (live.every((l) => l.status === 'ready' || l.status === 'served')) return 'ready';
  return 'open';
}

/**
 * تذاكر الطلب كما يجب أن تكون الآن: تذكرة لكل محطة عليها سطر حيّ.
 * `created_at` بتتحفظ من أول فتح، والمؤقت بيبدأ من `started_at` (قبول الطلب).
 */
function desiredTickets(shop, order, now = Date.now()) {
  const out = [];
  for (const [station, lines] of groupLines(order)) {
    out.push({
      id: ticketId(order.id, station),
      shop_id: order.shop_id,
      branch_id: order.branch_id || null,
      order_id: order.id,
      order_no: order.order_no || null,
      table_number: order.table_number || null,
      service: order.service || 'dine_in',
      station,
      station_name: stations.label(shop, station),
      lines,
      status: statusOf(lines),
      target_minutes: targetFor(shop, station),
      started_at: order.accepted_at || order.activated_at || now,
    });
  }
  return out;
}

/**
 * مزامنة تذاكر الطلب: تفتح الناقص، وبتحدّث الأسطر والحالة والبصمة الزمنية
 * في معاملة واحدة. بتُستدعى عند قبول الطلب وعند أي تغيير على سطر أو إلغاء.
 */
async function syncForOrder(db, shop, order, now = Date.now()) {
  const desired = desiredTickets(shop, order, now);
  const wantedIds = new Set(desired.map((t) => t.id));
  let opened = 0;
  let updated = 0;
  let closed = 0;
  await db.runTransaction(async (tx) => {
    const existing = [];
    for (const t of desired) existing.push([t, await tx.get(COLLECTION, t.id)]);
    // تذاكر الطلب اللي مابقاش عليها سطر حيّ (كل أسطرها اتلغت): بتتقفل، مش بتتشال
    const known = await tx.query(COLLECTION, [{ field: 'order_id', value: order.id }]);
    for (const row of known) {
      if (wantedIds.has(row.id) || row.status === 'done') continue;
      tx.update(COLLECTION, row.id, {
        shop_id: order.shop_id,
        lines: [],
        status: 'done',
        done_at: now,
        updated_at: now,
        closed_reason: 'no_live_lines',
      });
      closed += 1;
    }
    for (const [t, cur] of existing) {
      const patch = {
        shop_id: t.shop_id,
        branch_id: t.branch_id,
        order_id: t.order_id,
        order_no: t.order_no,
        table_number: t.table_number,
        service: t.service,
        station: t.station,
        station_name: t.station_name,
        lines: t.lines,
        status: t.status,
        target_minutes: t.target_minutes,
        started_at: cur && cur.started_at ? cur.started_at : t.started_at,
        updated_at: now,
      };
      if (!cur) {
        tx.create(COLLECTION, t.id, {
          id: t.id,
          ...patch,
          created_at: now,
          ready_at: t.status === 'ready' || t.status === 'done' ? now : null,
          done_at: t.status === 'done' ? now : null,
        });
        opened += 1;
        continue;
      }
      // ما بنكتبش وثيقة من غير تغيير حقيقي: كل كتابة إشارة بتوصل لكل الشاشات
      const changed =
        JSON.stringify(cur.lines || []) !== JSON.stringify(t.lines) ||
        cur.status !== t.status ||
        cur.order_no !== t.order_no ||
        cur.target_minutes !== t.target_minutes;
      if (!changed) continue;
      patch.ready_at = t.status === 'ready' || t.status === 'done' ? cur.ready_at || now : null;
      patch.done_at = t.status === 'done' ? cur.done_at || now : null;
      tx.update(COLLECTION, t.id, patch);
      updated += 1;
    }
  });
  return { opened, updated, closed };
}

/** إلغاء الطلب: تذاكره تتقفل كـdone، وأسطرها بتتسجل ملغاة كما هي على الطلب */
async function closeForOrder(db, order, now = Date.now()) {
  const rows = await db.query(COLLECTION, [{ field: 'order_id', value: order.id }]);
  let closed = 0;
  for (const row of rows) {
    if (row.status === 'done') continue;
    await db
      .update(COLLECTION, row.id, { shop_id: order.shop_id, status: 'done', done_at: now, closed_reason: 'order_cancelled' })
      .catch(() => {});
    closed += 1;
  }
  return { closed };
}

/** المؤقت: ثواني من بداية التذكرة، وهل عدّت المدة المستهدفة */
function timerOf(ticket, now = Date.now()) {
  const start = Number(ticket.started_at || ticket.created_at) || now;
  const elapsedSeconds = Math.max(0, Math.floor((now - start) / 1000));
  const targetSeconds = Math.max(1, Number(ticket.target_minutes) || DEFAULT_TARGET_MINUTES) * 60;
  const status = ticket.status || 'open';
  return {
    started_at: start,
    elapsed_seconds: elapsedSeconds,
    target_minutes: Math.round(targetSeconds / 60),
    late: status === 'open' && elapsedSeconds > targetSeconds,
    over_seconds: Math.max(0, elapsedSeconds - targetSeconds),
  };
}

/**
 * تذاكر المحطة للعرض: المفتوحة أولًا (الأقدم أولًا، لأنها الأكثر إلحاحًا)،
 * وبعدها الجاهزة. `status` بيحدد الفلتر، و`all` بيرجع الكل في حدود LIST_LIMIT.
 */
async function list(db, shopId, { station = null, status = 'open', branchId = null, limit = LIST_LIMIT, now = Date.now() } = {}) {
  const filters = [{ field: 'shop_id', value: shopId }];
  if (station) filters.push({ field: 'station', value: station });
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  const rows = await db.query(COLLECTION, filters);
  const wanted = status === 'all' ? null : status;
  const out = rows
    .filter((t) => (status === 'all' ? true : wanted ? t.status === wanted : t.status !== 'done'))
    .sort((a, b) => {
      const rank = (t) => (t.status === 'open' ? 0 : t.status === 'ready' ? 1 : 2);
      const d = rank(a) - rank(b);
      if (d !== 0) return d;
      return (Number(a.started_at) || 0) - (Number(b.started_at) || 0);
    })
    .slice(0, Math.max(1, Math.min(200, Number(limit) || LIST_LIMIT)));
  return out.map((t) => ({ ...t, timer: timerOf(t, now) }));
}

/** تذاكر طلب واحد (لعرض تفاصيل الطلب أو الطباعة) */
async function forOrder(db, shopId, orderId) {
  const rows = await db.query(COLLECTION, [
    { field: 'shop_id', value: shopId },
    { field: 'order_id', value: orderId },
  ]);
  const now = Date.now();
  return rows.map((t) => ({ ...t, timer: timerOf(t, now) }));
}

module.exports = {
  COLLECTION,
  DEFAULT_TARGET_MINUTES,
  ticketId,
  targetFor,
  groupLines,
  statusOf,
  desiredTickets,
  syncForOrder,
  closeForOrder,
  timerOf,
  list,
  forOrder,
};
