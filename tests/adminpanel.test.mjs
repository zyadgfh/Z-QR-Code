import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

/** توكن أدمن جاهز */
async function admin(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: ADMIN });
  return r.json.token;
}

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}

test('نظرة عامة (overview): مقاييس المحلات والطلبات والإيراد المتوقع', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const ov = await api(base, '/api/admin/overview', { token: a });
  assert.equal(ov.status, 200);
  assert.equal(ov.json.shops_total, 2); // النيل + برجر بالبذرة
  assert.equal(ov.json.shops_free, 2);
  assert.equal(ov.json.mrr_estimate, 0);
  assert.equal(ov.json.monthly_price, 399);
  assert.ok(ov.json.items_total > 0);
  assert.ok(ov.json.orders_month >= 0);

  // طلب + ترقية pro → المقاييس تتحرك والإيراد = pro×399
  await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } });
  const shopId = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe').id;
  await api(base, `/api/admin/shops/${shopId}/plan`, { token: a, method: 'POST', body: { plan: 'pro' } });
  const ov2 = await api(base, '/api/admin/overview', { token: a });
  assert.equal(ov2.json.shops_pro, 1);
  // Pro is the three-branch plan, so its own package price (799) is what the shop pays.
  // A café with an agreed custom price keeps that price instead (shops.custom_price).
  assert.equal(ov2.json.mrr_estimate, 799);
  assert.equal(ov2.json.orders_today, ov.json.orders_today + 1);
  assert.equal(ov2.json.orders_month, ov.json.orders_month + 1);

  // الموظف ممنوع
  const st = await api(base, '/api/auth/login', { method: 'POST', body: NILE_STAFF });
  const f = await api(base, '/api/admin/overview', { token: st.json.token });
  assert.equal(f.status, 403);
});

test('بحث المحلات ?q=: بالاسم والرابط وبريد المالك، وفلتر الأرشيف', async () => {
  const { base } = await startServer();
  const a = await admin(base);

  const bySlug = await api(base, '/api/admin/shops?q=nile', { token: a });
  assert.equal(bySlug.status, 200);
  assert.ok(bySlug.json.some((s) => s.slug === 'nile-cafe'));
  assert.ok(!bySlug.json.some((s) => s.slug === 'burger-spot'));

  const byEmail = await api(base, '/api/admin/shops?q=owner@burger', { token: a });
  assert.ok(byEmail.json.some((s) => s.slug === 'burger-spot'));

  const miss = await api(base, '/api/admin/shops?q=nonexistent-xyz', { token: a });
  assert.equal(miss.json.length, 0);

  // أرشفة النيل → يختفي من الافتراضي ويظهر مع archived=1
  const nile = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');
  const arc = await api(base, `/api/admin/shops/${nile.id}/archive`, { token: a, method: 'POST', body: { archived: true } });
  assert.equal(arc.status, 200);
  const def = await api(base, '/api/admin/shops', { token: a });
  assert.ok(!def.json.some((s) => s.slug === 'nile-cafe'));
  const arch = await api(base, '/api/admin/shops?archived=1', { token: a });
  assert.ok(arch.json.some((s) => s.slug === 'nile-cafe'));

  // استعادة → يعود
  await api(base, `/api/admin/shops/${nile.id}/archive`, { token: a, method: 'POST', body: { archived: false } });
  const back = await api(base, '/api/admin/shops', { token: a });
  assert.ok(back.json.some((s) => s.slug === 'nile-cafe'));
});

test('المحل المؤرشف مخفي من الزبائن: المنيو 404 والطلب 404', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const nile = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');
  await api(base, `/api/admin/shops/${nile.id}/archive`, { token: a, method: 'POST', body: { archived: true } });

  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.status, 404);

  const order = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } });
  assert.equal(order.status, 404);
});

test('إعادة تعيين كلمة مرور المالك: مولّدة تعمل فورًا وتُبطل الجلسات القديمة', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const t = await owner(base);
  const nile = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');

  // الجلسة القديمة تعمل قبل الإعادة
  assert.equal((await api(base, '/api/shop/orders', { token: t })).status, 200);

  const r = await api(base, `/api/admin/shops/${nile.id}/reset-owner-password`, { token: a, method: 'POST', body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.email, 'owner@nile.app');
  assert.equal(r.json.generated, true);
  assert.match(r.json.password, /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);

  // الجلسة القديمة أُبطلت (token_version)
  assert.equal((await api(base, '/api/shop/orders', { token: t })).status, 401);

  // الدخول بالكلمة الجديدة يعمل
  const login = await api(base, '/api/auth/login', { method: 'POST', body: { email: 'owner@nile.app', password: r.json.password } });
  assert.equal(login.status, 200);

  // كلمة م مقدمة قصيرة → 400، وطويلة تُعتمد
  const weak = await api(base, `/api/admin/shops/${nile.id}/reset-owner-password`, { token: a, method: 'POST', body: { password: '123' } });
  assert.equal(weak.status, 400);
  const strong = await api(base, `/api/admin/shops/${nile.id}/reset-owner-password`, { token: a, method: 'POST', body: { password: 'newpass123' } });
  assert.equal(strong.json.generated, false);
  const login2 = await api(base, '/api/auth/login', { method: 'POST', body: { email: 'owner@nile.app', password: 'newpass123' } });
  assert.equal(login2.status, 200);
});

// ================= D7: هوية المنصة العامة =================

