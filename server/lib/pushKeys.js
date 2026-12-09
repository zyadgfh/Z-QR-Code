'use strict';

/**
 * مفاتيح Web Push (VAPID).
 *
 * مش لازم أي حساب خارجي: لو VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY مش مضبوطين في
 * الاستضافة، بنشتق زوج مفاتيح P-256 ثابت من JWT_SECRET (اللي أصلاً موجود).
 * النتيجة: نفس المفاتيح على كل نشر، والاشتراكات القديمة تفضل شغالة — إلا لو
 * JWT_SECRET نفسه اتغيّر، وساعتها الأجهزة بتعيد الاشتراك.
 *
 * ملاحظة: المفتاح الخاص مش سر مستقل هنا؛ أمانه = أمان JWT_SECRET نفسه، وهو
 * نفس مستوى أمان جلسات كل المستخدمين.
 */

const crypto = require('node:crypto');

const TAG = 'zqr-vapid-v1';
const SUBJECT_FALLBACK = 'mailto:support@qrmenu.app';

function derive(secret) {
  const s = String(secret || '');
  if (!s) return null;
  for (let i = 0; i < 8; i += 1) {
    const d = crypto.createHash('sha256').update(`${TAG}:${i}:${s}`).digest();
    const ecdh = crypto.createECDH('prime256v1');
    try {
      ecdh.setPrivateKey(d);
    } catch {
      continue; // سكالر خارج المنحنى — نجرّب الملح اللي بعده
    }
    return {
      publicKey: ecdh.getPublicKey().toString('base64url'),
      privateKey: d.toString('base64url'),
      source: 'derived',
    };
  }
  return null;
}

/** مفاتيح جاهزة للاستخدام، أو null لو مفيش لا env ولا JWT_SECRET */
function resolve(env = {}) {
  const subject = env.VAPID_SUBJECT || SUBJECT_FALLBACK;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject, source: 'env' };
  }
  const d = derive(env.JWT_SECRET);
  return d ? { ...d, subject } : null;
}

module.exports = { resolve, derive, TAG };
