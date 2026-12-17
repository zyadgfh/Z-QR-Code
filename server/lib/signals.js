'use strict';

const crypto = require('crypto');

/**
 * إشارات التغيير اللحظية (قرار grillme للتكلفة، البند 5).
 *
 * كل نطاق (كافيه، طلب، ترابيزة) له مستند صغير `signals/<id>` فيه رقم نسخة عشوائي بس، بدون أي بيانات.
 * السيرفر يغيّر الرقم مع كل كتابة على المجموعات المراقبة، والمتصفح يسمع للمستند مباشرة من Firestore
 * (onSnapshot) ومايطلبش الـ API إلا لما يحصل تغيير فعلي. بكده بنستغنى عن بث SSE اللي كان بيخلي
 * سيرفر Vercel شغال طول الوقت، وعن الاستطلاع كل كام ثانية.
 *
 * المعرّف HMAC بسر السيرفر، فمحدش يقدر يخمنه أو يسمع لكافيه مش بتاعه. والقواعد بتسمح بـ get بس
 * (لا list ولا write)، يعني مفيش طريقة لاستعراض المستندات.
 */

let secret = 'qm-dev-signal-secret';

function configure(value) {
  if (value) secret = String(value);
}

function signalId(key) {
  return crypto.createHmac('sha256', secret).update('signal:' + String(key)).digest('base64url').slice(0, 32);
}

// كل نوع له إشارة منفصلة للوحة، عشان نداء ويتر مثلًا مايخليش شاشة الطلبات تعيد التحميل
const KIND = {
  orders: 'orders', staff_alerts: 'alerts', waiter_calls: 'waiter', chat_sessions: 'chat',
  floor_plans: 'floor', customer_sessions: 'floor', reservations: 'floor', session_splits: 'floor',
};
const WATCHED = new Set(Object.keys(KIND));

// orders:<shopId> هو نفسه مفتاح ETag لقائمة الطلبات (GET /api/shop/orders)
const shopKey = (shopId, kind = 'orders') => `${kind}:${shopId}`;
const orderKey = (orderId) => `order:${orderId}`;
const tableKey = (shopId, table) => `table:${shopId}:${table}`;

/** المفاتيح اللي لازم تتحدث لما مستند في المجموعة دي يتكتب */
function keysFor(c, doc) {
  if (!WATCHED.has(c) || !doc || !doc.shop_id || (c === 'customer_sessions' && !doc.table_number)) return [];
  const keys = [shopKey(doc.shop_id, KIND[c])];
  if (c === 'orders' && doc.id) keys.push(orderKey(doc.id));
  // الزبون على الترابيزة بيسمع لنداء الويتر والشات بتوعه
  if ((c === 'waiter_calls' || c === 'chat_sessions') && doc.table_number != null) keys.push(tableKey(doc.shop_id, doc.table_number));
  return keys;
}

// تحديثات مالهاش أثر عند حد تاني (علامة "اتقرت" بتاعة الموظف): لو اتبعتت إشارة عليها، فتح المحادثة
// بيبعت seen، والـ seen بيبعت إشارة، والإشارة بتعيد التحميل... حلقة مالهاش آخر
const QUIET = { chat_sessions: new Set(['staff_seen_at']), customer_sessions: new Set(['last_seen_at']) };

function quietPatch(c, patch) {
  const q = QUIET[c];
  if (!q || !patch) return false;
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => q.has(k));
}

/** معرّفات إشارات اللوحة لكافيه */
function shopSignals(shopId) {
  const out = {};
  for (const kind of new Set(Object.values(KIND))) out[kind] = signalId(shopKey(shopId, kind));
  return out;
}

module.exports = { configure, signalId, keysFor, quietPatch, shopSignals, isWatched: (c) => WATCHED.has(c), shopKey, orderKey, tableKey };
