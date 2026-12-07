import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const providers = require('../server/services/aiImageProviders');
const aiService = require('../server/services/ai');

const PNG_B64 = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') + 'AAAA';

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}

/** يعترض نداءات المزودين ويسجلها، وأي URL تاني يعدي للـ fetch الحقيقي */
function mockProviders(handler) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.cloudflare.com') || u.includes('ark.ap-southeast.bytepluses.com') || u.includes('generativelanguage')) {
      calls.push({ url: u, body: init && init.body ? JSON.parse(init.body) : null, headers: (init && init.headers) || {} });
      return handler(calls.length, u);
    }
    return realFetch(url, init);
  };
  return { calls, restore: () => (globalThis.fetch = realFetch) };
}

const cfReply = (image = PNG_B64) => ({ ok: true, status: 200, json: async () => ({ success: true, result: { image } }) });
const geminiReply = (image = PNG_B64) => ({
  ok: true,
  status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: image } }] } }] }),
});

test('المزودون: الترتيب Cloudflare ثم BytePlus، وكل واحد بيتفعّل من متغيراته بس', () => {
  assert.deepEqual(providers.activeProviders({}), []);
  assert.deepEqual(providers.activeProviders({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_AI_TOKEN: 't' }), ['cloudflare']);
  assert.deepEqual(providers.activeProviders({ BYTEPLUS_API_KEY: 'k' }), ['byteplus']);
  assert.deepEqual(providers.activeProviders({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_AI_TOKEN: 't', BYTEPLUS_API_KEY: 'k', GEMINI_API_KEY: 'g' }), ['cloudflare', 'byteplus']);
  assert.deepEqual(providers.activeProviders({ CLOUDFLARE_ACCOUNT_ID: 'a' }), []);
});

test('البرومبت: نفس النص لكل المزودين، وفيه اسم الصنف', () => {
  const p = aiService.itemImagePrompt({ name: 'قهوة تركي', category: 'مشروبات ساخنة' });
  assert.ok(p.includes('قهوة تركي'));
  assert.ok(/photorealistic/i.test(p));
  assert.ok(p.includes('No text') && p.includes('watermarks'));
  assert.throws(() => aiService.itemImagePrompt({ name: '  ' }), (e) => e.status === 400);
});

test('Cloudflare: نداء الـ REST الصح بالموديل الافتراضي و4 خطوات', async () => {
  const m = mockProviders(() => cfReply());
  try {
    const out = await providers.generateItemImage({
      prompt: 'x',
      env: { CLOUDFLARE_ACCOUNT_ID: 'acc9', CLOUDFLARE_AI_TOKEN: 'tok' },
    });
    assert.equal(out.provider, 'cloudflare');
    assert.equal(out.mime, 'image/jpeg');
    assert.equal(out.data, PNG_B64);
    assert.equal(m.calls.length, 1);
    assert.equal(m.calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc9/ai/run/@cf/black-forest-labs/flux-1-schnell');
    assert.equal(m.calls[0].headers.authorization, 'Bearer tok');
    assert.deepEqual(m.calls[0].body, { prompt: 'x', steps: 4 });
  } finally {
    m.restore();
  }
});

test('Cloudflare بيفشل → BytePlus بيكمّل', async () => {
  const m = mockProviders((n, u) => (u.includes('cloudflare')
    ? { ok: false, status: 429, json: async () => ({ success: false, errors: [{ message: 'rate limited' }] }) }
    : { ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG_B64 }] }) }));
  try {
    const out = await providers.generateItemImage({
      prompt: 'x',
      env: { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_AI_TOKEN: 't', BYTEPLUS_API_KEY: 'bp' },
    });
    assert.equal(out.provider, 'byteplus');
    assert.equal(m.calls.length, 2);
    assert.ok(m.calls[1].url.includes('/api/v3/images/generations'));
    assert.equal(m.calls[1].headers.authorization, 'Bearer bp');
  } finally {
    m.restore();
  }
});

test('المسار: Cloudflare هو الافتراضي — الصورة تتحفظ وتتربط بالصنف من غير ما نلمس Gemini', async () => {
  const { base } = await startServer({ env: { CLOUDFLARE_ACCOUNT_ID: 'acc9', CLOUDFLARE_AI_TOKEN: 'tok' } });
  const t = await owner(base);
  const m = mockProviders(() => cfReply());
  try {
    const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 200);
    assert.ok(r.json.photo_url.startsWith('/api/files/'));
    assert.equal(m.calls.length, 1);
    assert.ok(m.calls[0].url.includes('/accounts/acc9/ai/run/'));
    assert.ok(m.calls[0].body.prompt.includes('شاي بالنعناع'));
    const menu = (await api(base, '/api/shop/menu', { token: t })).json;
    assert.equal(menu.items.find((i) => i.id === 'nit_tea').photo_url, r.json.photo_url);
    const imgRes = await fetch(base + r.json.photo_url);
    assert.equal(imgRes.status, 200);
    assert.ok((imgRes.headers.get('content-type') || '').startsWith('image/'));
  } finally {
    m.restore();
  }
});

test('المسار: Cloudflare واقع وGemini متظبط → البديل يولّد الصورة', async () => {
  const { base } = await startServer({ env: { CLOUDFLARE_ACCOUNT_ID: 'acc9', CLOUDFLARE_AI_TOKEN: 'tok', GEMINI_API_KEY: 'k' } });
  const t = await owner(base);
  const m = mockProviders((n, u) => (u.includes('cloudflare')
    ? { ok: false, status: 500, json: async () => ({ success: false, errors: [{ message: 'down' }] }) }
    : geminiReply()));
  try {
    const r = await api(base, '/api/shop/items/nit_latte/generate-image', { method: 'POST', token: t });
    assert.equal(r.status, 200);
    assert.equal(m.calls.length, 2);
    assert.ok(m.calls[1].url.includes('generativelanguage'));
  } finally {
    m.restore();
  }
});

test('المسار: مفيش أي مزود → 503 زي الأول', async () => {
  const { base } = await startServer({ env: {} });
  const t = await owner(base);
  const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'AI_NOT_CONFIGURED');
});
