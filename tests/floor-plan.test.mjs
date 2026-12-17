import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { dayKey } = require('../server/lib/tz');
const shopSessions = '/api/shop/sessions';
const publicShop = '/api/public/shops/nile-cafe';
const guest = (id) => `/api/public/sessions/${id}?slug=nile-cafe`;
const write = (base, path, body, token, method = 'POST') => api(base, path, { method, body, token });
const floor = (base, token, branch = '') => api(base, `/api/shop/floor${branch}`, { token });
const tile = (data, n) => data.json.tiles.find((t) => t.number === n);
const order = (base, n, qty = 1, branch_id) => write(base, `${publicShop}/orders`, { table: n, branch_id, items: [{ item_id: 'nit_tea', qty }] });
const open = (base, table, branch_id) => write(base, `${publicShop}/sessions`, { table, branch_id });
const bill = (base, token, id) => api(base, `${shopSessions}/${id}/bill`, { token });
const merge = (base, token, tables, branch = '') => write(base, `/api/shop/floor/merge${branch}`, { tables }, token);
const unmerge = (base, token, group_id) => write(base, '/api/shop/floor/unmerge', { group_id }, token);
const link = (base, id, order_id) => write(base, `/api/public/sessions/${id}/orders?slug=nile-cafe`, { order_id });
const close = (base, token, id, group_id) => write(base, `${shopSessions}/${id}/close`, { group_id }, token);
const todayBooking = (table_number) => ({
  customer_name: 'حجز تجريبي', phone: '01012345678', party_size: 4,
  date: dayKey(Date.now(), 'Africa/Cairo'), time: '19:30', table_number,
});
const need = (response, status) => {
  assert.equal(response.status, status, JSON.stringify(response.json));
  return response.json;
};
async function setup() {
  const { base, db } = await startServer();
  return { base, db, token: await login(base, NILE_OWNER.email, NILE_OWNER.password) };
}

// All integration tests use the memory adapter and the existing demo menu.
test('owner saves two rooms and table geometry; staff only read and another tenant stays separate', async () => {
  const { base, token } = await setup();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const other = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const layout = need(await floor(base, token), 200).layout;
  assert.equal(layout.tables.length, 8);
  layout.areas.push({ id: 'patio', name: 'التراس' });
  Object.assign(layout.tables[1], { area_id: 'patio', x: 110, y: 245, seats: 6, shape: 'round', size: 'large' });
  need(await write(base, '/api/shop/floor', layout, staff, 'PUT'), 403);
  const saved = need(await write(base, '/api/shop/floor', layout, token, 'PUT'), 200);
  assert.equal(saved.revision, 1);
  assert.deepEqual(need(await floor(base, staff), 200).layout, saved);
  assert.equal(need(await floor(base, other), 200).layout.revision, 0);
  assert.equal(need(await write(base, '/api/shop/floor', layout, token, 'PUT'), 409).error.code, 'FLOOR_CHANGED');
  saved.tables[0].x = 960;
  assert.equal(need(await write(base, '/api/shop/floor', saved, token, 'PUT'), 400).error.code, 'INVALID_FLOOR_POSITION');
});

test('merge three tables into one exact bill, then return each preexisting and new order to its own session', async () => {
  const { base, token, db } = await setup();
  const first = need(await open(base, 1), 201);
  const second = need(await open(base, 2), 201);
  const a = need(await order(base, 1, 1), 201);
  const b = need(await order(base, 2, 2), 201);
  need(await link(base, first.id, a.id), 200);
  need(await link(base, second.id, b.id), 200);
  const group = need(await merge(base, token, [1, 2, 3]), 200);
  assert.equal(group.session_id, first.id);
  const c = need(await order(base, 2, 3), 201);
  const map = await floor(base, token);
  for (const n of [1, 2, 3]) {
    assert.equal(tile(map, n).session_id, first.id);
    assert.equal(tile(map, n).total, a.total + b.total + c.total);
    assert.deepEqual(tile(map, n).merged, [1, 2, 3]);
  }
  assert.equal(need(await bill(base, token, first.id), 200).bill.orders, 3);
  assert.equal(need(await bill(base, token, second.id), 409).error.code, 'FLOOR_BILL_MOVED');
  const list = need(await api(base, shopSessions, { token }), 200);
  assert.deepEqual(list.map((s) => s.id), [first.id]);
  assert.deepEqual(need(await api(base, guest(first.id)), 200).order_ids, [a.id]);
  const secondViaCode = need(await write(base, `${publicShop}/sessions/open`, { code: second.code }), 200);
  assert.deepEqual(secondViaCode.order_ids, [b.id, c.id]);
  assert.equal((await db.get('orders', c.id)).table_number, 2);
  assert.equal((await db.get('orders', c.id)).guest_session_id, second.id);
  need(await unmerge(base, token, group.group_id), 200);
  const after = await floor(base, token);
  assert.equal(tile(after, 1).total, a.total);
  assert.equal(tile(after, 2).total, b.total + c.total);
  assert.equal(tile(after, 3).state, 'free');
  assert.equal(need(await bill(base, token, second.id), 200).bill.orders, 2);
});

