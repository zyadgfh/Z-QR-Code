// ترقيم بالمؤشر بدل offset: offset في Firestore بيتحسب قراءات لكل وثيقة متخطّاة،
// فصفحة 2 من 500 طلب كانت تكلّف 100 قراءة بدل 50. المؤشر موقع في الفهرس،
// وكسر التعادل بمعرّف المستند بيمنع تكرار أو ضياع صفوف لما يتساوى created_at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory.js');
const { encodeCursor, decodeCursor, cursorFromRows } = require('../server/lib/cursor.js');
const { FirestoreDB } = require('../server/db/firestore.js');

const loaderModule = await import('../client/src/pages/admin/shopWorkspaceLoad.mjs');

function seedOrder(db, { shopId = 'shop_nile', id, at, status = 'done', total = 50 }) {
  return db.set('orders', id, {
    id,
    shop_id: shopId,
    status,
    total,
    tip: 0,
    discount_amount: 0,
    tax_total: 0,
    loyalty_discount: 0,
    points_earned: 0,
    created_at: at,
    items: [],
  });
}

test('المحوّل: مؤشر الصفحة يعيد الصفوف اللي بعده بالضبط، بلا تكرار ولا ضياع عند تساوي created_at', async () => {
  const db = new MemoryDB();
  const same = 1_700_000_000_000;
  for (let i = 0; i < 10; i += 1) {
    // خمسة طلبات بنفس اللحظة (تعادل) وخمسة بمواعيد مختلفة
    await seedOrder(db, { id: `ord_${String(i).padStart(2, '0')}`, at: i < 5 ? same : same - i * 1000 });
  }
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 10; page += 1) {
    const rows = await db.queryOrdered('orders', [{ field: 'shop_id', value: 'shop_nile' }], {
      orderBy: 'created_at',
      direction: 'desc',
      limit: 3,
      after: cursor || undefined,
    });
    if (!rows.length) break;
    seen.push(...rows.map((r) => r.id));
    cursor = cursorFromRows(rows, 'created_at', 3);
    if (!cursor) break;
  }
  assert.equal(seen.length, 10, 'كل الطلبات ظهرت مرة واحدة');
  assert.equal(new Set(seen).size, 10, 'مفيش صف متكرر');
  // الأحدث أولًا، والتعادل مكسور بمعرّف المستند تصاعديًا
  assert.deepEqual(seen, ['ord_00', 'ord_01', 'ord_02', 'ord_03', 'ord_04', 'ord_05', 'ord_06', 'ord_07', 'ord_08', 'ord_09']);
});

test('شكل المؤشر: base64url مشفّر، وأي مؤشر تالف يترجم لـ400 صريح', () => {
  const encoded = encodeCursor(1700000000000, 'ord_abc');
  assert.equal(typeof encoded, 'string');
  assert.ok(!encoded.includes('='), 'base64url بلا حشو');
  assert.deepEqual(decodeCursor(encoded), { value: 1700000000000, id: 'ord_abc' });
  assert.equal(decodeCursor(undefined), null);
  assert.equal(decodeCursor(''), null);
  for (const bad of ['not-a-cursor', Buffer.from('{"i":123}').toString('base64url'), 'x'.repeat(500)]) {
    assert.throws(() => decodeCursor(bad), (err) => err.code === 'INVALID_CURSOR' && err.status === 400);
  }
});

test('مسار طلبات المحل: صفحة أولى + مؤشر، والشكل لسه مصفوفة (توافق خلفي للموبايل)', async () => {
  const { base, db } = await startServer();
  const now = Date.now();
  for (let i = 0; i < 25; i += 1) await seedOrder(db, { id: `ord_page_${String(i).padStart(3, '0')}`, at: now - i * 1000 });
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const first = await raw(base, '/api/shop/orders?limit=10', { headers: { authorization: `Bearer ${t}` } });
  const firstRows = JSON.parse(first.buffer.toString('utf8'));
  assert.equal(first.status, 200);
  assert.ok(Array.isArray(firstRows), 'الشكل لسه مصفوفة');
  assert.equal(firstRows.length, 10);
  const next = first.headers['x-next-cursor'];
  assert.ok(next, 'فيه مؤشر للصفحة التالية');

  const second = await raw(base, `/api/shop/orders?limit=10&cursor=${encodeURIComponent(next)}`, { headers: { authorization: `Bearer ${t}` } });
  assert.equal(second.status, 200);
  const secondRows = JSON.parse(second.buffer.toString('utf8'));
  const firstIds = new Set(firstRows.map((o) => o.id));
  assert.equal(secondRows.filter((o) => firstIds.has(o.id)).length, 0, 'مفيش طلب مكرر بين الصفحتين');

  // الصفحة الأخيرة: بلا مؤشر
  const third = await raw(base, `/api/shop/orders?limit=10&cursor=${encodeURIComponent(second.headers['x-next-cursor'])}`, { headers: { authorization: `Bearer ${t}` } });
  assert.equal(third.status, 200);
  assert.equal(third.headers['x-next-cursor'], undefined);

  // بلا بارامترات: نفس السلوك القديم (مصفوفة، حد 100)
  const plain = await api(base, '/api/shop/orders', { token: t });
  assert.equal(plain.status, 200);
  assert.ok(Array.isArray(plain.json));
  assert.ok(plain.json.length <= 100);

  const bad = await api(base, '/api/shop/orders?cursor=garbage', { token: t });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_CURSOR');
});

