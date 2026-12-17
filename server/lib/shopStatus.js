'use strict';

/**
 * حالة المحل كما تهمّ بوابة اللوحة (SEC-02): مؤرشف/غير موجود + حالة الاشتراك.
 * كاش قصير في الذاكرة بدل قراءة Firestore في كل طلب، مع إبطال صريح عند أي
 * تعديل على المحل (قفل/فتح، أرشفة/استعادة، دفع) حتى يسري التغيير فورًا.
 *
 * الاشتراك بيُقرأ من نفس القراءة المخزّنة: بوابة «قراءة فقط» محتاجة حالة الاشتراك
 * في كل طلب كتابة، وقراءة إضافية لكل طلب كانت هتكلف حصة Firestore بلا داعي.
 */

const subscriptionState = require('./subscriptionState');

const cache = new Map();

function ttlOf(env, fallback = 60000) {
  const raw = env && env.SHOP_STATUS_CACHE_MS;
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

async function entry(db, shopId, ttlMs = 60000) {
  if (!shopId) return { blocked: 'missing', subscription: null };
  const ttl = Math.max(0, Number(ttlMs) || 0);
  const now = Date.now();
  const hit = cache.get(shopId);
  if (ttl > 0 && hit && now - hit.at < ttl) return hit;
  const shop = await db.get('shops', shopId);
  // القفل (اشتراك منتهٍ) لا يمنع اللوحة: المالك لازم يدخل ليظهر له سبب القفل ويجدّد
  const blocked = !shop ? 'missing' : shop.archived === true ? 'archived' : null;
  const subscription = shop
    ? {
        ...subscriptionState.stateOf(shop, now),
        plan: shop.plan || 'free',
        branch_limit: shop.branch_limit || null,
        locked: shop.locked === true,
      }
    : null;
  const fresh = { at: now, blocked, subscription };
  if (ttl > 0) cache.set(shopId, fresh);
  else cache.delete(shopId);
  return fresh;
}

/** سبب المنع، أو null لو المحل متاح */
async function blockedReason(db, shopId, ttlMs = 60000) {
  return (await entry(db, shopId, ttlMs)).blocked;
}

/** حالة الاشتراك المخزّنة لنفس المدة (status, days_left, read_only, plan…) أو null */
async function subscription(db, shopId, ttlMs = 60000) {
  return (await entry(db, shopId, ttlMs)).subscription;
}

function invalidate(shopId) {
  if (shopId) cache.delete(shopId);
  else cache.clear();
}

module.exports = { blockedReason, subscription, invalidate, ttlOf };
