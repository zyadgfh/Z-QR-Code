import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_STAFF } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

test('نداء الويتر: إنشاء → ظهور للكاشير → «قادم إليك» → الزبون يرى رسالة الطمأنة → «تم» يحذف نهائيًا', async () => {
  const { base, db } = await startServer();

  // الزبون على طاولة 5 يضغط 
  const c1 = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 5 } });
  assert.equal(c1.status, 201);
  assert.equal(c1.json.call.status, 'pending');
  assert.equal(c1.json.call.table_number, 5);
  assert.ok(c1.json.call.id.startsWith('WC-'));
  assert.equal(c1.json.existed, false);

  // ضغط متكرر → نفس النداء بلا ازدحام
  const clientToken = c1.json.client_token;
  assert.ok(clientToken);
  const c2 = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', clientToken, body: { table: 5 } });
  assert.equal(c2.json.call.id, c1.json.call.id);
  assert.equal(c2.json.existed, true);

  // الكاشير يرى: طاولة 5 تطلب الويتر
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const list = await api(base, '/api/shop/waiter-calls', { token: staffT });
  const found = list.json.find((c) => c.id === c1.json.call.id);
  assert.ok(found);
  assert.equal(found.status, 'pending');
  assert.equal(found.table_number, 5);

  // «قادم إليك » → الحالة on_the_way والزبون يرى رسالة الطمأنة
  const ack = await api(base, `/api/shop/waiter-calls/${c1.json.call.id}/acknowledge`, { token: staffT, method: 'POST' });
  assert.equal(ack.status, 200);
  assert.equal(ack.json.status, 'on_the_way');
  assert.ok(ack.json.acknowledged_at);
  const status = await api(base, `/api/public/shops/nile-cafe/waiter-call?table=5`);
  assert.equal(status.json.call.status, 'on_the_way');

  // إعادة «قادم إليك» مرة ثانية مرفوضة
  const reAck = await api(base, `/api/shop/waiter-calls/${c1.json.call.id}/acknowledge`, { token: staffT, method: 'POST' });
  assert.equal(reAck.status, 409);

  // «تم » → حذف نهائي والزبون يعود للزر الطبيعي
  const done = await api(base, `/api/shop/waiter-calls/${c1.json.call.id}/complete`, { token: staffT, method: 'POST' });
  assert.equal(done.status, 200);
  assert.equal(done.json.deleted, true);
  assert.equal(await db.get('waiter_calls', c1.json.call.id), null);
  const after = await api(base, `/api/public/shops/nile-cafe/waiter-call?table=5`);
  assert.equal(after.json.call, null);
  const list2 = await api(base, '/api/shop/waiter-calls', { token: staffT });
  assert.equal(list2.json.find((c) => c.id === c1.json.call.id), undefined);
});

test('العزل والصحة: طاولة غير صحيحة 400، إلغاء الزبون يعمل قبل الرد، ومحل آخر لا يرى ولا يعتمد', async () => {
  const { base } = await startServer();
  // طاولة خارج النطاق
  assert.equal((await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 99 } })).status, 400);
  assert.equal((await api(base, '/api/public/shops/nile-cafe/waiter-call?table=0')).json.call, null);

  // إنشاء ثم إلغاء من الزبون قبل قدوم الويتر → اختفى
  const c = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 2 } });
  assert.equal(c.status, 201);
  const cancel = await api(base, `/api/public/shops/nile-cafe/waiter-call/${c.json.call.id}/cancel`, { method: 'POST', clientToken: c.json.client_token });
  assert.equal(cancel.status, 200);
  assert.equal((await api(base, `/api/public/shops/nile-cafe/waiter-call?table=2`)).json.call, null);
  // إلغاء بعد القبول مرفوض (404 — لم تعد pending)
  const c2 = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 2 } });
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  await api(base, `/api/shop/waiter-calls/${c2.json.call.id}/acknowledge`, { token: staffT, method: 'POST' });
  assert.equal((await api(base, `/api/public/shops/nile-cafe/waiter-call/${c2.json.call.id}/cancel`, { method: 'POST', clientToken: c2.json.client_token })).status, 404);

  // محل آخر (برجر): لا يرى نداءات النيل ولا يعتمد عليها
  const cNile = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 3 } });
  const burgerT = await login(base, 'owner@burger.app', 'owner123');
  const burgerList = await api(base, '/api/shop/waiter-calls', { token: burgerT });
  assert.equal(burgerList.json.find((x) => x.id === cNile.json.call.id), undefined);
  const crossAck = await api(base, `/api/shop/waiter-calls/${cNile.json.call.id}/acknowledge`, { token: burgerT, method: 'POST' });
  assert.equal(crossAck.status, 404);
  const crossDone = await api(base, `/api/shop/waiter-calls/${cNile.json.call.id}/complete`, { token: burgerT, method: 'POST' });
  assert.equal(crossDone.status, 404);
});

test('الخمول: نداء بلا إتمام لأكثر من 30 دقيقة يُحذف تلقائيًا عند أول قراءة', async () => {
  const { base, db } = await startServer();
  const c = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 8 } });
  // نرجع وقت النداء 40 دقيقة خلفنا
  const old = Date.now() - 40 * 60 * 1000;
  await db.update('waiter_calls', c.json.call.id, { created_at: old });
  // قراءة الزبون مبتشوفهوش (والقراءة دي مبتكتبش في القاعدة)
  const status = await api(base, `/api/public/shops/nile-cafe/waiter-call?table=8`);
  assert.equal(status.json.call, null);
  // أول قراءة من الكاشير تنظفه فعليًا
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const list = await api(base, '/api/shop/waiter-calls', { token: staffT });
  assert.equal(list.json.find((x) => x.id === c.json.call.id), undefined);
  assert.equal(await db.get('waiter_calls', c.json.call.id), null);
  // ونداء جديد على نفس الترابيزة بيتعمل عادي مش بيرجع القديم
  const again = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 8 } });
  assert.equal(again.json.existed, false);
});
