import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ensureFirestoreIndexes } = require('../server/lib/indexBootstrap');

const SA = Buffer.from(JSON.stringify({ project_id: 'test-proj', client_email: 'sa@test.iam' })).toString('base64');
const fakeMakeClient = async () => ({ async getAccessToken() { return { token: 'test-token' }; } });

function makeFetchFn({ failOn } = {}) {
  const calls = [];
  return {
    calls,
    async fetchFn(url, opts = {}) {
      calls.push({ url, method: opts.method, auth: opts.headers?.authorization });
      if (failOn && calls.length === failOn) return { ok: false, status: 400, text: async () => 'bad definition' };
      return { ok: true, status: calls.length % 2 ? 200 : 409, text: async () => '{}' };
    },
  };
}

test('ينشئ الفهارس للبادئة وللأصل معًا (12 نداء) ويرفض غياب الـSA', async () => {
  await assert.rejects(
    () => ensureFirestoreIndexes({
      env: { FIRESTORE_COLLECTION_PREFIX: 'stg_' },
      fetchFn: makeFetchFn().fetchFn,
      makeClient: fakeMakeClient,
    }),
    /SERVICE_ACCOUNT/
  );

  const { calls, fetchFn } = makeFetchFn();
  const out = await ensureFirestoreIndexes({
    env: { FIREBASE_SERVICE_ACCOUNT_B64: SA, FIRESTORE_COLLECTION_PREFIX: 'stg_' },
    fetchFn,
    makeClient: fakeMakeClient,
  });
  assert.equal(calls.length, 12); // 6 تعريفات × مساحتا الأسماء
  assert.equal(out.failedCount, 0);
  assert.ok(calls[0].url.includes('projects/test-proj/databases/(default)/indexes'));
  assert.equal(calls[0].method, 'POST');
  assert.ok(calls[0].auth.startsWith('Bearer test-token'));
  assert.ok(out.results.every((r) => r.ok));
  assert.ok(out.results.some((r) => r.status === 409), 'ALREADY_EXISTS نجاح');
});

test('رفض v1 بـ404 يسقط إلى v1beta1 ويكمل', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.includes('/v1/')) return { ok: false, status: 404, text: async () => '<html>Error 404</html>' };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  const out = await ensureFirestoreIndexes({
    env: { FIREBASE_SERVICE_ACCOUNT_B64: SA },
    fetchFn,
    makeClient: fakeMakeClient,
  });
  assert.equal(out.apiVersion, 'v1beta1');
  assert.equal(out.failedCount, 0);
  assert.equal(calls.length, 7); // أول فهرس: v1 ثم v1beta1، والخمسة الباقية عبر v1beta1 مباشرة
  assert.ok(calls[0].includes('/v1/') && calls[1].includes('/v1beta1/'));
});

test('قاعدة البيانات المسماة تدخل في المسار وفشل التعريف يُسجل', async () => {
  const { calls, fetchFn } = makeFetchFn({ failOn: 3 });
  const out = await ensureFirestoreIndexes({
    env: { FIREBASE_SERVICE_ACCOUNT_B64: SA, FIRESTORE_DB_ID: 'staging' },
    fetchFn,
    makeClient: fakeMakeClient,
  });
  assert.ok(calls[0].url.includes('databases/staging/indexes'));
  assert.equal(out.failedCount, 1);
  assert.equal(out.failed[0].status, 400);
});
