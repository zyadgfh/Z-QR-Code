import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

 test('جلسة طلب لا تستطيع تعديل هاتف أو تقييم طلب آخر', async () => {
  const { base } = await startServer();
  const first = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [TEA] } });
  const second = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA] } });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  const wrongPhone = await api(base, `/api/public/orders/${second.json.id}/phone`, {
    method: 'PUT', clientToken: first.json.client_token, body: { phone: '01000000000' },
  });
  assert.equal(wrongPhone.status, 403);
  assert.equal(wrongPhone.json.error.code, 'CLIENT_SESSION_REQUIRED');

  const wrongRating = await api(base, `/api/public/orders/${second.json.id}/rating`, {
    method: 'POST', clientToken: first.json.client_token, body: { stars: 5 },
  });
  assert.equal(wrongRating.status, 403);
  assert.equal(wrongRating.json.error.code, 'CLIENT_SESSION_REQUIRED');

  const rightPhone = await api(base, `/api/public/orders/${second.json.id}/phone`, {
    method: 'PUT', clientToken: second.json.client_token, body: { phone: '01000000000' },
  });
  assert.equal(rightPhone.status, 200);
});

test('توكن نداء طاولة لا يستطيع إلغاء نداء طاولة أخرى', async () => {
  const { base } = await startServer();
  const first = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 1 } });
  const second = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 2 } });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  const wrong = await api(base, `/api/public/shops/nile-cafe/waiter-call/${second.json.call.id}/cancel`, {
    method: 'POST', clientToken: first.json.client_token,
  });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.json.error.code, 'CLIENT_SESSION_REQUIRED');

  const right = await api(base, `/api/public/shops/nile-cafe/waiter-call/${second.json.call.id}/cancel`, {
    method: 'POST', clientToken: second.json.client_token,
  });
  assert.equal(right.status, 200);
});

test('جلسة محادثة طاولة لا تُقرأ أو تُكتب من جلسة طاولة أخرى', async () => {
  const { base } = await startServer();
  const tableOne = await api(base, '/api/public/shops/nile-cafe/chat?table=1');
  const tableTwo = await api(base, '/api/public/shops/nile-cafe/chat?table=2');
  assert.equal(tableOne.status, 200);
  assert.equal(tableTwo.status, 200);

  const wrongRead = await api(base, '/api/public/shops/nile-cafe/chat?table=2', { clientToken: tableOne.json.client_token });
  assert.equal(wrongRead.status, 403);
  assert.equal(wrongRead.json.error.code, 'CLIENT_SESSION_REQUIRED');

  const wrongWrite = await api(base, '/api/public/shops/nile-cafe/chat/messages', {
    method: 'POST', clientToken: tableOne.json.client_token, body: { table: 2, body: 'رسالة غير مصرح بها' },
  });
  assert.equal(wrongWrite.status, 403);
  assert.equal(wrongWrite.json.error.code, 'CLIENT_SESSION_REQUIRED');
});
