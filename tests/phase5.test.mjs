import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}
const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

// ================= إلغاء المخزون والاعتماد على التوفر اليدوي فقط =================

test('الطور 5: إلغاء تتبع المخزون — حقول المخزون محذوفة تمامًا والتوفر اليدوي sold_out يعمل', async () => {
  const { base } = await startServer();
  const t = await owner(base);

  // محاولة تمرير حقول المخزون القديمة تُتجاهل ولا تُخزن
  const set = await api(base, '/api/shop/items/nit_tea', {
    token: t,
    method: 'PUT',
    body: { stock_qty: 10, low_stock_threshold: 3 },
  });
  assert.equal(set.status, 200);
  assert.equal('stock_qty' in set.json, false);
  assert.equal('low_stock_threshold' in set.json, false);

  // الطلبات المتعددة لا تُقيَّد بعداد مخزون
  const o1 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', items: [{ ...TEA, qty: 10 }] },
  });
  assert.equal(o1.status, 201);

  // التفعيل اليدوي لـ «نفد اليوم» يوقف الطلبات ويعرضه للزبون ثم الإلغاء يعيده
  await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { sold_out: true } });
  const o2 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', items: [TEA] },
  });
  assert.equal(o2.status, 400);
  assert.equal(o2.json.error.code, 'ITEM_SOLD_OUT');

  await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { sold_out: false } });
  const o3 = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', items: [TEA] },
  });
  assert.equal(o3.status, 201);
});

// ================= قالب الإيصال (الطور 5) =================

test('الطور 5: ختامية الإيصال — حفظ متحقق ورفض الطويل', async () => {
  const { base } = await startServer();
  const t = await owner(base);

  const put = await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { receipt_note: 'شكرًا لزيارتكم — تابعونا على إنستغرام' } });
  assert.equal(put.status, 200);
  assert.equal(put.json.receipt_note, 'شكرًا لزيارتكم — تابعونا على إنستغرام');

  // مسح الختامية
  assert.equal((await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { receipt_note: '' } })).json.receipt_note, '');

  // أطول من 300 حرف مرفوضة
  const long = 'x'.repeat(301);
  assert.equal((await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { receipt_note: long } })).status, 400);

  // الضريبة والإيصال معًا لا يتعارضان (حفظ جزئي)
  assert.equal((await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { receipt_note: 'ختامية', tax_percent: 5 } })).status, 200);
  const s = (await api(base, '/api/shop/settings', { token: t })).json;
  assert.equal(s.receipt_note, 'ختامية');
  assert.equal(s.tax_percent, 5);
});
