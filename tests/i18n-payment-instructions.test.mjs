import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { getSettings } from '../server/services/admin.js';

const ARABIC = /[\u0600-\u06FF]/;

/** تعليمات الدفع في بطاقة الاشتراك افتراضي من النظام، فلازم يكون لها نص إنجليزي جاهز */
test('إعدادات المنصة: تعليمات الدفع لها نسخة إنجليزية افتراضية وfallback', async () => {
  const { db } = await startServer();
  const fresh = await getSettings(db);
  assert.equal(typeof fresh.payment_instructions_en, 'string');
  assert.ok(fresh.payment_instructions_en.trim().length > 20);
  assert.ok(!ARABIC.test(fresh.payment_instructions_en), 'النسخة الإنجليزية ما فيهاش حروف عربية');
  assert.ok(ARABIC.test(fresh.payment_instructions), 'النسخة العربية أصلية زي ما هي');

  // محل/إعدادات محفوظة قبل إضافة النسخة الإنجليزية → ترجع للافتراضي
  await db.set('platform_settings', 'default', {
    monthly_price: 399,
    payment_instructions: 'حوّل على الرقم 01001234567',
    updated_at: Date.now(),
  });
  const legacy = await getSettings(db);
  assert.equal(legacy.payment_instructions, 'حوّل على الرقم 01001234567');
  assert.equal(legacy.payment_instructions_en, fresh.payment_instructions_en);

  // لو الإدارة كتبت نسخة إنجليزية بنفسها، بتتغلب على الافتراضي
  await db.set('platform_settings', 'default', {
    monthly_price: 399,
    payment_instructions: 'حوّل على الرقم 01001234567',
    payment_instructions_en: 'Pay to 01001234567',
    updated_at: Date.now(),
  });
  const custom = await getSettings(db);
  assert.equal(custom.payment_instructions_en, 'Pay to 01001234567');
});
