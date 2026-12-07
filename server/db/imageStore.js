'use strict';

/**
 * مخزن صور عام بديل لـFirebase Storage.
 *
 * بعض المشاريع بتشتغل من غير bucket حقيقي على Storage (الحساب لسه ما فعّلش
 * Firebase Storage، أو الـbucket اتقفل)، وساعتها رفع صور الأصناف يفشل بـ
 * "The specified bucket does not exist". الحل هنا: نحفظ الصورة في Firestore
 * على أجزاء (كل مستند أقل من سقف 1MB) ونقدّمها من مسار عام مخزّن مؤقتًا.
 *
 * الشكل ثابت عشان يقدر أي مخزن تاني (Storage أو غيره) يحل محله بعدين:
 * نفس saveImage يرجّع رابط، والرابط يتقدّم من /api/public/images/<key>.
 */

const crypto = require('crypto');

/** أقصى حجم بيانات في المستند الواحد أقل من سقف Firestore (1MB) بهامش أمان */
const CHUNK_BYTES = 512 * 1024;

/** مفتاح عشوائي غير قابل للتخمين — الصور عامة لكن مش مفهرسة */
function newImageKey() {
  return 'im' + crypto.randomBytes(12).toString('base64url');
}

function isImageKey(key) {
  return typeof key === 'string' && /^im[A-Za-z0-9_-]{8,64}$/.test(key);
}

/** يقسّم الصورة لأجزاء؛ صورة فاضية ترجّع جزء فاضي واحد */
function chunkBuffer(buffer, size = CHUNK_BYTES) {
  const raw = Buffer.from(buffer || Buffer.alloc(0));
  const step = Number(size) > 0 ? Number(size) : CHUNK_BYTES;
  const out = [];
  for (let i = 0; i < raw.length; i += step) out.push(raw.subarray(i, i + step));
  return out.length ? out : [Buffer.alloc(0)];
}

/** يرجّع الأجزاء (base64) لصورة واحدة */
function joinChunks(chunks) {
  return Buffer.concat((chunks || []).map((c) => Buffer.from(String(c || ''), 'base64')));
}

function publicImagePath(key) {
  return `/api/public/images/${key}`;
}

module.exports = { CHUNK_BYTES, newImageKey, isImageKey, chunkBuffer, joinChunks, publicImagePath };
