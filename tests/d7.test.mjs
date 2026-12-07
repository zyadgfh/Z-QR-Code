import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory');
const aiQuota = require('../server/services/aiQuota');

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}
async function staff(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_STAFF });
  return r.json.token;
}

// PNG رأس صالح + بيانات وهمية — التحقق في الخادم على الطول فقط
const PNG_B64 = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') + 'AAAA';

/** يحقن رد مزيّف من Gemini ويحفظ آخر نداء — بيرجّع دالة رجوع */
function mockGemini(handler) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('generativelanguage')) {
      calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
      return handler(calls.length);
    }
    return realFetch(url, init);
  };
  return { calls, restore: () => (globalThis.fetch = realFetch) };
}

const imageReply = (data = PNG_B64) => ({
  ok: true,
  status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data } }] } }] }),
});

// ================= توليد صورة الصنف (D7) =================

test('D7: البوابات — بلا مفتاح 503، موظف بلا menu 403، صنف محل آخر 404', async () => {
  const noKey = await startServer({ env: {} });
  const t0 = await owner(noKey.base);
  const r0 = await api(noKey.base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t0 });
  assert.equal(r0.status, 503);
  assert.equal(r0.json.error.code, 'AI_NOT_CONFIGURED');

  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const t = await owner(base);

  // الموظف الافتراضي (طلبات فقط) → 403 خادمي
  const st = await staff(base);
  assert.equal((await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: st })).status, 403);

  // صنف من محل آخر (برغر) حتى مع المالك → 404 (لا كشف وجود)
  assert.equal((await api(base, '/api/shop/items/bit_fries/generate-image', { method: 'POST', token: t })).status, 404);
});

test('D7: المسار السعيد — النموذج والبرومبت صوري حقيقي، والصورة تتحفظ وتتربط بالصنف', async () => {
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const t = await owner(base);
  const m = mockGemini(() => imageReply());
  try {
    const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 200);
    assert.ok(r.json.photo_url.startsWith('/api/files/'));

    // النداء: أرخص نموذج صور حالي + مخرج IMAGE + مربع 1K
    assert.equal(m.calls.length, 1);
    assert.ok(m.calls[0].url.includes('/models/gemini-nano-banana-2.1:generateContent'));
    assert.deepEqual(m.calls[0].body.generationConfig.responseModalities, ['IMAGE']);
    assert.deepEqual(m.calls[0].body.generationConfig.imageConfig, { aspectRatio: '1:1', imageSize: '1K' });

    // البرومبت: اسم الصنف + تعليمات تصوير حقيقي بلا نصوص/علامات
    const text = m.calls[0].body.contents[0].parts[0].text;
    assert.ok(text.includes('شاي بالنعناع'));
    assert.ok(/photorealistic/i.test(text));
    assert.ok(text.includes('real photograph'));
    assert.ok(text.includes('No text') && text.includes('watermarks'));
    assert.ok(text.includes('ceramic cup') && text.includes('clear glass'));
    assert.ok(!/restaurant/i.test(text));

    // الصنف اتحدث والصورة بتتخدم فعلًا
    const menu = (await api(base, '/api/shop/menu', { token: t })).json;
    assert.equal(menu.items.find((i) => i.id === 'nit_tea').photo_url, r.json.photo_url);
    const imgRes = await fetch(base + r.json.photo_url);
    assert.equal(imgRes.status, 200);
    assert.ok((imgRes.headers.get('content-type') || '').startsWith('image/'));
  } finally {
    m.restore();
  }
});

test('D7: رد بلا صورة inline → 502 لطيف — وولاية الموظف بصلاحية menu تعمل', async () => {
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const t = await owner(base);

  // منح الموظف صلاحية menu → مسار التوليد مسموح (تعديل منيو لا يمس الأسعار)
  const list = (await api(base, '/api/shop/staff', { token: t })).json;
  const sid = list.find((u) => u.email === NILE_STAFF.email).id;
  assert.equal((await api(base, `/api/shop/staff/${sid}/perms`, { token: t, method: 'PUT', body: { orders: true, menu: true, settings: false, prices: false } })).status, 200);
  const st = await staff(base);

  const m = mockGemini(() => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'no image here' }] } }] }) }));
  try {
    const r = await api(base, '/api/shop/items/nit_latte/generate-image', { method: 'POST', token: st });
    assert.equal(r.status, 502);
    assert.equal(r.json.error.code, 'AI_NO_IMAGE');
  } finally {
    m.restore();
  }
});

