'use strict';

const crypto = require('crypto');

/**
 * سياسة الاحتفاظ بالبيانات (INC-05): حذف دوري للبيانات المنتهية أو القديمة.
 * كل قاعدة استعلام نطاق على حقل واحد (فهرس Firestore التلقائي يكفي) مع حد لكل تشغيل،
 * فالتشغيل اليومي يلحق بالمتراكم تدريجيًا دون تجاوز مهلة الدالة.
 */
const DAY = 24 * 60 * 60 * 1000;
const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000; // = ACCESS_TTL في routes/auth.js

function rules(env = {}, now = Date.now()) {
  const days = (name, def) => {
    const n = Math.floor(Number(env[name]));
    return Number.isFinite(n) && n >= 1 ? n : def;
  };
  return [
    // رموز MFA المستهلكة: لا قيمة لها بعد انتهاء صلاحية التوكن نفسه
    { collection: 'used_mfa_tokens', field: 'expires_at', before: now },
    // جلسات استرداد الولاء (15 دقيقة) وروابط ربط تيليجرام المنتهية
    { collection: 'loyalty_sessions', field: 'expires_at', before: now },
    { collection: 'loyalty_tg_links', field: 'expires_at', before: now },
    // عدّادات حصص الذكاء الاصطناعي اليومية (بتنتهي بعد 3 أيام)
    { collection: 'ai_usage', field: 'expires_at', before: now },
    // عدّادات المعدل المشتركة: النافذة خلصت (أطولها ساعة)، والمستند فيه HMAC بس
    { collection: 'rate_limits', field: 'expires_at', before: now, limit: 2000 },
    // جلسات اللوحة: التوكن مطلق 12 ساعة، فالسجل بعد ذلك (+يوم هامش) ميت حتمًا
    { collection: 'user_sessions', field: 'created_at', before: now - SESSION_LIFETIME_MS - DAY },
    // سجل التدقيق وإشعارات المنصة: مدة قابلة للضبط
    { collection: 'audit_log', field: 'created_at', before: now - days('AUDIT_RETENTION_DAYS', 365) * DAY },
    { collection: 'platform_notifications', field: 'created_at', before: now - days('PLATFORM_NOTIFICATION_RETENTION_DAYS', 90) * DAY },
  ];
}

async function runRetention(db, { env = {}, now = Date.now(), limitPerCollection = 400 } = {}) {
  const results = {};
  for (const rule of rules(env, now)) {
    const limit = rule.limit || limitPerCollection;
    try {
      const rows = await db.queryOrdered(rule.collection, [{ field: rule.field, op: '<', value: rule.before }], {
        orderBy: rule.field,
        direction: 'asc',
        limit,
      });
      let deleted = 0;
      for (let i = 0; i < rows.length; i += 50) {
        const chunk = rows.slice(i, i + 50);
        const done = await Promise.all(chunk.map((r) => db.delete(rule.collection, r.id).then(() => 1, () => 0)));
        deleted += done.reduce((a, b) => a + b, 0);
      }
      results[rule.collection] = { deleted, more: rows.length === limit };
    } catch (err) {
      // نص الخطأ الداخلي (قاعدة بيانات/شبكة) يبقى في السجل — الرد يحمل رمزًا فقط
      require('../lib/monitor').logServerError(`retention:${rule.collection}`, err);
      results[rule.collection] = { deleted: 0, error: 'RETENTION_STEP_FAILED' };
    }
  }
  return results;
}

/** Vercel Cron يرسل Authorization: Bearer <CRON_SECRET> عند ضبط المتغير. بدونه المسار مغلق. */
function cronAuthorized(req, env = {}) {
  const secret = String(env.CRON_SECRET || '');
  if (secret.length < 16) return false;
  const got = String(req.headers.authorization || '');
  const want = `Bearer ${secret}`;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { runRetention, cronAuthorized, rules };
