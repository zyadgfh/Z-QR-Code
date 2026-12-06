// تسجيل ويب هوك تيليجرام تلقائيًا في الإنتاج — مرة واحدة لكل توكن/سر/نطاق، وبلا تسريب أسرار.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { ensureTelegramWebhook, webhookUrl } = require('../server/lib/telegramWebhook.js');
const { createDB } = require('../server/db');

const PROD = { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'z-qr-menu.vercel.app', TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_WEBHOOK_SECRET: 'Sec_ret-1' };

function tgMock({ ok = true } = {}) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
      return { ok, status: ok ? 200 : 401, json: async () => (ok ? { ok: true, result: true } : { ok: false, description: 'Unauthorized 123:abc' }) };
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
  assert.equal(tg.calls.length, 1);
  assert.match(tg.calls[0].url, /bot123:abc\/setWebhook$/);
  assert.deepEqual(tg.calls[0].body, { url: 'https://z-qr-menu.vercel.app/api/public/notify/telegram', secret_token: 'Sec_ret-1', allowed_updates: ['message'], drop_pending_updates: false });

  assert.equal((await ensureTelegramWebhook({ db, env: PROD, fetchImpl: tg.fetchImpl })).status, 'unchanged');
  assert.equal(tg.calls.length, 1);

  assert.equal((await ensureTelegramWebhook({ db, env: { ...PROD, TELEGRAM_WEBHOOK_SECRET: 'New_secret' }, fetchImpl: tg.fetchImpl })).status, 'set');
  assert.equal(tg.calls.length, 2);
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
  assert.equal(tg.calls.length, 1);
});

test('فشل الإقلاع (مثل المهلة) يُعاد تلقائيًا من /api/health ويُحفظ نجاحه', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    if (n === 1) throw new Error('The operation was aborted due to timeout');
    return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
  };
  const { base, db } = await startServer({ env: { ...PROD, TELEGRAM_WEBHOOK_RETRY_MS: '1' }, fetchImpl });
  await new Promise((r) => setTimeout(r, 5));
  const body = (await api(base, '/api/health')).json;
  assert.equal(body.telegram.webhook, 'set');
  assert.equal(body.telegram.error, undefined);
  assert.equal(n, 2);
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
