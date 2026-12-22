'use strict';

/**
 * تحديد المعدل على طبقتين:
 * 1) عدّاد في ذاكرة النسخة (نافذة منزلقة) — بيرفض السيل فورًا بلا أي قراية من القاعدة.
 * 2) عدّاد مشترك بين كل النسخ في قاعدة البيانات (lib/rateStore.js) — بيقفل فجوة
 *    تجاوز الحدود بتوزيع الحمل على نسخ serverless متعددة.
 * عطل القاعدة ← الطبقة الأولى بتكمل لوحدها (توافر أولًا).
 */

const buckets = new Map();

function memoryAllow(req, key, windowMs, max) {
  const scoped = `${req.app.get('qm_app_id')}:${key}`;
  const now = Date.now();
  let arr = buckets.get(scoped);
  if (!arr) {
    arr = [];
    buckets.set(scoped, arr);
  }
  while (arr.length && now - arr[0] >= windowMs) arr.shift();
  if (arr.length >= max) return false;
  arr.push(now);
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) {
      if (!v.length || now - v[v.length - 1] >= windowMs) buckets.delete(k);
    }
  }
  return true;
}

function blocked(res) {
  res.status(429).json({
    error: { code: 'RATE_LIMITED', message: 'محاولات كثيرة جدًا، انتظر قليلًا ثم أعد المحاولة' },
  });
}

function rateLimit({ windowMs = 60000, max = 10, keyFn = (req) => req.ip || 'unknown' } = {}) {
  return (req, res, next) => {
    const key = `${keyFn(req)}`;
    if (!memoryAllow(req, key, windowMs, max)) return blocked(res);
    const store = req.app.get('qm_rate_store');
    if (!store) return next();
    store.hit(key, windowMs, max).then(
      (ok) => (ok ? next() : blocked(res)),
      () => next()
    );
  };
}

/**
 * مفتاح الزبون الحقيقي: توكن الجهاز (x-client-session) لو موجود وبصيغة سليمة، وإلا الـ IP.
 * السبب: مقهى كامل بيقعد ورا IP واحد (واي فاي مشترك)، فمفتاح الـ IP كان بيحسب
 * ٣٠ زبون كأنهم شخص واحد ويرجّع 429 من غير ما حد يغلط (اختبار الحمل، 8 ديسمبر).
 * من غير توكن، الترابيزة بتتضاف للمفتاح: كل ترابيزة زبون مستقل.
 */
function customerKey(req, { withTable = false } = {}) {
  const token = String((req.get && req.get('x-client-session')) || '').trim();
  if (/^[A-Za-z0-9._:-]{8,64}$/.test(token)) return `dev:${token}`;
  const ip = `ip:${req.ip || 'x'}`;
  if (!withTable) return ip;
  const raw = (req.body && req.body.table) ?? (req.query && req.query.table);
  const table = String(raw === undefined || raw === null ? '' : raw).trim();
  return /^\d{1,3}$/.test(table) ? `${ip}:t${table}` : ip;
}

/**
 * حدّان على نفس المسار:
 * 1) حد الزبون نفسه (جهاز/ترابيزة) — ده اللي بيمنع السبام الحقيقي.
 * 2) سقف IP أعلى بكتير كشبكة أمان: جهاز واحد بيلفّ مفاتيح مايفتحش الباب على الآخر.
 */
function customerLimit({ prefix, max, netMax, windowMs = 60000, withTable = false, withSlug = false }) {
  const suffix = (req) => (withSlug ? `:${req.params.slug || ''}` : '');
  return [
    rateLimit({ windowMs, max, keyFn: (req) => `${prefix}:${customerKey(req, { withTable })}${suffix(req)}` }),
    rateLimit({ windowMs, max: netMax, keyFn: (req) => `${prefix}net:${req.ip || 'x'}${suffix(req)}` }),
  ];
}

module.exports = { rateLimit, customerKey, customerLimit };
