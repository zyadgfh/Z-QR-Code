// فهرس مركّب ناقص لازم يبان كخطأ صريح، مش قراءة صامتة للمجموعة كلها.
// السقوط القديم (queryOrdered → this.query(c, eq)) كان يقرا كل وثائق المجموعة
// ويصفّي في الذاكرة: الاستعلام «ينجح» باستهلاك حصة القراءات، وده اللي حرق الحصة في 8 ديسمبر.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { FirestoreDB, MissingIndexError, indexFieldsFor, isMissingIndex } = require('../server/db/firestore.js');
const { MemoryDB } = require('../server/db/memory.js');

const FAILED_PRECONDITION = () =>
  Object.assign(new Error('9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/x/indexes'), { code: 9 });

/** محوّل Firestore حقيقي بلا شبكة: _col بيرجّع باني استعلام بيرمي خطأ الفهرس */
function fakeFirestore({ error = FAILED_PRECONDITION() } = {}) {
  const calls = { get: 0, count: 0, chain: [] };
  const builder = () => {
    const q = {
      where(field, op, value) { calls.chain.push(`where ${field} ${op}`); return q; },
      orderBy(field, dir) { calls.chain.push(`orderBy ${field} ${dir}`); return q; },
      limit(n) { calls.chain.push(`limit ${n}`); return q; },
      offset(n) { calls.chain.push(`offset ${n}`); return q; },
      startAfter(...args) { calls.chain.push(`startAfter ${args.length}`); return q; },
      get() { calls.get += 1; return Promise.reject(error); },
      count() { return { get() { calls.count += 1; return Promise.reject(error); } }; },
    };
    return q;
  };
  const db = Object.create(FirestoreDB.prototype);
  db.kind = 'firestore';
  db._col = () => builder();
  // لو أي مسار لسه بيسقط لقراءة المجموعة كاملة، العدّاد ده هيزيد والاختبار يفشل
  db.query = () => { throw new Error('full collection scan must not happen when an index is missing'); };
  return { db, calls };
}

test('queryOrdered: فهرس ناقص = MISSING_INDEX صريح باسم المجموعة والحقول', async () => {
  const { db, calls } = fakeFirestore();
  await assert.rejects(
    db.queryOrdered('orders', [{ field: 'shop_id', value: 's1' }], { orderBy: 'created_at', direction: 'desc', limit: 100 }),
    (err) => {
      assert.equal(err.code, 'MISSING_INDEX');
      assert.equal(err.status, 500);
      assert.match(err.message, /orders/);
      assert.match(err.message, /shop_id ASC/);
      assert.match(err.message, /created_at DESC/);
      assert.match(err.message, /firestore\.indexes\.json/);
      assert.deepEqual(err.details.index, {
        collectionGroup: 'orders',
        queryScope: 'COLLECTION',
        fields: [
          { fieldPath: 'shop_id', order: 'ASCENDING' },
          { fieldPath: 'created_at', order: 'DESCENDING' },
        ],
      });
      // رابط إنشاء الفهرس اللي Firestore نفسه بيرجعه بيتنقل للمشرف
      assert.match(err.details.hint, /console\.firebase\.google\.com/);
      return true;
    }
  );
  assert.equal(calls.get, 1, 'استعلام واحد فاشل، بلا محاولة تانية');
});

test('count: فهرس ناقص = MISSING_INDEX، وبلا عدّ بديل بقراءة كاملة', async () => {
  const { db } = fakeFirestore();
  await assert.rejects(
    db.count('orders', [{ field: 'shop_id', value: 's1' }, { field: 'created_at', op: '>=', value: 1 }]),
    (err) => {
      assert.equal(err.code, 'MISSING_INDEX');
      assert.deepEqual(err.details.index.fields.map((f) => f.fieldPath), ['shop_id', 'created_at']);
      return true;
    }
  );
});

test('queryPaged: فهرس ناقص = MISSING_INDEX (لا offset ولا عدّ صامت)', async () => {
  const { db } = fakeFirestore();
  await assert.rejects(
    db.queryPaged('orders', [{ field: 'shop_id', value: 's1' }], { limit: 50, offset: 100, orderBy: 'created_at' }),
    (err) => err.code === 'MISSING_INDEX'
  );
});

