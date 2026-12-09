'use strict';

/**
 * كاش المنيو العام في ذاكرة النسخة (توفير قراءات Firestore).
 *
 * رندر المنيو بيكلف حوالي 19 قراءة مستند: المحل بالسلَج + الفروع + التصنيفات +
 * الأصناف + مجموعات الخيارات وخياراتها. القراءات دي بتتحسب على حصة Firestore
 * اليومية (50 ألف قراءة في الخطة المجانية)، فمقهى واحد بيقدر يستهلكها في يوم.
 *
 * - مفتاح الكاش: سلَج المحل، والقيمة هي نفس جسم الرد بالحرف، فالـ ETag مايتغيرش.
 * - المدة قصيرة (PUBLIC_MENU_CACHE_MS، الافتراضي 10 ثواني): الكاش ده جوه النسخة،
 *   وفوقه كاش الحافة 60 ثانية، فمجموع التأخير اللي الزبون ممكن يشوفه بعد تعديل
 *   المالك محدود (~60 ث مع لقطة نادرة توصل 70 ث). التعديل اللي مامسحش الكاش على
 *   نسخة تانية من السيرفر مايقعدش مستخبي أطول من كده.
 * - أي كتابة من المالك بتمسح كاش المحل فورًا على النسخة اللي كتبت (invalidate).
 * - قراءة بدأت قبل التعديل مابتتخزنش (عدّاد gen) عشان منيو قديم مايستقرش في الكاش.
 * - الطلبات المتزامنة على نفس السلَج بتشترك في قراءة واحدة (single flight).
 */

const DEFAULT_TTL_MS = 10_000;
const MAX_ENTRIES = 500;

const states = new WeakMap(); // db -> { store: Map<slug, entry>, gen }
let ttlMs = DEFAULT_TTL_MS;

function configure({ ttlMs: next } = {}) {
  if (next === undefined || next === null || next === '') {
    ttlMs = DEFAULT_TTL_MS;
    return;
  }
  const n = Number(next);
  ttlMs = Number.isFinite(n) && n >= 0 ? n : DEFAULT_TTL_MS;
}

function stateFor(db) {
  let s = states.get(db);
  if (!s) {
    s = { store: new Map(), gen: 0 };
    states.set(db, s);
  }
  return s;
}

/** مسح كاش منيو محل — بيتنده بعد أي كتابة ممكن تغيّر اللي الزبون بيشوفه */
function invalidate(db, shopId) {
  if (!db || typeof db !== 'object' || !shopId) return;
  const state = states.get(db);
  if (!state) return;
  state.gen += 1; // أي قراءة بدأت قبل اللحظة دي مش صالحة للتخزين
  for (const [slug, entry] of state.store) {
    if (!entry || entry.shopId === null || entry.shopId === shopId) state.store.delete(slug);
  }
}

/**
 * يرجّع جسم المنيو من الكاش لو موجود وساخن، وإلا بينادي build مرة واحدة.
 * build لازم يرجّع { shopId, body }.
 */
async function cached(db, slug, build) {
  const ttl = ttlMs;
  if (!(ttl > 0) || !db || typeof db !== 'object') {
    const out = await build();
    return out.body;
  }
  const state = stateFor(db);
  const now = Date.now();
  const hit = state.store.get(slug);
  if (hit && hit.expires > now) return hit.promise;

  const gen = state.gen;
  const promise = Promise.resolve()
    .then(build)
    .then((out) => {
      const entry = state.store.get(slug);
      if (entry && entry.promise === promise) {
        if (state.gen !== gen) state.store.delete(slug); // اتعدّل وإحنا بنقرا: مانخزنهاش
        else {
          entry.shopId = out.shopId;
          entry.expires = Date.now() + ttl;
        }
      }
      return out.body;
    });

  state.store.set(slug, { shopId: null, expires: now + ttl, promise });
  promise.catch(() => {
    const cur = state.store.get(slug);
    if (cur && cur.promise === promise) state.store.delete(slug);
  });

  if (state.store.size > MAX_ENTRIES) {
    for (const [k, v] of state.store) {
      if (state.store.size <= MAX_ENTRIES) break;
      if (!v || v.expires <= now) state.store.delete(k);
    }
    for (const k of state.store.keys()) {
      if (state.store.size <= MAX_ENTRIES) break;
      state.store.delete(k);
    }
  }

  return promise;
}

module.exports = { configure, invalidate, cached, ttl: () => ttlMs };
