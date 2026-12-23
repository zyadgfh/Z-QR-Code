// تسجيل ويب هوك تيليجرام تلقائيًا في الإنتاج — مرة واحدة لكل توكن/سر/نطاق، وبلا تسريب أسرار.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { ensureTelegramWebhook, webhookUrl } = require('../server/lib/telegramWebhook.js');
const { createDB } = require('../server/db');

const PROD = { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'z-qr-menu.vercel.app', TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_WEBHOOK_SECRET: 'Sec_ret-1' };

// تيليجرام وهمي بحالة: setWebhook يحفظ العنوان، getWebhookInfo يقرؤه، deleteWebhook يمسحه (كما يفعل أي عميل آخر يملك التوكن)
function tgMock({ ok = true, lastError = null } = {}) {
  const calls = [];
  const state = { url: '' };
  const sets = () => calls.filter((c) => c.method === 'setWebhook');
  return {
    calls,
    state,
    sets,
    fetchImpl: async (url, init) => {
      const method = String(url).split('/').pop();
      calls.push({ url: String(url), method, body: init && init.body ? JSON.parse(init.body) : null });
      if (!ok) return { ok: false, status: 401, json: async () => ({ ok: false, description: 'Unauthorized 123:abc' }) };
      if (method === 'getWebhookInfo') {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { url: state.url, pending_update_count: 0, ...(lastError ? { last_error_message: lastError, last_error_date: Math.floor(Date.now() / 1000) } : {}) } }) };
      }
      if (method === 'setWebhook') state.url = JSON.parse(init.body).url;
      return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
    },
  };
}

test('عنوان الويب هوك: صريح، أو إنتاج Vercel فقط', () => {
  assert.equal(webhookUrl(PROD), 'https://z-qr-menu.vercel.app/api/public/notify/telegram');
  assert.equal(webhookUrl({ ...PROD, VERCEL_ENV: 'preview' }), null);
  assert.equal(webhookUrl({}), null);
  assert.equal(webhookUrl({ TELEGRAM_WEBHOOK_URL: 'https://x.test/hook' }), 'https://x.test/hook');
});

test('يسجل مرة واحدة ثم لا يكرر، ويعيد التسجيل عند تغيير السر', async () => {
  const db = createDB({ DB_ADAPTER: 'memory' });
  const tg = tgMock();
  const a = await ensureTelegramWebhook({ db, env: PROD, fetchImpl: tg.fetchImpl });
  assert.equal(a.status, 'set');
  assert.equal(tg.sets().length, 1);
  assert.match(tg.sets()[0].url, /bot123:abc\/setWebhook$/);
  assert.deepEqual(tg.sets()[0].body, { url: 'https://z-qr-menu.vercel.app/api/public/notify/telegram', secret_token: 'Sec_ret-1', allowed_updates: ['message'], drop_pending_updates: false });

  assert.equal((await ensureTelegramWebhook({ db, env: PROD, fetchImpl: tg.fetchImpl })).status, 'unchanged');
  assert.equal(tg.sets().length, 1);

  assert.equal((await ensureTelegramWebhook({ db, env: { ...PROD, TELEGRAM_WEBHOOK_SECRET: 'New_secret' }, fetchImpl: tg.fetchImpl })).status, 'set');
  assert.equal(tg.sets().length, 2);
  const state = await db.get('system_state', 'telegram_webhook');
  assert.ok(!JSON.stringify(state).includes('New_secret') && !JSON.stringify(state).includes('123:abc'));
});

test('خطأ تيليجرام لا يسرب التوكن، ويُعاد المحاولة في الإقلاع التالي', async () => {
  const db = createDB({ DB_ADAPTER: 'memory' });
  const bad = tgMock({ ok: false });
  const r = await ensureTelegramWebhook({ db, env: PROD, fetchImpl: bad.fetchImpl });
  assert.equal(r.status, 'error');
  assert.ok(!r.error.includes('123:abc'));
  const good = tgMock();
  assert.equal((await ensureTelegramWebhook({ db, env: PROD, fetchImpl: good.fetchImpl })).status, 'set');
});

test('خارج الإنتاج لا اتصال بتيليجرام، و/api/health يعرض الحالة بلا أسرار', async () => {
  const tg = tgMock();
  const { base } = await startServer({ env: { TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_WEBHOOK_SECRET: 'Sec_ret-1', TELEGRAM_BOT_USERNAME: '@Z_QR_Menu_bot' }, fetchImpl: tg.fetchImpl });
  const body = (await api(base, '/api/health')).json;
  assert.equal(body.telegram.configured, true);
  assert.equal(body.telegram.bot, 'Z_QR_Menu_bot');
  assert.equal(body.telegram.webhook, 'skipped');
  assert.ok(!JSON.stringify(body).includes('123:abc') && !JSON.stringify(body).includes('Sec_ret'));
  assert.equal(tg.calls.length, 0);
});

