'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { signToken, verifyToken, bearerToken } = require('../lib/auth');
const { jwtSecret } = require('../lib/secrets');
const audit = require('./audit');

/**
 * انتحال دعم مسجَّل بالكامل (المرحلة 3، البند 4).
 *
 * أدمن المنصة بيفتح لوحة كافيه عشان يساعد: بنعمل جلسة **للقراءة فقط** مربوطة
 * بمحل واحد وبتنتهي بعدد دقائق محدد. كل جلسة ليها وثيقة في
 * `impersonation_sessions` (مين، أنهي محل، إمتى، وكام دقيقة)، وبدايتها ونهايتها
 * بيتسجلوا في `audit_log` على المحل نفسه — يعني صاحب الكافيه بيشوفها في سجل
 * التدقيق بتاعه.
 *
 * قرار تكلفة مقصود: ما بنكتبش صف تدقيق لكل طلب أثناء الجلسة (ده كان هيحرق حصة
 * Firestore على قراءة صفحة واحدة). اللي بيتسجل هو الجلسة نفسها بمدةها، وأي حدث
 * تدقيق بيحصل أثناءها بياخد `impersonated_by` تلقائيًا من services/audit.js.
 *
 * الأمان: التوكن نوعه `impersonate` مش `access`، فكل مسارات المنصة والمصادقة
 * بترفضه (authenticate بيتحقق من kind)، ومسارات المحل بتسمح بـGET/HEAD فقط.
 */

const DEFAULT_MINUTES = 20;
const MIN_MINUTES = 1;
const MAX_MINUTES = 60;
const MAX_ACTIVE_PER_SHOP = 5;

function minutesOf(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_MINUTES;
  return Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, Math.round(n)));
}

function reasonOf(v) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, 200);
}

/** المدة الفعلية: النهاية الصريحة، أو وقت الانتهاء لو الجلسة خلصت لوحدها */
function durationOf(session) {
  const end = session.ended_at || Math.min(Date.now(), session.expires_at);
  return Math.max(0, end - session.started_at);
}

function view(session) {
  return {
    id: session.id,
    shop_id: session.shop_id,
    shop_name: session.shop_name || '',
    admin_email: session.admin_email,
    reason: session.reason || '',
    minutes: session.minutes,
    started_at: session.started_at,
    expires_at: session.expires_at,
    ended_at: session.ended_at || null,
    ended_reason: session.ended_reason || null,
    active: !session.ended_at && Date.now() < session.expires_at,
    duration_ms: durationOf(session),
  };
}

async function start(ctx, { shop, admin, minutes, reason }) {
  const { db, env } = ctx;
  const mins = minutesOf(minutes);
  const why = reasonOf(reason);
  const now = Date.now();
  const id = 'imp_' + crypto.randomUUID();
  const session = {
    id,
    shop_id: shop.id,
    shop_name: shop.name || '',
    admin_user_id: admin.id,
    admin_email: admin.email || '',
    reason: why,
    minutes: mins,
    started_at: now,
    expires_at: now + mins * 60 * 1000,
    ended_at: null,
    ended_reason: null,
  };
  await db.set('impersonation_sessions', id, session);
  const token = signToken(admin.id, jwtSecret(env), {
    expiresMs: mins * 60 * 1000,
    kind: 'impersonate',
    jti: id,
    extra: { shop_id: shop.id },
  });
  await audit.log(
    db,
    { shop_id: shop.id, user_id: admin.id, email: admin.email || null, role: 'platform_admin' },
    'support.impersonation.start',
    `${mins} min${why ? ' · ' + why : ''}`,
    { entity: 'impersonation', entity_id: id, after: { minutes: mins, reason: why } }
  );
  return { token, session: view(session) };
}

/**
 * قراءة جلسة انتحال من الطلب. `null` لو التوكن مش توكن انتحال (بنسيب
 * المصادقة العادية تكمل). بترمي 401 لو التوكن انتحال لكن جلسة انتهت أو اتقفلت.
 */
