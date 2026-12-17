import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const post = (base, path, token, body) => api(base, path, { method: 'POST', token, body });

test('finance permissions, shift, payments, expenses, refunds and isolation', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const other = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const staffId = (await api(base, '/api/auth/me', { token: staff })).json.user.id;
  assert.equal((await api(base, '/api/shop/finance/report', { token: staff })).status, 403);
  assert.equal((await post(base, '/api/shop/finance/expenses', staff, { amount: 10, description: 'Supplies' })).status, 403);
  assert.equal((await post(base, '/api/shop/finance/petty-expenses', staff, { amount: 10, description: 'Supplies' })).status, 409);
  const opened = await Promise.all([1, 2].map(() => post(base, '/api/shop/finance/shift/open', staff, { opening_cash: 100 })));
  assert.deepEqual(opened.map(x => x.status).sort(), [201, 409]);
  const shift = opened.find(x => x.status === 201).json;
  assert.equal((await api(base, `/api/shop/staff/${staffId}`, { token: owner, method: 'DELETE' })).status, 409);
  assert.equal((await api(base, `/api/shop/staff/${staffId}/perms`, { token: owner, method: 'PUT', body: { orders: false } })).status, 409);
  assert.equal((await api(base, `/api/shop/staff/${staffId}`, { token: owner, method: 'PUT', body: { active: false } })).status, 409);
  const menu = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  const pos = await post(base, '/api/shop/orders/pos', staff, { payment_method: 'cash', items: [{ item_id: menu.items[0].id, qty: 1 }] });
  assert.equal(pos.status, 201);
  const amount = pos.json.total;
  assert.equal((await api(base, '/api/shop/finance/shift', { token: staff })).json.totals.cash, amount);
  assert.equal((await post(base, '/api/shop/finance/petty-expenses', staff, { amount: 5, description: 'Supplies' })).status, 201);
  assert.equal((await post(base, `/api/shop/finance/orders/${pos.json.id}/refund`, staff, { description: 'Customer return' })).status, 403);
  const qr = await post(base, '/api/public/shops/nile-cafe/orders', null, { table: 1, items: [{ item_id: menu.items[0].id, qty: 1 }] });
  assert.equal(qr.status, 201);
  const paid = await Promise.all([1, 2].map(() => post(base, `/api/shop/finance/orders/${qr.json.id}/pay`, staff, { method: 'card' })));
  assert.deepEqual(paid.map(x => x.status).sort(), [200, 409]);
  assert.equal((await post(base, `/api/shop/finance/orders/${qr.json.id}/pay`, other, { method: 'cash' })).status, 404);
  const close = await post(base, '/api/shop/finance/shift/close', staff, { counted_cash: 100 + amount - 5 });
  assert.equal(close.status, 200);
  assert.equal(close.json.id, shift.id);
  assert.equal(close.json.expected_cash, 100 + amount - 5);
  assert.equal(close.json.difference, 0);
  assert.equal(close.json.totals.card, qr.json.total);
  assert.ok((await api(base, '/api/shop/staff-alerts', { token: owner })).json.some(a => a.message.includes('إغلاق وردية')));
  assert.equal((await post(base, '/api/shop/finance/shift/close', staff, { counted_cash: 0 })).status, 409);
  const grant = await api(base, `/api/shop/staff/${staffId}/perms`, { token: owner, method: 'PUT', body: { finance_read: true } });
  assert.equal(grant.status, 200);
  assert.equal((await api(base, '/api/shop/finance/report', { token: staff })).status, 200);
  assert.equal((await post(base, `/api/shop/finance/orders/${pos.json.id}/refund`, staff, { description: 'Customer return' })).status, 403);
  await api(base, `/api/shop/staff/${staffId}/perms`, { token: owner, method: 'PUT', body: { finance_manage: true } });
  const refund = await Promise.all([1, 2].map(() => post(base, `/api/shop/finance/orders/${pos.json.id}/refund`, staff, { description: 'Customer return' })));
  assert.deepEqual(refund.map(x => x.status).sort(), [200, 409]);
  const report = await api(base, '/api/shop/finance/report?days=30', { token: staff });
  assert.equal(report.json.totals.payments, amount + qr.json.total);
  assert.equal(report.json.totals.refunds, amount);
  assert.equal(report.json.totals.expenses, 5);
  assert.equal(report.json.totals.operating_result, qr.json.total - 5);
  assert.equal((await api(base, '/api/shop/finance/report', { token: other })).json.totals.payments, 0);
  const shop = (await db.query('shops', [{ field: 'slug', value: 'nile-cafe' }]))[0];
  assert.equal((await api(base, `/api/admin/shops/${shop.id}/finance/report`, { token: admin })).json.totals.refunds, amount);
  assert.equal((await api(base, `/api/admin/shops/${shop.id}/finance/report`, { token: staff })).status, 403);
  assert.equal((await api(base, '/api/shop/orders', { token: owner })).json.find(x => x.id === pos.json.id).payment_status, 'refunded');
});