test('في الإنتاج يُسجَّل الويب هوك تلقائيًا عند الإقلاع', async () => {
  const tg = tgMock();
  const { base } = await startServer({ env: PROD, fetchImpl: tg.fetchImpl });
  const body = (await api(base, '/api/health')).json;
  assert.equal(body.telegram.webhook, 'set');
  assert.equal(tg.sets().length, 1);
});

test('فشل الإقلاع (مثل المهلة) يُعاد تلقائيًا من /api/health في الخلفية ويُحفظ نجاحه', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    if (n === 1) throw new Error('The operation was aborted due to timeout');
    return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
  };
  const { base, db } = await startServer({ env: { ...PROD, TELEGRAM_WEBHOOK_RETRY_MS: '1' }, fetchImpl });
  await new Promise((r) => setTimeout(r, 5));
  // /api/health مايستناش تيليجرام: بيبدأ الإعادة ويرد بحالته الحالية
  const t0 = Date.now();
  const first = (await api(base, '/api/health')).json;
  assert.ok(Date.now() - t0 < 2000, '/api/health must not wait for the Telegram retry');
  assert.ok(['pending', 'error', 'set', 'unchanged'].includes(first.telegram.webhook));
  for (let i = 0; i < 100 && n < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(n, 2);
  const body = (await api(base, '/api/health')).json;
  assert.equal(body.telegram.webhook, 'set');
  assert.equal(body.telegram.error, undefined);
  assert.equal((await db.get('system_state', 'telegram_webhook')).ok, true);
  // بعد النجاح لا اتصالات إضافية
  await api(base, '/api/health');
  assert.equal(n, 2);
});

test('تيليجرام البطيء لا يؤخر أول طلب في الإقلاع البارد', async () => {
  const fetchImpl = () => new Promise(() => {});
  const { base } = await startServer({ env: PROD, fetchImpl });
  const t0 = Date.now();
  const body = (await api(base, '/api/health')).json;
  assert.ok(Date.now() - t0 < 2000, 'health must not wait for Telegram');
  assert.equal(body.telegram.webhook, 'pending');
});

test('البصمة تقول «مسجل» لكن تيليجرام ممسوح (url فارغ) ← يُعاد التسجيل تلقائيًا', async () => {
  const db = createDB({ DB_ADAPTER: 'memory' });
  const tg = tgMock();
  assert.equal((await ensureTelegramWebhook({ db, env: PROD, fetchImpl: tg.fetchImpl })).status, 'set');
  tg.state.url = ''; // جهة أخرى تملك التوكن مسحت الويب هوك
  const r = await ensureTelegramWebhook({ db, env: PROD, fetchImpl: tg.fetchImpl });
  assert.equal(r.status, 'set');
  assert.equal(tg.state.url, 'https://z-qr-menu.vercel.app/api/public/notify/telegram');
  assert.equal((await db.get('system_state', 'telegram_webhook')).repaired, true);
});