async function fromRequest(ctx, req) {
  const token = bearerToken(req);
  if (!token) return null;
  const payload = verifyToken(token, jwtSecret(ctx.env));
  if (!payload || payload.kind !== 'impersonate') return null;
  const session = payload.jti ? await ctx.db.get('impersonation_sessions', payload.jti) : null;
  if (!session) throw new HttpError(401, 'IMPERSONATION_ENDED', 'جلسة الدعم انتهت — سجّل الدخول من جديد');
  if (session.ended_at) throw new HttpError(401, 'IMPERSONATION_ENDED', 'جلسة الدعم اتقفلت — سجّل الدخول من جديد');
  if (Date.now() >= session.expires_at) {
    // إغلاق كسول لمرة واحدة: الوثيقة بتتقفل عند أول محاولة بعد الانتهاء
    await ctx.db
      .update('impersonation_sessions', session.id, { ended_at: session.expires_at, ended_reason: 'expired' })
      .catch(() => {});
    throw new HttpError(401, 'IMPERSONATION_EXPIRED', 'جلسة الدعم انتهت — سجّل الدخول من جديد');
  }
  return {
    session,
    member: {
      shop_id: session.shop_id,
      role: 'owner',
      user_id: session.admin_user_id,
      email: session.admin_email,
      impersonated_by: session.admin_email,
      imp_id: session.id,
    },
    user: { id: session.admin_user_id, email: session.admin_email, role: 'platform_admin', active: true },
  };
}

async function end(ctx, { id, admin, reason = 'admin' }) {
  const session = await ctx.db.get('impersonation_sessions', String(id));
  if (!session) throw new HttpError(404, 'NOT_FOUND', 'جلسة الدعم غير موجودة');
  if (session.ended_at) return view(session);
  const now = Date.now();
  const endedAt = Math.min(now, session.expires_at);
  const next = await ctx.db.update('impersonation_sessions', session.id, {
    ended_at: endedAt,
    ended_reason: reason,
    ended_by: (admin && admin.email) || null,
  });
  await audit.log(
    ctx.db,
    { shop_id: session.shop_id, user_id: (admin && admin.id) || null, email: (admin && admin.email) || null, role: 'platform_admin' },
    'support.impersonation.end',
    `${Math.round(durationOf(next) / 1000)} s`,
    { entity: 'impersonation', entity_id: session.id, after: { duration_ms: durationOf(next), ended_reason: reason } }
  );
  return view(next);
}

/** جلسات محل واحد — دي اللي صاحب الكافيه بيشوفها */
async function listForShop(db, shopId, limit = 20) {
  const rows = await db.queryOrdered(
    'impersonation_sessions',
    [{ field: 'shop_id', value: shopId }],
    { orderBy: 'started_at', direction: 'desc', limit: Math.min(50, Math.max(1, Number(limit) || 20)) }
  );
  return rows.map(view);
}

/** آخر الجلسات على كل المحلات — لوحة المنصة */
async function listRecent(db, { shopId, limit = 20 } = {}) {
  const filters = shopId ? [{ field: 'shop_id', value: shopId }] : [];
  const rows = await db.queryOrdered('impersonation_sessions', filters, {
    orderBy: 'started_at',
    direction: 'desc',
    limit: Math.min(50, Math.max(1, Number(limit) || 20)),
  });
  return rows.map(view);
}

async function activeCountForShop(db, shopId) {
  const rows = await db.queryOrdered(
    'impersonation_sessions',
    [{ field: 'shop_id', value: shopId }],
    { orderBy: 'started_at', direction: 'desc', limit: MAX_ACTIVE_PER_SHOP }
  );
  return rows.filter((s) => !s.ended_at && Date.now() < s.expires_at).length;
}

module.exports = {
  DEFAULT_MINUTES,
  MAX_MINUTES,
  start,
  fromRequest,
  end,
  listForShop,
  listRecent,
  activeCountForShop,
  view,
  durationOf,
};
