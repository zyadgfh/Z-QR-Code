// Subscription lifecycle: a dated trial, then read-only (never data loss), then a
// manual payment that reopens writing. Read stays open the whole time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const shopStatus = require('../server/lib/shopStatus');

const DAY = 86400000;
const png = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, n)]).toString('base64');

test('a new shop starts on a dated seven-day trial and the owner sees the days left', async () => {
  const { base } = await startServer();
  const a = await login(base, ADMIN.email, ADMIN.password);
  const created = await api(base, '/api/admin/shops', {
    token: a,
    method: 'POST',
    body: { name: 'كافيه جديد', slug: 'new-trial', phone: '01000000000', table_count: 4, menu_language: 'ar', owner_email: 'new@trial.io', owner_password: 'owner123' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.plan, 'free');
  const span = created.json.trial_ends_at - created.json.created_at;
  assert.ok(span >= 7 * DAY - 1000 && span <= 7 * DAY + 1000, `trial is seven days — got ${span}`);

  const t = await login(base, 'new@trial.io', 'owner123');
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.json.status, 'trial');
  assert.equal(sub.json.days_left, 7);
  assert.equal(sub.json.read_only, false);
  assert.ok(sub.json.trial_ends_at > Date.now());
  assert.equal(sub.json.paid_until, null);
});

test('when the trial ends the shop goes read-only: reads work, writes are refused, no data is lost', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const before = await api(base, '/api/shop/menu', { token: t });
  assert.equal(before.status, 200);
  const itemsBefore = before.json.items.length;
  const ordersList = await api(base, '/api/shop/orders', { token: t });
  const ordersBefore = (ordersList.json.items || []).length;

  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() - DAY });
  shopStatus.invalidate('shop_nile');

  // reads keep working, and the dashboard says why
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.status, 'suspended');
  assert.equal(sub.json.read_only, true);
  assert.equal(sub.json.days_left, 0);
  const menu = await api(base, '/api/shop/menu', { token: t });
  assert.equal(menu.status, 200);
  assert.equal(menu.json.items.length, itemsBefore);
  const orders = await api(base, '/api/shop/orders', { token: t });
  assert.equal(orders.status, 200);
  assert.equal((orders.json.items || []).length, ordersBefore);
  const summary = await api(base, '/api/shop/summary', { token: t });
  assert.equal(summary.json.shop.status, 'suspended');
  assert.equal(summary.json.shop.days_left, 0);

  // writes are refused with one clear code the dashboard can turn into a renewal prompt
  const write = await api(base, '/api/shop/categories', { token: t, method: 'POST', body: { name: 'قسم جديد' } });
  assert.equal(write.status, 402);
  assert.equal(write.json.error.code, 'SUBSCRIPTION_INACTIVE');
  assert.equal(write.json.error.details.read_only, true);
  assert.equal(write.json.error.details.upgrade, true);
  assert.match(write.json.error.message, /للقراءة فقط/);
  const staffWrite = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { price: 99 } });
  assert.equal(staffWrite.status, 402);
  assert.equal(staffWrite.json.error.code, 'SUBSCRIPTION_INACTIVE');

  // nothing was deleted and no write slipped through
  // stored money is integer piastres under the money layer
  assert.equal((await db.get('items', 'nit_tea')).price_minor, 1500);
  assert.equal((await db.query('categories', [{ field: 'shop_id', value: 'shop_nile' }])).filter((c) => c.name === 'قسم جديد').length, 0);

  // the owner can still ask to pay — that path stays open on purpose
  const req = await api(base, '/api/shop/payment-requests', {
    token: t,
    method: 'POST',
    body: { branch_limit: 1, method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: png(7) } },
  });
  assert.equal(req.status, 201);
});

test('a recorded payment reopens writing and moves the shop to active', async () => {
  const { base, db } = await startServer();
  const a = await login(base, ADMIN.email, ADMIN.password);
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() - DAY });
  shopStatus.invalidate('shop_nile');
  assert.equal((await api(base, '/api/shop/categories', { token: t, method: 'POST', body: { name: 'x' } })).status, 402);

  const paid = await api(base, '/api/admin/shops/shop_nile/payments', {
    token: a,
    method: 'POST',
    body: { amount: 399, method: 'instapay', reference: 'INV-2026-0007', months: 1 },
  });
  assert.equal(paid.status, 201);
  assert.ok(paid.json.period_end > Date.now() + 29 * DAY);

  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.json.status, 'active');
  assert.equal(sub.json.read_only, false);
  assert.ok(sub.json.days_left >= 29 && sub.json.days_left <= 30, `days left ${sub.json.days_left}`);
  const write = await api(base, '/api/shop/categories', { token: t, method: 'POST', body: { name: 'قسم جديد' } });
  assert.equal(write.status, 201);
});

test('a staff account sees the read-only state but not the subscription screen', async () => {
  const { base, db } = await startServer();
  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() - DAY });
  shopStatus.invalidate('shop_nile');
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const summary = await api(base, '/api/shop/summary', { token: staff });
  assert.equal(summary.status, 200);
  assert.equal(summary.json.shop.status, 'suspended');
  assert.equal((await api(base, '/api/shop/subscription', { token: staff })).status, 403);
});

test('the admin lock is still a manual override on top of a paid period', async () => {
  const { base, db } = await startServer();
  const a = await login(base, ADMIN.email, ADMIN.password);
  await db.update('shops', 'shop_nile', { paid_until: Date.now() + 10 * DAY });
  shopStatus.invalidate('shop_nile');
  assert.equal((await api(base, '/api/admin/shops/shop_nile/lock', { token: a, method: 'POST', body: { locked: true } })).status, 200);
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const sub = await api(base, '/api/shop/subscription', { token: t });
  assert.equal(sub.json.status, 'suspended');
  assert.equal(sub.json.read_only, true);
  assert.equal((await api(base, '/api/shop/categories', { token: t, method: 'POST', body: { name: 'x' } })).status, 402);
});
