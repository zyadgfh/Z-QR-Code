// Plans as data (phase 3, item 1): the plan catalog and feature flags live in
// Firestore, are edited from the platform admin screen, apply without a deploy,
// are cached on the hot path, and fall back to the built-in defaults when the
// document is missing or unreadable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const planCatalog = require('../server/lib/planCatalog');
const shopStatus = require('../server/lib/shopStatus');

const DAY = 86400000;

test('the catalog defaults are the same limits and the same 399/599/799 ladder', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const out = await api(base, '/api/admin/plan-catalog', { token: admin });
  assert.equal(out.status, 200);
  const byId = Object.fromEntries(out.json.plans.map((p) => [p.id, p]));
  assert.deepEqual(Object.keys(byId).sort(), ['free', 'growth', 'pro', 'starter']);
  assert.equal(byId.free.branches, 1);
  assert.equal(byId.free.staff, 5);
  assert.equal(byId.starter.items, 300);
  assert.equal(byId.starter.orders_per_month, 1000);
  assert.deepEqual(byId.starter.modules, ['reports']);
  assert.equal(byId.growth.branches, 2);
  assert.deepEqual(byId.growth.modules, ['reports', 'split_bill', 'floor_map']);
  assert.equal(byId.pro.staff, 20);
  assert.equal(byId.pro.items, null);
  // نفس سلم الأسعار اللي في إعدادات المنصة (الافتراضي المدمج)
  assert.deepEqual(out.json.branch_prices, { 1: 399, 2: 599, 3: 799 });
  assert.equal(out.json.grace_days, 3);
  assert.equal(out.json.source, 'defaults');
});

test('a limit edited from the admin screen applies with no deploy', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  // محل على باقة starter
  assert.equal((await api(base, '/api/admin/shops/shop_nile/plan', { token: admin, method: 'POST', body: { plan: 'starter' } })).status, 200);
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.limits.items, 300);

  const saved = await api(base, '/api/admin/plan-catalog', {
    token: admin,
    method: 'PUT',
    body: { plans: [{ id: 'starter', items: 2 }] },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.source, 'db');
  assert.equal(saved.json.plans.find((p) => p.id === 'starter').items, 2);
  // من غير إعادة تشغيل: نفس الطلب بيقرأ الحد الجديد
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.limits.items, 2);

  // والحد بيتفرض فعلًا على الكتابة: صنف جديد مرفوض عند الحد المسجّل
  const blocked = await api(base, '/api/shop/items', { token: owner, method: 'POST', body: { category_id: 'ncat_hot', name: 'صنف زيادة', price: 10 } });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.error.code, 'PLAN_LIMIT');
  assert.equal(blocked.json.error.details.max, 2);
  assert.equal((await db.get('platform_settings', 'plan_catalog')).rev, 1);
});

test('a plan edit is visible in the audit log with before and after', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { plans: [{ id: 'growth', staff: 12 }], grace_days: 5 } });
  const rows = (await db.query('audit_log', [])).filter((r) => r.action === 'platform.plan_catalog');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].entity, 'plan_catalog');
  assert.match(rows[0].detail, /plans/);
  assert.match(rows[0].detail, /grace_days/);
  const before = JSON.parse(rows[0].before);
  const after = JSON.parse(rows[0].after);
  assert.equal(before.plans.find((p) => p.id === 'growth').staff, 10);
  assert.equal(after.plans.find((p) => p.id === 'growth').staff, 12);
  assert.equal(before.grace_days, 3);
  assert.equal(after.grace_days, 5);
});

test('invalid catalog edits are refused and nothing is written', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const cases = [
    [{ plans: [{ id: 'starter', items: -5 }] }, 'INVALID_PLAN_FIELD'],
    [{ plans: [{ id: 'enterprise', items: 5 }] }, 'INVALID_PLAN'],
    [{ plans: [{ id: 'starter', modules: ['teleport'] }] }, 'INVALID_PLAN_FIELD'],
    [{ grace_days: 99 }, 'INVALID_GRACE_DAYS'],
    [{ branch_prices: { 1: 0 } }, 'INVALID_BRANCH_PRICES'],
    [{}, 'NOTHING_TO_SAVE'],
  ];
  for (const [body, code] of cases) {
    const out = await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body });
    assert.equal(out.status, 400, JSON.stringify(body));
    assert.equal(out.json.error.code, code, JSON.stringify(body));
  }
  assert.equal(await db.get('platform_settings', 'plan_catalog'), null);
});

test('the hot path reads the catalog once per cache window, and an edit invalidates it', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await api(base, '/api/shop/subscription', { token: owner });
  const first = planCatalog.lastStats().loads;
  assert.ok(first >= 1, `loads ${first}`);
  for (let i = 0; i < 3; i += 1) await api(base, '/api/shop/menu', { token: owner });
  assert.equal(planCatalog.lastStats().loads, first, 'الكاش شغال: مفيش قراءة لكل طلب');
  await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { grace_days: 4 } });
  assert.ok(planCatalog.lastStats().loads > first, 'التعديل أبطل الكاش');
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.grace_days, 4);
});

test('a missing or unreadable document falls back to the built-in defaults', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await db.set('platform_settings', 'plan_catalog', { plans: { starter: { items: 'كثير' } }, grace_days: 'أيام', branch_prices: { 1: -1 } });
  planCatalog.invalidate();
  const out = await api(base, '/api/admin/plan-catalog', { token: admin });
  assert.equal(out.status, 200);
  assert.equal(out.json.source, 'defaults');
  assert.equal(out.json.plans.find((p) => p.id === 'starter').items, 300);
  assert.equal(out.json.grace_days, 3);
  assert.deepEqual(out.json.branch_prices, { 1: 399, 2: 599, 3: 799 });
  // والقاعدة نفسها غير مقروءة: المحل ما بيسقطش، بياخد الافتراضي
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).status, 200);
});

