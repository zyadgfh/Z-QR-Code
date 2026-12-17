'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');
const plans = require('../lib/plans');
const money = require('../lib/money');
const { shopTz, dayKey } = require('../lib/tz');
const { PLANS, scopeKey, sameBranch, readGate, bumpGate } = require('../lib/floorScope');
const sessions = require('./sessions');
const splitBills = require('./splitBills');
const reservations = require('./reservations');

// Shared physical dimensions in map units, not browser pixels. Keep in sync
// with the floor canvas. API validation keeps every table fully on the map.
const WIDTH = 960;
const HEIGHT = 480;
const PRESETS = { compact: [115, 92], standard: [140, 104], large: [186, 110] };
const GROUP_LIMIT = 12;
const MAX_AREAS = 12;
const AREA_LIMIT = 20;
const ROLE = new Set(['owner', 'cashier']);
const maxTable = (shop) => Math.min(100, Math.max(1, Number(shop.table_count) || 1));
const tableOf = (row) => Number(row.table_number || 0);
const fail = (code, message, status = 409) => { throw new HttpError(status, code, message); };
const validNumber = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
const areaIdOk = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id);
const defaultName = (i) => i === 1 ? 'الصالة الرئيسية' : `الصالة ${i}`;

function reconcileLayout(saved, shop) {
  const areas = saved?.areas?.map((a) => ({ ...a })) || [{ id: 'main', name: defaultName(1), name_en: 'Main room' }];
  const tables = (saved?.tables || []).filter((t) => t.number <= maxTable(shop));
  const numbers = new Set(tables.map((t) => t.number));
  for (let number = 1; number <= maxTable(shop); number += 1) {
    if (numbers.has(number)) continue;
    let area = areas.find((a) => tables.filter((t) => t.area_id === a.id).length < AREA_LIMIT);
    if (!area) {
      let i = areas.length + 1;
      while (areas.some((a) => a.id === `auto_${i}`)) i += 1;
      area = { id: `auto_${i}`, name: defaultName(i), name_en: `Room ${i}` };
      areas.push(area);
    }
    const occupied = tables.filter((t) => t.area_id === area.id);
    // Find a clear seat in the default 5 x 4 grid; placement can be changed freely.
    const slots = Array.from({ length: AREA_LIMIT }, (_, i) => ({ x: 54 + (i % 5) * 176, y: 16 + Math.floor(i / 5) * 115 }));
    const slot = slots.find(({ x, y }) => !occupied.some((t) => {
      const [w, h] = PRESETS[t.size];
      return x < t.x + w + 6 && x + 146 > t.x && y < t.y + h + 6 && y + 110 > t.y;
    }));
    tables.push({ number, area_id: area.id, ...(slot || slots[occupied.length]), size: 'standard', shape: 'rectangle', seats: 4 });
  }
  return { revision: saved?.revision || 0, areas, tables: tables.sort((a, b) => a.number - b.number) };
}

function validateLayout(body, shop) {
  if (!body || !Number.isSafeInteger(body.revision) || body.revision < 0 || !Array.isArray(body.areas)
    || body.areas.length < 1 || body.areas.length > MAX_AREAS || !Array.isArray(body.tables)
    || body.tables.length > maxTable(shop)) fail('INVALID_FLOOR', 'تصميم الصالة غير صحيح', 400);
  const areaIds = new Set();
  const areas = body.areas.map((a) => {
    const name = typeof a?.name === 'string' ? a.name.trim() : '';
    if (!areaIdOk(a?.id) || areaIds.has(a.id) || !name || name.length > 48)
      fail('INVALID_FLOOR_AREA', 'اسم الصالة أو رقمها غير صحيح', 400);
    areaIds.add(a.id);
    // English fallback is only used for built-in or explicitly named rooms.
    const nameEn = typeof a.name_en === 'string' ? a.name_en.trim().slice(0, 48) : '';
    return { id: a.id, name, name_en: nameEn || null };
  });
  const numbers = new Set();
  const tables = body.tables.map((t) => {
    if (!t || !validNumber(t.number, 1, maxTable(shop)) || numbers.has(t.number) || !areaIds.has(t.area_id)
      || !Object.hasOwn(PRESETS, t.size) || !['rectangle', 'round'].includes(t.shape)
      || !validNumber(t.seats, 1, 30)) fail('INVALID_FLOOR_TABLE', 'رقم الترابيزة أو شكلها أو عدد كراسيها غير صحيح', 400);
    const [w, h] = PRESETS[t.size];
    if (!validNumber(t.x, 0, WIDTH - w) || !validNumber(t.y, 0, HEIGHT - h))
      fail('INVALID_FLOOR_POSITION', 'خلّي الترابيزة كلها جوّه حدود الصالة', 400);
    numbers.add(t.number);
    return { number: t.number, area_id: t.area_id, x: t.x, y: t.y, size: t.size, shape: t.shape, seats: t.seats };
  });
  if (numbers.size !== maxTable(shop)) fail('FLOOR_TABLE_COUNT', 'عدد ترابيزات المحل اتغيّر. حدّث الخريطة وحاول تاني', 409);
  return { revision: body.revision + 1, areas, tables };
}

