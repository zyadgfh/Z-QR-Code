// Module access by plan: the newer modules (period reports, split bill, floor plan,
// purchase orders) are gated on the server, per plan, and a plan claimed in the
// request body opens nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const admin = (base) => login(base, ADMIN.email, ADMIN.password);
const setPlan = (base, token, plan) =>
  api(base, '/api/admin/shops/shop_nile/plan', { token, method: 'POST', body: { plan } });

async function withPlan(plan) {
  const ctx = await startServer();
  const a = await admin(ctx.base);
  const res = await setPlan(ctx.base, a, plan);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const t = await login(ctx.base, NILE_OWNER.email, NILE_OWNER.password);
  return { ...ctx, a, t };
}

const expectLocked = (res, feature) => {
  assert.equal(res.status, 402, JSON.stringify(res.json));
  assert.equal(res.json.error.code, 'FEATURE_LOCKED');
  assert.equal(res.json.error.details.feature, feature);
  assert.equal(res.json.error.details.upgrade, true);
  assert.ok(Array.isArray(res.json.error.details.plans) && res.json.error.details.plans.length > 0);
};

test('starter keeps the period reports and loses split bill, floor plan and purchase orders', async () => {
  const { base, t } = await withPlan('starter');

  const report = await api(base, '/api/shop/reports', { token: t });
  assert.equal(report.status, 200);

  const layout = (await api(base, '/api/shop/floor', { token: t })).json.layout;
  const floor = await api(base, '/api/shop/floor', { token: t, method: 'PUT', body: layout });
  expectLocked(floor, 'floor_map');
  assert.deepEqual(floor.json.error.details.plans, ['growth', 'pro']);

  const split = await api(base, '/api/shop/sessions/any-session/split', {
    token: t,
    method: 'POST',
    body: { mode: 'persons', people: 2 },
  });
  expectLocked(split, 'split_bill');
  assert.deepEqual(split.json.error.details.plans, ['growth', 'pro']);

  const po = await api(base, '/api/shop/purchase-orders', { token: t, method: 'POST', body: { supplier_id: 'x', lines: [] } });
  expectLocked(po, 'purchasing');
  // purchase orders are the Pro module: the upgrade hint names only plans that have it
  assert.deepEqual(po.json.error.details.plans, ['pro']);
});

test('a plan written into the request body does not unlock the module', async () => {
  const { base, t, db } = await withPlan('starter');
  const forged = { plan: 'pro', plan_id: 'pro', limits: { purchasing: true }, modules: { purchasing: true } };
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: { ...forged, supplier_id: 'x', lines: [] },
  });
  expectLocked(po, 'purchasing');
  const layout = (await api(base, '/api/shop/floor', { token: t })).json.layout;
  const floor = await api(base, '/api/shop/floor', { token: t, method: 'PUT', body: { ...forged, ...layout } });
  expectLocked(floor, 'floor_map');
  assert.equal((await db.get('shops', 'shop_nile')).plan, 'starter');
});

test('growth opens split bill and the floor plan, and purchase orders stay closed', async () => {
  const { base, t } = await withPlan('growth');

  const floor = await api(base, '/api/shop/floor', { token: t });
  assert.equal(floor.status, 200);
  const layout = floor.json.layout;
  const saved = await api(base, '/api/shop/floor', { token: t, method: 'PUT', body: layout });
  assert.equal(saved.status, 200);

  // the split gate is passed: a bogus session is now a session error, not FEATURE_LOCKED
  const split = await api(base, '/api/shop/sessions/any-session/split', { token: t, method: 'POST', body: { mode: 'persons', people: 2 } });
  assert.notEqual(split.json.error && split.json.error.code, 'FEATURE_LOCKED');

  const po = await api(base, '/api/shop/purchase-orders', { token: t, method: 'POST', body: { supplier_id: 'x', lines: [] } });
  expectLocked(po, 'purchasing');
});

test('pro opens purchase orders end to end, and the plan is what the shop runs on', async () => {
  const { base, t } = await withPlan('pro');

  const meat = await api(base, '/api/shop/inventory', {
    token: t,
    method: 'POST',
    body: { name: 'لحمة مفرومة', unit: 'kg', stock: 10, par_level: 2, unit_cost: 300 },
  });
  assert.equal(meat.status, 201);
  const sup = await api(base, '/api/shop/suppliers', {
    token: t,
    method: 'POST',
    body: { name: 'مورد اللحوم', phone: '01001234567', ingredient_ids: [meat.json.id] },
  });
  assert.equal(sup.status, 201);
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: { supplier_id: sup.json.id, lines: [{ ingredient_id: meat.json.id, qty: 2, unit_cost: 300 }] },
  });
  assert.equal(po.status, 201, JSON.stringify(po.json));

  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.json.plan, 'pro');
  assert.deepEqual(sub.json.modules, { reports: true, split_bill: true, floor_map: true, purchasing: true });
  assert.equal(sub.json.limits.unlimited.items, true);
  assert.equal(sub.json.limits.unlimited.orders_per_month, true);
  assert.equal(sub.json.limits.branches, 3);
});

test('the trial opens every module so the product can be evaluated', async () => {
  const { base, t } = await withPlan('free');
  assert.equal((await api(base, '/api/shop/reports', { token: t })).status, 200);
  assert.equal((await api(base, '/api/shop/floor', { token: t })).status, 200);
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.deepEqual(sub.json.modules, { reports: true, split_bill: true, floor_map: true, purchasing: true });
  assert.equal(sub.json.limits.items, 50);
});

test('downgrading a plan closes the module again on the next call', async () => {
  const { base, t, a } = await withPlan('pro');
  const layout = (await api(base, '/api/shop/floor', { token: t })).json.layout;
  assert.equal((await api(base, '/api/shop/floor', { token: t, method: 'PUT', body: layout })).status, 200);
  assert.equal((await setPlan(base, a, 'starter')).status, 200);
  const locked = await api(base, '/api/shop/floor', { token: t, method: 'PUT', body: layout });
  expectLocked(locked, 'floor_map');
});
