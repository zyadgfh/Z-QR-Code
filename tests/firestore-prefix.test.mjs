import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FirestoreDB, resolveCollectionPrefix } = require('../server/db/firestore');

test('resolveCollectionPrefix يقبل الفراغ والصالح ويرفض غير الصالح', () => {
  assert.equal(resolveCollectionPrefix({}), '');
  assert.equal(resolveCollectionPrefix({ FIRESTORE_COLLECTION_PREFIX: 'stg_' }), 'stg_');
  assert.equal(resolveCollectionPrefix({ FIRESTORE_COLLECTION_PREFIX: '  staging ' }), 'staging');
  assert.equal(resolveCollectionPrefix({ FIRESTORE_COLLECTION_PREFIX: 'STG1' }), 'STG1');
  assert.throws(
    () => resolveCollectionPrefix({ FIRESTORE_COLLECTION_PREFIX: 'bad prefix!' }),
    /FIRESTORE_COLLECTION_PREFIX/
  );
  assert.throws(
    () => resolveCollectionPrefix({ FIRESTORE_COLLECTION_PREFIX: 'لا-عربي' }),
    /FIRESTORE_COLLECTION_PREFIX/
  );
});

test('_col يلحق البادئة على أسماء الـcollections ويشتغل بدونها', async () => {
  const names = [];
  const fakeDb = {
    collection(name) {
      names.push(name);
      const q = {
        doc: () => ({ get: async () => ({ exists: false }) }),
        where: () => q,
        count: () => ({ get: async () => ({ data: () => ({ count: 0 }) }) }),
        get: async () => ({ docs: [] }),
      };
      return q;
    },
  };

  const bare = Object.create(FirestoreDB.prototype);
  bare.db = fakeDb;
  await bare.get('shops', 'x');
  assert.deepEqual(names, ['shops']);

  names.length = 0;
  const prefixed = Object.create(FirestoreDB.prototype);
  prefixed.db = fakeDb;
  prefixed._prefix = 'stg_';
  await prefixed.get('shops', 'x');
  assert.deepEqual(names, ['stg_shops']);
  await prefixed.query('orders', []);
  assert.deepEqual(names, ['stg_shops', 'stg_orders']);
});
