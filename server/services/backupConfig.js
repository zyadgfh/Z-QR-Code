'use strict';

/**
 * إعدادات النسخ الاحتياطي وقت التشغيل.
 *
 * الهدف: مفيش خطوة Vercel. كل اللي ينفع يتقرأ من إعدادات المنصة (Firestore) بيتقرأ
 * منها، والباقي بيتحسب:
 *   - GOOGLE_OAUTH_CLIENT_ID / SECRET: من إعدادات المنصة (السوبر أدمن بيدخلهم).
 *     السر بيتخزن مشفّر بمفتاح الخزنة، وعمره ما بيرجع في أي رد.
 *   - BACKUP_TOKEN_KEY: لو مش موجود، بيتشتق من JWT_SECRET (اللي أصلاً مضبوط في Vercel)
 *     بوسم إصدار ثابت، فمفيش سر جديد لازم يتضبط في الاستضافة.
 *   - رابط الرجوع: من رأس الطلب (host + x-forwarded-proto) لو مش متسجل.
 *   - BACKUP_ENABLED / BACKUP_CRON_LIMIT: من الإعدادات، والافتراضي مقفول و5 محلات.
 *
 * ملاحظة تشغيلية: لو اتضبط BACKUP_TOKEN_KEY لاحقًا بعد ما التوكنات اتشفرت بالمفتاح
 * المشتق، التوكنات القديمة تبقى غير قابلة للفك — الحل إن صاحب الكافيه يعيد الربط.
 */

const crypto = require('node:crypto');
const tokenVault = require('../lib/tokenVault');

const REDIRECT_PATH = '/api/backup/drive/callback';
const DERIVED_TAG = 'zqr-backup-key-v1';

/** مفتاح الخزنة الفعلي: BACKUP_TOKEN_KEY لو موجود، وإلا مشتق من JWT_SECRET */
function tokenKey(env = {}) {
  const explicit = String(env.BACKUP_TOKEN_KEY || '');
  if (explicit.length >= tokenVault.MIN_SECRET) return explicit;
  const jwt = String(env.JWT_SECRET || '');
  if (!jwt) return '';
  return crypto.createHash('sha256').update(`${DERIVED_TAG}:${jwt}`).digest('hex');
}

/** env مصغّر فيه مفتاح الخزنة المحسوب — بيمشي على tokenVault زي ما هو */
function vaultEnv(env = {}) {
  return { ...env, BACKUP_TOKEN_KEY: tokenKey(env) };
}

function baseUrlFromRequest(req) {
  if (!req) return '';
  const proto = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  if (!host) return '';
  return `${proto}://${host}`;
}

function redirectUri(env = {}, req = null) {
  const explicit = String(env.GOOGLE_OAUTH_REDIRECT_URL || '').trim();
  if (explicit) return explicit;
  const base = String(env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '') || baseUrlFromRequest(req);
  return base ? `${base}${REDIRECT_PATH}` : '';
}

/**
 * env محسوب للنسخ الاحتياطي: بيزوّد على env الحقيقي القيم اللي جاية من إعدادات المنصة.
 * مفيش سر بيرجع هنا للواجهة — ده استخدام داخلي للسيرفر بس.
 */
async function resolve(db, env = {}, req = null) {
  let raw = {};
  try {
    raw = (await db.get('platform_settings', 'default')) || {};
  } catch {
    raw = {};
  }
  const keyEnv = vaultEnv(env);

  let clientSecret = String(env.GOOGLE_OAUTH_CLIENT_SECRET || '');
  if (!clientSecret && raw.google_oauth_client_secret_enc) {
    try {
      clientSecret = tokenVault.decrypt(keyEnv, raw.google_oauth_client_secret_enc);
    } catch {
      clientSecret = '';
    }
  }

  const enabled = String(env.BACKUP_ENABLED || '') === '1' || raw.backup_enabled === true;
  const limit = Math.max(1, Math.min(20, Number(env.BACKUP_CRON_LIMIT) || Number(raw.backup_cron_limit) || 5));

  return {
    ...env,
    BACKUP_TOKEN_KEY: keyEnv.BACKUP_TOKEN_KEY,
    GOOGLE_OAUTH_CLIENT_ID: String(env.GOOGLE_OAUTH_CLIENT_ID || raw.google_oauth_client_id || '').trim(),
    GOOGLE_OAUTH_CLIENT_SECRET: clientSecret.trim(),
    GOOGLE_OAUTH_REDIRECT_URL: redirectUri(env, req),
    BACKUP_ENABLED: enabled ? '1' : '0',
    BACKUP_CRON_LIMIT: String(limit),
  };
}

module.exports = { resolve, tokenKey, vaultEnv, redirectUri, baseUrlFromRequest, REDIRECT_PATH, DERIVED_TAG };