test('a reserved table cannot merge and its booking and open sessions are unchanged', async () => {
  const { base, token } = await setup();
  const reservation = need(await write(base, '/api/shop/reservations', todayBooking(4), token), 201);
  assert.equal(tile(await floor(base, token), 4).state, 'reserved');
  const failed = need(await merge(base, token, [4, 5]), 409);
  assert.equal(failed.error.code, 'FLOOR_TABLE_RESERVED');
  assert.equal(tile(await floor(base, token), 5).state, 'free');
  need(await write(base, `/api/shop/reservations/${reservation.id}`, { status: 'cancelled' }, token, 'PATCH'), 200);
  need(await merge(base, token, [4, 5]), 200);
  assert.equal(need(await write(base, '/api/shop/reservations', todayBooking(4), token), 409).error.code, 'FLOOR_ALREADY_MERGED');
});

test('an open split blocks unmerge and direct individual settlement; cancelling restores separation', async () => {
  const { base, token } = await setup();
  const group = need(await merge(base, token, [1, 2]), 200);
  const guest1 = need(await open(base, 1), 201);
  const o = need(await order(base, 2), 201);
  assert.equal(need(await close(base, token, group.session_id, group.group_id), 409).error.code, 'FLOOR_BILL_UNPAID');
  assert.equal(need(await write(base, `/api/shop/finance/orders/${o.id}/pay`, { method: 'cash' }, token), 409).error.code, 'FLOOR_SHARED_BILL');
  const splitRoute = `${shopSessions}/${group.session_id}/split`;
  need(await write(base, splitRoute, { mode: 'persons', people: 2 }, token), 201);
  assert.equal(tile(await floor(base, token), 1).state, 'payment');
  assert.equal(need(await unmerge(base, token, group.group_id), 409).error.code, 'FLOOR_SPLIT_ACTIVE');
  assert.equal(need(await close(base, token, group.session_id, group.group_id), 409).error.code, 'SPLIT_UNPAID');
  assert.equal(need(await write(base, `/api/public/sessions/${guest1.id}/close?slug=nile-cafe`, {}), 409).error.code, 'FLOOR_CASHIER_CLOSE_ONLY');
  need(await write(base, `${splitRoute}/cancel`, {}, token), 200);
  need(await unmerge(base, token, group.group_id), 200);
  const map = await floor(base, token);
  assert.equal(tile(map, 1).state, 'open'); // the guest claimed this placeholder
  assert.equal(tile(map, 2).total, o.total);
});