test('D7: إعدادات المنصة العامة — حفظ جزئي متحقق ورفض المدخلات الرديئة', async () => {
  const { base } = await startServer();
  const a = await admin(base);

  // القيم الافتراضية
  const s0 = (await api(base, '/api/admin/settings', { token: a })).json;
  assert.equal(s0.platform_name, 'QR Menu');
  assert.equal(s0.default_language, 'ar');

  // حفظ جزئي لا يمس البقية
  const put = await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { platform_name: 'ز-كوبون' } });
  assert.equal(put.status, 200);
  assert.equal(put.json.platform_name, 'ز-كوبون');
  assert.equal(put.json.monthly_price, 399); // لم يُمس
  assert.equal(put.json.platform_description.length > 0, true); // الافتراضي بقي

  // حفظ كامل للحقول الجديدة
  const put2 = await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { platform_description: 'منصتنا', support_email: 'help@qrmenu.app', default_language: 'en' } });
  assert.equal(put2.status, 200);
  assert.equal(put2.json.support_email, 'help@qrmenu.app');
  assert.equal(put2.json.default_language, 'en');
  const s1 = (await api(base, '/api/admin/settings', { token: a })).json;
  assert.equal(s1.platform_name, 'ز-كوبون');

  // رفض: بريد رديء، لغة غير معروفة، اسم قصير جدًا
  assert.equal((await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { support_email: 'not-an-email' } })).status, 400);
  assert.equal((await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { default_language: 'fr' } })).status, 400);
  assert.equal((await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { platform_name: 'x' } })).status, 400);

  // المالك لا يعدل إعدادات المنصة
  const o = await owner(base);
  assert.equal((await api(base, '/api/admin/settings', { token: o, method: 'PUT', body: { platform_name: 'هاك' } })).status, 403);
});

test('Phase 1: أدمن المنصة يقرأ ويحدث تفاصيل متجر آمنًا ويسجل الفعل', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const shop = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');

  const details = await api(base, `/api/admin/shops/${shop.id}`, { token: a });
  assert.equal(details.status, 200);
  assert.equal(details.json.slug, 'nile-cafe');
  assert.equal(details.json.password_hash, undefined);

  const update = await api(base, `/api/admin/shops/${shop.id}`, {
    token: a,
    method: 'PATCH',
    body: { name: 'Nile Admin Edit', table_count: 12, brand_color: '#123456' },
  });
  assert.equal(update.status, 200);
  assert.equal(update.json.name, 'Nile Admin Edit');
  assert.equal((await api(base, `/api/admin/shops/${shop.id}`, { token: a, method: 'PATCH', body: { hacked: true } })).status, 400);

  const ownerToken = await owner(base);
  assert.equal((await api(base, `/api/admin/shops/${shop.id}`, { token: ownerToken })).status, 403);
});

test('Phase 1: أدمن المنصة يدير فريق المتجر بصلاحيات محددة دون تسريب الأسرار', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const shop = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');

  const before = await api(base, `/api/admin/shops/${shop.id}/staff`, { token: a });
  assert.equal(before.status, 200);
  assert.ok(before.json.some((s) => s.email === 'staff@nile.app'));
  assert.equal(before.json[0].password_hash, undefined);

  const created = await api(base, `/api/admin/shops/${shop.id}/staff`, {
    token: a,
    method: 'POST',
    body: { email: 'admin-staff@nile.app', password: 'secret123' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.email, 'admin-staff@nile.app');
  assert.equal(created.json.password_hash, undefined);

  const invalidPerms = await api(base, `/api/admin/shops/${shop.id}/staff/${created.json.id}/perms`, {
    token: a,
    method: 'PATCH',
    body: { menu: true, prices: true, unknown: true },
  });
  assert.equal(invalidPerms.status, 400);

  const perms = await api(base, `/api/admin/shops/${shop.id}/staff/${created.json.id}/perms`, {
    token: a,
    method: 'PATCH',
    body: { menu: true, prices: true },
  });
  assert.equal(perms.status, 200);
  assert.equal(perms.json.perms.menu, true);
  assert.equal(perms.json.perms.unknown, undefined);

  assert.equal((await api(base, `/api/admin/shops/${shop.id}/staff/${created.json.id}/perms`, {
    token: a,
    method: 'PATCH',
    body: { unknown: true },
  })).status, 400);

  assert.equal((await api(base, `/api/admin/shops/${shop.id}/staff/${created.json.id}`, { token: a, method: 'DELETE' })).status, 204);
});

test('Phase 1: أدمن المنصة يقرأ طلبات المتجر بصفحات ويغير حالتها دون عبور العزل', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const shop = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'nile-cafe');
  const created = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });

  const list = await api(base, `/api/admin/shops/${shop.id}/orders?limit=1&offset=0`, { token: a });
  assert.equal(list.status, 200);
  assert.equal(list.json.limit, 1);
  assert.ok(list.json.items.length <= 1);
  assert.ok(list.json.total >= 1);
  const zeroLimit = await api(base, `/api/admin/shops/${shop.id}/orders?limit=0`, { token: a });
  assert.equal(zeroLimit.json.limit, 1);

  const orderId = created.json.id;
  const detail = await api(base, `/api/admin/shops/${shop.id}/orders/${orderId}`, { token: a });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.id, orderId);

  const accepted = await api(base, `/api/admin/shops/${shop.id}/orders/${orderId}/accept`, {
    token: a,
    method: 'POST',
    body: { eta_minutes: 15 },
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.status, 'preparing');

  const stage = await api(base, `/api/admin/shops/${shop.id}/orders/${orderId}/stage`, {
    token: a,
    method: 'POST',
    body: { stage: 'ready' },
  });
  assert.equal(stage.status, 200);
  assert.equal(stage.json.status, 'ready');

  const otherShop = (await api(base, '/api/admin/shops', { token: a })).json.find((s) => s.slug === 'burger-spot');
  assert.equal((await api(base, `/api/admin/shops/${otherShop.id}/orders/${orderId}`, { token: a })).status, 404);
});
