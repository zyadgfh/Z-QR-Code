'use strict';

/**
 * مفاتيح التكرار (idempotency) — نقرة مزدوجة أو إعادة محاولة شبكة ما تعملش
 * طلبين ولا تخصم مرتين.
 *
 * العميل بيبعت مفتاحًا ثابتًا لنفس العملية (`Idempotency-Key` أو
 * `idempotency_key`). بنخزّن نتيجة العملية مع المفتاح داخل نفس المعاملة التي
 * أنشأت الطلب/الدفعة، فأي إعادة محاولة — حتى المتزامنة — بترجع نفس الرد
 * الأصلي، ووثيقة المفتاح نفسها هي القفل: معرّفها مشتق من (النطاق، المحل،
 * المفتاح) فمحاولتان متزامنتان ما ينجحوش مع بعض.
 */

const crypto = require('crypto');

const COLLECTION = 'idempotency_keys';
/** نافذة الاحتفاظ بالرد: إعادة المحاولة بعدها عملية جديدة */
const TTL_MS = 24 * 60 * 60 * 1000;

/** مفتاح العميل: 8 إلى 128 حرفًا من حروف آمنة — غير كده يعتبر غائبًا */
function normalizeKey(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) return null;
  return key;
}

function docId(scope, shopId, key) {
  return crypto.createHash('sha256').update(`${scope}:${shopId}:${key}`).digest('hex').slice(0, 48);
}

/** هل الخطأ «الوثيقة موجودة بالفعل» (ذاكرة أو Firestore)؟ */
function isAlreadyExists(err) {
  if (!err) return false;
  if (err.code === 'ALREADY_EXISTS' || err.code === 6) return true;
  return /already exists/i.test(String(err.message || ''));
}

/** الرد المخزَّن لمفتاح، أو null لو مفيش أو انتهت نافذته */
async function replay(db, scope, shopId, key, now = Date.now()) {
  if (!key) return null;
  const row = await db.get(COLLECTION, docId(scope, shopId, key));
  if (!row || !row.response) return null;
  if (row.expires_at && now >= row.expires_at) return null;
  return { ...row.response, idempotent_replay: true };
}

/** تسجيل المفتاح مع رده داخل معاملة قائمة (القراءات لازم تكون قبلها) */
function record(tx, scope, shopId, key, response, now = Date.now()) {
  if (!key) return;
  tx.create(COLLECTION, docId(scope, shopId, key), {
    shop_id: shopId,
    scope,
    key,
    response,
    created_at: now,
    expires_at: now + TTL_MS,
  });
}

module.exports = { COLLECTION, TTL_MS, normalizeKey, docId, isAlreadyExists, replay, record };
