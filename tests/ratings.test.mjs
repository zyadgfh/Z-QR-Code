// Guest ratings: the customer rates from the order page, the shop sees the ratings and the average.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

async function placeOrder(base) {
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  const item = menu.json.items[0];
  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 1, items: [{ item_id: item.id, qty: 1 }] },
  });
  assert.equal(order.status, 201);
  return order.json;
}

test('a guest rating reaches the shop with the comment, and the average follows', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await placeOrder(base);

  const rated = await api(base, `/api/public/orders/${order.id}/rating`, {
    method: 'POST',
    clientToken: order.client_token,
    body: { stars: 4, comment: 'الأكل حلو بس الاستنى طال' },
  });
  assert.equal(rated.status, 200);

  const view = await api(base, '/api/shop/ratings', { token: owner });
  assert.equal(view.status, 200);
  assert.equal(view.json.count, 1);
  assert.equal(view.json.last30_count, 1);
  assert.equal(view.json.average, 4);
  assert.equal(view.json.distribution['4'], 1);
  assert.equal(view.json.recent[0].order_id, order.id);
  assert.equal(view.json.recent[0].comment, 'الأكل حلو بس الاستنى طال');
  assert.equal(view.json.recent[0].table_number, 1);
});

test('the average and the distribution add up over several ratings', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  for (const stars of [5, 3, 5]) {
    const order = await placeOrder(base);
    const r = await api(base, `/api/public/orders/${order.id}/rating`, { method: 'POST', clientToken: order.client_token, body: { stars } });
    assert.equal(r.status, 200);
  }
  const view = await api(base, '/api/shop/ratings', { token: owner });
  assert.equal(view.json.last30_count, 3);
  assert.equal(view.json.average, 4.3);
  assert.equal(view.json.distribution['5'], 2);
  assert.equal(view.json.distribution['3'], 1);
});

test('rating twice is refused, and a rating without the order session is refused', async () => {
  const { base } = await startServer();
  const order = await placeOrder(base);
  const first = await api(base, `/api/public/orders/${order.id}/rating`, { method: 'POST', clientToken: order.client_token, body: { stars: 5 } });
  assert.equal(first.status, 200);
  const again = await api(base, `/api/public/orders/${order.id}/rating`, { method: 'POST', clientToken: order.client_token, body: { stars: 1 } });
  assert.equal(again.status, 409);

  const other = await placeOrder(base);
  const noSession = await api(base, `/api/public/orders/${other.id}/rating`, { method: 'POST', body: { stars: 5 } });
  assert.ok(noSession.status >= 400, 'a rating without the client session must be refused');

  const badStars = await api(base, `/api/public/orders/${other.id}/rating`, { method: 'POST', clientToken: other.client_token, body: { stars: 9 } });
  assert.equal(badStars.status, 400);
});

test('ratings are per shop', async () => {
  const { base } = await startServer();
  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const order = await placeOrder(base);
  await api(base, `/api/public/orders/${order.id}/rating`, { method: 'POST', clientToken: order.client_token, body: { stars: 2 } });

  const other = await api(base, '/api/shop/ratings', { token: burger });
  assert.equal(other.status, 200);
  assert.equal(other.json.count, 0);
  assert.equal(other.json.average, null);
});