test('reset returns the catalog to the built-in defaults', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { plans: [{ id: 'pro', staff: 99 }] } });
  const reset = await api(base, '/api/admin/plan-catalog', { token: admin, method: 'DELETE' });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.plans.find((p) => p.id === 'pro').staff, 20);
  assert.equal(reset.json.source, 'defaults');
});

test('the price ladder edited with the catalog is the ladder that gets charged', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const saved = await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { branch_prices: { 1: 450, 2: 650, 3: 850 } } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.branch_prices, { 1: 450, 2: 650, 3: 850 });
  const plan = await api(base, '/api/shop/branch-plan', { token: owner });
  assert.equal(plan.json.monthly_price, 450);
  const req = await api(base, '/api/shop/payment-requests', {
    token: owner,
    method: 'POST',
    body: { method_id: 'instapay', proof: { filename: 'r.png', mime: 'image/png', base64: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(8, 9)]).toString('base64') } },
  });
  assert.equal(req.status, 201);
  assert.equal(req.json.amount, 450);
  // والسعر المخصص للمحل بيفضل فوق السلم
  await api(base, '/api/admin/shops/shop_nile/branch-plan', { token: admin, method: 'POST', body: { branch_limit: 4, custom_price: 1300 } });
  assert.equal((await api(base, '/api/shop/branch-plan', { token: owner })).json.monthly_price, 1300);
});

test('feature flags: a platform kill switch locks a paid module for everyone, and one shop can be excepted', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const nile = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  // المحلين على باقة فيها تقارير
  await api(base, '/api/admin/shops/shop_nile/plan', { token: admin, method: 'POST', body: { plan: 'growth' } });
  await api(base, '/api/admin/shops/shop_burger/plan', { token: admin, method: 'POST', body: { plan: 'growth' } });
  shopStatus.invalidate();
  assert.equal((await api(base, '/api/shop/reports', { token: nile })).status, 200);

  // مفتاح عام مقفول
  const off = await api(base, '/api/admin/feature-flags/reports', { token: admin, method: 'PUT', body: { enabled: false, note: 'صيانة' } });
  assert.equal(off.status, 200);
  assert.equal(off.json.flag.enabled, false);
  const locked = await api(base, '/api/shop/reports', { token: nile });
  assert.equal(locked.status, 402);
  assert.equal(locked.json.error.code, 'FEATURE_LOCKED');
  assert.equal(locked.json.error.details.disabled_by_platform, true);
  assert.equal((await api(base, '/api/shop/reports', { token: burger })).status, 402);

  // استثناء محل واحد فقط
  const on = await api(base, '/api/admin/feature-flags/reports', { token: admin, method: 'PUT', body: { enabled: true } });
  assert.equal(on.json.flag.enabled, true);
  const excepted = await api(base, '/api/admin/shops/shop_burger/feature-flags', { token: admin, method: 'PUT', body: { modules: { reports: 'off' } } });
  assert.equal(excepted.status, 200);
  assert.equal(excepted.json.modules.reports.override, false);
  assert.equal(excepted.json.modules.reports.enabled, false);
  const burgerReports = await api(base, '/api/shop/reports', { token: burger });
  assert.equal(burgerReports.status, 402);
  assert.equal(burgerReports.json.error.code, 'FEATURE_LOCKED');
  assert.equal(burgerReports.json.error.details.disabled_by_platform, true);
  assert.equal((await api(base, '/api/shop/reports', { token: nile })).status, 200);

  // رجوع للوراثة
  const inherit = await api(base, '/api/admin/shops/shop_burger/feature-flags', { token: admin, method: 'PUT', body: { modules: { reports: 'inherit' } } });
  assert.equal(inherit.json.modules.reports.override, null);
  assert.equal((await api(base, '/api/shop/reports', { token: burger })).status, 200);

  // كل ده مسجّل
  const flags = (await db.query('audit_log', [])).filter((r) => r.action === 'platform.feature_flag' || r.action === 'shop.feature_flag');
  assert.ok(flags.length >= 3, `audit rows ${flags.length}`);
});

test('a shop on a plan without the module still gets a plain upgrade prompt, not a platform outage', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  // باقة starter فيها التقارير بس — أوامر الشراء مش فيها
  await api(base, '/api/admin/shops/shop_nile/plan', { token: admin, method: 'POST', body: { plan: 'starter' } });
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const out = await api(base, '/api/shop/purchase-orders', { token: owner, method: 'POST', body: { supplier_id: 'x' } });
  assert.equal(out.status, 402);
  assert.equal(out.json.error.code, 'FEATURE_LOCKED');
  assert.equal(out.json.error.details.disabled_by_platform, undefined);
  assert.deepEqual(out.json.error.details.plans, ['pro']);
});

test('only the platform admin can read or edit the catalog', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/admin/plan-catalog', { token: owner })).status, 403);
  assert.equal((await api(base, '/api/admin/plan-catalog', { token: owner, method: 'PUT', body: { grace_days: 10 } })).status, 403);
  assert.equal((await api(base, '/api/admin/feature-flags/reports', { token: owner, method: 'PUT', body: { enabled: false } })).status, 403);
});
