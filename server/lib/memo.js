'use strict';

/**
 * ذاكرة مؤقتة صغيرة داخل النسخة (PERF-02 / ARCH-04):
 * - مفصولة لكل قاعدة بيانات (WeakMap) حتى لا تتسرب النتائج بين بيئات/اختبارات مختلفة.
 * - تدمج الطلبات المتزامنة لنفس المفتاح في حساب واحد (لا «قطيع» قراءات عند فتح عدة لوحات).
 * - حد أقصى للمدخلات مع إخلاء الأقدم.
 */
const stores = new WeakMap();
const MAX_ENTRIES = 300;

function storeFor(db) {
  let s = stores.get(db);
  if (!s) {
    s = new Map();
    stores.set(db, s);
  }
  return s;
}

async function memo(db, key, ttlMs, compute) {
  if (!db || typeof db !== 'object' || !(ttlMs > 0)) return compute();
  const store = storeFor(db);
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.promise;
  const promise = Promise.resolve().then(compute);
  store.set(key, { promise, expires: now + ttlMs });
  // فشل الحساب لا يُخزَّن
  promise.catch(() => { if (store.get(key) && store.get(key).promise === promise) store.delete(key); });
  if (store.size > MAX_ENTRIES) {
    for (const [k, v] of store) {
      if (v.expires <= now || store.size > MAX_ENTRIES) store.delete(k);
      if (store.size <= MAX_ENTRIES) break;
    }
  }
  return promise;
}

module.exports = { memo };
