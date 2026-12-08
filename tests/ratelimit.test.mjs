import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api } from './helpers.mjs';

test('تحديد المعدل: أكثر من 10 طلبات/دقيقة من نفس المصدر → 429', async () => {
  const { base } = await startServer();
  const body = { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] };

  let last = null;
  for (let i = 0; i < 42; i++) { // limit: 40 orders/min per IP and cafe
    last = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body });
  }
  assert.equal(last.status, 429);
  assert.equal(last.json.error.code, 'RATE_LIMITED');

  // القيود لا تمنع قراءة الحالة العامة
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.status, 200);
});

test('مقهى: زباين ورا IP واحد كل واحد بجهازه مايتحسبوش شخص واحد', async () => {
  const { base } = await startServer();
  const body = { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] };
  // ٦٠ زبون مختلفين (٦٠ توكن جهاز) على نفس الـ IP — كانوا كلهم بياخدوا 429 بعد الـ ٤٠
  let ok = 0;
  for (let i = 0; i < 60; i++) {
    const r = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body,
      headers: { 'x-client-session': `devcafe${String(i).padStart(4, '0')}` },
    });
    if (r.status === 201) ok += 1;
    assert.notEqual(r.status, 429, `الزبون رقم ${i} اترفض بسبب IP مشترك`);
  }
  assert.equal(ok, 60);
});

test('شبكة أمان: جهاز واحد بيلفّ توكنات لسه محدود بسقف الـ IP', async () => {
  const { base } = await startServer();
  const body = { table: 2, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] };
  let allowed = 0; // أي رد غير 429: عدّاد الـ IP هو اللي بيقرر
  let limited = 0;
  for (let i = 0; i < 300; i++) {
    const r = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body,
      headers: { 'x-client-session': `rot${String(i).padStart(6, '0')}x` },
    });
    if (r.status === 429) limited += 1;
    else allowed += 1;
  }
  assert.equal(limited > 0, true, 'سقف الـ IP لازم يقفل باب لف المفاتيح');
  assert.equal(allowed, 240, 'سقف الـ IP للطلبات ٢٤٠/دقيقة');
});