async function saveLayout(db, shop, branchId, body) {
  plans.assertModule(shop, 'floor_map');
  const key = scopeKey(shop.id, branchId);
  return db.runTransaction(async (tx) => {
    const current = await tx.get(PLANS, key);
    const latestShop = await tx.get('shops', shop.id);
    if (!latestShop) fail('NOT_FOUND', 'المحل غير موجود', 404);
    const data = validateLayout(body, latestShop);
    if ((current?.revision || 0) !== body.revision) fail('FLOOR_CHANGED', 'الخريطة اتعدلت في مكان تاني. حدّثها قبل الحفظ');
    tx.set(PLANS, key, { ...data, shop_id: shop.id, branch_id: branchId || null, updated_at: Date.now() });
    return reconcileLayout(data, latestShop);
  });
}

// A booking remains reserved for its local calendar day until marked arrived,
// cancelled or no-show. Do not silently move or cancel any booking to merge.
const dayBookings = (db, shop, branchId) => reservations.listDay(db, shop.id, dayKey(Date.now(), shopTz(shop)))
  .then((rows) => rows.filter((r) => r.status === 'booked' && sameBranch(r, branchId) && tableOf(r)));

async function liveFloor(db, shop, branchId) {
  const [saved, open, booked] = await Promise.all([
    db.get(PLANS, scopeKey(shop.id, branchId)), sessions.openForShop(db, shop.id), dayBookings(db, shop, branchId),
  ]);
  const layout = reconcileLayout(saved, shop);
  const here = open.filter((s) => sameBranch(s, branchId) && tableOf(s));
  const visible = new Set(layout.tables.map((t) => t.number));
  const byTable = new Map(here.slice().reverse().map((s) => [tableOf(s), s]));
  const byId = new Map(here.map((s) => [s.id, s]));
  const rootIds = new Set(here.filter((s) => visible.has(tableOf(s))).map((s) => s.floor_root_id || s.id));
  const views = new Map(await Promise.all([...rootIds].filter((id) => byId.has(id)).map(async (id) => [id, await splitBills.floorSummary(db, shop.id, byId.get(id))])));
  const holds = new Map(booked.slice().reverse().map((r) => [tableOf(r), r.time]));
  const tiles = layout.tables.map(({ number }) => {
    const physical = byTable.get(number);
    const root = physical && byId.get(physical.floor_root_id || physical.id);
    const reservedAt = holds.get(number) || null;
    if (!root) return { number, state: reservedAt ? 'reserved' : 'free', reservation_time: reservedAt, session_id: null, total: 0, merged: [], group_id: null };
    const bill = views.get(root.id);
    const merged = (root.floor_member_ids || []).map((id) => tableOf(byId.get(id) || {})).filter(Boolean);
    return {
      number, state: bill.waiting ? 'payment' : 'open', reservation_time: reservedAt,
      session_id: root.id, total: money.toMajor(bill.total), merged, group_id: root.floor_group_id || null, bill_revision: bill.revision,
    };
  });
  return { layout, tiles };
}

function uniqueMembers(body, shop) {
  const numbers = body?.tables;
  if (!Array.isArray(numbers) || numbers.length < 2 || numbers.length > GROUP_LIMIT
    || new Set(numbers).size !== numbers.length || numbers.some((n) => !validNumber(n, 1, maxTable(shop))))
    fail('INVALID_FLOOR_MERGE', `اختار بين ترابيزتين و${GROUP_LIMIT} ترابيزة مختلفة`, 400);
  return numbers;
}

function requireCashier(actor) {
  if (!ROLE.has(actor?.role)) fail('ROLE_REQUIRED', 'دمج الترابيزات وفصلها يحتاج دور المالك أو الكاشير', 403);
}

