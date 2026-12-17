// Daily order number per branch (D25): a serial number inside shop + branch + shop day,
// generated inside the order transaction, shown to staff and printed on the ticket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import orderNumbers from '../server/lib/orderNumbers.js';

const posOrder = async (base, token, items, extra = {}) => {
  const created = await api(base, '/api/shop/orders/pos', {
    token,
    method: 'POST',
    body: { items, service: 'takeaway', payment_method: 'unpaid', ...extra },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json;
};

const listOrders = async (base, token) => {
  const list = await api(base, '/api/shop/orders', { token });
  return Array.isArray(list.json) ? list.json : (list.json && list.json.orders) || [];
};

test('order numbers climb by one inside the shop and never repeat', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const first = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 1 }]);
  const second = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 1 }]);
  const third = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 1 }]);

  assert.equal(first.order_no, 1);
  assert.equal(second.order_no, 2);
  assert.equal(third.order_no, 3);
  assert.equal(new Set([first.order_no, second.order_no, third.order_no]).size, 3);

  const rows = await listOrders(base, t);
  const numbers = rows.map((o) => o.order_no);
  assert.ok(numbers.includes(1) && numbers.includes(2) && numbers.includes(3), JSON.stringify(numbers));
});

test('the order number is stored on the order and read back from the list', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 1 }]);
  const row = (await listOrders(base, t)).find((o) => o.id === created.id);
  assert.equal(row.order_no, 1);
  assert.equal(row.order_day, orderNumbers.dayFor({ timezone: 'Africa/Cairo' }));
});

test('a new day starts again from one', () => {
  const day = orderNumbers.dayFor({ timezone: 'Africa/Cairo' }, Date.UTC(2026, 11, 17, 10, 0, 0));
  const tomorrow = orderNumbers.dayFor({ timezone: 'Africa/Cairo' }, Date.UTC(2026, 11, 18, 10, 0, 0));
  assert.notEqual(day, tomorrow);
  assert.notEqual(orderNumbers.counterId('shop_a', null, day), orderNumbers.counterId('shop_a', null, tomorrow));
  assert.equal(orderNumbers.nextSeq(null), 1, 'a fresh day has no counter, so the first order is 1');
});

test('branches and shops keep separate counters', () => {
  const day = '2026-12-17';
  const ids = new Set([
    orderNumbers.counterId('shop_a', null, day),
    orderNumbers.counterId('shop_a', 'br_1', day),
    orderNumbers.counterId('shop_b', null, day),
  ]);
  assert.equal(ids.size, 3);
  assert.equal(orderNumbers.counterId('shop_a', null, day), 'shop_a__main__2026-12-17');
});

test('the label falls back to the id tail only for orders created before numbering', () => {
  assert.equal(orderNumbers.labelOf({ id: 'abcdefgh', order_no: 12 }), '12');
  assert.equal(orderNumbers.labelOf({ id: 'abcdefgh' }), 'efgh');
  assert.equal(orderNumbers.labelOf(null), '');
});

test('the kitchen ticket prints the daily number, not the id tail', async () => {
  const { ticketLines, ticketBlocks } = await import('../client/src/lib/escpos.mjs');
  const order = { id: 'abcdefgh-1111', order_no: 7, table_number: 3, created_at: Date.UTC(2026, 11, 17, 10, 0), items: [{ name: 'Tea', qty: 1, options: [] }], total: 15 };
  const lines = ticketLines(order).join('\n');
  assert.ok(lines.includes('#7'), lines);
  assert.ok(!lines.includes('#1111'), lines);
  const blocks = ticketBlocks(order).map((b) => b.text).join('\n');
  assert.ok(blocks.includes('#7'), blocks);
});
