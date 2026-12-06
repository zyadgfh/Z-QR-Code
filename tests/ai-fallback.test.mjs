import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ai = require('../server/services/ai.js');

const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });
const grok = (content) => okJson({ choices: [{ message: { content } }] });
const gemini = (text) => okJson({ candidates: [{ content: { parts: [{ text }] } }] });
const DRAFT = JSON.stringify({ categories: [{ name: 'مشروبات', items: [{ name: 'شاي', price: 10 }] }] });

test('providersFromEnv: الاحتياطيات بس لو مفاتيحها موجودة', () => {
  assert.deepEqual(ai.providersFromEnv({ GEMINI_API_KEY: 'g' }).fallbacks, []);
  const p = ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' });
  assert.equal(p.fallbacks[0].baseUrl, 'https://api.x.ai/v1');
  assert.equal(p.fallbacks[0].model, ai.XAI_DEFAULT_MODEL);
  assert.equal(ai.isConfigured({ XAI_API_KEY: 'x' }), true);
  assert.equal(ai.isConfigured({}), false);
});

test('Gemini خلصت حصته (429) → السؤال يروح لـ Grok بالمفتاح الصح', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return url.includes('googleapis') ? fail(429) : grok('الشاي بـ 10 جنيه');
  };
  const out = await ai.askMenu({ question: 'بكام الشاي؟', menuContext: '- شاي | price 10', ...ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'xk' }), fetchImpl });
  assert.equal(out.answer, 'الشاي بـ 10 جنيه');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://api.x.ai/v1/chat/completions');
  assert.equal(calls[1].opts.headers.authorization, 'Bearer xk');
  assert.equal(JSON.parse(calls[1].opts.body).max_tokens, 300);
});

test('Gemini شغال → Grok مايتنادهش (مايتصرفش فلوس)', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), gemini('تمام'));
  await ai.askMenu({ question: 'س', menuContext: '', ...ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' }), fetchImpl });
  assert.deepEqual(urls.length, 1);
});

test('استخراج المنيو: الصورة بتتبعت لـ Grok كـ data URL مع JSON schema', async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    if (url.includes('googleapis')) throw new Error('down');
    sent = JSON.parse(opts.body);
    return grok(DRAFT);
  };
  const out = await ai.extractMenu({ images: [PNG], ...ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' }), fetchImpl });
  assert.equal(out.categories[0].items[0].name, 'شاي');
  assert.equal(sent.messages[0].content[1].type, 'image_url');
  assert.match(sent.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(sent.response_format.type, 'json_schema');
  assert.deepEqual(sent.response_format.json_schema.schema.properties.categories.items.properties.name_en.type, ['string', 'null']);
});

test('رد فاضي (422) مابيتحولش لـ Grok', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), gemini(JSON.stringify({ categories: [] })));
  await assert.rejects(
    ai.extractMenu({ images: [PNG], ...ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' }), fetchImpl }),
    (e) => e.status === 422
  );
  assert.equal(urls.length, 1);
});

test('من غير Gemini خالص → Grok مباشرة (ترجمة)', async () => {
  const fetchImpl = async (url) => {
    assert.ok(url.startsWith('https://api.x.ai/'));
    return grok(JSON.stringify({ categories: [{ id: 'c1', name_en: 'Drinks' }], items: [] }));
  };
  const out = await ai.translateMenu({ categories: [{ id: 'c1', name: 'مشروبات' }], items: [], ...ai.providersFromEnv({ XAI_API_KEY: 'x' }), fetchImpl });
  assert.deepEqual(out.categories, [{ id: 'c1', name_en: 'Drinks' }]);
});

test('الاتنين فشلوا → 502 (والحصة بترجع)', async () => {
  const fetchImpl = async () => fail(503);
  await assert.rejects(
    ai.askMenu({ question: 'س', ...ai.providersFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' }), fetchImpl }),
    (e) => e.status === 502
  );
});

const ALL = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'gk', XAI_API_KEY: 'xk' };

test('الترتيب: Gemini ← Groq المجاني ← Grok المدفوع', () => {
  const p = ai.providersFromEnv(ALL);
  assert.deepEqual(p.fallbacks.map((f) => f.name), ['groq', 'xai']);
  assert.equal(p.fallbacks[0].baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(p.fallbacks[0].model, ai.GROQ_DEFAULT_MODEL);
  assert.equal(ai.isConfigured({ GROQ_API_KEY: 'gk' }), true);
  assert.equal(ai.isConfigured({ GROQ_API_KEY: 'gk' }, { vision: true }), false);
});

test('Gemini خلص → Groq بيجاوب، وGrok المدفوع مايتنادهش', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, body: opts && opts.body && JSON.parse(opts.body), auth: opts.headers.authorization });
    if (url.includes('googleapis')) return fail(429);
    if (url.includes('groq')) return grok('الشاي بـ 10');
    throw new Error('xai must not be called');
  };
  const out = await ai.askMenu({ question: 'بكام الشاي؟', ...ai.providersFromEnv(ALL), fetchImpl });
  assert.equal(out.answer, 'الشاي بـ 10');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[1].auth, 'Bearer gk');
  assert.equal(calls[1].body.reasoning_effort, 'low');
  assert.ok(calls[1].body.max_tokens >= 1500);
});

test('Gemini وGroq فشلوا → Grok آخر حل', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('x.ai')) return grok('تمام');
    return fail(503);
  };
  const out = await ai.askMenu({ question: 'س', ...ai.providersFromEnv(ALL), fetchImpl });
  assert.equal(out.answer, 'تمام');
  assert.equal(urls.length, 3);
});

test('الاستخراج (صور) بيتخطى Groq ويروح لـ Grok', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('googleapis')) return fail(429);
    return grok(DRAFT);
  };
  await ai.extractMenu({ images: [PNG], ...ai.providersFromEnv(ALL), fetchImpl });
  assert.equal(urls.length, 2);
  assert.ok(urls[1].startsWith('https://api.x.ai/'));
});

test('Groq لوحده → الاستخراج مش متفعّل (503)، والترجمة شغالة', async () => {
  const env = { GROQ_API_KEY: 'gk' };
  await assert.rejects(ai.extractMenu({ images: [PNG], ...ai.providersFromEnv(env) }), (e) => e.status === 503);
  const out = await ai.translateMenu({
    categories: [{ id: 'c1', name: 'مشروبات' }],
    items: [],
    ...ai.providersFromEnv(env),
    fetchImpl: async () => grok(JSON.stringify({ categories: [{ id: 'c1', name_en: 'Drinks' }], items: [] })),
  });
  assert.equal(out.categories[0].name_en, 'Drinks');
});
