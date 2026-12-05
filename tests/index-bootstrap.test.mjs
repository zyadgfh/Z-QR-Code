import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ensureFirestoreIndexes } = require('../server/lib/indexBootstrap');

const SA = Buffer.from(JSON.stringify({ project_id: 'test-proj', client_email: 'sa@test.iam' })).toString('base64');
const fakeMakeClient = async () => ({ async getAccessToken() { return { token: 'test-token' }; } });
const FAST = { FIRESTORE_INDEX_POLL_DELAY_MS: 10, FIRESTORE_INDEX_POLL_STEP_MS: 10 };

/** fetch مزيّف: POST إنشاء ينجح (أو يفشل عند failOn)، GET قائمة يرجع فهارس جاهزة */
function makeFetchFn({ failOn, listState = 'READY', withPrefix = false } = {}) {
  const calls = [];
  return {
    calls,
    async fetchFn(url, opts = {}) {
      calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
      if (opts.method === 'GET') {
        const defs = require('../firestore.indexes.json').indexes;
        const namespaces = withPrefix ? ['', 'stg_'] : [''];
        return { ok: true, status: 200, text: async () => JSON.stringify({ indexes: namespaces.flatMap((p) => defs.map((d) => ({
          collectionId: p + d.collectionGroup,
          state: listState,
          fields: d.fields.map((f) => ({ fieldPath: f.fieldPath, order: f.order, state: listState })),
        }))) }) };
      }
      if (failOn && calls.length === failOn) return { ok: false, status: 400, text: async () => 'bad definition' };
      return { ok: true, status: calls.length % 2 ? 200 : 409, text: async () => '{}' };
    },
  };
}

const ENV = { FIREBASE_SERVICE_ACCOUNT_B64: SA, ...FAST };

test('ينشئ الفهارس بschema v1beta1 ويستطلع الجاهزية', async () => {
  const { calls, fetchFn } = makeFetchFn({ withPrefix: true });
  const out = await ensureFirestoreIndexes({ env: { ...ENV, FIRESTORE_COLLECTION_PREFIX: 'stg_' }, fetchFn, makeClient: fakeMakeClient });
  const posts = calls.filter((c) => c.method === 'POST');
  const defs = require('../firestore.indexes.json').indexes.length;
  assert.equal(posts.length, defs * 2); // كل تعريف × مساحتا الأسماء
  assert.equal(out.apiVersion, 'v1beta1');
  assert.ok(calls[0].url.includes('projects/test-proj/databases/(default)/indexes'));
  assert.equal(calls[0].body.collectionId, 'orders'); // schema v1beta1: collectionId
  assert.ok(!('queryScope' in calls[0].body));
  assert.equal(calls.at(-1).method, 'GET'); // استطلاع الجاهزية
  assert.equal(out.ready, true);
  assert.equal(out.failedCount, 0);
});

test('يرفض غياب الـSA ويسجل فشل تعريف مع استطلاع مستمر', async () => {
  await assert.rejects(
    () => ensureFirestoreIndexes({ env: { FIRESTORE_COLLECTION_PREFIX: 'stg_' }, fetchFn: makeFetchFn().fetchFn, makeClient: fakeMakeClient }),
    /SERVICE_ACCOUNT/
  );
  const { calls, fetchFn } = makeFetchFn({ failOn: 3, listState: 'CREATING' });
  const out = await ensureFirestoreIndexes({ env: { ...ENV, FIRESTORE_DB_ID: 'staging' }, fetchFn, makeClient: fakeMakeClient });
  assert.ok(calls[0].url.includes('databases/staging/indexes'));
  assert.equal(out.failedCount, 1);
  assert.equal(out.ready, false); // CREATING لا يُعد جاهزًا حتى نهاية المحاولات
  assert.equal(out.total, require('../firestore.indexes.json').indexes.length);
});
