'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');

/**
 * حصص الذكاء الاصطناعي اليومية (قرار grillme للتكلفة، البند 1).
 *
 * مفتاح Gemini على النسخة المجانية بدون فوترة، فالهدف إن مفيش كافيه ولا زبون يخلّص حصة المنصة كلها.
 * العدّادات في Firestore (مجموعة ai_usage)، مستند لكل نطاق في اليوم، ومعاملة واحدة تتأكد من كل الحدود
 * مع بعض قبل ما تزوّدهم. اليوم بتوقيت المحيط الهادي لأن حدود جوجل اليومية بتتصفّر عند نص الليل هناك.
 *
 * التكلفة: معاملة واحدة (قراءة + كتابة لكل نطاق) على كل استدعاء ذكاء اصطناعي بس.
 */

const DAY = 24 * 3600 * 1000;

function limits(env = {}) {
  const n = (k, d) => {
    const v = Math.floor(Number(env[k]));
    return Number.isFinite(v) && v >= 0 ? v : d;
  };
  return {
    extract: n('AI_DAILY_EXTRACT_PER_SHOP', 3),
    translate: n('AI_DAILY_TRANSLATE_PER_SHOP', 5),
    askCustomer: n('AI_DAILY_ASK_PER_CUSTOMER', 5),
    askShop: n('AI_DAILY_ASK_PER_SHOP', 100),
    // سقف المنصة كلها لازم يفضل أقل من الحد اليومي المجاني للمشروع في Google AI Studio
    platform: n('AI_DAILY_PLATFORM', 800),
    // صور الأصناف مدفوعة (مفيش نسخة مجانية لنماذج الصور) — imagePlatform هي ميزانية المنصة
    // اليومية، ومنها بيتحسب نصيب كل كافيه (شوف imageLimits). القيمة دي هي سقف الفاتورة اليومية
    imagePlatform: n('AI_DAILY_IMAGE_PLATFORM', 30),
  };
}

/** تاريخ اليوم بتوقيت لوس أنجلوس، بصيغة YYYY-MM-DD */
function quotaDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(now)
  );
}

/** عدد الكافيهات المشتركة الشغالة دلوقتي (paid_until في المستقبل) — نفس تعريف statusOf في shops */
async function activeSubscribedShops(db, now = Date.now()) {
  const shops = await db.query('shops', []);
  return shops.filter((s) => s && !s.locked && s.paid_until && now < s.paid_until).length;
}

/**
 * حد صور الأصناف لكل كافيه في اليوم = ميزانية المنصة اليومية ÷ عدد الكافيهات المشتركة.
 * بيتحسب كل مرة، فبيتظبط لوحده لما كافيه يشترك أو يقف (من غير أي إعداد يدوي)، وبيرجع
 * واحد على الأقل لكل كافيه. سقف المنصة (image_platform) بيفضل حد صلب مهما كان العدد.
 */
async function imageLimits(db, env = {}, { now = Date.now() } = {}) {
  const platform = limits(env).imagePlatform;
  const active = await activeSubscribedShops(db, now);
  const perShop = Math.max(1, Math.floor(platform / Math.max(1, active)));
  return { platform, active, perShop };
}

