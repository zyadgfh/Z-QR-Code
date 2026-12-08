// BUG-05: شاشة الأدمن وصفحة التحليلات لازم يتفقوا — مصدر حالة واحد (shops.statusOf) ومعادلة MRR واحدة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN } from './helpers.mjs';

const DAY = 24 * 60 * 60 * 1000;

test('الحالة وMRR متطابقين بين /api/admin/overview و/api/admin/analytics/summary', async () => {
  const { base, db } = await startServer();
  const now = Date.now();
  // محل pro مقفول بالعلم locked لكن مدفوع: النسختين القديمتين كانتا تعطيان حالتين مختلفتين له
  await db.set('shops', 'shop_pro_locked', {
    id: 'shop_pro_locked', name: 'Pro Locked', slug: 'pro-locked', plan: 'pro', locked: true,
    paid_until: now + 30 * DAY, trial_ends_at: now - DAY, archived: false, created_at: now - 5 * DAY,
  });
  await db.set('shops', 'shop_pro_active', {
    id: 'shop_pro_active', name: 'Pro Active', slug: 'pro-active', plan: 'pro', locked: false,
    paid_until: now + 30 * DAY, trial_ends_at: now - DAY, archived: false, created_at: now - 3 * DAY,
  });

  const token = await login(base, ADMIN.email, ADMIN.password);
  const overview = (await api(base, '/api/admin/overview', { token })).json;
  const analytics = (await api(base, '/api/admin/analytics/summary?days=30', { token })).json;

  assert.equal(analytics.shops.active, overview.shops_active, 'active');
  assert.equal(analytics.shops.locked, overview.shops_locked, 'locked');
  assert.equal(analytics.shops.trial, overview.shops_trial, 'trial');
  assert.equal(analytics.estimated_mrr, overview.mrr_estimate, 'MRR');
});
