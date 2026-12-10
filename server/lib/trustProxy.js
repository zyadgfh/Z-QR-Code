'use strict';

/**
 * ضبط `trust proxy` من البيئة (SEC-05).
 *
 * المشكلة: القيمة كانت ثابتة 1. على Vercel/Render ده صح (البروكسي بيضبط
 * X-Forwarded-For)، لكن على VPS أو `npm start` مكشوف مباشرة كان أي عميل يزوّر
 * الترويسة فياخد IP وهمي ويتجاوز كل حدود المعدل (الطلبات والدخول والذكاء الاصطناعي).
 *
 * الحل: صريح من البيئة، وافتراضي آمن:
 *   - TRUST_PROXY مضبوط ← يُستخدم كما هو (0/false = مفيش ثقة، رقم = عدد قفزات، true).
 *   - غير مضبوط ومعانا منصة بروكسي معروفة (Vercel/Render/Fly) ← 1 (السلوك القديم).
 *   - غير مضبوط وغير معروف ← false.
 */

const PROXY_PLATFORM_FLAGS = ['VERCEL', 'VERCEL_URL', 'NOW_REGION', 'RENDER', 'FLY_APP_NAME'];

function resolveTrustProxy(env = process.env) {
  const raw = env && env.TRUST_PROXY;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    const v = String(raw).trim().toLowerCase();
    if (['false', '0', 'no', 'off'].includes(v)) return false;
    if (['true', 'yes', 'on'].includes(v)) return true;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : false;
  }
  const onProxyPlatform = PROXY_PLATFORM_FLAGS.some((k) => Boolean(env && env[k]));
  return onProxyPlatform ? 1 : false;
}

module.exports = { resolveTrustProxy, PROXY_PLATFORM_FLAGS };
