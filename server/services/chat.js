'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const publicSession = require('../lib/publicSession');

/**
 * محادثة الترابيزة (نداء النادل نصيًا) — جلسة تعيش زيارة الزبون كاملة:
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
  const cutoff = Date.now() - CHAT_IDLE_MS;
  const rows = await db.query('chat_sessions', [{ field: 'shop_id', value: shopId }]);
  for (const s of rows) {
    const last = s.last_message_at || s.created_at;
    if (s.status !== 'open' || last < cutoff) {
      await deleteSessionMessages(db, s.id);
      await db.delete('chat_sessions', s.id).catch(() => {});
    }
  }
}

async function deleteSessionMessages(db, sessionId) {
  const msgs = await db.query('chat_messages', [{ field: 'session_id', value: sessionId }]);
  for (const m of msgs) await db.delete('chat_messages', m.id).catch(() => {});
}

/** الجلسة المفتوحة للترابيزة أو إنشاء واحدة جديدة — رسائل الجلسة السابقة لا تظهر أبدًا */
async function getOrCreateSession(db, shop, tableNumber, clientToken) {
  await pruneExpired(db, shop.id);
  const rows = await db.query('chat_sessions', [
    { field: 'shop_id', value: shop.id },
    { field: 'table_number', value: tableNumber },
  ]);
  const open = rows.find((s) => s.status === 'open');
  if (open) {
    publicSession.requireMatch(clientToken, open.client_session_hash);
    return open;
  }
  const id = 'CS-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const token = publicSession.issue();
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
  return { ...session, client_token: token };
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
  const rows = await db.query('chat_messages', [{ field: 'session_id', value: sessionId }]);
  const min = Number(since) || 0;
  return rows
    .filter((m) => m.created_at > min)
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
  const session = await getOrCreateSession(db, shop, tableNumber, clientToken);
  if (session.client_token) throw new HttpError(403, 'CLIENT_SESSION_REQUIRED', 'افتح جلسة الطاولة أولًا');
  if (orderId && !session.order_ids.includes(orderId)) {
    const ord = await db.get('orders', orderId);
    if (!ord || ord.shop_id !== shop.id) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
    await db.update('chat_sessions', session.id, { order_ids: [...session.order_ids, orderId].slice(-20) });
  }
  return appendMessage(db, session.id, 'customer', text);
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
  const [sessions, allMsgs] = await Promise.all([
    db.query('chat_sessions', [{ field: 'shop_id', value: shopId }]),
    db.query('chat_messages', []),
  ]);
  const bySession = new Map();
  for (const m of allMsgs) {
    if (!bySession.has(m.session_id)) bySession.set(m.session_id, []);
    bySession.get(m.session_id).push(m);
  }
  return sessions
    .filter((s) => s.status === 'open')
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
  sendCustomerMessage,
  sendStaffMessage,
  messagesSince,
  listOpen,
  closeSession,
  markSeen,
  viewSession,
  CHAT_IDLE_MS,
};
