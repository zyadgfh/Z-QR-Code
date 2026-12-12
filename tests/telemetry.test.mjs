import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, raw } from './helpers.mjs';

/**
 * تلِمتري المتصفح (P1): أخطاء الواجهة تُرسل إلى Sentry عبر الخادم.
 * نستخدم fetchImpl مزيّفًا لالتقاط المظروف المُرسل بلا أي شبكة حقيقية.
 */

const DSN_KEY = 'a'.repeat(32);
const ENV = {
  SENTRY_DSN: `https://${DSN_KEY}@o1.ingest.sentry.io/42`,
  SENTRY_RELEASE: 'abc123def456',
  SENTRY_ENVIRONMENT: 'staging',
};

function captureFetch() {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return { calls, impl };
}

/** يفكّ مظروف Sentry: سطران للميتاداتا ثم الحدث */
function eventOf(call) {
  const body = String(call.init.body);
  const lines = body.split('\n');
  assert.equal(lines.length, 3, 'مظروف Sentry من ثلاثة أسطر');
  const event = JSON.parse(lines[2]);
  return { meta: JSON.parse(lines[1]), event, headers: call.init.headers };
}

test('خطأ من المتصفح يصل إلى Sentry بوسوم الإصدار والبيئة', async () => {
  const { calls, impl } = captureFetch();
  const { base } = await startServer({ env: ENV, fetchImpl: impl });

  const res = await api(base, '/api/telemetry/client-error', {
    method: 'POST',
    body: { message: 'TypeError: boom', stack: 'at App.tsx:10', route: '/nile-cafe', level: 'error' },
  });
  assert.equal(res.status, 204, 'الرد دائمًا 204 — لا معلومات للمهاجم');

  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.length, 1, 'مظروف واحد أُرسل');
  const { event, headers } = eventOf(calls[0]);
  assert.match(headers['x-sentry-auth'], /sentry_key=/);
  assert.equal(event.platform, 'javascript');
  assert.equal(event.logger, 'browser');
  assert.equal(event.release, 'abc123def456');
  assert.equal(event.environment, 'staging');
  assert.equal(event.tags.route, '/nile-cafe');
  assert.equal(event.exception.values[0].value, 'TypeError: boom');
});

test('تنقية PII: بريد وهاتف ورمز في المسار لا يصلون إلى Sentry', async () => {
  const { calls, impl } = captureFetch();
  const { base } = await startServer({ env: ENV, fetchImpl: impl });

  await api(base, '/api/telemetry/client-error', {
    method: 'POST',
    body: {
      message: 'فشل الطلب لـ customer@example.com ورقم 01012345678',
      stack: 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N',
      route: '/nile-cafe/order?c=123456&token=secret-token',
    },
  });
  await new Promise((r) => setTimeout(r, 50));

  assert.equal(calls.length, 1);
  const rawBody = String(calls[0].init.body);
  assert.equal(rawBody.includes('customer@example.com'), false, 'البريد لا يُرسل');
  assert.equal(rawBody.includes('01012345678'), false, 'الهاتف لا يُرسل');
  assert.equal(rawBody.includes('secret-token'), false, 'query لا يُرسل');
  assert.equal(rawBody.includes('eyJhbGciOiJIUzI1NiJ9'), false, 'التوكن لا يُرسل');

  const { event } = eventOf(calls[0]);
  assert.equal(event.tags.route, '/nile-cafe/order', 'المسار فقط بلا query');
});

test('بلا SENTRY_DSN: لا شبكة ولا أخطاء ولا تسريب', async () => {
  const { calls, impl } = captureFetch();
  const { base } = await startServer({ fetchImpl: impl });

  const res = await api(base, '/api/telemetry/client-error', {
    method: 'POST',
    body: { message: 'x', route: '/' },
  });
  assert.equal(res.status, 204);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 0, 'بلا DSN لا يوجد أي اتصال خارجي');
});

test('جسم فارغ أو غير JSON لا يسبب خطأ ولا إرسالًا', async () => {
  const { calls, impl } = captureFetch();
  const { base } = await startServer({ env: ENV, fetchImpl: impl });

  const empty = await api(base, '/api/telemetry/client-error', { method: 'POST', body: {} });
  assert.equal(empty.status, 204);

  const broken = await raw(base, '/api/telemetry/client-error', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{oops',
  });
  assert.equal(broken.status, 400, 'JSON غير صالح يُرفض كسائر المسارات');

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 0);
});

test('جسم أكبر من الحد يُرفض 413 (لا حشو لحصة Sentry)', async () => {
  const { base } = await startServer({ env: ENV, fetchImpl: async () => ({ ok: true, status: 200 }) });
  const big = 'x'.repeat(40 * 1024);
  const res = await raw(base, '/api/telemetry/client-error', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: big, route: '/' }),
  });
  assert.equal(res.status, 413);
});

test('تحديد المعدل: 30 طلبًا في الدقيقة كحد أقصى لكل IP', async () => {
  const { base } = await startServer({ env: ENV, fetchImpl: async () => ({ ok: true, status: 200 }) });
  let last = 0;
  for (let i = 0; i < 31; i += 1) {
    const res = await api(base, '/api/telemetry/client-error', {
      method: 'POST',
      body: { message: `err ${i}`, route: '/' },
    });
    last = res.status;
  }
  assert.equal(last, 429, 'الطلب الحادي والثلاثون يُرفض');
});

test('عاصفة الأخطاء: بصمة متكررة لا تستهلك الحصة (5 إرسالات كحد أقصى/دقيقة)', async () => {
  const { calls, impl } = captureFetch();
  const { base } = await startServer({ env: ENV, fetchImpl: impl });

  for (let i = 0; i < 8; i += 1) {
    await api(base, '/api/telemetry/client-error', {
      method: 'POST',
      body: { message: 'نفس الخطأ بالظبط', route: '/same' },
    });
  }
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(calls.length <= 5, `عدد الإرسالات ${calls.length} يجب ألا يتجاوز 5`);
  assert.ok(calls.length >= 1);
});
