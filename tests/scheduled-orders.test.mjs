// Scheduled orders: an order for later waits as `scheduled`, turns into a live order at its
// time, and a scheduled order that nobody starts on time raises one late alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import scheduling from '../server/services/scheduling.js';

const MIN = 60000;

const publicOrder = async (base, body) => {
  const out = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body });
  assert.equal(out.status, 201, JSON.stringify(out.json));
  return out;
};

const staffOrder = async (base, token, id) => {
  const list = await api(base, '/api/shop/orders', { token });
  const rows = Array.isArray(list.json) ? list.json : (list.json && list.json.orders) || [];
  return rows.find((o) => o.id === id);
};

test('a scheduled order is stored for later and takes its number now', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 3, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.scheduled_for, at);
  assert.ok(created.json.order_no > 0);

  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'scheduled');
  assert.equal(row.scheduled_for, at);
  assert.equal(row.order_no, created.json.order_no);

  const listed = await staffOrder(base, t, created.json.id);
  assert.equal(listed.status, 'scheduled');
});

test('a scheduled order turns into a live order at its time, not late', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 4, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  const out = await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN });
  assert.equal(out.activated, 1);
  assert.equal(out.late, 0);
  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'pending');
  assert.ok(row.activated_at);
  assert.notEqual(row.late, true);
});

test('a scheduled order nobody started on time is flagged late with its minutes', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 5, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  const out = await scheduling.sweep(db, 'shop_nile', { now: at + 12 * MIN, grace: 5 * MIN });
  assert.equal(out.activated, 1);
  assert.equal(out.late, 1);
  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'pending');
  assert.equal(row.late, true);
  assert.equal(row.late_minutes, 7, '12 minutes past due minus the 5 minute grace');
});

test('an order that goes live on time rings the kitchen once', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  await publicOrder(base, { table: 2, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  const calls = { created: 0, late: 0 };
  const notifier = {
    orderCreated: async () => { calls.created += 1; },
    orderLate: async () => { calls.late += 1; },
  };
  const out = await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN, notifier });
  assert.equal(out.activated, 1);
  assert.equal(calls.created, 1, 'the kitchen hears the order is live');
  assert.equal(calls.late, 0);
});

test('an order that is already late rings the late alert, not the new-order ring', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 3, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  const calls = { created: 0, late: 0, minutes: 0 };
  const notifier = {
    orderCreated: async () => { calls.created += 1; },
    orderLate: async (_shop, order) => { calls.late += 1; calls.minutes = order.late_minutes; },
  };
  await scheduling.sweep(db, 'shop_nile', { now: at + 20 * MIN, grace: 5 * MIN, notifier });
  assert.equal(calls.late, 1);
  assert.equal(calls.created, 0, 'no new-order ring for an order that is already late');
  assert.equal(calls.minutes, 15, '20 minutes past due minus the 5 minute grace');
  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'pending');
  assert.equal(row.late, true);
});

test('the same order is activated once, however often the sweep runs', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 6, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  const first = await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN });
  assert.equal(first.activated, 1);
  const second = await scheduling.sweep(db, 'shop_nile', { now: at + 2 * MIN, grace: 5 * MIN });
  assert.equal(second.activated, 0);
  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'pending');
});

test('an order activated on time but never accepted raises one late alert', async () => {
  const { base, db } = await startServer();
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 7, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN });
  const late = await scheduling.sweep(db, 'shop_nile', { now: at + 10 * MIN, grace: 5 * MIN });
  assert.equal(late.late, 1);
  let row = await db.get('orders', created.json.id);
  assert.equal(row.late, true);
  assert.ok(row.late_alerted_at);

  const again = await scheduling.sweep(db, 'shop_nile', { now: at + 20 * MIN, grace: 5 * MIN });
  assert.equal(again.late, 0, 'one alert per order');
  row = await db.get('orders', created.json.id);
  assert.equal(row.late_alerted_at, row.late_alerted_at);
});

test('an accepted order is never called late', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const at = Date.now() + 30 * MIN;
  const created = await publicOrder(base, { table: 8, items: [{ item_id: 'nit_tea', qty: 1 }], scheduled_for: at });

  await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN });
  const accepted = await api(base, `/api/shop/orders/${created.json.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 10 } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.json));

  const out = await scheduling.sweep(db, 'shop_nile', { now: at + 20 * MIN, grace: 5 * MIN });
  assert.equal(out.late, 0);
  const row = await db.get('orders', created.json.id);
  assert.notEqual(row.late, true);
});

test('the schedule window is enforced: at least five minutes ahead, at most seven days', () => {
  const now = Date.UTC(2026, 11, 17, 10, 0, 0);
  assert.equal(scheduling.parseScheduledFor(null, now), null);
  assert.equal(scheduling.parseScheduledFor(now + 30 * MIN, now), now + 30 * MIN);
  assert.throws(() => scheduling.parseScheduledFor(now + MIN, now), /بعد ٥ دقائق/);
  assert.throws(() => scheduling.parseScheduledFor(now + 8 * 24 * 60 * MIN, now), /٧ أيام/);
  assert.throws(() => scheduling.parseScheduledFor('not a date', now), /غير صحيح/);
});

test('a scheduled order is cancelled like any other and never activates', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const at = Date.now() + 30 * MIN;
  // من شاشة الكاشير: الطلب بياخد فرع الموظف، فالإلغاء مسموح له
  const created = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: { items: [{ item_id: 'nit_tea', qty: 1 }], service: 'takeaway', payment_method: 'unpaid', scheduled_for: at },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal((await db.get('orders', created.json.id)).status, 'scheduled');

  const cancelled = await api(base, `/api/shop/orders/${created.json.id}/cancel`, { token: t, method: 'POST', body: { reason: 'الزبون ألغى' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
  const out = await scheduling.sweep(db, 'shop_nile', { now: at + MIN, grace: 5 * MIN });
  assert.equal(out.activated, 0);
  const row = await db.get('orders', created.json.id);
  assert.equal(row.status, 'cancelled');
});