test('خطأ التسليم من تيليجرام (مثل 401 لسر مختلف) يظهر في /api/health بلا أسرار', async () => {
  const tg = tgMock({ lastError: 'Wrong response from the webhook: 401 Unauthorized' });
  const { base } = await startServer({ env: { ...PROD, TELEGRAM_WEBHOOK_RECHECK_MS: '1' }, fetchImpl: tg.fetchImpl });
  assert.match((await api(base, '/api/health')).json.telegram.webhook, /^(set|unchanged)$/);
  // إعادة الفحص بتشتغل في الخلفية: ننتظر حتى تكتمل بدل نومة ثابتة 5ms (كانت تسبقها على Node 26)
  let body;
  for (let i = 0; i < 200; i += 1) {
    body = (await api(base, '/api/health')).json;
    if (body.telegram.webhook === 'unchanged' && body.telegram.delivery_error) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(body.telegram.webhook, 'unchanged');
  assert.match(body.telegram.delivery_error, /401/);
  // SEC-18: /api/health عام — رمز الحالة فقط، ونص تيليجرام الخام ما يوصلش للزائر
  assert.doesNotMatch(body.telegram.delivery_error, /Wrong response from the webhook/i);
  assert.ok(!JSON.stringify(body).includes('123:abc') && !JSON.stringify(body).includes('Sec_ret'));
});

test('إعادة التحقق الدورية من /api/health تصلح ويب هوك مُسح بعد الإقلاع', async () => {
  const tg = tgMock();
  const { base } = await startServer({ env: { ...PROD, TELEGRAM_WEBHOOK_RECHECK_MS: '1' }, fetchImpl: tg.fetchImpl });
  assert.match((await api(base, '/api/health')).json.telegram.webhook, /^(set|unchanged)$/);
  tg.state.url = '';
  await new Promise((r) => setTimeout(r, 5));
  await api(base, '/api/health'); // بتبدأ إعادة التحقق في الخلفية (مش جوه مسار الطلب)
  for (let i = 0; i < 100 && tg.sets().length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(tg.state.url, 'https://z-qr-menu.vercel.app/api/public/notify/telegram');
  assert.equal(tg.sets().length, 2);
  assert.equal((await api(base, '/api/health')).json.telegram.webhook, 'set');
});

test('«unchanged» بلا تحقق (تيليجرام لم يرد) يُعاد فحصه بعد مهلة الفشل القصيرة لا بعد 10 دقائق', async () => {
  const tg = tgMock();
  let down = false;
  const fetchImpl = async (url, init) => {
    if (down && String(url).endsWith('/getWebhookInfo')) throw new Error('timeout');
    return tg.fetchImpl(url, init);
  };
  const db = createDB({ DB_ADAPTER: 'memory' });
  assert.equal((await ensureTelegramWebhook({ db, env: PROD, fetchImpl })).status, 'set');
  down = true; // الإقلاع التالي: البصمة مطابقة لكن تيليجرام لا يرد
  const { base } = await startServer({ db, env: { ...PROD, TELEGRAM_WEBHOOK_RETRY_MS: '1', TELEGRAM_WEBHOOK_RECHECK_MS: '3600000' }, fetchImpl });
  let first;
  for (let i = 0; i < 50; i += 1) {
    first = (await api(base, '/api/health')).json.telegram;
    if (first.webhook !== 'pending') break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(first.webhook, 'unchanged');
  // الحالة «unchanged» بعد فشل تحقق عابر تُعلَّم stale (لا error) منذ نقل الحالة الخضراء إلى stale — كلا العلمين مقبول
  assert.ok(first.error || first.stale === true, 'boot result must be flagged as unverified');
  down = false;
  await new Promise((r) => setTimeout(r, 5));
  const body = (await api(base, '/api/health')).json;
  assert.equal(body.telegram.webhook, 'unchanged');
  assert.equal(body.telegram.error, undefined, 'must re-verify instead of waiting the 10-minute recheck');
});

test('recheckDelay: pending/error يعيد المحاولة بتباعد متزايد، set دوري، skipped لا شيء', () => {
  const { recheckDelay } = require('../server/lib/telegramWebhook.js');
  const opts = { retryMs: 60_000, recheckMs: 600_000 };
  assert.equal(recheckDelay({ status: 'skipped' }, opts), null);
  assert.equal(recheckDelay({ status: 'pending', attempts: 1 }, opts), 120_000);
  assert.equal(recheckDelay({ status: 'pending', attempts: 2 }, opts), 240_000);
  assert.equal(recheckDelay({ status: 'error', attempts: 9 }, opts), 600_000); // بسقف recheckMs
  assert.equal(recheckDelay({ status: 'set', attempts: 0 }, opts), 600_000);
  assert.equal(recheckDelay({ status: 'unchanged', stale: true, attempts: 1 }, opts), 120_000);
  assert.notEqual(recheckDelay({ status: 'pending', attempts: 0 }, opts), null, 'pending كان بيعلق للأبد');
});

test('pending بعد مهلة الإقلاع تُعاد المحاولة من /api/health وتتحول set', async () => {
  // أول نداء setWebhook بيسيب الاتصال معلّق (زي شبكة سايبة) — الحالة تفضل pending بعد مهلة الإقلاع
  const tg = tgMock();
  let hang = true;
  const fetchImpl = async (url, init) => {
    if (hang && String(url).endsWith('/setWebhook')) {
      await new Promise(() => {}); // للأبد
    }
    return tg.fetchImpl(url, init);
  };
  const db = createDB({ DB_ADAPTER: 'memory' });
  const { base } = await startServer({
    db,
    env: { ...PROD, TELEGRAM_BOOT_WAIT_MS: '20', TELEGRAM_INFLIGHT_MAX_MS: '40', TELEGRAM_WEBHOOK_RETRY_MS: '1', TELEGRAM_WEBHOOK_RECHECK_MS: '3600000' },
    fetchImpl,
  });
  const boot = (await api(base, '/api/health')).json.telegram;
  assert.equal(boot.webhook, 'pending', 'مهلة الإقلاع القصيرة تسيب الحالة pending');
  hang = false;
  await new Promise((r) => setTimeout(r, 60));
  let last = boot;
  for (let i = 0; i < 100; i += 1) {
    last = (await api(base, '/api/health')).json.telegram;
    if (last.webhook === 'set') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(last.webhook, 'set', 'pending لازم تتعاد محاولتها من health، مش تعلق');
  assert.ok(tg.sets().length >= 1);
});