const docId = (day, scope) => `${day}_${scope}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);

const hashId = (v) => crypto.createHash('sha256').update(String(v)).digest('base64url').slice(0, 22);

const MESSAGES = {
  extract: 'خلصت مرات استخراج المنيو بالذكاء الاصطناعي النهارده. جرّب بكرة',
  translate: 'خلصت مرات الترجمة بالذكاء الاصطناعي النهارده. جرّب بكرة',
  askCustomer: 'وصلت لأقصى عدد أسئلة النهارده. اسأل الويتر وهيساعدك',
  askShop: 'المساعد الذكي وصل لحده النهارده في الكافيه ده. اسأل الويتر وهيساعدك',
  platform: 'خدمة الذكاء الاصطناعي وصلت لحدها اليومي. جرّب بكرة',
  image: 'خلصت مرات توليد صور الأصناف النهارده. جرّب بكرة',
  imagePlatform: 'خدمة توليد الصور وصلت لحدها اليومي. جرّب بكرة',
};

/**
 * يستهلك مرة واحدة من كل حد في `scopes` ({ kind, scope, limit }) أو يرفض كله برسالة واضحة.
 * بيرجّع دالة release ترجّع الاستهلاك لو نداء الذكاء الاصطناعي نفسه فشل.
 */
async function consume(db, scopes, { now = Date.now() } = {}) {
  const day = quotaDay(now);
  const list = scopes.map((s) => ({ ...s, id: docId(day, s.scope) }));
  await db.runTransaction(async (tx) => {
    const docs = [];
    for (const s of list) docs.push(await tx.get('ai_usage', s.id));
    list.forEach((s, i) => {
      const used = (docs[i] && docs[i].count) || 0;
      if (used >= s.limit) {
        throw new HttpError(429, 'AI_QUOTA', MESSAGES[s.kind] || MESSAGES.platform);
      }
    });
    list.forEach((s, i) => {
      const used = (docs[i] && docs[i].count) || 0;
      if (docs[i]) tx.update('ai_usage', s.id, { count: used + 1, updated_at: now });
      else tx.set('ai_usage', s.id, { count: 1, day, scope: s.scope, created_at: now, updated_at: now, expires_at: now + 3 * DAY });
    });
  });
  return async function release() {
    try {
      await db.runTransaction(async (tx) => {
        const docs = [];
        for (const s of list) docs.push(await tx.get('ai_usage', s.id));
        list.forEach((s, i) => {
          if (docs[i] && docs[i].count > 0) tx.update('ai_usage', s.id, { count: docs[i].count - 1, updated_at: Date.now() });
        });
      });
    } catch {
      /* best effort */
    }
  };
}

/**
 * ينفّذ fn بعد استهلاك الحصة. الحصة بترجع لو الخدمة نفسها فشلت (5xx أو انقطاع شبكة) بس؛ أما رد
 * فاضي أو مش مفهوم (422 مثلًا) فجوجل حسبه علينا، فبيفضل محسوب عشان محدش يستنزف الحصة بصور فاضية.
 * skip: الخدمة مش متفعّلة أصلًا فمفيش داعي نعد.
 */
async function withQuota(db, scopes, fn, { skip = false } = {}) {
  if (skip) return fn();
  const release = await consume(db, scopes);
  try {
    return await fn();
  } catch (err) {
    if (!err || !err.status || err.status >= 500) await release();
    throw err;
  }
}

const scopesFor = {
  extract: (env, shopId) => [
    { kind: 'extract', scope: `extract_${shopId}`, limit: limits(env).extract },
    { kind: 'platform', scope: 'platform', limit: limits(env).platform },
  ],
  translate: (env, shopId) => [
    { kind: 'translate', scope: `translate_${shopId}`, limit: limits(env).translate },
    { kind: 'platform', scope: 'platform', limit: limits(env).platform },
  ],
  // perShop بيتحسب بـ imageLimits (ميزانية المنصة ÷ الكافيهات المشتركة) قبل النداء
  image: (env, shopId, perShop) => [
    { kind: 'image', scope: `img_${shopId}`, limit: Math.max(1, Math.floor(perShop || limits(env).imagePlatform)) },
    { kind: 'imagePlatform', scope: 'image_platform', limit: limits(env).imagePlatform },
  ],
  ask: (env, shopId, customer) => [
    { kind: 'askCustomer', scope: `askc_${shopId}_${hashId(customer)}`, limit: limits(env).askCustomer },
    { kind: 'askShop', scope: `ask_${shopId}`, limit: limits(env).askShop },
    { kind: 'platform', scope: 'platform', limit: limits(env).platform },
  ],
};

/** المتبقي للكافيه النهارده، للوحة المالك */
async function remainingFor(db, env, shopId, { now = Date.now() } = {}) {
  const day = quotaDay(now);
  const l = limits(env);
  const img = await imageLimits(db, env, { now });
  const [ex, tr, ask, im, pf] = await Promise.all([
    db.get('ai_usage', docId(day, `extract_${shopId}`)),
    db.get('ai_usage', docId(day, `translate_${shopId}`)),
    db.get('ai_usage', docId(day, `ask_${shopId}`)),
    db.get('ai_usage', docId(day, `img_${shopId}`)),
    db.get('ai_usage', docId(day, 'image_platform')),
  ]);
  const left = (doc, limit) => ({ used: (doc && doc.count) || 0, limit, remaining: Math.max(0, limit - ((doc && doc.count) || 0)) });
  return {
    day,
    extract: left(ex, l.extract),
    translate: left(tr, l.translate),
    ask: left(ask, l.askShop),
    ask_per_customer: l.askCustomer,
    image: left(im, img.perShop),
    image_platform: { ...left(pf, img.platform), active_shops: img.active },
  };
}

module.exports = { limits, quotaDay, consume, withQuota, scopesFor, remainingFor, hashId, imageLimits, activeSubscribedShops };
