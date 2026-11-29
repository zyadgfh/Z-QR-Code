'use strict';

/**
 * قناة الصوت الحي عبر LiveKit (ميزة «نداء النادل» — WebRTC صوتي):
 * - توقيع رموز الدخول Access Tokens (JWT HS256) بمفاتيح البيئة — بلا اعتماديات خارجية.
 * - تتبع نداءات الترابيزة في قاعدة البيانات (call_requests) بحالة:
 *   pending → answered → closed، مع انتهاء تلقائي للنداءات القديمة.
 * - الغرف تتولد باسم لا يُخمَّن وتنتهي تلقائيًا لدى LiveKit عند فراغها (empty timeout)،
 *   فلا حاجة لأي نداء REST خارجي من الخادم — كل شيء محلي.
 *
 * الأمان: الرموز قصيرة العمر (10 دقائق) ومربوطة بغرفة واحدة؛ لا يُصدر رمز
 * إلا عبر المسارات المصادقة (الموظف) أو المحدودة بالمعدل (الزبون).
 */

const crypto = require('crypto');

const TOKEN_TTL_SEC = 600; // عمر الرمز: 10 دقائق — نداء الترابيزة قصير بطبيعته
const CALL_LIFETIME_MS = 30 * 60 * 1000; // نداء بلا إغلاق يعتبر منتهيًا بعد 30 دقيقة

function livekitConfigured(env) {
  return Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Access Token متوافق مع LiveKit (JWT HS256):
 * iss = مفتاح API، sub/jti = هوية المشارك، video = صلاحيات الغرفة.
 * صوتي بالكامل: نشر + استقبال + بيانات — ولا فيديو.
 */
function createToken(env, { identity, room, ttlSec = TOKEN_TTL_SEC }) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = {
    exp: now + Math.max(30, ttlSec),
    iss: env.LIVEKIT_API_KEY,
    nbf: now - 5,
    sub: identity,
    jti: identity,
    video: {
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };
  const payload = b64url(JSON.stringify(claims));
  const sig = crypto.createHmac('sha256', env.LIVEKIT_API_SECRET).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(sig)}`;
}

/** قراءة صلاحيات رمز لأغراض الاختبار فقط (بلا تحقق — لا تُستخدم للتصديق) */
function peekClaims(token) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

/** إنشاء نداء ترابيزة جديد — يعيد معرف الطلب واسم الغرفة ورمز الزبون */
async function createCall(db, env, shop, { tableNumber = null, orderId = null } = {}) {
  const id = 'CR-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const room = `call_${shop.slug}_${crypto.randomBytes(6).toString('hex')}`;
  const identity = `cust_${crypto.randomBytes(4).toString('hex')}`;
  const call = {
    id,
    shop_id: shop.id,
    room,
    table_number: tableNumber || null,
    order_id: orderId || null,
    status: 'pending',
    created_at: Date.now(),
    answered_at: null,
    closed_at: null,
    staff_user_id: null,
  };
  await db.set('call_requests', id, call);
  const token = createToken(env, { identity, room });
  return { id, room, token, ws_url: env.LIVEKIT_URL };
}

/** رمز الموظف لنفس الغرفة بعد «الرد» */
async function answerCall(db, env, shopId, callId, staffUser) {
  if (typeof callId !== 'string' || !callId.startsWith('CR-')) throw new Error('NOT_FOUND');
  const call = await db.get('call_requests', callId);
  if (!call || call.shop_id !== shopId) throw new Error('NOT_FOUND');
  if (call.status === 'closed') throw new Error('CALL_CLOSED');
  if (call.status === 'answered' && Date.now() - (call.answered_at || 0) > CALL_LIFETIME_MS) throw new Error('CALL_EXPIRED');
  const patch = { status: 'answered', answered_at: Date.now(), staff_user_id: staffUser.id };
  if (call.status !== 'answered') await db.update('call_requests', callId, patch);
  const token = createToken(env, { identity: `staff_${staffUser.id.slice(0, 8)}_${callId.slice(3, 11)}`, room: call.room });
  return { id: call.id, room: call.room, token, ws_url: env.LIVEKIT_URL, table_number: call.table_number, order_id: call.order_id };
}

/** نداءات المحل النشطة (معلّقة أو مُجابة ولم تنته) — الأحدث أولًا */
async function listActive(db, shopId) {
  const rows = await db.query('call_requests', [{ field: 'shop_id', value: shopId }]);
  const cutoff = Date.now() - CALL_LIFETIME_MS;
  return rows
    .filter((c) => c.status !== 'closed' && c.created_at >= cutoff)
    .sort((a, b) => b.created_at - a.created_at)
    .map((c) => ({
      id: c.id,
      room: c.room,
      table_number: c.table_number,
      order_id: c.order_id,
      status: c.status,
      created_at: c.created_at,
    }));
}

/** إغلاق نداء (من الزبون أو الموظف) — معرف غير صحيح أو مفقود = لا شيء (آمن) */
async function closeCall(db, shopId, callId) {
  if (typeof callId !== 'string' || !callId.startsWith('CR-')) return { ok: true, closed: false };
  const call = await db.get('call_requests', callId);
  if (!call || (shopId && call.shop_id !== shopId)) return { ok: true, closed: false };
  if (call.status !== 'closed') await db.update('call_requests', callId, { status: 'closed', closed_at: Date.now() });
  return { ok: true, closed: true };
}

module.exports = { createToken, peekClaims, createCall, answerCall, listActive, closeCall, livekitConfigured, TOKEN_TTL_SEC };
