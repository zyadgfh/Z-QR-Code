import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

test('موظف الفرع لا يرى أو يقبل أو ينشئ POS خارج فرعه', async () => {
  const { base, db } = await startServer();
  await db.update('shops', 'shop_nile', { branch_limit: 2 }); // two-branch package
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const branchA = (await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع أ' } })).json;
  const branchB = (await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع ب' } })).json;
  const staff = await api(base, '/api/shop/staff', {
    token: owner, method: 'POST', body: { email: 'branch-a@nile.app', password: 'branch-password', role: 'cashier', branch_id: branchA.id },
  });
  assert.equal(staff.status, 201);
  const branchToken = await login(base, 'branch-a@nile.app', 'branch-password');

  const orderA = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { service: 'takeaway', branch_id: branchA.id, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } });
  const orderB = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { service: 'takeaway', branch_id: branchB.id, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } });
  assert.equal(orderA.status, 201);
  assert.equal(orderB.status, 201);

  const listed = await api(base, '/api/shop/orders', { token: branchToken });
  assert.equal(listed.status, 200);
  assert.ok(listed.json.some((o) => o.id === orderA.json.id));
  assert.ok(!listed.json.some((o) => o.id === orderB.json.id));

  const crossAccept = await api(base, `/api/shop/orders/${orderB.json.id}/accept`, { token: branchToken, method: 'POST', body: { eta_minutes: 10 } });
  assert.equal(crossAccept.status, 404);

  const crossPos = await api(base, '/api/shop/orders/pos', {
    token: branchToken, method: 'POST', body: { branch_id: branchB.id, payment_method: 'cash', items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(crossPos.status, 403);

  const ownPos = await api(base, '/api/shop/orders/pos', {
    token: branchToken, method: 'POST', body: { payment_method: 'cash', items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(ownPos.status, 201);
  assert.equal(ownPos.json.branch_name, 'فرع أ');
});
