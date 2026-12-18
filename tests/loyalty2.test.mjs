import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, loyaltySession, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp');

// الشاي 15 جنيهًا في محل النيل (nit_tea)

test('الولاء 2.0: القاعدة الافتراضية — كل جنيه نصف نقطة (0.5) بتفعيل بسيط', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // تفعيل بلا أي إعدادات → القاعدة الافتراضية 0.5 نقطة لكل جنيه
  const on = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true } } });
  assert.equal(on.status, 200);
  assert.equal(on.json.loyalty.points_per_unit, 0.5);

  // 7 شاي = 105 جنيه → floor(105 × 0.5) = 52 نقطة
  const o1 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: '01150000001', items: [{ item_id: 'nit_tea', qty: 7, option_ids: [] }] },
  });
  assert.equal(o1.status, 201);
  assert.equal(o1.json.points_earned, 52);
  assert.equal(o1.json.total, 105); // المبلغ لا يتأثر

  // الرصيد العام يعرض القاعدة والرصيد
  const bal = (await api(base, '/api/public/shops/nile-cafe/loyalty?phone=01150000001')).json;
  assert.equal(bal.points, 52);
  assert.equal(bal.points_per_unit, 0.5);
  assert.equal(bal.enabled, true);
});

test('الولاء 2.0: صاحب المحل يغير المعدل (نقطة لكل جنيه) والاسترداد يعمل على النقاط الجديدة', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const on = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } } });
  assert.equal(on.status, 200);
  assert.equal(on.json.loyalty.points_per_unit, 1);

  // 2 شاي = 30 → 30 نقطة
  const o = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: '01150000002', items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }] },
  });
  assert.equal(o.json.points_earned, 30);

  // توثيق ملكية الهاتف قبل الاسترداد (SEC-09: إعداد TOTP يحتاج جلسة مثبتة الملكية)
  const proven = await loyaltySession(db, '01150000002');
  const setup = await api(base, '/api/public/shops/nile-cafe/loyalty/totp/setup', {
    method: 'POST',
    body: { phone: '01150000002', loyalty_token: proven },
  });
  const verified = await api(base, '/api/public/shops/nile-cafe/loyalty/verify', {
    method: 'POST',
    body: { phone: '01150000002', method: 'totp', code: totp.generate(setup.json.secret) },
  });

  // استرداد 10 نقاط من 30 → خصم 10 (سقف 50% من 30 = 15 ≥ 10) والإجمالي 20
  const r = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: {
      service: 'takeaway',
      customer_phone: '01150000002',
      redeem_points: 10,
      loyalty_token: verified.json.loyalty_token,
      items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
    },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.loyalty_discount, 10);
  assert.equal(r.json.total, 20);
  const bal = (await api(base, '/api/public/shops/nile-cafe/loyalty?phone=01150000002')).json;
  // 30 − 10 مستردة + 20 مكتسبة على المدفوع فعليًا في طلب الاسترداد نفسه (20×1)
  assert.equal(bal.points, 40);
});

test('الولاء 2.0: توافق الإعدادات القديمة (جنيه لكل نقطة) بنفس السلوك تمامًا', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // الصيغة القديمة: نقطة لكل 50 جنيه → 4 شاي (60) = نقطة واحدة كما كان
  await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, earn_per: 50 } } });
  const o1 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: '01150000003', items: [{ item_id: 'nit_tea', qty: 4, option_ids: [] }] },
  });
  assert.equal(o1.json.points_earned, 1);

  // نقطة لكل 20 جنيه → 7 شاي (105) = 5 نقاط
  await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, earn_per: 20 } } });
  const o2 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: '01150000004', items: [{ item_id: 'nit_tea', qty: 7, option_ids: [] }] },
  });
  assert.equal(o2.json.points_earned, 5);

  // الرصيد يعود بالنموذج الجديد المحوَّل
  const bal = (await api(base, '/api/public/shops/nile-cafe/loyalty?phone=01150000004')).json;
  assert.equal(bal.points_per_unit, 0.05);
});

test('الولاء 2.0: التحقق — المعدل خارج النطاق والصيغتان القديمتان المرفوضة', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // points_per_unit: صفر وموجب كبير مرفوضان
  assert.equal((await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, points_per_unit: 0 } } })).status, 400);
  const big = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, points_per_unit: 150 } } });
  assert.equal(big.status, 400);
  assert.equal(big.json.error.code, 'INVALID_LOYALTY');

  // الصيغة القديمة earn_per: قيمة غير سليمة مرفوضة أيضًا
  const old = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, earn_per: 0 } } });
  assert.equal(old.status, 400);
  assert.equal(old.json.error.code, 'INVALID_LOYALTY');
});