test('D7: مفتاح من غير فوترة (403 من جوجل) → 502 برسالة فوترة، والحصة بترجع للسقف', async () => {
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k', AI_DAILY_IMAGE_PLATFORM: '1' } });
  const t = await owner(base);

  // أول نداء: جوجل بترفض (مفيش فوترة) — الحصة لازم ترجع لأنها 5xx عندنا
  const m1 = mockGemini(() => ({ ok: false, status: 403, json: async () => ({}) }));
  try {
    const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 502);
    assert.equal(r.json.error.code, 'AI_ERROR');
    assert.ok(r.json.error.message.includes('فوترة'));
  } finally {
    m1.restore();
  }

  // نفس اليوم، السقف 1: النداء التالي لازم يعدّي لأن الحصة رجعت
  const m2 = mockGemini(() => imageReply());
  try {
    const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 200);
  } finally {
    m2.restore();
  }

  // بعد نجاح واحد السقف خلص → 429 واضح، ومن غير نداء جوجل أصلًا
  const m3 = mockGemini(() => imageReply());
  try {
    const r = await api(base, '/api/shop/items/nit_latte/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 429);
    assert.equal(r.json.error.code, 'AI_QUOTA');
    assert.equal(m3.calls.length, 0);
  } finally {
    m3.restore();
  }

  // المالك بيشوف المتبقي في /ai/quota — ونصيبه مشتق من ميزانية المنصة (مفيش كافيه مشترك في الاختبار → كل الميزانية)
  const q = (await api(base, '/api/shop/ai/quota', { token: t })).json;
  assert.deepEqual(q.image, { used: 1, limit: 1, remaining: 0 });
  assert.equal(q.image_platform.limit, 1);
  assert.equal(q.image_platform.active_shops, 0);
});

test('D7: نصيب الكافيه = ميزانية المنصة ÷ الكافيهات المشتركة (1 / 5 / 20) والسقف العام ثابت', async () => {
  const now = Date.now();
  const DAY = 86400000;
  const seeded = async (n, { expired = 0, locked = 0 } = {}) => {
    const db = new MemoryDB();
    for (let i = 0; i < n; i++) await db.set('shops', `s${i}`, { id: `s${i}`, plan: 'pro', paid_until: now + DAY });
    for (let i = 0; i < expired; i++) await db.set('shops', `e${i}`, { id: `e${i}`, plan: 'pro', paid_until: now - DAY });
    for (let i = 0; i < locked; i++) await db.set('shops', `l${i}`, { id: `l${i}`, plan: 'pro', locked: true, paid_until: now + DAY });
    return db;
  };
  const env = { AI_DAILY_IMAGE_PLATFORM: '30' };

  // ميزانية 30 صورة/يوم: كافيه واحد 30، خمسة 6 لكل واحد، عشرين 1 لكل واحد (والسقف العام 30)
  assert.deepEqual(await aiQuota.imageLimits(await seeded(1), env), { platform: 30, active: 1, perShop: 30 });
  assert.deepEqual(await aiQuota.imageLimits(await seeded(5), env), { platform: 30, active: 5, perShop: 6 });
  assert.deepEqual(await aiQuota.imageLimits(await seeded(20), env), { platform: 30, active: 20, perShop: 1 });

  // الاشتراك المنتهي والمحل المقفول مابيتحسبوش في القسمة
  assert.deepEqual(await aiQuota.imageLimits(await seeded(4, { expired: 3, locked: 2 }), env), { platform: 30, active: 4, perShop: 7 });

  // لو الميزانية أقل من عدد الكافيهات: واحد لكل كافيه، والسقف العام بيفضل هو الحد الصلب
  const tight = { AI_DAILY_IMAGE_PLATFORM: '5' };
  assert.deepEqual(await aiQuota.imageLimits(await seeded(20), tight), { platform: 5, active: 20, perShop: 1 });
  assert.deepEqual(aiQuota.scopesFor.image(tight, 'shop1', 1), [
    { kind: 'image', scope: 'img_shop1', limit: 1 },
    { kind: 'imagePlatform', scope: 'image_platform', limit: 5 },
  ]);
});