test('أي خطأ تاني (صلاحيات/شبكة) بيمر زي ما هو، مش بيتلبّس MISSING_INDEX', async () => {
  const denied = Object.assign(new Error('7 PERMISSION_DENIED'), { code: 7 });
  const { db } = fakeFirestore({ error: denied });
  await assert.rejects(
    db.queryOrdered('orders', [{ field: 'shop_id', value: 's1' }], { orderBy: 'created_at' }),
    (err) => err === denied
  );
});

test('شكل الفهرس المشتق يطابق قاعدة Firestore: مساواة أولًا ثم الترتيب', () => {
  const fields = indexFieldsFor(
    [{ field: 'shop_id', value: 's' }, { field: 'branch_id', value: 'b' }, { field: 'created_at', op: '>=', value: 1 }],
    { orderBy: 'created_at', direction: 'desc' }
  );
  assert.deepEqual(fields, [
    { fieldPath: 'shop_id', order: 'ASCENDING' },
    { fieldPath: 'branch_id', order: 'ASCENDING' },
    { fieldPath: 'created_at', order: 'DESCENDING' },
  ]);
  assert.equal(isMissingIndex({ code: 9 }), true);
  assert.equal(isMissingIndex(new Error('requires an index')), true);
  assert.equal(isMissingIndex(new Error('boom')), false);
});

test('عبر الـAPI: فهرس ناقص بيرجع 500 MISSING_INDEX مع شكل الفهرس، مش 500 عام', async () => {
  class IndexBrokenDB extends MemoryDB {
    async queryOrdered(c, filters, opts) {
      if (c === 'orders') throw new MissingIndexError('orders', filters, opts);
      return super.queryOrdered(c, filters, opts);
    }
  }
  const { base } = await startServer({ db: new IndexBrokenDB() });
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const res = await api(base, '/api/shop/orders', { token: t });
  assert.equal(res.status, 500);
  assert.equal(res.json.error.code, 'MISSING_INDEX');
  assert.match(res.json.error.message, /orders/);
  assert.ok(Array.isArray(res.json.error.details.index.fields), 'الرد بيقول أنهي فهرس ناقص');
});

test('كل استعلام مركّب في الكود له فهرس في firestore.indexes.json', () => {
  const file = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));
  const has = (collectionGroup, fields) =>
    file.indexes.some(
      (ix) =>
        ix.collectionGroup === collectionGroup &&
        ix.fields.length === fields.length &&
        fields.every((f, i) => ix.fields[i].fieldPath === f.fieldPath && (ix.fields[i].order || 'ASCENDING') === f.order)
    );
  // الاستعلامات اللي بتحتاج فهرسًا مركّبًا فعلًا (مساواة + ترتيب/مدى). أي واحد
  // ناقص هنا = MISSING_INDEX في الإنتاج، فالقايمة جزء من العقد.
  const required = [
    ['orders', [{ fieldPath: 'shop_id', order: 'ASCENDING' }, { fieldPath: 'created_at', order: 'DESCENDING' }]],
    ['orders', [
      { fieldPath: 'shop_id', order: 'ASCENDING' },
      { fieldPath: 'branch_id', order: 'ASCENDING' },
      { fieldPath: 'created_at', order: 'DESCENDING' },
    ]],
    ['orders', [
      { fieldPath: 'shop_id', order: 'ASCENDING' },
      { fieldPath: 'status', order: 'ASCENDING' },
      { fieldPath: 'created_at', order: 'DESCENDING' },
    ]],
    ['chat_messages', [{ fieldPath: 'session_id', order: 'ASCENDING' }, { fieldPath: 'created_at', order: 'DESCENDING' }]],
    ['finance_events', [{ fieldPath: 'shop_id', order: 'ASCENDING' }, { fieldPath: 'created_at', order: 'DESCENDING' }]],
  ];
  for (const [collection, fields] of required) {
    assert.ok(has(collection, fields), `فهرس ناقص في firestore.indexes.json: ${collection} ${fields.map((f) => f.fieldPath).join('+')}`);
  }
});
