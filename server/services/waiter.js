'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const publicSession = require('../lib/publicSession');

/**
 * نداء الويتر بضغطة واحدة — إجراء خادمي نقي بلا أي مفاتيح خارجية:
 * الزبون على الترابيزة يضغط زر نداء الويتر → نداء يصل للكاشير («طاولة 7 تطلب الويتر»)،
 * والويتر يضغط «قادم إليك» فيرى الزبون رسالة الطمأنة.
 * نداء واحد نشط لكل ترابيزة، ويُحذف نهائيًا بعد إتمام الخدمة،
 * وأي نداء بلا إتمام لأكثر من CALL_IDLE_MS يُحذف تلقائيًا عند أي قراءة.
 */

const CALL_IDLE_MS = 30 * 60 * 1000; // 30 دقيقة بلا إتمام → حذف تلقائي

function active(c) {
  return c.status === 'pending' || c.status === 'on_the_way';
}

/** تنظيف النداءات المنتهية للمحل — الحذف نهائي (النداء لا يحتاج تاريخًا) */
async function pruneExpired(db, shopId) {
  if (!require('../lib/throttle').shouldRun(db, 'waiterprune:' + shopId, 60 * 1000)) return;
  const cutoff = Date.now() - CALL_IDLE_MS;
  const rows = await db.query('waiter_calls', [{ field: 'shop_id', value: shopId }]);
  await Promise.all(rows
    .filter((c) => !active(c) || (c.acknowledged_at || c.created_at) < cutoff)
    .map((c) => db.delete('waiter_calls', c.id).catch(() => {})));
}

const fresh = (c) => active(c) && (c.acknowledged_at || c.created_at) >= Date.now() - CALL_IDLE_MS;

function view(c) {
  return {
    id: c.id,
    table_number: c.table_number,
    status: c.status,
    created_at: c.created_at,
    acknowledged_at: c.acknowledged_at || null,
  };
}

/** نداء نشط للترابيزة أو إنشاء جديد — الضغط المتكرر يعيد نفس النداء ولا يزدحم */
async function createOrGet(db, shop, tableNumber, providedToken) {
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > (shop.table_count || 1))
    throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة يجب أن يكون بين 1 و${shop.table_count || 1}`);
  // stale calls are ignored here and deleted by the throttled cleanup on the staff list
  const rows = await db.query('waiter_calls', [
    { field: 'shop_id', value: shop.id },
    { field: 'table_number', value: tableNumber },
  ]);
  const existing = rows.find(fresh);
  if (existing) {
    // someone else at this table already called: show the same call (no duplicate
    // alert for staff) but only the phone that made it can cancel it
    const mine = publicSession.matches(providedToken, existing.client_session_hash);
    return { call: view(existing), client_token: null, existed: true, can_cancel: mine };
  }
  const id = 'WC-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const clientToken = publicSession.issue();
  const call = {
    id,
    shop_id: shop.id,
    table_number: tableNumber,
    status: 'pending',
    created_at: Date.now(),
    acknowledged_at: null,
    staff_user_id: null,
    client_session_hash: publicSession.digest(clientToken),
  };
  // مؤشر ثابت لكل ترابيزة يُقرأ ويُكتب في معاملة: ضغطتان متزامنتان من هاتفين
  // تُنتجان نداءً واحدًا لا اثنين (FUNC-12). المؤشر لا يحتاج تنظيفًا: إن كان نداؤه
  // محذوفًا أو منتهيًا يُكتب فوقه.
  const lockId = `${shop.id}_${tableNumber}`;
  return db.runTransaction(async (tx) => {
    const lock = await tx.get('waiter_table_active', lockId);
    const current = lock && lock.call_id ? await tx.get('waiter_calls', lock.call_id) : null;
    if (current && fresh(current)) {
      const mine = publicSession.matches(providedToken, current.client_session_hash);
      return { call: view(current), client_token: null, existed: true, can_cancel: mine };
    }
    tx.set('waiter_table_active', lockId, { shop_id: shop.id, table_number: tableNumber, call_id: id, updated_at: call.created_at });
    tx.create('waiter_calls', id, call);
    return { call: view(call), client_token: clientToken, existed: false, can_cancel: true };
  });
}

/** حالة النداء للترابيزة (للزبون) — null إن لم يوجد نداء نشط */
async function statusFor(db, shop, tableNumber) {
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > (shop.table_count || 1)) return null;
  // polled by every phone at the table: read only, cleanup happens on create and on the staff list
  const cutoff = Date.now() - CALL_IDLE_MS;
  const rows = await db.query('waiter_calls', [
    { field: 'shop_id', value: shop.id },
    { field: 'table_number', value: tableNumber },
  ]);
  const c = rows.find((x) => active(x) && (x.acknowledged_at || x.created_at) >= cutoff);
  return c ? view(c) : null;
}

async function mustShopCall(db, shopId, callId) {
  if (typeof callId !== 'string' || !callId.startsWith('WC-')) throw new HttpError(404, 'NOT_FOUND', 'النداء غير موجود');
  const c = await db.get('waiter_calls', callId);
  if (!c || c.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'النداء غير موجود');
  return c;
}

/** «قادم إليك» — pending → on_the_way */
async function acknowledge(db, shopId, callId, staffUser) {
  const c = await mustShopCall(db, shopId, callId);
  if (c.status !== 'pending') throw new HttpError(409, 'ALREADY_ACKNOWLEDGED', 'تم الإشعار بأن الويتر قادم من قبل');
  await db.update('waiter_calls', callId, { status: 'on_the_way', acknowledged_at: Date.now(), staff_user_id: staffUser.id });
  return view({ ...c, status: 'on_the_way', acknowledged_at: Date.now() });
}

/** «تمت الخدمة» — إتمام الخدمة → حذف نهائي، والترابيزة تعود للزر الطبيعي */
async function complete(db, shopId, callId) {
  const c = await mustShopCall(db, shopId, callId);
  await db.delete('waiter_calls', callId).catch(() => {});
  return { ok: true, deleted: true };
}

/** إلغاء من الزبون قبل قدوم الويتر */
async function cancelByCustomer(db, shop, callId, clientToken) {
  const c = await db.get('waiter_calls', callId);
  if (!c || c.shop_id !== shop.id || c.status !== 'pending') throw new HttpError(404, 'NOT_FOUND', 'النداء غير موجود');
  publicSession.requireMatch(clientToken, c.client_session_hash);
  await db.delete('waiter_calls', callId).catch(() => {});
  return { ok: true, deleted: true };
}

/** قائمة النداءات النشطة للمحل — المعلّق أولًا (الأحدث) */
async function listActive(db, shopId) {
  await pruneExpired(db, shopId);
  const rows = await db.query('waiter_calls', [{ field: 'shop_id', value: shopId }]);
  return rows
    .filter(fresh)
    .sort((a, b) => (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1) || b.created_at - a.created_at)
    .map(view);
}

module.exports = { createOrGet, statusFor, acknowledge, complete, cancelByCustomer, listActive, CALL_IDLE_MS };