test('paying a grouped bill once closes all physical guest codes; a new order cannot reopen the paid group', async () => {
  const { base, token, db } = await setup();
  const one = need(await open(base, 1), 201);
  const two = need(await open(base, 2), 201);
  const group = need(await merge(base, token, [1, 2]), 200);
  const a = need(await order(base, 1), 201);
  const b = need(await order(base, 2, 2), 201);
  const total = a.total + b.total;
  const splitRoute = `${shopSessions}/${group.session_id}/split`;
  need(await write(base, splitRoute, { mode: 'persons', people: 1 }, token), 201);
  const paid = need(await write(base, `${splitRoute}/payments`, { method: 'cash', amount: total, idempotency_key: 'floor-settle-123' }, token), 200);
  assert.equal(paid.outstanding, 0);
  const directRefund = await write(base, `/api/shop/finance/orders/${a.id}/refund`, { description: 'لازم من الفاتورة' }, token);
  assert.equal(need(directRefund, 409).error.code, 'SPLIT_REFUND_REQUIRED');
  assert.equal(need(await unmerge(base, token, group.group_id), 409).error.code, 'FLOOR_SPLIT_ACTIVE');
  assert.equal(need(await order(base, 2), 409).error.code, 'FLOOR_BILL_SETTLED');
  need(await close(base, token, group.session_id, group.group_id), 200);
  const map = await floor(base, token);
  assert.equal(tile(map, 1).state, 'free');
  assert.equal(tile(map, 2).state, 'free');
  assert.equal(need(await api(base, guest(one.id)), 200).status, 'closed');
  assert.equal(need(await api(base, guest(two.id)), 200).status, 'closed');
  assert.equal((await db.query('finance_events')).filter((r) => r.session_id === group.session_id).length, 1);
});

test('opening a table or merging overlapping groups concurrently does not duplicate or strand sessions', async () => {
  const { base, token } = await setup();
  const opened = await Promise.all([open(base, 3), open(base, 3)]);
  assert.deepEqual(opened.map((r) => r.status).sort(), [200, 201]);
  const overlap = await Promise.all([merge(base, token, [1, 2]), merge(base, token, [2, 3])]);
  assert.deepEqual(overlap.map((r) => r.status).sort(), [200, 409]);
  const found = await floor(base, token);
  const winner = overlap.find((r) => r.status === 200).json;
  for (const n of winner.tables) assert.equal(tile(found, n).session_id, winner.session_id);
});

test('same numbered tables at separate branches keep separate sessions and bills', async () => {
  const { base, token, db } = await setup();
  await db.set('branches', 'br_demo_floor', { shop_id: 'shop_nile', name: 'التراس', active: true, created_at: 1 });
  const branch = '?branch_id=br_demo_floor';
  const main = need(await open(base, 1), 201);
  const annex = need(await open(base, 1, 'br_demo_floor'), 201);
  assert.notEqual(main.id, annex.id);
  const group = need(await merge(base, token, [1, 2], branch), 200);
  const o = need(await order(base, 2, 1, 'br_demo_floor'), 201);
  assert.equal(tile(await floor(base, token), 1).session_id, main.id);
  const annexTile = tile(await floor(base, token, branch), 1);
  assert.equal(annexTile.session_id, group.session_id);
  assert.equal(annexTile.total, o.total);
  assert.equal(need(await unmerge(base, token, group.group_id), 409).error.code, 'FLOOR_GROUP_CHANGED');
});

test('after saving a layout, a dine-in order and its floor session commit together and retry only once', async () => {
  const { base, token, db } = await setup();
  const layout = need(await floor(base, token), 200).layout;
  need(await write(base, '/api/shop/floor', layout, token, 'PUT'), 200);
  const body = { table: 7, items: [{ item_id: 'nit_tea', qty: 3 }], idempotency_key: 'floor-order-123' };
  const results = await Promise.all([write(base, `${publicShop}/orders`, body), write(base, `${publicShop}/orders`, body)]);
  const [a, b] = results.map((r) => need(r, 201));
  assert.equal(a.id, b.id);
  const current = tile(await floor(base, token), 7);
  assert.equal(current.state, 'open');
  assert.equal(current.total, a.total);
  assert.deepEqual((await db.get('customer_sessions', current.session_id)).order_ids, [a.id]);
});

test('cashier POS adds an unpaid order to the shared bill without creating a separate payment', async () => {
  const { base, token, db } = await setup();
  const group = need(await merge(base, token, [1, 2]), 200);
  const body = { table: 2, items: [{ item_id: 'nit_tea', qty: 2 }] };
  assert.equal(need(await write(base, '/api/shop/orders/pos', { ...body, payment_method: 'cash' }, token), 409).error.code, 'FLOOR_SHARED_BILL');
  const added = need(await write(base, '/api/shop/orders/pos', { ...body, payment_method: 'unpaid' }, token), 201);
  assert.equal(need(await bill(base, token, group.session_id), 200).bill.total, added.total);
  assert.equal((await db.query('finance_events')).filter((row) => row.order_id === added.id).length, 0);
});
