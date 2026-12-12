import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api } from './helpers.mjs';

// الترابيزات في ديمو كافيه النيل = 8. المنيو والشات بيرفضوا أي رقم خارج النطاق،
// وكانت جلسة الترابيزة وحدها تقبل أي رقم — فتتكوّن جلسة يتيمة على ترابيزة غير موجودة.
test('جلسة الترابيزة ترفض رقمًا خارج table_count مثل المنيو والشات', async () => {
  const { base } = await startServer();
  const tooBig = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 9 } });
  assert.equal(tooBig.status, 400);
  assert.equal(tooBig.json.error.code, 'INVALID_TABLE');

  const zero = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 0 } });
  assert.equal(zero.status, 400);
  assert.equal(zero.json.error.code, 'INVALID_TABLE');

  const nan = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 'abc' } });
  assert.equal(nan.status, 400);
  assert.equal(nan.json.error.code, 'INVALID_TABLE');
});

test('جلسة الترابيزة الصحيحة تُفتح مرة واحدة وتطلب الكود في الثانية', async () => {
  const { base } = await startServer();
  const first = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 3, name: 'طاولة 3' } });
  assert.equal(first.status, 201);
  assert.match(String(first.json.code), /^\d{4,}$/);
  assert.equal(String(first.json.table_number), '3');

  const second = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 3 } });
  assert.equal(second.status, 200);
  assert.equal(second.json.requires_code, true);

  // بلا رقم ترابيزة يبقى مسموحًا (تيك أواي/جهاز بلا ترابيزة)
  const noTable = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: {} });
  assert.equal(noTable.status, 201);
  assert.equal(noTable.json.table_number, null);
});
