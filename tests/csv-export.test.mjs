// تصدير CSV (ECO-02): التسميات عربي بالكامل — الملغى كان بيطلع بكلمة cancelled إنجليزية جوه شيت عربي.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ordersCsv } = require('../server/lib/csv.js');

const order = (over = {}) => ({
  id: 'order_abcdef12',
  created_at: Date.now(),
  service: 'takeaway',
  customer_phone: '',
  items: [{ qty: 1, name: 'شاي' }],
  total: 42,
  status: 'done',
  ...over,
});

test('الطلب الملغى بيتكتب «ملغى» مش cancelled', () => {
  const csv = ordersCsv([order({ status: 'cancelled' })]);
  const line = csv.split('\r\n')[1];
  assert.ok(line.includes('"ملغى"'), line);
  assert.ok(!/cancelled/i.test(line), line);
});

test('كل حالات الطلب المعروفة ليها تسمية عربية', () => {
  const statuses = ['pending', 'preparing', 'ready', 'done', 'cancelled'];
  const rows = statuses.map((s, i) => order({ id: 'order_0000000' + i, status: s }));
  const labels = ordersCsv(rows)
    .split('\r\n')
    .slice(1)
    .map((line) => line.split(',').pop().replace(/"/g, ''));
  assert.deepEqual(labels, ['بانتظار القبول', 'قيد التحضير', 'جاهز', 'تم', 'ملغى']);
});