async function merge(db, shop, branchId, body, actor) {
  requireCashier(actor);
  plans.assertModule(shop, 'floor_map');
  const numbers = uniqueMembers(body, shop);
  return db.runTransaction(async (tx) => {
    const gate = await readGate(tx, shop.id, branchId);
    const [open, booked] = await Promise.all([sessions.openForShop(tx, shop.id), dayBookings(tx, shop, branchId)]);
    const reserved = booked.find((r) => numbers.includes(tableOf(r)));
    if (reserved) fail('FLOOR_TABLE_RESERVED', `ترابيزة ${tableOf(reserved)} محجوزة الساعة ${reserved.time}. استخدم ترابيزة تانية أو حدّث الحجز`);
    const taken = new Set(open.map((s) => String(s.code)));
    const current = numbers.map((n) => {
      const matches = open.filter((s) => sameBranch(s, branchId) && tableOf(s) === n);
      if (matches.length > 1) fail('FLOOR_TABLE_SESSIONS', `ترابيزة ${n} عليها أكتر من جلسة مفتوحة. راجع الجلسات الأول`);
      const s = matches[0];
      if (s?.floor_root_id) fail('FLOOR_ALREADY_MERGED', `ترابيزة ${n} مدمجة بالفعل. افصل المجموعة الأول`);
      if (s?.active_split_id) fail('FLOOR_SPLIT_ACTIVE', `ترابيزة ${n} عليها تقسيم فاتورة. خلّص التقسيم أو الغيه الأول`);
      return s || sessions.newRow(shop.id, { table: n, branchId, placeholder: true }, taken);
    });
    // Prefer an existing guest session to a placeholder, keeping its session
    // stable for a cashier who already has it open. Other codes stay valid.
    const root = current.find((s) => !s.floor_placeholder) || current[0];
    const group = `fg_${crypto.randomUUID()}`;
    const memberIds = current.map((s) => s.id);
    const orderIds = [...new Set(current.flatMap((s) => s.order_ids || []))];
    const orders = await Promise.all(orderIds.map((id) => tx.get('orders', id)));
    if (orders.some((o) => o && (o.shop_id !== shop.id || !sameBranch(o, branchId))))
      fail('FLOOR_ORDER_SCOPE', 'فيه طلب من فرع تاني على الجلسة. راجع الجلسات الأول');
    if (orders.some((o) => o && o.status !== 'cancelled' && o.payment_status === 'paid'))
      fail('FLOOR_ORDER_PAID', 'مينفعش تدمج ترابيزة فيها طلب مدفوع. اقفل حسابها الأول');
    const existing = new Set(open.map((s) => s.id));
    for (const s of current) {
      const patch = { floor_root_id: root.id, floor_group_id: group };
      if (s.id === root.id) Object.assign(patch, { floor_own_order_ids: s.order_ids || [], floor_member_ids: memberIds, order_ids: orderIds });
      if (existing.has(s.id)) tx.update('customer_sessions', s.id, patch);
      else tx.create('customer_sessions', s.id, { ...s, ...patch });
    }
    bumpGate(tx, gate, shop.id, branchId, true);
    return { session_id: root.id, tables: numbers, group_id: group };
  });
}

async function unmerge(db, shop, branchId, body, actor) {
  requireCashier(actor);
  plans.assertModule(shop, 'floor_map');
  const id = body?.group_id;
  if (typeof id !== 'string' || !/^fg_[a-f0-9-]{36}$/.test(id)) fail('INVALID_FLOOR_GROUP', 'مجموعة الترابيزات غير صحيحة', 400);
  return db.runTransaction(async (tx) => {
    const gate = await readGate(tx, shop.id, branchId);
    const all = (await sessions.openForShop(tx, shop.id)).filter((s) => sameBranch(s, branchId));
    const members = all.filter((s) => s.floor_group_id === id);
    const root = members.find((s) => s.floor_root_id === s.id);
    if (!root || members.length !== root.floor_member_ids?.length) fail('FLOOR_GROUP_CHANGED', 'مجموعة الترابيزات اتغيّرت. حدّث الخريطة');
    // Do not try to reallocate in-flight or settled payments to new bills.
    // Existing split flow can cancel (after refund if necessary) or close.
    if (root.active_split_id) fail('FLOOR_SPLIT_ACTIVE', 'مينفعش تفصل الترابيزات وفيه تقسيم فاتورة. ألغي التقسيم أو اقفل الحساب الموحّد الأول');
    const now = Date.now();
    for (const s of members) {
      const own = sessions.ownOrders(s);
      const emptyPlaceholder = s.floor_placeholder && !own.length;
      tx.update('customer_sessions', s.id, {
        floor_root_id: null, floor_group_id: null, floor_member_ids: null, floor_own_order_ids: null,
        order_ids: own,
        ...(emptyPlaceholder ? { status: 'closed', closed_at: now, close_reason: 'floor_unmerge' } : {}),
      });
    }
    bumpGate(tx, gate, shop.id, branchId, all.some((s) => s.floor_group_id && s.floor_group_id !== id));
    return { tables: members.map(tableOf).sort((a, b) => a - b) };
  });
}

async function openTable(db, shop, branchId, body, actor) {
  requireCashier(actor);
  plans.assertModule(shop, 'floor_map');
  if (!validNumber(body?.number, 1, maxTable(shop))) fail('INVALID_TABLE', 'رقم الترابيزة غير صحيح', 400);
  if ((await dayBookings(db, shop, branchId)).some((r) => tableOf(r) === body.number))
    fail('FLOOR_TABLE_RESERVED', 'الترابيزة محجوزة. سجّل وصول الضيف في الحجوزات الأول');
  const { session } = await sessions.openTable(db, shop.id, { table: body.number, branchId, placeholder: true });
  return { session_id: session.floor_root_id || session.id };
}

module.exports = { liveFloor, saveLayout, merge, unmerge, openTable };
