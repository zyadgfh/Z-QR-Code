import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ai = require('../server/services/ai.js');

const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });
const groq = (content) => okJson({ choices: [{ message: { content } }] });
const gemini = (text) => okJson({ candidates: [{ content: { parts: [{ text }] } }] });
const DRAFT = JSON.stringify({ categories: [{ name: 'مشروبات', items: [{ name: 'شاي', price: 10 }] }] });
const BOTH = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'gk' };
// random ثابت عشان الاختبار يبقى محدد: 0 → Groq يبدأ (share 50)، 0.99 → Gemini يبدأ
const startGroq = () => 0;
const startGemini = () => 0.99;

test('providersFromEnv: Groq بس لو مفتاحه موجود، والتوزيع الافتراضي 50٪', () => {
  assert.deepEqual(ai.providersFromEnv({ GEMINI_API_KEY: 'g' }).fallbacks, []);
  const p = ai.providersFromEnv(BOTH);
  assert.deepEqual(p.fallbacks.map((f) => f.name), ['groq']);
  assert.equal(p.fallbacks[0].baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(p.fallbacks[0].model, ai.GROQ_DEFAULT_MODEL);
  assert.equal(p.share, 50);
  assert.equal(ai.providersFromEnv({ ...BOTH, AI_GROQ_SHARE: '300' }).share, 100);
  assert.equal(ai.providersFromEnv({ ...BOTH, AI_GROQ_SHARE: '0' }).share, 0);
  assert.equal(ai.isConfigured({ GROQ_API_KEY: 'gk' }), true);
  assert.equal(ai.isConfigured({ GROQ_API_KEY: 'gk' }, { vision: true }), false);
  assert.equal(ai.isConfigured({ XAI_API_KEY: 'x' }), false);
  assert.equal(ai.isConfigured({}), false);
});

test('التوزيع: الطلب بيروح لـ Groq أو Gemini حسب القرعة، وواحد بس بيتنادى', async () => {
  for (const [random, host] of [[startGroq, 'groq.com'], [startGemini, 'googleapis']]) {
    const urls = [];
    const fetchImpl = async (url) => (urls.push(url), url.includes('groq') ? groq('أ') : gemini('أ'));
    await ai.askMenu({ question: 'س', ...ai.providersFromEnv(BOTH, { random }), fetchImpl });
    assert.equal(urls.length, 1);
    assert.ok(urls[0].includes(host));
  }
});

test('Gemini خلصت حصته (429) → Groq بيكمّل بالمفتاح والإعدادات الصح', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), auth: opts.headers.authorization });
    return url.includes('googleapis') ? fail(429) : groq('الشاي بـ 10 جنيه');
  };
  const out = await ai.askMenu({ question: 'بكام الشاي؟', menuContext: '- شاي | price 10', ...ai.providersFromEnv(BOTH, { random: startGemini }), fetchImpl });
  assert.equal(out.answer, 'الشاي بـ 10 جنيه');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[1].auth, 'Bearer gk');
  assert.equal(calls[1].body.reasoning_effort, 'low');
  assert.ok(calls[1].body.max_tokens >= 1500);
});

test('Groq فشل → Gemini بيكمّل', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), url.includes('groq') ? fail(429) : gemini('تمام'));
  const out = await ai.askMenu({ question: 'س', ...ai.providersFromEnv(BOTH, { random: startGroq }), fetchImpl });
  assert.equal(out.answer, 'تمام');
  assert.equal(urls.length, 2);
});

test('الترجمة على Groq: JSON schema وتنظيف المعرفات', async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = JSON.parse(opts.body);
    return groq(JSON.stringify({ categories: [{ id: 'c1', name_en: 'Drinks' }, { id: 'zz', name_en: 'X' }], items: [] }));
  };
  const out = await ai.translateMenu({ categories: [{ id: 'c1', name: 'مشروبات' }], items: [], ...ai.providersFromEnv(BOTH, { random: startGroq }), fetchImpl });
  assert.deepEqual(out.categories, [{ id: 'c1', name_en: 'Drinks' }]);
  assert.equal(sent.response_format.type, 'json_schema');
});

test('الاستخراج من الصور: Gemini بس حتى لو القرعة لـ Groq', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), gemini(DRAFT));
  const out = await ai.extractMenu({ images: [PNG], ...ai.providersFromEnv({ ...BOTH, AI_GROQ_SHARE: '100' }), fetchImpl });
  assert.equal(out.categories[0].items[0].name, 'شاي');
  assert.equal(urls.length, 1);
  assert.ok(urls[0].includes('googleapis'));
});

test('الاستخراج: Gemini فشل → مفيش تحويل لـ Groq (مابيقراش صور)', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), fail(429));
  await assert.rejects(ai.extractMenu({ images: [PNG], ...ai.providersFromEnv(BOTH), fetchImpl }), (e) => e.status === 502);
  assert.equal(urls.length, 1);
});

test('رد فاضي (422) مابيتحولش', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), gemini(JSON.stringify({ categories: [] })));
  await assert.rejects(ai.extractMenu({ images: [PNG], ...ai.providersFromEnv(BOTH), fetchImpl }), (e) => e.status === 422);
  assert.equal(urls.length, 1);
});

test('Groq لوحده → الاستخراج مش متفعّل (503)، والترجمة شغالة', async () => {
  const env = { GROQ_API_KEY: 'gk' };
  await assert.rejects(ai.extractMenu({ images: [PNG], ...ai.providersFromEnv(env) }), (e) => e.status === 503);
  const out = await ai.translateMenu({
    categories: [{ id: 'c1', name: 'مشروبات' }],
    items: [],
    ...ai.providersFromEnv(env),
    fetchImpl: async () => groq(JSON.stringify({ categories: [{ id: 'c1', name_en: 'Drinks' }], items: [] })),
  });
  assert.equal(out.categories[0].name_en, 'Drinks');
});

test('الاتنين فشلوا → 502 (والحصة بترجع)', async () => {
  await assert.rejects(
    ai.askMenu({ question: 'س', ...ai.providersFromEnv(BOTH), fetchImpl: async () => fail(503) }),
    (e) => e.status === 502
  );
});
