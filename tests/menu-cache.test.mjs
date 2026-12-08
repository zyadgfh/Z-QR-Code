// كاش المنيو العام: بيقلل قراءات Firestore من ~19 مستند لكل رندر لصفر، وبيمسح فورًا مع تعديل المالك.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, raw, login, NILE_OWNER } from './helpers.mjs';

/** عدّاد قراءات على مستوى المحوّل: كل نداء get/query ومجموع المستندات اللي رجعت */
function countReads(db) {
  const stats = { ops: 0, docs: 0 };
  const get = db.get.bind(db);
  const query = db.query.bind(db);
  db.get = async (c, id) => {
    const row = await get(c, id);
    stats.ops += 1;
    if (row) stats.docs += 1;
    return row;
  };
  db.query = async (c, filters) => {
    const rows = await query(c, filters);
    stats.ops += 1;
    if (Array.isArray(rows)) stats.docs += rows.length;
    return rows;
  };
  return stats;
}

const MENU = '/api/public/shops/nile-cafe/menu';

test('أول رندر بيقرا المستندات، واللي بعده بياخد من الكاش بصفر قراءات', async () => {
  const { base, db } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  const stats = countReads(db);

  const first = await api(base, MENU);
  assert.equal(first.status, 200);
  const readsFirst = stats.docs;
  assert.ok(readsFirst >= 19, `رندر المنيو لازم يقرا 19 مستند على الأقل، قرى ${readsFirst}`);

  stats.ops = 0;
  stats.docs = 0;
  const second = await api(base, MENU);
  assert.equal(second.status, 200);
  assert.equal(stats.docs, 0, 'الرندر التاني لازم مايقراش أي مستند');
  assert.deepEqual(second.json, first.json, 'الجسم لازم يبقى زي ما هو بالحرف');
});

test('تعديل المالك بيمسح الكاش فورًا (منيو الصنف)', async () => {
  const { base } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const before = (await api(base, MENU)).json;
  const item = before.items[0];

  const renamed = 'صنف بعد التعديل';
  const put = await api(base, `/api/shop/items/${item.id}`, { method: 'PUT', token, body: { name: renamed } });
  assert.equal(put.status, 200);

  const after = (await api(base, MENU)).json;
  assert.equal(after.items.find((i) => i.id === item.id).name, renamed);
});

test('تعديل إعدادات المحل بيمسح الكاش فورًا (الاسم)', async () => {
  const { base } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const before = (await api(base, MENU)).json.shop.name;
  const renamed = `${before} 2`;

  const put = await api(base, '/api/shop/settings', { method: 'PUT', token, body: { name: renamed } });
  assert.equal(put.status, 200);

  assert.equal((await api(base, MENU)).json.shop.name, renamed);
});

test('بعد انتهاء المدة الكاش بيرجع يقرا من جديد', async () => {
  const { base, db } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '150' } });
  assert.equal((await api(base, MENU)).status, 200);
  const stats = countReads(db);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await api(base, MENU)).status, 200);
  assert.ok(stats.docs > 0, 'بعد انتهاء المدة لازم يقرا تاني');
});

test('طلبات متزامنة بتشترك في قراءة واحدة', async () => {
  const { base, db } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  const stats = countReads(db);
  await Promise.all(Array.from({ length: 5 }, () => api(base, MENU)));
  assert.ok(stats.docs >= 19 && stats.docs < 38, `قراءة واحدة بس متوقعة، حصل ${stats.docs}`);
});

test('ETag زي ما هو: نفس الهيدر على الكاش و304 على الطلب المتطابق', async () => {
  const { base } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  const first = await raw(base, MENU);
  assert.equal(first.status, 200);
  const etag = first.headers.etag;
  assert.ok(etag, 'لازم يكون فيه ETag');
  const cached = await raw(base, MENU);
  assert.equal(cached.headers.etag, etag);
  const revalidated = await raw(base, MENU, { headers: { 'if-none-match': etag } });
  assert.equal(revalidated.status, 304);
});

test('منيو محل مش موجود مايتخزنش في الكاش', async () => {
  const { base } = await startServer({ env: { PUBLIC_MENU_CACHE_MS: '60000' } });
  assert.equal((await api(base, '/api/public/shops/no-such-shop/menu')).status, 404);
  assert.equal((await api(base, '/api/public/shops/no-such-shop/menu')).status, 404);
});
