// Editing an order after it was sent: quantities, a removed line and an added item,
// with money recomputed in piastres on the server and every change on the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const posOrder = async (base, token, items, extra = {}) => {
  const created = await api(base, '/api/shop/orders/pos', {
    token,
    method: 'POST',
    body: { items, service: 'takeaway', payment_method: 'unpaid', ...extra },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json;
};

const orderById = async (base, token, id) => {
  const list = await api(base, '/api/shop/orders', { token });
  const rows = Array.isArray(list.json) ? list.json : (list.json && list.json.orders) || [];
  return rows.find((o) => o.id === id);
};

const edit = (base, token, id, operations) =>
  api(base, `/api/shop/orders/${id}/edit`, { token, method: 'POST', body: { operations } });

// شاي 15 × 2 + شاي 15 × 2 = 60 قرشًا... بالجنيه: 60 جنيهًا
const TWO = [{ item_id: 'nit_tea', qty: 2 }, { item_id: 'nit_tea', qty: 2 }];

test('changing a quantity recomputes the line, the subtotal and the total', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await posOrder(base, t, TWO);
  assert.equal(created.total, 60);

  const out = await edit(base, t, created.id, [{ op: 'set_qty', index: 0, qty: 3 }]);
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.equal(out.json.items[0].qty, 3);
  assert.equal(out.json.items[0].line_total, 45);
  assert.equal(out.json.subtotal, 75);
  assert.equal(out.json.total, 75);
  assert.equal(out.json.edit_count, 1);
  assert.equal(out.json.edits.length, 1);
  assert.equal(out.json.edits[0].before_total, 60);
  assert.equal(out.json.edits[0].after_total, 75);
});

test('removing a line keeps it on the order as voided and takes it out of the money', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await posOrder(base, t, TWO);

  const out = await edit(base, t, created.id, [{ op: 'remove', index: 1, reason: 'الزبون غيّر رأيه' }]);
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.equal(out.json.items.length, 2, 'the line stays on the order');
  assert.equal(out.json.items[1].status, 'voided');
  assert.equal(out.json.items[1].voided_reason, 'الزبون غيّر رأيه');
  assert.ok(out.json.items[1].voided_by);
  assert.equal(out.json.subtotal, 30);
  assert.equal(out.json.total, 30);
});

test('adding an item prices it from the menu and moves the total up', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await posOrder(base, t, TWO);

  const out = await edit(base, t, created.id, [{ op: 'add', item_id: 'nit_kunafa', qty: 1 }]);
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.equal(out.json.items.length, 3);
  assert.equal(out.json.items[2].line_total, 45);
  assert.equal(out.json.items[2].station, 'dessert', 'the added line carries its station');
  assert.equal(out.json.total, 105);
  assert.equal(out.json.edits[0].ops[0], 'add nit_kunafa x1');
});

test('tax is recomputed on the new subtotal, in piastres', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  // محل عليه ضريبة: الإجمالي بيتحسب على المجموع الفرعي الجديد
  const shop = await api(base, '/api/shop/settings', { token: t });
  assert.equal(shop.status, 200);
  const withTax = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { tax_percent: 14 } });
  assert.equal(withTax.status, 200, JSON.stringify(withTax.json));

  const created = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 1 }]);
  assert.equal(created.total, 17.1, '15 + 14% = 17.10');

  const out = await edit(base, t, created.id, [{ op: 'set_qty', index: 0, qty: 4 }]);
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.equal(out.json.subtotal, 60);
  assert.equal(out.json.tax_total, 8.4, '14% of 60 = 8.40');
  assert.equal(out.json.total, 68.4);
});

test('a paid order cannot be edited, and a served line cannot be changed', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const paid = await posOrder(base, t, TWO, { payment_method: 'cash' });
  const blocked = await edit(base, t, paid.id, [{ op: 'set_qty', index: 0, qty: 1 }]);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'PAYMENT_LOCKED');

  const open = await posOrder(base, t, TWO);
  await api(base, `/api/shop/orders/${open.id}/lines/0/status`, { token: t, method: 'POST', body: { status: 'served' } });
  const served = await edit(base, t, open.id, [{ op: 'set_qty', index: 0, qty: 1 }]);
  assert.equal(served.status, 409);
  assert.equal(served.json.error.code, 'LINE_SERVED');
});

test('a cancelled or closed order refuses edits, and a bad operation is rejected', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = (await posOrder(base, t, TWO)).id;
  await api(base, `/api/shop/orders/${id}/cancel`, { token: t, method: 'POST', body: { reason: 'الزبون مشي' } });
  const out = await edit(base, t, id, [{ op: 'set_qty', index: 0, qty: 1 }]);
  assert.equal(out.status, 409);
  assert.equal(out.json.error.code, 'ORDER_CANCELLED');

  const fresh = (await posOrder(base, t, TWO)).id;
  const bad = await edit(base, t, fresh, [{ op: 'teleport', index: 0 }]);
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_EDIT_OP');
});

test('the edit lands in the audit log with who, when and the money difference', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await posOrder(base, t, TWO);
  await edit(base, t, created.id, [{ op: 'set_qty', index: 0, qty: 1 }]);

  const log = await api(base, '/api/shop/audit', { token: t });
  assert.equal(log.status, 200);
  const rows = Array.isArray(log.json) ? log.json : log.json.entries || log.json.audit || [];
  const entry = rows.find((r) => r.action === 'order.edit');
  assert.ok(entry, JSON.stringify(rows.slice(0, 5)));
  assert.equal(entry.entity_id, created.id);
  assert.ok(entry.before && entry.after, 'before/after snapshots are stored');
  assert.equal(JSON.parse(entry.before).total, 6000, 'the audit snapshot keeps piastres');
  assert.equal(JSON.parse(entry.after).total, 4500);
  assert.ok(entry.user_id || entry.email, 'the actor is recorded');
});