test('لوحة المنصة: ترقيم طلبات المحل بالمؤشر، وشكل الرد زي ما هو', async () => {
  const { base, db } = await startServer();
  const now = Date.now();
  for (let i = 0; i < 120; i += 1) await seedOrder(db, { id: `ord_admin_${String(i).padStart(3, '0')}`, at: now - i * 1000 });
  const admin = await login(base, ADMIN.email, ADMIN.password);

  const page1 = await api(base, '/api/admin/shops/shop_nile/orders?limit=50', { token: admin });
  assert.equal(page1.status, 200);
  assert.equal(page1.json.items.length, 50);
  assert.ok(page1.json.total >= 120, 'إجمالي الطلبات (بما فيها طلبات الديمو)');
  assert.equal(page1.json.limit, 50);
  assert.ok(page1.json.next_cursor);

  const page2 = await api(base, `/api/admin/shops/shop_nile/orders?limit=50&cursor=${encodeURIComponent(page1.json.next_cursor)}`, { token: admin });
  assert.equal(page2.status, 200);
  const seen = new Set(page1.json.items.map((o) => o.id));
  assert.equal(page2.json.items.filter((o) => seen.has(o.id)).length, 0);

  // offset لسه مقبول لأي عميل قديم
  const legacy = await api(base, '/api/admin/shops/shop_nile/orders?limit=50&offset=50', { token: admin });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.json.items.length, 50);
  assert.equal(legacy.json.offset, 50);
});

test('محوّل Firestore: المؤشر بيبدأ بعد وثيقة المؤشر نفسها، بلا ترتيب إضافي على __name__', async () => {
  const chain = [];
  const anchor = { id: 'ord_50', exists: true };
  const db = Object.create(FirestoreDB.prototype);
  db.kind = 'firestore';
  db._col = () => {
    const q = {
      where: () => q,
      orderBy: (field, dir) => { chain.push(`orderBy ${field} ${dir}`); return q; },
      limit: (n) => { chain.push(`limit ${n}`); return q; },
      startAfter: (arg) => { chain.push(arg === anchor ? 'startAfter doc' : `startAfter ${JSON.stringify(arg)}`); return q; },
      get: async () => ({ size: 0, docs: [] }),
      doc: (id) => ({ get: async () => (id === 'ord_50' ? anchor : { exists: false }) }),
    };
    return q;
  };
  await db.queryOrdered('orders', [{ field: 'shop_id', value: 's1' }], {
    orderBy: 'created_at',
    direction: 'desc',
    limit: 50,
    after: { value: 1700000000000, id: 'ord_50' },
  });
  assert.ok(chain.includes('startAfter doc'), 'البداية من وثيقة المؤشر');
  assert.ok(!chain.some((c) => c.includes('__name__')), 'مفيش ترتيب على __name__ (مايحتاجش فهرس جديد)');
  assert.ok(chain.includes('orderBy created_at desc'));

  // الوثيقة اختفت أثناء الترقيم: نكمل من قيمة الحقل بدل ما نفشل
  chain.length = 0;
  await db.queryOrdered('orders', [{ field: 'shop_id', value: 's1' }], {
    orderBy: 'created_at',
    direction: 'desc',
    limit: 50,
    after: { value: 1700000000000, id: 'ord_gone' },
  });
  assert.ok(chain.includes('startAfter 1700000000000'), 'مسار احتياطي لما وثيقة المؤشر تكون اتمسحت');
});

test('واجهة المنصة: مساعد الصفحات يبني الاستعلام بالمؤشر ويحفظ مؤشرات الصفحات', () => {
  const { ordersQueryForPage, withNextOrdersCursor, ordersPageCursor } = loaderModule;
  assert.equal(ordersQueryForPage(0, [null]), 'limit=50');
  let cursors = withNextOrdersCursor([null], 0, 'cur-2');
  assert.deepEqual(cursors, [null, 'cur-2']);
  assert.equal(ordersPageCursor(cursors, 1), 'cur-2');
  assert.equal(ordersQueryForPage(1, cursors), 'limit=50&cursor=cur-2');
  // الرجوع لصفحة أولى بينسى المؤشرات الأبعد
  cursors = withNextOrdersCursor(cursors, 0, 'cur-2b');
  assert.deepEqual(cursors, [null, 'cur-2b']);
  // آخر صفحة: بلا مؤشر تالي
  assert.deepEqual(withNextOrdersCursor([null], 0, null), [null]);
});
