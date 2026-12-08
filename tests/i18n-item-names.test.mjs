import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { shopAnalytics } from '../server/services/analytics.js';

const ARABIC = /[\u0600-\u06FF]/;

/** أعلى الأصناف لازم يرجّع الاسم الإنجليزي مع العربي عشان الواجهة تختار حسب اللغة */
test('تحليلات المحل: أعلى الأصناف بترجّع name_en مع name', async () => {
  const { db } = await startServer();
  const shopId = 'shop_i18n_items';
  await db.set('shops', shopId, { id: shopId, slug: 'i18n-items', name: 'محل الأسماء', archived: false, created_at: Date.now() });
  const id = 'ord_i18n_1';
  await db.set('orders', id, {
    id,
    shop_id: shopId,
    status: 'done',
    total: 120,
    tip: 0,
    discount_amount: 0,
    tax_total: 0,
    loyalty_discount: 0,
    points_earned: 0,
    created_at: Date.now() - 60 * 1000,
    items: [
      { name: 'قهوة تركي', name_en: 'Turkish Coffee', qty: 2, line_total: 60 },
      { name: 'كرواسون جبنة', qty: 1, line_total: 60 },
    ],
  });

  const out = await shopAnalytics(db, shopId, 7);
  const turkish = out.top_items.find((it) => it.name === 'قهوة تركي');
  assert.ok(turkish, 'الصنف العربي موجود');
  assert.equal(turkish.name_en, 'Turkish Coffee');
  const plain = out.top_items.find((it) => it.name === 'كرواسون جبنة');
  assert.ok(plain);
  assert.equal(plain.name_en, null, 'صنف بدون ترجمة يرجّع null بدل ما يختفي');
});
