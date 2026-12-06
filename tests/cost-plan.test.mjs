// قرار grillme للتكلفة (docs/GRILLME_DECISIONS_COST.md): حصص الذكاء الاصطناعي، Redis للمسارات الحساسة بس، كاش المستخدم
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const aiQuota = require('../server/services/aiQuota.js');
const retention = require('../server/services/retention.js');

const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16)]).toString('base64');

function mockGemini(t, { fail = false } = {}) {
  const calls = [];
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).includes('generativelanguage')) return real(url, init);
    calls.push(String(url));
    if (fail) return { ok: false, status: 500, json: async () => ({}), text: async () => '' };
    // رد واحد يصلح للاستخراج والترجمة والأسئلة
    const text = JSON.stringify({ categories: [{ name: 'مشروبات', items: [{ name: 'شاي', price: 10 }] }], items: [] });
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  });
  return calls;
}

test('حصص AI: «اسأل المنيو» 5 لكل زبون، والزبون التاني على نفس الواي فاي له حصته، والرسالة واضحة', async (t) => {
  const calls = mockGemini(t);
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const ask = (dev) => api(base, '/api/public/shops/nile-cafe/ask', { method: 'POST', body: { question: 'إيه الأرخص؟' }, clientToken: dev });
  for (let i = 0; i < 5; i++) assert.equal((await ask('dev-a')).status, 200, `سؤال ${i + 1}`);
  const over = await ask('dev-a');
  assert.equal(over.status, 429);
  assert.equal(over.json.error.code, 'AI_QUOTA');
  assert.match(over.json.error.message, /اسأل الويتر/);
  assert.equal(calls.length, 5, 'السؤال المرفوض ماوصلش لجوجل');
  assert.equal((await ask('dev-b')).status, 200);
});

test('حصص AI: حد الكافيه اليومي للأسئلة وسقف المنصة كلها', async (t) => {
  mockGemini(t);
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k', AI_DAILY_ASK_PER_SHOP: '3', AI_DAILY_PLATFORM: '4' } });
  const ask = (slug, dev) => api(base, `/api/public/shops/${slug}/ask`, { method: 'POST', body: { question: 'سؤال' }, clientToken: dev });
  for (let i = 0; i < 3; i++) assert.equal((await ask('nile-cafe', `d${i}`)).status, 200);
  const shopCap = await ask('nile-cafe', 'd9');
  assert.equal(shopCap.status, 429);
  assert.match(shopCap.json.error.message, /الكافيه ده/);
  assert.equal((await ask('burger-spot', 'x1')).status, 200);
  const platform = await ask('burger-spot', 'x2');
  assert.equal(platform.status, 429);
  assert.match(platform.json.error.message, /حدها اليومي/);
});

test('حصص AI: الاستخراج 3 والترجمة 5 لكل كافيه في اليوم، والمالك يشوف المتبقي، والفشل مابيتحسبش', async (t) => {
  mockGemini(t);
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const tok = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  let q = await api(base, '/api/shop/ai/quota', { token: tok });
  assert.equal(q.status, 200);
  assert.deepEqual([q.json.extract.remaining, q.json.translate.remaining, q.json.ask.limit, q.json.ask_per_customer], [3, 5, 100, 5]);

  // صورة مش صالحة: 400 ومن غير ما تاكل من الحصة
  assert.equal((await api(base, '/api/shop/ai/extract-menu', { token: tok, method: 'POST', body: { images: ['data:text/plain;base64,AA'] } })).status, 400);
  for (let i = 0; i < 3; i++) {
    const r = await api(base, '/api/shop/ai/extract-menu', { token: tok, method: 'POST', body: { images: [PNG] } });
    assert.equal(r.status, 200, `استخراج ${i + 1}: ${JSON.stringify(r.json)}`);
  }
  const ex = await api(base, '/api/shop/ai/extract-menu', { token: tok, method: 'POST', body: { images: [PNG] } });
  assert.equal(ex.status, 429);
  assert.match(ex.json.error.message, /استخراج المنيو/);

  for (let i = 0; i < 5; i++) assert.equal((await api(base, '/api/shop/menu/translate', { token: tok, method: 'POST' })).status, 200);
  assert.equal((await api(base, '/api/shop/menu/translate', { token: tok, method: 'POST' })).status, 429);
  q = await api(base, '/api/shop/ai/quota', { token: tok });
  assert.deepEqual([q.json.extract.remaining, q.json.translate.remaining], [0, 0]);
});

