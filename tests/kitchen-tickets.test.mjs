// Station tickets: one ticket per station carrying only that station's lines, opened when the
// cashier accepts the order, with its own timer and a lifecycle that follows the lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const posOrder = async (base, token, items) => {
  const created = await api(base, '/api/shop/orders/pos', {
    token,
    method: 'POST',
    body: { items, service: 'takeaway', payment_method: 'unpaid' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json;
};

const accept = (base, token, id) =>
  api(base, `/api/shop/orders/${id}/accept`, { token, method: 'POST', body: { eta_minutes: 10 } });

const tickets = async (base, token, query = '') => {
  const out = await api(base, `/api/shop/kitchen/tickets${query}`, { token });
  assert.equal(out.status, 200, JSON.stringify(out.json));
  return out.json.tickets;
};

const setLine = (base, token, id, index, status) =>
  api(base, `/api/shop/orders/${id}/lines/${index}/status`, { token, method: 'POST', body: { status } });

// شاي على البار + كنافة على الحلويات
const TWO_STATIONS = [{ item_id: 'nit_tea', qty: 2 }, { item_id: 'nit_kunafa', qty: 1 }];

test('accepting an order opens one ticket per station, with only that station lines', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);

  assert.deepEqual(await tickets(base, t), [], 'no tickets before the order is accepted');
  await accept(base, t, order.id);

  const bar = await tickets(base, t, '?station=bar');
  const dessert = await tickets(base, t, '?station=dessert');
  assert.equal(bar.length, 1);
  assert.equal(dessert.length, 1);
  assert.deepEqual(bar[0].lines.map((l) => l.name), ['شاي بالنعناع']);
  assert.equal(bar[0].lines[0].qty, 2);
  assert.deepEqual(dessert[0].lines.map((l) => l.name), ['كنافة بالمانجو']);
  assert.equal(bar[0].order_no, order.order_no);
  assert.equal(bar[0].status, 'open');
});

test('a ticket has a timer that starts at acceptance', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);

  const [bar] = await tickets(base, t, '?station=bar');
  assert.ok(bar.timer.started_at >= order.created_at - 1000);
  assert.ok(Number.isInteger(bar.timer.elapsed_seconds));
  assert.ok(bar.timer.elapsed_seconds >= 0 && bar.timer.elapsed_seconds < 60);
  assert.equal(bar.timer.late, false);
  assert.equal(bar.timer.target_minutes, 15);
});

test('a ticket turns ready when its own lines are ready, without waiting for the other station', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);

  // السطر 0 هو الشاي على البار
  await setLine(base, t, order.id, 0, 'preparing');
  let [bar] = await tickets(base, t, '?station=bar&status=all');
  assert.equal(bar.status, 'open');

  await setLine(base, t, order.id, 0, 'ready');
  [bar] = await tickets(base, t, '?station=bar&status=all');
  assert.equal(bar.status, 'ready');
  assert.ok(bar.ready_at);

  const dessert = await tickets(base, t, '?station=dessert&status=all');
  assert.equal(dessert[0].status, 'open', 'the dessert station is still working');
});

test('a served ticket leaves the open list and the done list keeps it', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);

  await setLine(base, t, order.id, 0, 'preparing');
  await setLine(base, t, order.id, 0, 'ready');
  await setLine(base, t, order.id, 0, 'served');

  const open = await tickets(base, t);
  assert.ok(!open.some((x) => x.station === 'bar'), 'the bar ticket is no longer open');
  const done = await tickets(base, t, '?status=done');
  assert.ok(done.some((x) => x.station === 'bar'));
});

test('a voided line leaves its ticket, and an all-voided ticket closes', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);

  await api(base, `/api/shop/orders/${order.id}/lines/1/void`, { token: t, method: 'POST', body: { reason: 'خلص' } });
  const dessert = await tickets(base, t, '?station=dessert&status=all');
  assert.equal(dessert.length, 1);
  assert.equal(dessert[0].lines.length, 0, 'the voided line is not on the ticket');
  assert.equal(dessert[0].status, 'done');
});

test('cancelling the order closes its tickets', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);
  await api(base, `/api/shop/orders/${order.id}/cancel`, { token: t, method: 'POST', body: { reason: 'الزبون مشي' } });

  const open = await tickets(base, t);
  assert.equal(open.length, 0);
  const all = await tickets(base, t, '?status=all');
  assert.ok(all.every((x) => x.status === 'done'));
});

test('the shop can set a target per station and the ticket carries it', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const set = await api(base, '/api/shop/stations', {
    token: t,
    method: 'PUT',
    body: {
      stations: [
        { id: 'kitchen', name: 'المطبخ' },
        { id: 'bar', name: 'البار', target_minutes: 4 },
        { id: 'dessert', name: 'الحلويات' },
      ],
    },
  });
  assert.equal(set.status, 200, JSON.stringify(set.json));

  const order = await posOrder(base, t, TWO_STATIONS);
  await accept(base, t, order.id);
  const [bar] = await tickets(base, t, '?station=bar');
  assert.equal(bar.timer.target_minutes, 4);
  const kitchen = await tickets(base, t, '?station=kitchen&status=all');
  assert.equal(kitchen.length, 0, 'no line on the kitchen, so no kitchen ticket');
});

test('the ticket screen takes a real station only, and a cashier can read it', async () => {
  const { base } = await startServer();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const ok = await api(base, '/api/shop/kitchen/tickets', { token: staff });
  assert.equal(ok.status, 200);
  const bad = await api(base, '/api/shop/kitchen/tickets?station=nowhere', { token: staff });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_STATION');
  const anonymous = await api(base, '/api/shop/kitchen/tickets');
  assert.equal(anonymous.status, 401);
});
