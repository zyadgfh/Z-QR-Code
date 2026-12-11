'use strict';

/**
 * حالة المحل كما تهمّ بوابة اللوحة (SEC-02): مؤرشف/غير موجود.
 * كاش قصير في الذاكرة بدل قراءة Firestore في كل طلب، مع إبطال صريح عند أي
 * تعديل على المحل (قفل/فتح، أرشفة/استعادة، دفع) حتى يسري التغيير فورًا.
 */

const cache = new Map();

function ttlOf(env, fallback = 60000) {
  const raw = env && env.SHOP_STATUS_CACHE_MS;
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** سبب المنع، أو null لو المحل متاح */
async function blockedReason(db, shopId, ttlMs = 60000) {
  if (!shopId) return 'missing';
  const ttl = Math.max(0, Number(ttlMs) || 0);
  const now = Date.now();
  const hit = cache.get(shopId);
  if (ttl > 0 && hit && now - hit.at < ttl) return hit.blocked;
  const shop = await db.get('shops', shopId);
  // القفل (اشتراك منتهٍ) لا يمنع اللوحة: المالك لازم يدخل ليظهر له سبب القفل ويجدّد
  const blocked = !shop ? 'missing' : shop.archived === true ? 'archived' : null;
  if (ttl > 0) cache.set(shopId, { at: now, blocked });
  else cache.delete(shopId);
  return blocked;
}

function invalidate(shopId) {
  if (shopId) cache.delete(shopId);
  else cache.clear();
}

module.exports = { blockedReason, invalidate, ttlOf };
