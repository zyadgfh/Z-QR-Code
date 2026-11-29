import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

test('العملات: تغيير عملة المحل يظهر في الملخص والمنيو العام وحالة الطلب والتحليلات و/me — والغير مدعومة تُرفض', async () => {
  const { base } = await startServer();
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // افتراضيًا EGP
  const sum0 = await api(base, '/api/shop/summary', { token: ownerT });
  assert.equal(sum0.json.shop.currency, 'EGP');

  // طلب قبل تغيير العملة — الإجمالي رقم لا يتأثر لاحقًا
  const ord = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [TEA] } });
  assert.equal(ord.status, 201);
  const beforeTotal = ord.json.total;

  // تغيير العملة إلى ريال سعودي
  const put = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { currency: 'sar' } });
  assert.equal(put.status, 200);
  assert.equal(put.json.currency, 'SAR'); // تُطبَّع لأحرف كبيرة

  // الملخص + /me
  const sum = await api(base, '/api/shop/summary', { token: ownerT });
  assert.equal(sum.json.shop.currency, 'SAR');
  const me = await api(base, '/api/auth/me', { token: ownerT });
  assert.equal(me.json.memberships?.[0]?.shop.currency, 'SAR');

  // المنيو العام + حالة الطلب
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.shop.currency, 'SAR');
  const st = await api(base, `/api/public/orders/${ord.json.id}`);
  assert.equal(st.json.shop.currency, 'SAR');
  assert.equal(st.json.total, beforeTotal); // المبلغ رقم — العملة عرض فقط

  // التحليلات (مالك)
  const an = await api(base, '/api/shop/analytics', { token: ownerT });
  assert.equal(an.json.currency, 'SAR');

  // عملة غير مدعومة → 400
  const bad = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { currency: 'BTC' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_CURRENCY');
});

test('إنشاء محل بعملة محددة: أدمن ينشئ محلًا بعملة AED وترجع في قائمة المحلات', async () => {
  const { base, db } = await startServer();
  const adminT = await login(base, ADMIN.email, ADMIN.password);
  const created = await api(base, '/api/admin/shops', {
    token: adminT,
    method: 'POST',
    body: { name: 'دبي كافيه', slug: 'dubai-cafe', phone: '0097150000000', table_count: 4, owner_email: 'owner@dubai.app', owner_password: 'owner123', currency: 'AED' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.currency, 'AED');
  const list = await api(base, '/api/admin/shops', { token: adminT });
  const found = list.json.find((s) => s.slug === 'dubai-cafe');
  assert.equal(found.currency, 'AED');
  const shop = await db.get('shops', 'shop_dubai_cafe');
  assert.equal(shop.currency, 'AED');
  // المحل الجديد يعمل وطلب عليه سليم
  const menu = await api(base, '/api/public/shops/dubai-cafe/menu');
  assert.equal(menu.json.shop.currency, 'AED');
});
