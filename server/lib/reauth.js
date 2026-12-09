'use strict';

/**
 * إعادة مصادقة حديثة (SEC-07).
 *
 * أي تغيير أمني (بدء إعداد 2FA، توليد أكواد استرداد) لازم يتطلب إثبات هوية
 * جديد. العميل الحالي (Flutter) بيبدأ الإعداد مباشرة بعد الدخول ومش بيبعت
 * كلمة المرور، فتغيير الإلزام كان هيكسر آخر إصدارين من التطبيق. الحل المتوافق:
 *   - لو العميل بعت كلمة المرور ← تتحقق في الخادم (المسار الأقوى).
 *   - لو مبعتهاش ← نقبل جلسة عمرها أقل من نافذة قصيرة، وبعدها نرفض
 *     REAUTH_REQUIRED. ده يقفل توكن مسروق قديم (الجلسة 12 ساعة) بدون كسر التطبيق.
 */

const DEFAULT_REAUTH_WINDOW_MS = 10 * 60 * 1000;

function isRecentAuth(payload, { now = Date.now(), windowMs = DEFAULT_REAUTH_WINDOW_MS } = {}) {
  // في هذا المشروع `iat` و`exp` بالمللي ثانية (server/lib/auth.js: signToken يستخدم Date.now())
  const iat = Number(payload && payload.iat);
  if (!Number.isFinite(iat) || iat <= 0) return false;
  const ageMs = now - iat;
  return ageMs >= 0 && ageMs <= windowMs;
}

module.exports = { isRecentAuth, DEFAULT_REAUTH_WINDOW_MS };
