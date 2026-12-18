'use strict';

/**
 * تدريب الاستعادة داخل CI السريع (المرحلة 6، البند 3).
 * نفس السكربت اللي بيشتغل في سير العمل الأسبوعي، فلو الكود كسر الاسترجاع
 * يفشل هنا في كل دفع قبل ما يوصل للجدولة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runDrill } = require('../scripts/restore-drill.cjs');

test('تدريب الاستعادة: نسخة كاملة ترجع في قاعدة فاضية بكل بياناتها', async () => {
  const out = await runDrill();
  assert.equal(out.failures.join(' | '), '', 'مفيش فروق بين الأصل والمسترجَع');
  assert.equal(out.ok, true);
  assert.ok(out.counts.items > 0, 'النسخة فيها أصناف');
  assert.ok(out.counts.orders > 0, 'النسخة فيها طلبات (المال جزء من التدريب)');
  assert.ok(out.checks.length >= 5);
});

test('تدريب الاستعادة: النسخ التالفة تُرفض بأكوادها', async () => {
  // runDrill نفسه يغطي الحالات الأربع؛ هنا نتأكد أنها مسجلة في الفحوص الناجحة
  const out = await runDrill();
  assert.ok(out.checks.some((c) => c.includes('نسخ تالفة')), 'حالات الرفض اتنفذت');
  assert.equal(out.ok, true);
});
