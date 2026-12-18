'use strict';

/**
 * المرحلة 4 — التوصيل بمناطق: المالك بيعرّف مناطق (أسماء أو نصف قطر) برسوم
 * وحد أدنى، والزبون بياخد منطقة، والرسوم بتتحسب على الخادم بالقروش.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

const SHOP = 'nile-cafe';
const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };
// إحداثيات سوهاج تقريبًا — مكان عام، مش موقع زبون
const SHOP_LAT = 26.5591;
const SHOP_LNG = 31.6957;

async function ownerToken(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}

async function saveZones(base, token, zones, extra = {}) {
  return api(base, '/api/shop/settings', { token, method: 'PUT', body: { ...extra, delivery_zones: zones } });
}

test('مناطق التوصيل: الرسوم بالقروش، المنطقة على الطلب، والحد الأدنى والنطاق مرفوضين برسالة واضحة', async () => {
  const { base, db } = await startServer();
  const token = await ownerToken(base);

  const saved = await saveZones(base, token, [
    { name: 'الجزيرة', kind: 'areas', areas: ['الجزيرة', 'الشادر'], fee: 12.5, eta_minutes: 25 },
    { name: 'أخميم', kind: 'areas', areas: ['أخميم'], fee: 20, min_order: 40 },
  ]);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.delivery_zones.length, 2);
  assert.equal(saved.json.delivery_zones[0].fee, 12.5);

  // التخزين نفسه أعداد صحيحة بالقروش
  const shop = await db.get('shops', 'shop_nile');
  const storedZone = shop.delivery_zones[0];
  assert.equal(storedZone.fee_minor, 1250);
  assert.ok(Number.isInteger(storedZone.fee_minor));

  // التسعير المسبق: المنطقة والرسوم قبل التأكيد
  const quote = await api(base, `/api/public/shops/${SHOP}/orders/quote`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: 'الشادر' },
  });
  assert.equal(quote.status, 200);
  assert.equal(quote.json.delivery_fee, 12.5);
  assert.equal(quote.json.delivery_zone.name, 'الجزيرة');
  assert.equal(quote.json.delivery_zone.area, 'الشادر');
  assert.equal(quote.json.total, 27.5);

  // طلب فعلي: المنطقة مخزَّنة على الطلب والرسوم مضافة
  const order = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: 'الشادر', customer_phone: '01012345678' },
  });
  assert.equal(order.status, 201);
  assert.equal(order.json.delivery_fee, 12.5);
  assert.equal(order.json.delivery_zone.name, 'الجزيرة');
  assert.equal(order.json.total, 27.5);

  const stored = await db.get('orders', order.json.id);
  assert.equal(stored.delivery_zone_name, 'الجزيرة');
  assert.equal(stored.delivery_area, 'الشادر');
  assert.equal(stored.delivery_fee_minor, 1250);
  assert.equal(stored.delivery_zone_eta_minutes, 25);

  // حالة الزبون بتعرض المنطقة كمان
  const status = await api(base, `/api/public/orders/${order.json.id}`);
  assert.equal(status.json.delivery_zone_name, 'الجزيرة');
  assert.equal(status.json.delivery_area, 'الشادر');

  // «الجزيره» بتاء مربوطة = نفس «الجزيرة» (تطبيع الاسم)
  const variant = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: ' الجزيره ' },
  });
  assert.equal(variant.status, 201);
  assert.equal(variant.json.delivery_zone.name, 'الجزيرة');

  // تحت الحد الأدنى (15 < 40)
  const below = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: 'أخميم' },
  });
  assert.equal(below.status, 400);
  assert.equal(below.json.error.code, 'DELIVERY_MIN_ORDER');
  assert.match(below.json.error.message, /أخميم/);

  // المنطقة بره النطاق
  const outside = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: 'القاهرة' },
  });
  assert.equal(outside.status, 400);
  assert.equal(outside.json.error.code, 'DELIVERY_OUT_OF_RANGE');

  // بلا منطقة خالص مع وجود أكتر من منطقة
  const missing = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery' },
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'DELIVERY_ZONE_REQUIRED');

  // التيك أواي ما بيتأثرش بالمناطق
  const takeaway = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'takeaway' },
  });
  assert.equal(takeaway.status, 201);
  assert.equal(takeaway.json.delivery_fee, 0);
  assert.equal(takeaway.json.total, 15);
});

test('منطقة بنصف قطر: المسافة بتتحسب من إحداثيات المحل — جوه النطاق يعدّي، بره النطاق يُرفض', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);

  const proximity = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { proximity: { enabled: true, lat: SHOP_LAT, lng: SHOP_LNG, radius_m: 500 } },
  });
  assert.equal(proximity.status, 200);

  const saved = await saveZones(base, token, [
    { name: 'حوالين المحل', kind: 'radius', radius_m: 2000, fee: 8, min_order: 0 },
  ]);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.delivery_zones[0].radius_m, 2000);

  // ~500 متر شمال المحل: جوه النطاق
  const near = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_lat: SHOP_LAT + 0.0045, delivery_lng: SHOP_LNG },
  });
  assert.equal(near.status, 201);
  assert.equal(near.json.delivery_fee, 8);
  assert.equal(near.json.delivery_zone.name, 'حوالين المحل');

  // ~5 كيلومتر: بره النطاق
  const far = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_lat: SHOP_LAT + 0.05, delivery_lng: SHOP_LNG },
  });
  assert.equal(far.status, 400);
  assert.equal(far.json.error.code, 'DELIVERY_OUT_OF_RANGE');

  // بلا موقع: بنطلب الموقع بدل ما نحسب غلط
  const noCoords = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery' },
  });
  assert.equal(noCoords.status, 400);
  assert.equal(noCoords.json.error.code, 'DELIVERY_LOCATION_REQUIRED');
});

test('مراجعة المناطق: نصف قطر بلا موقع محل، منطقة بلا أسماء، عدد كبير، وكل المناطق مقفولة', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);

  const noCenter = await saveZones(base, token, [{ name: 'حولي', kind: 'radius', radius_m: 1000, fee: 5 }]);
  assert.equal(noCenter.status, 400);
  assert.equal(noCenter.json.error.code, 'NO_SHOP_LOCATION');

  const noAreas = await saveZones(base, token, [{ name: 'بلا أسماء', kind: 'areas', areas: [], fee: 5 }]);
  assert.equal(noAreas.status, 400);
  assert.equal(noAreas.json.error.code, 'INVALID_ZONE_AREAS');

  const tooMany = await saveZones(
    base,
    token,
    Array.from({ length: 13 }, (_, i) => ({ name: `منطقة ${i + 1}`, kind: 'areas', areas: [`أ${i}`], fee: 5 }))
  );
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.json.error.code, 'TOO_MANY_ZONES');

  const badFee = await saveZones(base, token, [{ name: 'رسوم غلط', kind: 'areas', areas: ['سوهاج'], fee: -3 }]);
  assert.equal(badFee.status, 400);
  assert.equal(badFee.json.error.code, 'INVALID_FEE');

  // كل المناطق مقفولة = التوصيل مقفول (بدل ما يعدّي برسوم صفر)
  const allOff = await saveZones(base, token, [
    { name: 'مقفولة', kind: 'areas', areas: ['سوهاج'], fee: 5, enabled: false },
  ]);
  assert.equal(allOff.status, 200);
  const closed = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery', delivery_area: 'سوهاج' },
  });
  assert.equal(closed.status, 409);
  assert.equal(closed.json.error.code, 'DELIVERY_CLOSED');

  // مسح المناطق بيرجّع الرسوم المسطحة
  const cleared = await saveZones(base, token, null);
  assert.equal(cleared.status, 200);
  assert.equal((cleared.json.delivery_zones || []).length, 0);
});

test('المحل اللي مالوش مناطق: الرسوم المسطحة القديمة زي ما هي، والمنيو بيعلن الوضع الصحيح', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);

  await api(base, '/api/shop/settings', { token, method: 'PUT', body: { delivery_fee: 12 } });

  const flatOrder = await api(base, `/api/public/shops/${SHOP}/orders`, {
    method: 'POST',
    body: { items: [TEA], service: 'delivery' },
  });
  assert.equal(flatOrder.status, 201);
  assert.equal(flatOrder.json.delivery_fee, 12);
  assert.equal(flatOrder.json.delivery_zone, null);

  const flatInfo = await api(base, `/api/public/shops/${SHOP}/delivery`);
  assert.equal(flatInfo.status, 200);
  assert.equal(flatInfo.json.mode, 'flat');
  assert.equal(flatInfo.json.enabled, true);
  assert.equal(flatInfo.json.flat_fee, 12);
  assert.deepEqual(flatInfo.json.zones, []);

  // بعد تعريف مناطق: الشكل بيتغير، والإحداثيات الداخلية ما بتتسربش للزبون
  const radiusReady = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { proximity: { enabled: true, lat: SHOP_LAT, lng: SHOP_LNG, radius_m: 500 } },
  });
  assert.equal(radiusReady.status, 200);
  const zonesSaved = await saveZones(base, token, [
    { name: 'الجزيرة', kind: 'areas', areas: ['الجزيرة'], fee: 9 },
    { name: 'حولي', kind: 'radius', radius_m: 1500, fee: 7 },
  ]);
  assert.equal(zonesSaved.status, 200);
  const zonesInfo = await api(base, `/api/public/shops/${SHOP}/delivery`);
  assert.equal(zonesInfo.status, 200);
  assert.equal(zonesInfo.json.mode, 'zones');
  assert.equal(zonesInfo.json.zones.length, 2);
  assert.equal(zonesInfo.json.zones[0].fee, 9);
  assert.equal(zonesInfo.json.zones[1].kind, 'radius');
  assert.equal(/"lat"|"lng"|"radius_m"/.test(JSON.stringify(zonesInfo.json)), false);

  // المنيو العام بيعلن نفس الوضع (الزبون بيشوف الرسوم قبل ما يدخل السلة)
  const menu = await api(base, `/api/public/shops/${SHOP}/menu`);
  assert.equal(menu.status, 200);
  assert.equal(menu.json.shop.delivery.mode, 'zones');
  assert.equal(menu.json.shop.delivery.zones.length, 2);
});
