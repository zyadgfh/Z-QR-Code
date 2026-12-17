'use strict';

/**
 * حجوزات الترابيزات — كيان مستقل عن الطلبات: الحجز يسبق الزيارة، والطلب يبدأ بعد الجلوس.
 * كل حجز: تاريخ (بتوقيت المحل) + وقت + عدد أفراد + ترابيزة اختيارية + هاتف.
 * الحالة: booked ← arrived | no_show | cancelled (و arrived ← cancelled فقط).
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr, asInt } = require('../lib/validate');
const { shopTz, dayKey } = require('../lib/tz');
const { sameBranch, readGate, bumpGate } = require('../lib/floorScope');

const STATUSES = ['booked', 'arrived', 'no_show', 'cancelled'];
const NEXT = {
  booked: ['arrived', 'no_show', 'cancelled'],
  arrived: ['cancelled'],
  no_show: [],
  cancelled: [],
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** تعارض الترابيزة: حجزين على نفس الترابيزة أقرب من كده لبعض */
const TABLE_GAP_MIN = 90;

const minutes = (time) => {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + m;
};

function fields(body, shop) {
  const customer_name = asStr(body && body.customer_name, { min: 2, max: 60 });
  if (!customer_name) throw new HttpError(400, 'INVALID_NAME', 'اسم صاحب الحجز مطلوب (2-60 حرف)');
  const phone = asStr(body && body.phone, { min: 6, max: 20 });
  if (!phone || !/^[+\d][\d\s()-]{5,19}$/.test(phone))
    throw new HttpError(400, 'INVALID_PHONE', 'رقم الهاتف غير صحيح');
  const party_size = asInt(body && body.party_size, { min: 1, max: 50 });
  if (!party_size) throw new HttpError(400, 'INVALID_PARTY', 'عدد الأفراد يجب أن يكون بين 1 و50');
  const date = asStr(body && body.date, { min: 10, max: 10 });
  if (!date || !DATE_RE.test(date)) throw new HttpError(400, 'INVALID_DATE', 'التاريخ يجب أن يكون بصيغة YYYY-MM-DD');
  const time = asStr(body && body.time, { min: 5, max: 5 });
  if (!time || !TIME_RE.test(time)) throw new HttpError(400, 'INVALID_TIME', 'الوقت يجب أن يكون بصيغة HH:MM');
  let table_number = null;
  if (body && body.table_number !== undefined && body.table_number !== null && body.table_number !== '') {
    const max = Math.max(1, Number(shop && shop.table_count) || 1);
    table_number = asInt(body.table_number, { min: 1, max });
    if (!table_number) throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة يجب أن يكون بين 1 و${max}`);
  }
  const note = asStr(body && body.note, { max: 200 }) || '';
  return { customer_name, phone, party_size, date, time, table_number, note };
}

async function listDay(db, shopId, date, branchId = null) {
  const filters = [
    { field: 'shop_id', value: shopId },
    { field: 'date', value: date },
  ];
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  const rows = await db.query('reservations', filters);
  return rows.sort((a, b) => minutes(a.time) - minutes(b.time) || a.created_at - b.created_at);
}

/** هل الترابيزة محجوزة قريب من الوقت ده في نفس اليوم؟ */
async function tableConflict(db, shopId, { date, time, table_number, branch_id }, ignoreId = null) {
  if (!table_number) return null;
  const rows = await listDay(db, shopId, date);
  const want = minutes(time);
  return (
    rows.find(
      (r) =>
        r.id !== ignoreId && sameBranch(r, branch_id) &&
        Number(r.table_number) === Number(table_number) &&
        (r.status === 'booked' || r.status === 'arrived') &&
        Math.abs(minutes(r.time) - want) < TABLE_GAP_MIN
    ) || null
  );
}

// Booking changes and floor merges share the same location gate. A same-day
// hold cannot appear under a live shared bill, even if both requests race.
async function assertAvailable(tx, shop, clean, gate, ignoreId = null) {
  const clash = await tableConflict(tx, shop.id, clean, ignoreId);
  if (clash) throw new HttpError(409, 'TABLE_TAKEN', `الترابيزة ${clean.table_number} محجوزة الساعة ${clash.time} لنفس اليوم`);
  if (!clean.table_number || !gate.doc?.has_groups || clean.date !== dayKey(Date.now(), shopTz(shop))) return;
  const open = await tx.query('customer_sessions', [
    { field: 'shop_id', value: shop.id }, { field: 'status', value: 'open' },
  ]);
  if (open.some((s) => sameBranch(s, clean.branch_id) && Number(s.table_number) === clean.table_number && s.floor_root_id))
    throw new HttpError(409, 'FLOOR_ALREADY_MERGED', 'الترابيزة جزء من حساب مشترك دلوقتي. اختار ترابيزة تانية');
}

async function create(db, shop, body, actor = null) {
  const clean = { ...fields(body, shop), branch_id: actor?.branch_id || body?.branch_id || null };
  const id = `rsv_${crypto.randomUUID()}`;
  return db.runTransaction(async (tx) => {
    const gate = await readGate(tx, shop.id, clean.branch_id);
    await assertAvailable(tx, shop, clean, gate);
    const row = {
      id, shop_id: shop.id, ...clean, status: 'booked', created_at: Date.now(),
      created_by: actor?.user_id || null, updated_at: Date.now(),
    };
    tx.create('reservations', id, row);
    bumpGate(tx, gate, shop.id, clean.branch_id);
    return row;
  });
}

async function byId(db, shopId, id) {
  const row = await db.get('reservations', id);
  if (!row || row.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الحجز غير موجود');
  return row;
}

async function setStatus(db, shop, id, status, actor = null) {
  const wanted = String(status || '');
  if (!STATUSES.includes(wanted)) throw new HttpError(400, 'INVALID_STATUS', 'حالة الحجز غير صحيحة');
  return db.runTransaction(async (tx) => {
    const row = await byId(tx, shop.id, id);
    if (actor?.branch_id && !sameBranch(row, actor.branch_id)) throw new HttpError(404, 'NOT_FOUND', 'الحجز غير موجود');
    if (row.status === wanted) return row;
    if (!NEXT[row.status].includes(wanted))
      throw new HttpError(409, 'BAD_TRANSITION', 'لا يمكن تغيير حالة الحجز من هذه الحالة إلى تلك');
    const now = Date.now();
    const patch = { status: wanted, updated_at: now, updated_by: actor?.user_id || null, [`${wanted}_at`]: now };
    tx.update('reservations', id, patch);
    return { ...row, ...patch };
  });
}

async function update(db, shop, id, body, actor = null) {
  return db.runTransaction(async (tx) => {
    const row = await byId(tx, shop.id, id);
    if (actor?.branch_id && !sameBranch(row, actor.branch_id)) throw new HttpError(404, 'NOT_FOUND', 'الحجز غير موجود');
    if (row.status !== 'booked') throw new HttpError(409, 'NOT_EDITABLE', 'الحجز بدأ أو انتهى — مش قابل للتعديل');
    const clean = { ...fields({ ...row, ...(body || {}) }, shop), branch_id: row.branch_id || null };
    const gate = await readGate(tx, shop.id, clean.branch_id);
    await assertAvailable(tx, shop, clean, gate, id);
    const patch = { ...clean, updated_at: Date.now(), updated_by: actor?.user_id || null };
    tx.update('reservations', id, patch);
    bumpGate(tx, gate, shop.id, clean.branch_id);
    return { ...row, ...patch };
  });
}

/** ملخص اليوم: عدد الحجوزات، إجمالي الأفراد، ومن حضر */
function summary(rows) {
  const live = rows.filter((r) => r.status !== 'cancelled');
  return {
    bookings: live.length,
    covers: live.reduce((s, r) => s + (Number(r.party_size) || 0), 0),
    arrived: rows.filter((r) => r.status === 'arrived').length,
    no_show: rows.filter((r) => r.status === 'no_show').length,
  };
}

module.exports = { STATUSES, create, listDay, setStatus, update, byId, summary, tableConflict };