test('حصص AI: رد فاضي من جوجل (422) بيفضل محسوب، عشان محدش يستنزف الحصة بصور فاضية', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"categories":[]}' }] } }] }) }));
  const { base, db } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const tok = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/shop/ai/extract-menu', { token: tok, method: 'POST', body: { images: [PNG] } });
  assert.equal(r.status, 422);
  assert.equal((await db.get('ai_usage', `${aiQuota.quotaDay()}_extract_shop_nile`)).count, 1);
});

test('حصص AI: لو جوجل فشل الحصة بترجع، ومن غير مفتاح مفيش عدّ أصلًا', async (t) => {
  mockGemini(t, { fail: true });
  const { base, db } = await startServer({ env: { GEMINI_API_KEY: 'k' } });
  const r = await api(base, '/api/public/shops/nile-cafe/ask', { method: 'POST', body: { question: 'سؤال' }, clientToken: 'dev-f' });
  assert.ok(r.status >= 500);
  const day = aiQuota.quotaDay();
  assert.equal((await db.get('ai_usage', `${day}_ask_nile-cafe`)).count, 0);

  const noKey = await startServer({ env: {} });
  assert.equal((await api(noKey.base, '/api/public/shops/nile-cafe/ask', { method: 'POST', body: { question: 'x' } })).status, 503);
  assert.equal((await noKey.db.query('ai_usage', [])).length, 0);
});

test('حصص AI: اليوم بتوقيت المحيط الهادي (زي جوجل)، والعدّادات بتتمسح بالـ cron', () => {
  // 2026-12-05 07:59 UTC = 2026-12-04 23:59 في لوس أنجلوس
  assert.equal(aiQuota.quotaDay(Date.UTC(2026, 11, 5, 7, 59)), '2026-12-04');
  assert.equal(aiQuota.quotaDay(Date.UTC(2026, 11, 5, 8, 1)), '2026-12-05');
  assert.ok(retention.rules({}, Date.now()).some((r) => r.collection === 'ai_usage' && r.field === 'expires_at'));
});

function fakeRedis() {
  const cmds = [];
  const store = new Map();
  const run = async (cmd, ...args) => {
    cmds.push([cmd, ...args]);
    if (cmd === 'INCR') {
      const v = (store.get(args[0]) || 0) + 1;
      store.set(args[0], v);
      return v;
    }
    if (cmd === 'PTTL') return 1000;
    return 'OK';
  };
  return { cmds, safe: run, cmd: run };
}

test('Redis للمسارات الحساسة بس: الدخول بيستخدمه، والطلبات العادية والجلسات لا', async () => {
  const { base, server } = await startServer();
  const redis = fakeRedis();
  // نفس السيرفر بس بـ Redis مزيّف
  server.listeners('request')[0].set('qm_redis', redis);
  const tok = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.ok(redis.cmds.some((c) => c[0] === 'INCR' && /^rl:login:/.test(c[1])), 'حد الدخول مشترك عبر Redis');
  redis.cmds.length = 0;
  await api(base, '/api/shop/orders', { token: tok });
  await api(base, '/api/shop/orders', { token: tok });
  await api(base, '/api/public/shops/nile-cafe/waiter-call?table=1');
  assert.deepEqual(redis.cmds, [], 'مفيش أوامر Redis على الطلبات العادية (لا sess_seen ولا sess_revoked ولا حدود عامة)');
});

test('كاش المستخدم 30 ثانية: بيوفر القراءات، وتفعيل 2FA أو تعطيل الحساب بيبان فورًا', async () => {
  const { base, db } = await startServer({ env: { MFA_ENFORCED: '1' } });
  // المالك من غير 2FA: ممنوع من اللوحة
  const tok = (await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER })).json.token;
  assert.ok(tok);
  assert.equal((await api(base, '/api/shop/orders', { token: tok })).json.error.code, 'MFA_REQUIRED');

  let reads = 0;
  const realGet = db.get.bind(db);
  db.get = async (c, id) => {
    if (c === 'users') reads++;
    return realGet(c, id);
  };
  // تفعيل 2FA بكتابة مباشرة: الكاش اتمسح، فالطلب الجاي بيعدّي
  await db.update('users', 'user_owner_nile', { mfa_enabled: true });
  assert.equal((await api(base, '/api/shop/orders', { token: tok })).status, 200);
  reads = 0;
  for (let i = 0; i < 3; i++) assert.equal((await api(base, '/api/shop/orders', { token: tok })).status, 200);
  assert.equal(reads, 0, 'المستخدم من الكاش');


  // تعطيل الحساب بيبان فورًا على نفس النسخة
  await db.update('users', 'user_owner_nile', { active: false });
  assert.equal((await api(base, '/api/shop/orders', { token: tok })).json.error.code, 'ACCOUNT_DISABLED');
});
