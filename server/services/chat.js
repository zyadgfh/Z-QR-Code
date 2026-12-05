'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const publicSession = require('../lib/publicSession');

/**
 * محادثة الترابيزة (نداء الويتر نصيًا) — جلسة تعيش زيارة الزبون كاملة:
 * الزبون على الترابيزة يراسل الكاشير من المتصفح برقم الترابيزة، ويمكنه
 * إرسال أكثر من طلب داخل الجلسة نفسها (الجلسة لكل ترابيزة لا لكل طلب).
 *
 * دورة الحياة (قرار المالك):
 * - جلسة مفتوحة واحدة لكل (محل + ترابيزة) في نفس الوقت.
 * - بعد محاسبة الزبون ومغادرته يغلقها الكاشير من اللوحة → تُحذف الجلسة
 *   ورسائلها نهائيًا من قاعدة البيانات، وأول محادثة تالية للترابيزة تبدأ جلسة جديدة.
 * - شبكة أمان: أي جلسة بلا نشاط لأكثر من CHAT_IDLE_MS تُحذف تلقائيًا عند
 *   أي قراءة — فلا تتراكم جلسات منسية ولا رسائل قديمة.
 */

const CHAT_IDLE_MS = 3 * 60 * 60 * 1000; // 3 ساعات خمول → حذف تلقائي
const MAX_BODY = 500;
const MAX_MESSAGES_KEPT = 200; // سقف الرسائل داخل الجلسة الواحدة (الحديثة أولًا)

/** تنظيف الجلسات الخاملة للمحل — حذف الجلسة ورسائلها معًا */
async function pruneExpired(db, shopId) {
  // at most once a minute per cafe; idle sessions are hidden from reads anyway
  if (!require('../lib/throttle').shouldRun(db, 'chatprune:' + shopId, 60 * 1000)) return;
  const cutoff = Date.now() - CHAT_IDLE_MS;
  const rows = await db.query('chat_sessions', [{ field: 'shop_id', value: shopId }]);
  await Promise.all(rows
    .filter((s) => s.status !== 'open' || (s.last_message_at || s.created_at) < cutoff)
    .map(async (s) => {
      await deleteSessionMessages(db, s.id);
      await db.delete('chat_sessions', s.id).catch(() => {});
    }));
}

async function deleteSessionMessages(db, sessionId) {
  const msgs = await db.query('chat_messages', [{ field: 'session_id', value: sessionId }]);
  await Promise.all(msgs.map((m) => db.delete('chat_messages', m.id).catch(() => {})));
}

/**
 * Each device at a table has its own session (keyed by its client token).
 * Before, the first phone at a table owned the only session, so a friend at
 * the same table, or the next customers when staff forgot to close it, got a
 * silent 403 on every poll and could not reach the cashier.
 */
function validTable(shop, tableNumber) {
  return Number.isInteger(tableNumber) && tableNumber >= 1 && tableNumber <= (shop.table_count || 1);
}

/** the open session that belongs to this device, or null (read only, never writes) */
async function findClientSession(db, shop, tableNumber, clientToken) {
  if (!validTable(shop, tableNumber) || !publicSession.digest(clientToken)) return null;
  const rows = await db.query('chat_sessions', [
    { field: 'shop_id', value: shop.id },
    { field: 'table_number', value: tableNumber },
  ]);
  const cutoff = Date.now() - CHAT_IDLE_MS;
  return rows.find((s) => s.status === 'open'
    && (s.last_message_at || s.created_at) >= cutoff
    && publicSession.matches(clientToken, s.client_session_hash)) || null;
}

/** this device's session, created on its first message */
async function getOrCreateSession(db, shop, tableNumber, clientToken) {
  if (!validTable(shop, tableNumber))
    throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة لازم يكون من 1 لـ ${shop.table_count || 1}`);
  const mine = await findClientSession(db, shop, tableNumber, clientToken);
  if (mine) return mine;
  const id = 'CS-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const token = publicSession.digest(clientToken) ? clientToken : publicSession.issue();
  const session = {
    id,
    shop_id: shop.id,
    table_number: tableNumber,
    status: 'open',
    order_ids: [],
    message_count: 0,
    created_at: Date.now(),
    last_message_at: Date.now(),
    client_session_hash: publicSession.digest(token),
  };
  await db.set('chat_sessions', id, session);
  return { ...session, client_token: token === clientToken ? null : token };
}

function viewSession(s) {
  return {
    id: s.id,
    table_number: s.table_number,
    status: s.status,
    order_ids: s.order_ids || [],
    message_count: s.message_count || 0,
    created_at: s.created_at,
    last_message_at: s.last_message_at,
  };
}

function viewMessage(m) {
  return {
    id: m.id,
    session_id: m.session_id,
    sender: m.sender,
    body: m.body,
    created_at: m.created_at,
  };
}

async function messagesSince(db, sessionId, since = 0) {
  const min = Number(since) || 0;
  const filters = [{ field: 'session_id', value: sessionId }];
  if (min > 0) filters.push({ field: 'created_at', op: '>', value: min });
  const rows = typeof db.queryOrdered === 'function'
    ? await db.queryOrdered('chat_messages', filters, { orderBy: 'created_at', direction: 'desc', limit: MAX_MESSAGES_KEPT })
    : (await db.query('chat_messages', [filters[0]])).filter((m) => m.created_at > min);
  return rows
    .sort((a, b) => a.created_at - b.created_at)
    .slice(-MAX_MESSAGES_KEPT)
    .map(viewMessage);
}

/** رسالة زبون — تُنشئ الجلسة عند الحاجة وتربط الطلب إن وُجد (طلبات متعددة بجلسة واحدة) */
async function sendCustomerMessage(db, shop, { tableNumber, body, orderId = null, clientToken }) {
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > (shop.table_count || 1))
    throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة يجب أن يكون بين 1 و${shop.table_count || 1}`);
  const text = typeof body === 'string' ? body.trim().slice(0, MAX_BODY) : '';
  if (!text) throw new HttpError(400, 'EMPTY_MESSAGE', 'اكتب رسالتك أولًا');
  if (orderId) {
    const ord = await db.get('orders', orderId);
    if (!ord || ord.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  }
  const session = await getOrCreateSession(db, shop, tableNumber, clientToken);
  const orderIds = session.order_ids || [];
  if (orderId && !orderIds.includes(orderId)) {
    await db.update('chat_sessions', session.id, { order_ids: [...orderIds, orderId].slice(-20) });
  }
  const msg = await appendMessage(db, session.id, 'customer', text);
  return { ...msg, client_token: session.client_token || null };
}

