'use strict';

/**
 * مصادقة الجلسات الموحدة (SEC-02 + SEC-03):
 * - token_version: أي تغيير أمني (كلمة مرور/2FA) يرفع العداد فيُبطل كل
 *   التوكنات القديمة فورًا (توكنات v1 القديمة بلا tv تُعامل tv=0).
 * - jti + user_sessions: سجل أجهزة + إبطال فردي (فوري على نفس النسخة،
 *   وخلال 60 ثانية كحد أقصى على باقي النسخ من الكاش المحلي).
 * - خمول 30 دقيقة يفرضه العميل (Redis مقصور على حدود مسارات المصادقة).
 * - MFA: مطلوب لأدوار owner/platform_admin عندما MFA_ENFORCED≠0
 *   (مسارات /api/auth لا تفرضه ليتاح إكمال الإعداد).
 */
const { verifyToken, bearerToken } = require('./auth');
const { HttpError } = require('./errors');
const authCache = require('./authCache');
const { jwtSecret } = require('./secrets');

const OK_TTL = 60000; // كاش صلاحية الجلسة الإيجابي
const okCache = new Map();
const revokedCache = new Map();
const lastSeenAt = new Map(); // خفض الكتابات: refresh آخر ظهور كل 60 ثانية (Redis) / 5 دقائق (db)

function cachesPrune() {
  if (okCache.size > 10000) okCache.clear();
  if (revokedCache.size > 10000) revokedCache.clear();
  if (lastSeenAt.size > 10000) lastSeenAt.clear();
}

function invalidate(jti) {
  okCache.delete(jti);
  revokedCache.set(jti, 1);
}

async function authenticate(ctx, req, { enforceMfa = false, kind = 'access' } = {}) {
  const { db, env } = ctx;
  const secret = jwtSecret(env);
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, 'UNAUTHORIZED', 'سجّل الدخول أولًا');
  const payload = verifyToken(token, secret);
  if (!payload || (payload.kind || 'access') !== kind)
    throw new HttpError(401, 'UNAUTHORIZED', 'انتهت الجلسة، سجّل الدخول من جديد');
  // المستخدم من كاش 30 ثانية؛ لو أي فحص رفض بيانات الكاش نقرا من القاعدة تاني قبل الرفض
  const checkUser = (user) => {
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', 'الحساب غير موجود');
    if (user.active === false) throw new HttpError(401, 'ACCOUNT_DISABLED', 'الحساب معطل — تواصل مع مالك المحل');

    // 1) إبطال شامل عبر token_version
    if ((payload.tv === undefined ? 0 : payload.tv) !== (user.token_version || 0))
      throw new HttpError(401, 'SESSION_INVALIDATED', 'أُغلقت هذه الجلسة (تغيرت بيانات الأمان) — سجّل الدخول من جديد');
  };
  let { value: user, cached } = await authCache.getUser(db, payload.sub);
  try {
    checkUser(user);
  } catch (err) {
    if (!cached) throw err;
    user = (await authCache.getUser(db, payload.sub, { fresh: true })).value;
    cached = false;
    checkUser(user);
  }

  // 2) فحص الجلسة الفردية (للتوكنات الجديدة التي تحمل jti)
  const now = Date.now();
  if (payload.jti) {
    cachesPrune();
    if (revokedCache.get(payload.jti) === 1)
      throw new HttpError(401, 'SESSION_INVALIDATED', 'أُغلقت هذه الجلسة — سجّل الدخول من جديد');
    let cachedUntil = okCache.get(payload.jti) || 0;
    if (cachedUntil < now) {
      const row = await db.get('user_sessions', payload.jti);
      if (!row || row.revoked_at) {
        invalidate(payload.jti);
        throw new HttpError(401, 'SESSION_INVALIDATED', 'أُغلقت هذه الجلسة — سجّل الدخول من جديد');
      }
      okCache.set(payload.jti, now + OK_TTL);
    }

    // 3) آخر ظهور في سجل الجلسة كل 5 دقائق (تدقيق فقط). الخمول بيفرضه العميل.
    // قرار التكلفة: Redis للمسارات الحساسة بس، فمفيش أمر Redis على كل طلب.
    const last = lastSeenAt.get(payload.jti) || 0;
    if (now - last > 300000) {
      lastSeenAt.set(payload.jti, now);
      db.update('user_sessions', payload.jti, { last_seen: now }).catch(() => {});
    }
  }

  // 4) فرض MFA على المالك وأدمن المنصة
  const mfaEnforcedEnv = (env.MFA_ENFORCED || '1') !== '0';
  const needsMfa = (u) => enforceMfa && mfaEnforcedEnv && (u.role === 'owner' || u.role === 'platform_admin') && !u.mfa_enabled;
  if (needsMfa(user) && cached) user = (await authCache.getUser(db, payload.sub, { fresh: true })).value || user;
  if (needsMfa(user))
    throw new HttpError(403, 'MFA_REQUIRED', 'التحقق بخطوتين مطلوب لهذا الحساب — أكمل الإعداد أولًا');

  return { user, payload };
}

/** إبطال جلسة واحدة: db + كاش النسخة الحالية */
function revokeSession(ctx, jti, row) {
  invalidate(jti);
  return ctx.db.update('user_sessions', jti, { revoked_at: Date.now() }).catch(() => {});
}

module.exports = { authenticate, revokeSession, invalidate };
