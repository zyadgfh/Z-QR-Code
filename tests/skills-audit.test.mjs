import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const shopsService = require('../server/services/shops');

test('isOpenNow: نافذة أمس النهارية (09:00→22:00) لا تفتح يومًا مغلقًا يليها', () => {
  // الاثنين (day=1) نافذة نهارية عادية لا تعبر منتصف الليل؛ الثلاثاء (day=2) مغلق null
  const shop = {
    hours: Array(7)
      .fill(null)
      .map((_, i) => (i === 1 ? { open: '09:00', close: '22:00' } : null)),
  };
  const mk = (day, h, m) => Date.UTC(2024, 0, 7 + day, h, m) - 2 * 60 * 60 * 1000; // Cairo wall clock

  assert.equal(shopsService.isOpenNow(shop, mk(1, 12, 0)), true, 'الاثنين ظهرًا مفتوح');
  assert.equal(shopsService.isOpenNow(shop, mk(2, 11, 0)), false, 'الثلاثاء المغلق يجب ألا يرث نافذة الاثنين النهارية');

  // وكذلك نافذة 24 ساعة ليوم الاثنين فقط لا تفتح الثلاثاء المغلق
  const shop24 = {
    hours: Array(7)
      .fill(null)
      .map((_, i) => (i === 1 ? { open: '00:00', close: '00:00' } : null)),
  };
  assert.equal(shopsService.isOpenNow(shop24, mk(1, 15, 0)), true);
  assert.equal(shopsService.isOpenNow(shop24, mk(2, 15, 0)), false);
});

test('تحديث جزئي للصنف: يحافظ على available=false ويسمح بمسح allergens وcalories وweight_g بـ null', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // 1) إخفاء الصنف وضبط بيانات غذائية ومسببات حساسية
  const setup = await api(base, '/api/shop/items/nit_tea', {
    token,
    method: 'PUT',
    body: {
      name: 'شاي',
      price: 15,
      available: false,
      allergens: ['حليب', 'جلوتين'],
      calories: 120,
      weight_g: 250,
    },
  });
  assert.equal(setup.status, 200);
  assert.equal(setup.json.available, false);
  assert.deepEqual(setup.json.allergens, ['حليب', 'جلوتين']);
  assert.equal(setup.json.calories, 120);
  assert.equal(setup.json.weight_g, 250);

  // 2) تحديث جزئي للمخزون فقط لا يعيد إظهار الصنف المخفي بالخطأ
  const stockOnly = await api(base, '/api/shop/items/nit_tea', {
    token,
    method: 'PUT',
    body: { stock_qty: 8 },
  });
  assert.equal(stockOnly.status, 200);
  assert.equal(stockOnly.json.available, false, 'التحديث الجزئي لا يجب أن يقلب available إلى true');

  // 3) مسح allergens وcalories وweight_g بإرسال null لا يرمي 500 ويثبّت القيم الفارغة
  const cleared = await api(base, '/api/shop/items/nit_tea', {
    token,
    method: 'PUT',
    body: { allergens: null, calories: null, weight_g: null },
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.json.allergens, []);
  assert.equal(cleared.json.calories, null);
  assert.equal(cleared.json.weight_g, null);
});
