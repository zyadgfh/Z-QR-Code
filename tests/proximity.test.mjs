import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, raw, login, NILE_OWNER } from './helpers.mjs';
import {
  haversineMeters,
  proximityState,
  formatDistance,
  isValidCoord,
  RADIUS_DEFAULT_M,
} from '../client/src/lib/proximity.mjs';

// عرض «قريب منك»: حساب المسافة على جهاز الزبون + إعداد المحل خادميًا

test('القرب: المسافة بين نقطتين صحيحة (درجة عرض ≈ 111 كم)', () => {
  // خط عرض واحد جنوبًا: 30.0000 → 31.0000 عند نفس خط الطول
  const d = haversineMeters(30, 31, 31, 31);
  assert.ok(d > 110000 && d < 112500, `متوقع ~111 كم، طلع ${d}`);

  // نفس النقطة = صفر
  assert.equal(haversineMeters(26.5564, 31.6948, 26.5564, 31.6948), 0);

  // سوهاج ← القاهرة تقريبًا 370-400 كم (اتجاه شمالي)
  const sohagCairo = haversineMeters(26.5591, 31.6957, 30.0444, 31.2357);
  assert.ok(sohagCairo > 360000 && sohagCairo < 400000, `متوقع ~380 كم، طلع ${sohagCairo}`);

  // التماثل: أ ← ب = ب ← أ
  assert.equal(haversineMeters(30, 31, 26.5, 31.7), haversineMeters(26.5, 31.7, 30, 31));
});

test('القرب: حالة الزبون (قريب / بعيد / الميزة مقفولة) وتنسيق المسافة', () => {
  const shop = { enabled: true, lat: 26.5564, lng: 31.6948, radius_m: 300 };

  // 100 متر تقريبًا شمال المحل → داخل النطاق
  const near = proximityState(shop, { lat: 26.5573, lng: 31.6948 });
  assert.equal(near.state, 'near');
  assert.ok(near.distance_m > 50 && near.distance_m < 150, `متوقع ~100 م، طلع ${near.distance_m}`);

  // 2 كم → بره النطاق
  const far = proximityState(shop, { lat: 26.5744, lng: 31.6948 });
  assert.equal(far.state, 'far');
  assert.ok(far.distance_m > 1900 && far.distance_m < 2100);

  // ميزة مقفولة أو إحداثيات ناقصة → مفيش عرض
  assert.equal(proximityState({ ...shop, enabled: false }, { lat: 26.5564, lng: 31.6948 }).state, 'off');
  assert.equal(proximityState({ ...shop, lat: null }, { lat: 26.5564, lng: 31.6948 }).state, 'off');
  assert.equal(proximityState(shop, null).state, 'off');
  assert.equal(proximityState(shop, { lat: 999, lng: 31 }).state, 'off');

  // نصف قطر غير صالح → الافتراضي
  const noRadius = proximityState({ enabled: true, lat: 26.5564, lng: 31.6948 }, { lat: 26.5573, lng: 31.6948 });
  assert.equal(noRadius.radius_m, RADIUS_DEFAULT_M);

  assert.equal(formatDistance('ar', 120), '120 متر');
  assert.equal(formatDistance('ar', 1234), '1.2 كم');
  assert.equal(formatDistance('en', 850), '850 m');
  assert.equal(formatDistance('en', 15000), '15 km');
  assert.equal(formatDistance('ar', -1), '');

  assert.equal(isValidCoord(26.5, 31.7), true);
  assert.equal(isValidCoord(91, 31), false);
});

test('القرب: إعداد المحل — التفعيل يتطلب موقع، والمدى والحدود محمية', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // تفعيل بلا إحداثيات → مرفوض (مفتاح شغال بلا حسابات ممنوع)
  const noLoc = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { proximity: { enabled: true } } });
  assert.equal(noLoc.status, 400);
  assert.equal(noLoc.json.error.code, 'NO_LOCATION');

  // خط عرض بلا خط طول → مرفوض
  const halfLoc = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { lat: 26.5564 } },
  });
  assert.equal(halfLoc.status, 400);
  assert.equal(halfLoc.json.error.code, 'INVALID_COORD');

  // نصف قطر بره المدى → مرفوض
  const badRadius = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { lat: 26.5564, lng: 31.6948, radius_m: 50000 } },
  });
  assert.equal(badRadius.status, 400);
  assert.equal(badRadius.json.error.code, 'INVALID_RADIUS');

  // إحداثيات بره الحدود → مرفوض
  const badCoord = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { lat: 120, lng: 31 } },
  });
  assert.equal(badCoord.status, 400);
  assert.equal(badCoord.json.error.code, 'INVALID_COORD');

  // حفظ سليم
  const ok = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: {
      proximity: { enabled: true, lat: 26.5564, lng: 31.6948, radius_m: 400, title: 'انت قريب مننا', message: 'اطلب وانت في الطريق' },
    },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.proximity.enabled, true);
  assert.equal(ok.json.proximity.radius_m, 400);
  assert.equal(ok.json.proximity.lat, 26.5564);
  assert.equal(ok.json.proximity.code, null);
});

test('القرب: المنيو العام يعرض مكان المحل ونص العرض بس — ومفيش أي بيانات عن الزبون', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // قبل التفعيل: مفيش حقل خالص
  const before = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  assert.equal(before.shop.proximity, null);

  await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { enabled: true, lat: 26.5564, lng: 31.6948, radius_m: 250, title: 'قريب؟', message: 'خصم القريبين' } },
  });

  const after = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  assert.deepEqual(after.shop.proximity, {
    radius_m: 250,
    lat: 26.5564,
    lng: 31.6948,
    title: 'قريب؟',
    message: 'خصم القريبين',
    code: null,
  });
  // المفتاح والحدود الداخلية لا تُسرَّب للعميل
  assert.equal('enabled' in after.shop.proximity, false);

  // الإيقاف يخفي العرض فورًا
  await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { proximity: { enabled: false } } });
  const off = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  assert.equal(off.shop.proximity, null);
});

test('القرب: كود الخصم لازم يكون كود حقيقي عند نفس المحل', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const unknown = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { enabled: true, lat: 26.5564, lng: 31.6948, code: 'NOPE10' } },
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.error.code, 'UNKNOWN_DISCOUNT');

  // كود حقيقي (بحروف صغيرة) → يتخزن بالصيغة المعيارية ويظهر للعميل
  await api(base, '/api/shop/discounts', {
    token: t,
    method: 'POST',
    body: { code: 'nearby10', type: 'percent', value: 10 },
  });
  const ok = await api(base, '/api/shop/settings', {
    token: t,
    method: 'PUT',
    body: { proximity: { enabled: true, lat: 26.5564, lng: 31.6948, code: 'nearby10' } },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.proximity.code, 'NEARBY10');

  const menu = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  assert.equal(menu.shop.proximity.code, 'NEARBY10');
});

test('القرب: سياسة الأذونات تسمح بالموقع لأصل الموقع نفسه — من غيرها المتصفح يرفض الطلب', async () => {
  const { base } = await startServer();
  const res = await raw(base, '/api/health');
  const policy = String(res.headers['permissions-policy'] || '');
  assert.match(policy, /geolocation=\(self\)/);
  assert.match(policy, /camera=\(\)/);
  assert.match(policy, /microphone=\(\)/);
});
