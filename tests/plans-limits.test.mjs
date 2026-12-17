// Plans and limits: one catalog, enforced on the server, never from a request body.
// The trial (free) opens every module with tight numeric limits; the paid plans step
// up branches, staff, items and orders, and gate the newer modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const admin = (base) => login(base, ADMIN.email, ADMIN.password);
const setPlan = (base, token, shopId, plan) =>
  api(base, `/api/admin/shops/${shopId}/plan`, { token, method: 'POST', body: { plan } });

test('the trial plan carries the catalog limits, and the dashboard reads them from the server', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.plan, 'free');
  assert.equal(sub.json.plan_name.ar, 'تجربة مجانية');
  assert.equal(sub.json.limits.branches, 1);
  assert.equal(sub.json.limits.staff, 5);
  assert.equal(sub.json.limits.items, 50);
  assert.equal(sub.json.limits.orders_per_month, 200);
  assert.deepEqual(sub.json.modules, { reports: true, split_bill: true, floor_map: true, purchasing: true });
  assert.equal(sub.json.status, 'trial');
  assert.ok(sub.json.days_left >= 1 && sub.json.days_left <= 7);
  assert.equal(sub.json.read_only, false);
  // usage is counted server-side
  assert.ok(sub.json.usage.items >= 8, `demo menu has at least 8 items — got ${sub.json.usage.items}`);
  assert.equal(sub.json.usage.staff, 1);
  assert.equal(sub.json.usage.branches, 0);
  // the catalog is shipped for the upgrade UI, with the package price per plan
  const plans = Object.fromEntries(sub.json.plans.map((p) => [p.id, p]));
  assert.equal(plans.starter.price, 399);
  assert.equal(plans.growth.price, 599);
  assert.equal(plans.pro.price, 799);
  assert.deepEqual(plans.starter.modules, ['reports']);
});

test('staff limit: the trial stops at five accounts with an upgrade code and details', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  // nile already has one staff account in the seed, so four more fill the trial
  const add = (n) => api(base, '/api/shop/staff', {
    token: t,
    method: 'POST',
    body: { email: `staff${n}@nile.app`, password: 'staff123', role: 'cashier' },
  });
  for (const n of [2, 3, 4, 5]) assert.equal((await add(n)).status, 201);

  const sixth = await add(6);
  assert.equal(sixth.status, 402);
  assert.equal(sixth.json.error.code, 'STAFF_LIMIT');
  assert.equal(sixth.json.error.details.upgrade, true);
  assert.equal(sixth.json.error.details.limit, 'staff');
  assert.equal(sixth.json.error.details.max, 5);
  assert.equal(sixth.json.error.details.used, 5);
  assert.match(sixth.json.error.message, /ترقّي/);

  // a plan that allows more accounts opens the door — and the limit is read from the plan
  const a = await admin(base);
  const up = await setPlan(base, a, 'shop_nile', 'growth');
  assert.equal(up.status, 200);
  assert.equal(up.json.plan, 'growth');
  assert.equal((await add(6)).status, 201);
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.json.plan, 'growth');
  assert.equal(sub.json.limits.staff, 10);
});

test('a plan claimed in the request body grants nothing: the plan is read from the shop document', async () => {
  const { base, db } = await startServer();
  const a = await admin(base);
  assert.equal((await setPlan(base, a, 'shop_nile', 'starter')).status, 200);
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // starter allows five staff and the seed already has one; claiming "pro" in the
  // body must not lift the limit that the shop document actually carries.
  for (const n of [2, 3, 4, 5]) {
    const body = { email: `s${n}@nile.app`, password: 'staff123', role: 'cashier', plan: 'pro', limits: { staff: 99 } };
    assert.equal((await api(base, '/api/shop/staff', { token: t, method: 'POST', body })).status, 201);
  }
  const body3 = { email: 's6@nile.app', password: 'staff123', role: 'cashier', plan: 'pro' };
  const blocked = await api(base, '/api/shop/staff', { token: t, method: 'POST', body: body3 });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.error.code, 'STAFF_LIMIT');
  assert.equal(blocked.json.error.details.plan, 'starter');
  // the shop document still says starter, and nothing in the body was written
  assert.equal((await db.get('shops', 'shop_nile')).plan, 'starter');
  assert.equal((await db.get('shops', 'shop_nile')).limits, undefined);
});

test('item and order limits come from the plan table, not from the request', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { free_item_limit: 2, free_order_limit: 1 } });
  const shop = await api(base, '/api/admin/shops', {
    token: a,
    method: 'POST',
    body: { name: 'محل حدود', slug: 'limit-shop', phone: '01000000000', table_count: 2, menu_language: 'ar', owner_email: 'limit@x.io', owner_password: 'limit123' },
  });
  assert.equal(shop.status, 201);
  const lt = await login(base, 'limit@x.io', 'limit123');
  const cat = await api(base, '/api/shop/categories', { token: lt, method: 'POST', body: { name: 'أصناف' } });
  const item = (name) => api(base, '/api/shop/items', { token: lt, method: 'POST', body: { category_id: cat.json.id, name, price: 10 } });
  assert.equal((await item('صنف 1')).status, 201);
  const i2 = await item('صنف 2');
  assert.equal(i2.status, 201);
  const i3 = await api(base, '/api/shop/items', {
    token: lt,
    method: 'POST',
    body: { category_id: cat.json.id, name: 'صنف 3', price: 10, plan: 'pro' },
  });
  assert.equal(i3.status, 402);
  assert.equal(i3.json.error.code, 'PLAN_LIMIT');
  assert.equal(i3.json.error.details.limit, 'items');
  assert.equal(i3.json.error.details.max, 2);

  const order = (plan) => api(base, '/api/public/shops/limit-shop/orders', {
    method: 'POST',
    body: { table: 1, items: [{ item_id: i2.json.id, qty: 1, option_ids: [] }], plan },
  });
  assert.equal((await order()).status, 201);
  const second = await order('pro');
  assert.equal(second.status, 402);
  assert.equal(second.json.error.code, 'PLAN_LIMIT');
  assert.equal(second.json.error.details.limit, 'orders_per_month');
  assert.equal(second.json.error.details.max, 1);
});

test('branch limit follows the plan, and an explicit package still wins', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await setPlan(base, a, 'shop_nile', 'growth')).status, 200);
  // growth includes two branches
  assert.equal((await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 1' } })).status, 201);
  assert.equal((await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 2' } })).status, 201);
  const third = await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 3' } });
  assert.equal(third.status, 402);
  assert.equal(third.json.error.code, 'BRANCH_LIMIT');

  // the admin's explicit package (agreed with support) is what the shop runs on
  const pkg = await api(base, '/api/admin/shops/shop_nile/branch-plan', { token: a, method: 'POST', body: { branch_limit: 4, custom_price: 999 } });
  assert.equal(pkg.status, 200);
  assert.equal((await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 3' } })).status, 201);
  assert.equal((await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 4' } })).status, 201);
  const fifth = await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع 5' } });
  assert.equal(fifth.status, 402);
});

test('staff cannot read the subscription screen; only the owner can', async () => {
  const { base } = await startServer();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const res = await api(base, '/api/shop/subscription', { token: staff });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.code, 'FORBIDDEN');
});

test('an unknown plan id is refused with the list of real plans', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const bad = await setPlan(base, a, 'shop_nile', 'enterprise');
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_PLAN');
  assert.deepEqual(bad.json.error.details.plans, ['free', 'starter', 'growth', 'pro']);
});
