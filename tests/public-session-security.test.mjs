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

test('جلسة محادثة طاولة لا تُقرأ من جهاز تاني أو من طاولة تانية', async () => {
  const { base } = await startServer();
  const { randomBytes } = await import('node:crypto');
  const one = randomBytes(32).toString('base64url');
  const two = randomBytes(32).toString('base64url');
  await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: two, body: { table: 2, body: 'سر طاولة 2' } });

  // device one asks for table 2: it gets no session and none of table 2's messages
  const wrongRead = await api(base, '/api/public/shops/nile-cafe/chat?table=2', { clientToken: one });
  assert.equal(wrongRead.status, 200);
  assert.equal(wrongRead.json.session, null);
  assert.equal(wrongRead.json.messages.length, 0);

  // device one writing for table 2 opens its own session; table 2's owner never sees it
  const otherWrite = await api(base, '/api/public/shops/nile-cafe/chat/messages', {
    method: 'POST', clientToken: one, body: { table: 2, body: 'رسالة من جهاز تاني' },
  });
  assert.equal(otherWrite.status, 201);
  const ownerView = await api(base, '/api/public/shops/nile-cafe/chat?table=2', { clientToken: two });
  assert.deepEqual(ownerView.json.messages.map((m) => m.body), ['سر طاولة 2']);
});
