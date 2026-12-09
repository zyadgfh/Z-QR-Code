// Branch packages: 1 branch = 399, 2 = 599, 3 = 799, more = through support.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
// إثبات مختلف لكل طلب: نفس الصورة مستخدمة مرتين = PROOF_REUSED
const pngX = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, n)]).toString('base64');

test('one-branch package: the second branch is refused with an upgrade message', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const plan = await api(base, '/api/shop/branch-plan', { token: t });
  assert.equal(plan.status, 200);
  assert.equal(plan.json.branch_limit, 1);
  assert.deepEqual(plan.json.prices, { 1: 399, 2: 599, 3: 799 });
  assert.equal(plan.json.can_add_branch, true);

  const first = await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'الفرع الرئيسي' } });
  assert.equal(first.status, 201);
  const second = await api(base, '/api/shop/branches', { token: t, method: 'POST', body: { name: 'فرع تاني' } });
  assert.equal(second.status, 402);
  assert.equal(second.json.error.code, 'BRANCH_LIMIT');
  assert.equal(second.json.error.message, 'يرجى ترقية الخطة لإضافة فروع جديدة');
  const after = await api(base, '/api/shop/branch-plan', { token: t });
  assert.equal(after.json.can_add_branch, false);
  assert.equal(after.json.branches_used, 1);
});

test('paying for the 2-branch package: amount 599, approval unlocks the second branch only', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع 1' } });

  const req = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { branch_limit: 2, method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: pngX(1) } } });
  assert.equal(req.status, 201);
  assert.equal(req.json.amount, 599);
  assert.equal(req.json.branch_limit, 2);

  // not approved yet: still blocked
  assert.equal((await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع 2' } })).status, 402);

  const ok = await api(base, `/api/admin/payment-requests/${req.json.id}/review`, { token: admin, method: 'POST', body: { decision: 'approved' } });
  assert.equal(ok.status, 200);
  assert.equal((await db.get('shops', 'shop_nile')).branch_limit, 2);
  assert.equal((await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع 2' } })).status, 201);
  assert.equal((await api(base, '/api/shop/branches', { token: owner, method: 'POST', body: { name: 'فرع 3' } })).status, 402);

  const summary = await api(base, '/api/shop/summary', { token: owner });
  assert.equal(summary.json.subscription.monthly_price, 599);
  assert.equal(summary.json.branch_plan.branch_limit, 2);
});

test('3-branch package costs 799; more than 3 cannot be bought from the dashboard', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const three = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { branch_limit: 3, method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: pngX(2) } } });
  assert.equal(three.json.amount, 799);
  const four = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { branch_limit: 4, method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: pngX(3) } } });
  assert.equal(four.status, 400);
  assert.equal(four.json.error.code, 'CONTACT_SUPPORT');
});

test('admin sets a custom package for more than 3 branches (a custom price is required)', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const noPrice = await api(base, '/api/admin/shops/shop_nile/branch-plan', { token: admin, method: 'POST', body: { branch_limit: 5 } });
  assert.equal(noPrice.status, 400);
  const set = await api(base, '/api/admin/shops/shop_nile/branch-plan', { token: admin, method: 'POST', body: { branch_limit: 5, custom_price: 1200 } });
  assert.equal(set.status, 200);
  const plan = await api(base, '/api/shop/branch-plan', { token: owner });
  assert.equal(plan.json.branch_limit, 5);
  assert.equal(plan.json.monthly_price, 1200);
  // renewing the custom package charges the agreed price
  const renew = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: pngX(4) } } });
  assert.equal(renew.json.amount, 1200);
  // staff/owner cannot set their own package
  assert.equal((await api(base, '/api/admin/shops/shop_nile/branch-plan', { token: owner, method: 'POST', body: { branch_limit: 3 } })).status, 403);
});

test('admin can change the 2 and 3 branch prices', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { price_2_branches: 650, price_3_branches: 850 } });
  assert.equal(r.status, 200);
  const plan = await api(base, '/api/shop/branch-plan', { token: owner });
  assert.deepEqual(plan.json.prices, { 1: 399, 2: 650, 3: 850 });
});