test('finance branch scopes do not leak or mutate other branch data', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const userId = (await api(base, '/api/auth/me', { token: staff })).json.user.id;
  const shop = (await db.query('shops', [{ field: 'slug', value: 'nile-cafe' }]))[0];
  await db.set('branches', 'branchA', { shop_id: shop.id, name: 'A', active: true });
  await db.set('branches', 'branchB', { shop_id: shop.id, name: 'B', active: true });
  await api(base, `/api/shop/staff/${userId}`, { token: owner, method: 'PUT', body: { branch_id: 'branchA' } });
  // Updating staff invalidates the old token, so sign in again.
  const scoped = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  await api(base, `/api/shop/staff/${userId}/perms`, { token: owner, method: 'PUT', body: { finance_manage: true } });
  assert.equal((await post(base, '/api/shop/finance/shift/open', scoped, { opening_cash: 0, branch_id: 'branchB' })).status, 403);
  assert.equal((await post(base, '/api/shop/finance/expenses', scoped, { amount: 20, description: 'Supplies B', branch_id: 'branchB' })).status, 403);
  assert.equal((await post(base, '/api/shop/finance/expenses', owner, { amount: 20, description: 'Supplies B', branch_id: 'branchB' })).status, 201);
  assert.equal((await post(base, '/api/shop/finance/expenses', scoped, { amount: 10, description: 'Supplies A' })).status, 201);
  const report = (await api(base, '/api/shop/finance/report', { token: scoped })).json;
  assert.equal(report.branch_id, 'branchA');
  assert.equal(report.totals.expenses, 10);
  assert.equal(report.events.length, 1);
  assert.equal((await api(base, '/api/shop/discounts', { token: scoped })).status, 403);
  await db.set('orders', 'scope_a_order', { shop_id: shop.id, branch_id: 'branchA', created_at: Date.now(), status: 'pending', total: 30, items: [] });
  await db.set('orders', 'scope_b_order', { shop_id: shop.id, branch_id: 'branchB', created_at: Date.now(), status: 'pending', total: 70, items: [] });
  const analytics = await api(base, '/api/shop/analytics', { token: scoped });
  assert.equal(analytics.status, 200);
  assert.equal(analytics.json.revenue, 30);
  assert.equal((await post(base, '/api/shop/finance/orders/scope_b_order/pay', scoped, { method: 'cash' })).status, 404);
  const exportRes = await fetch(`${base}/api/shop/orders/export`, { headers: { authorization: `Bearer ${scoped}` } });
  const csv = await exportRes.text();
  assert.equal(exportRes.status, 200);
  assert.ok(csv.includes('30'));
  assert.ok(!csv.includes('70'));
});

test('POS options use server-side prices and distinct variants are recorded in finance', async () => {
  const { base, db } = await startServer();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const shift = await post(base, '/api/shop/finance/shift/open', staff, { opening_cash: 100 });
  assert.equal(shift.status, 201);
  const item = (await api(base, '/api/public/shops/nile-cafe/menu')).json.items.find(i => i.id === 'nit_turkish');
  assert.ok(item);
  const size = item.groups.find(g => g.required);
  const medium = size.options.find(o => o.id === 'nopt_t_m');
  const milk = item.groups.flatMap(g => g.options).find(o => o.id === 'nopt_t_milk');
  assert.ok(medium && milk);
  const missing = await post(base, '/api/shop/orders/pos', staff, { payment_method: 'cash', items: [{ item_id: item.id, qty: 1, option_ids: [] }] });
  assert.equal(missing.status, 400);
  const order = await post(base, '/api/shop/orders/pos', staff, { payment_method: 'card', items: [
    { item_id: item.id, qty: 1, option_ids: [size.options[0].id], unit_price: 1 },
    { item_id: item.id, qty: 2, option_ids: [medium.id, milk.id], unit_price: 1 },
  ] });
  assert.equal(order.status, 201);
  assert.equal(order.json.total, 76); // 20 + 2 * (20 + 5 + 3)
  const stored = await db.get('orders', order.json.id);
  assert.equal(stored.items.length, 2);
  assert.equal(stored.items[1].unit_price_minor, 2800); // 28 جنيه بالقروش في التخزين
  const active = await api(base, '/api/shop/finance/shift', { token: staff });
  assert.equal(active.json.totals.card, 76);
  assert.equal(active.json.totals.cash, 0);
});
