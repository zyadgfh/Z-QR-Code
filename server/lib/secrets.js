'use strict';

/**
 * مصدر واحد لأسرار الخادم (SEC-13).
 *
 * قبل كده كان في كل ملف سر احتياطي مكتوب في الكود ('dev-secret-change-me'
 * و'qm-pepper'). لو أي بيئة اشتغلت من غير المتغيرات (preview / staging / VPS
 * محلي)، كانت كل الجلسات وأكواد الاسترداد تُوقَّع بسر معروف لأي حد قرأ المستودع
 * العام. هنا:
 *   - لو المتغير مضبوط ← يُستخدم كما هو.
 *   - في الإنتاج ← غيابه خطأ صريح، لا سر افتراضي.
 *   - خارج الإنتاج (اختبار/تطوير) ← سر عشوائي لكل عملية، مش ثابت في الكود.
 *
 * ملاحظة مقصودة: MFA_PEPPER يرجع إلى JWT_SECRET عند غيابه (سلوك قائم ومُختبر)،
 * لكنه لا يرجع أبدًا إلى نص ثابت.
 */

const crypto = require('node:crypto');

let ephemeral = null;

/** سر عشوائي واحد لكل عملية تشغيل — يمنع أي سر ثابت معروف في الكود */
function ephemeralSecret() {
  if (!ephemeral) ephemeral = crypto.randomBytes(32).toString('hex');
  return ephemeral;
}

function isProduction(env = process.env) {
  return String((env && env.NODE_ENV) || process.env.NODE_ENV || '') === 'production';
}

/** سر توقيع الجلسات */
function jwtSecret(env = process.env) {
  const value = String((env && env.JWT_SECRET) || '');
  if (value) return value;
  if (isProduction(env))
    throw new Error('JWT_SECRET مطلوب في الإنتاج — لا يوجد سر افتراضي (SEC-13)');
  return ephemeralSecret();
}

/** فلفل أكواد 2FA والاسترداد والولاء */
function mfaPepper(env = process.env) {
  const explicit = String((env && env.MFA_PEPPER) || '');
  if (explicit) return explicit;
  const jwt = String((env && env.JWT_SECRET) || '');
  if (jwt) return jwt;
  if (isProduction(env))
    throw new Error('MFA_PEPPER أو JWT_SECRET مطلوب في الإنتاج — لا يوجد سر افتراضي (SEC-13)');
  return ephemeralSecret();
}

module.exports = { jwtSecret, mfaPepper, isProduction };