/** رد الموظف — الجلسة المفتوحة فقط */
async function sendStaffMessage(db, shopId, sessionId, staffUser, body) {
  const session = await mustOpenSession(db, shopId, sessionId);
  const text = typeof body === 'string' ? body.trim().slice(0, MAX_BODY) : '';
  if (!text) throw new HttpError(400, 'EMPTY_MESSAGE', 'اكتب الرد أولًا');
  return appendMessage(db, session.id, 'staff', text, staffUser);
}

async function appendMessage(db, sessionId, sender, text, staffUser = null) {
  const id = 'CM-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const msg = {
    id,
    session_id: sessionId,
    sender,
    staff_user_id: staffUser ? staffUser.id : null,
    body: text,
    created_at: Date.now(),
  };
  await db.set('chat_messages', id, msg);
  const s = await db.get('chat_sessions', sessionId);
  if (s) await db.update('chat_sessions', sessionId, { last_message_at: msg.created_at, message_count: (s.message_count || 0) + 1 });
  return viewMessage(msg);
}

async function mustOpenSession(db, shopId, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.startsWith('CS-')) throw new HttpError(404, 'NOT_FOUND', 'المحادثة غير موجودة');
  const s = await db.get('chat_sessions', sessionId);
  if (!s || s.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المحادثة غير موجودة');
  if (s.status !== 'open') throw new HttpError(409, 'CHAT_CLOSED', 'هذه الجلسة أُغلقت وتبدأ محادثة جديدة عند الطلب');
  return s;
}

/** قائمة الجلسات المفتوحة للمحل — بعد تنظيف الخاملة، مع آخر رسالة كمعاينة */
async function listOpen(db, shopId) {
  await pruneExpired(db, shopId);
  // messages of this shop's open sessions only (this used to read every chat
  // message of every shop on the platform, on each 6 second staff poll)
  const cutoff = Date.now() - CHAT_IDLE_MS;
  const sessions = (await db.query('chat_sessions', [{ field: 'shop_id', value: shopId }]))
    .filter((s) => s.status === 'open' && (s.last_message_at || s.created_at) >= cutoff);
  const bySession = new Map();
  await Promise.all(sessions.map(async (s) => {
    bySession.set(s.id, await db.query('chat_messages', [{ field: 'session_id', value: s.id }]));
  }));
  return sessions
    .sort((a, b) => (b.last_message_at || b.created_at) - (a.last_message_at || a.created_at))
    .map((s) => {
      const msgs = (bySession.get(s.id) || []).sort((a, b) => a.created_at - b.created_at);
      const last = msgs[msgs.length - 1];
      return {
        ...viewSession(s),
        last_message: last ? { sender: last.sender, body: last.body.slice(0, 80), created_at: last.created_at } : null,
        unread_staff: msgs.filter((m) => m.sender === 'customer' && m.created_at > (s.staff_seen_at || 0)).length,
      };
    });
}

/** إغلاق الجلسة بعد محاسبة الزبون — حذف نهائي للجلسة ورسائلها (تبدأ جلسة جديدة بعدها) */
async function closeSession(db, shopId, sessionId) {
  const s = await db.get('chat_sessions', sessionId);
  if (!s || s.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المحادثة غير موجودة');
  await deleteSessionMessages(db, sessionId);
  await db.delete('chat_sessions', sessionId).catch(() => {});
  return { ok: true, deleted: true };
}

/** «شوهدت» — يخفض عداد غير المقروء للكاشير */
async function markSeen(db, shopId, sessionId) {
  const s = await db.get('chat_sessions', sessionId);
  if (!s || s.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'المحادثة غير موجودة');
  await db.update('chat_sessions', sessionId, { staff_seen_at: Date.now() });
  return { ok: true };
}

module.exports = {
  getOrCreateSession,
  findClientSession,
  sendCustomerMessage,
  sendStaffMessage,
  messagesSince,
  listOpen,
  closeSession,
  markSeen,
  viewSession,
  CHAT_IDLE_MS,
};
