import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 2, option_ids: [] };
const ORDER_URL = '/api/public/shops/nile-cafe/orders';

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}
const shopOrders = (db) => db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }]);
const payEvents = async (db) => (await db.query('finance_events', [{ field: 'shop_id', value: 'shop_nile' }])).filter((e) => e.type === 'payment');

// ================= إنشاء الطلب: مفتاح التكرار =================

test('idempotency: نفس المفتاح مرتين بيرجع نفس الطلب وبيسجّل طلب واحد', async () => {
  const { base, db } = await startServer();
  const key = 'order-key-0001';
  const a = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': key } });
  const b = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': key } });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(a.json.id, b.json.id);
  assert.equal(a.json.total, b.json.total);
  assert.equal(b.json.idempotent_replay, true);
  const rows = await shopOrders(db);
  assert.equal(rows.filter((o) => o.id === a.json.id).length, 1);
});

test('idempotency: المفتاح جوه الـbody كمان بيشتغل', async () => {
  const { base, db } = await startServer();
  const key = 'order-key-body1';
  const a = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA], idempotency_key: key } });
  const b = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA], idempotency_key: key } });
  assert.equal(a.json.id, b.json.id);
  const mine = (await shopOrders(db)).filter((o) => o.id === a.json.id);
  assert.equal(mine.length, 1);
});

test('idempotency: محاولتان متزامنتان بنفس المفتاح ما بيعملوش طلبين', async () => {
  const { base, db } = await startServer();
  const key = 'order-key-race1';
  const [a, b] = await Promise.all([
    api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': key } }),
    api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': key } }),
  ]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(a.json.id, b.json.id);
  const rows = (await shopOrders(db)).filter((o) => o.id === a.json.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].items.length, 1);
});

test('idempotency: مفاتيح مختلفة = طلبات مختلفة، وبلا مفتاح السلوك زي قبل كده', async () => {
  const { base } = await startServer();
  const one = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': 'order-key-a1' } });
  const two = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] }, headers: { 'idempotency-key': 'order-key-b2' } });
  assert.notEqual(one.json.id, two.json.id);
  const three = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] } });
  const four = await api(base, ORDER_URL, { method: 'POST', body: { service: 'takeaway', items: [TEA] } });
  assert.notEqual(three.json.id, four.json.id);
});

// ================= الدفع: مفتاح التكرار =================

test('idempotency: نفس مفتاح الدفع مرتين بيخصم مرة واحدة', async () => {
  const { base, db } = await startServer();
  const t = await owner(base);
  const o = await api(base, '/api/shop/orders/pos', { token: t, method: 'POST', body: { service: 'pos', items: [TEA], payment_method: 'unpaid' } });
  assert.equal(o.status, 201);
  const url = `/api/shop/finance/orders/${o.json.id}/pay`;
  const key = 'pay-key-000001';
  const a = await api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': key } });
  const b = await api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': key } });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.json.payment_status, 'paid');
  assert.equal(b.json.payment_status, 'paid');
  assert.equal((await payEvents(db)).length, 1);
});

test('idempotency: محاولتا دفع متزامنتان بنفس المفتاح = خصم واحد', async () => {
  const { base, db } = await startServer();
  const t = await owner(base);
  const o = await api(base, '/api/shop/orders/pos', { token: t, method: 'POST', body: { service: 'pos', items: [TEA], payment_method: 'unpaid' } });
  const url = `/api/shop/finance/orders/${o.json.id}/pay`;
  const key = 'pay-key-race01';
  const [a, b] = await Promise.all([
    api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': key } }),
    api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': key } }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await payEvents(db)).length, 1);
});

test('idempotency: دفع تانٍ بمفتاح مختلف على طلب مدفوع بيرفض (مافيش خصم تاني)', async () => {
  const { base, db } = await startServer();
  const t = await owner(base);
  const o = await api(base, '/api/shop/orders/pos', { token: t, method: 'POST', body: { service: 'pos', items: [TEA], payment_method: 'unpaid' } });
  const url = `/api/shop/finance/orders/${o.json.id}/pay`;
  assert.equal((await api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': 'pay-key-first1' } })).status, 200);
  const again = await api(base, url, { token: t, method: 'POST', body: { method: 'cash' }, headers: { 'idempotency-key': 'pay-key-second' } });
  assert.equal(again.status, 409);
  assert.equal((await payEvents(db)).length, 1);
});
