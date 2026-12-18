'use strict';

/**
 * مقاييس التشغيل وسطر اليوم (المرحلة 6، البند 4).
 * كل رقم هنا لازم يكون مقروءًا من المتخزَّن، والسطر قصير ومقروء على تيليجرام،
 * والتنبيهات تتكرر بعد تهدئة بس.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const opsMetrics = require('../server/services/opsMetrics');
const opsCounters = require('../server/lib/opsCounters');

async function seedOps(db, now) {
  const shops = await db.query('shops', []);
  const shopId = shops[0].id;
  await db.set('orders', 'ord_ops_cancelled', {
    id: 'ord_ops_cancelled',
    shop_id: shopId,
    number: 9101,
    table_number: 1,
    status: 'cancelled',
    total: 1200,
    created_at: now - 60_000,
  });
  await db.set('orders', 'ord_ops_done', {
    id: 'ord_ops_done',
    shop_id: shopId,
    number: 9102,
    table_number: 1,
    status: 'done',
    total: 3400,
    created_at: now - 30_000,
  });
  await db.set('subscription_events', 'sub_ops_active', {
    id: 'sub_ops_active',
    shop_id: shopId,
    kind: 'transition',
    from: 'trial',
    to: 'active',
    created_at: now - 120_000,
  });
  await db.set('backup_connections', shopId, {
    id: shopId,
    shop_id: shopId,
    refresh_token_enc: 'x',
    last_status: 'error',
    last_backup_at: now - 3 * 24 * 60 * 60 * 1000,
  });
  return shopId;
}

test('ops: المقاييس مقروءة من المتخزَّن، والسطر قصير', async () => {
  const { db } = await startServer();
  const now = Date.now();
  await seedOps(db, now);
  opsCounters.reset();
  const m = await opsMetrics.collect(db, { now, opsCounters });

  assert.ok(m.orders.created >= 2, 'طلبات النافذة محسوبة');
  assert.ok(m.orders.cancelled >= 1);
  assert.ok(m.orders.failure_rate > 0);
  assert.equal(m.subscriptions.transitions.active, 1, 'انتقال الاشتراك ظاهر');
  assert.equal(m.backups.failing_count, 1, 'نسخة فاشلة محسوبة');
  assert.equal(m.backups.stale_count, 1, 'نسخة متأخرة محسوبة');

  const alerts = opsMetrics.alertsOf(m).map((a) => a.key);
  assert.ok(alerts.includes('backup_failing'));
  assert.ok(alerts.includes('backup_stale'));

  const line = opsMetrics.dailyLine(m, now);
  assert.ok(line.split('\n').length <= 4, 'السطر أربعة أسطر على الأكثر');
  assert.ok(line.length < 400, 'السطر يقرأ على تيليجرام بلا تمرير');
  assert.ok(line.includes('طلب'));
});

test('ops: التشغيل اليومي يكتب وثيقة اليوم ويبعت مرة واحدة لكل تنبيه', async () => {
  const { base, db } = await startServer();
  const now = Date.now();
  await seedOps(db, now);
  const token = await login(base, ADMIN.email, ADMIN.password);

  const first = await api(base, '/api/admin/ops/run', { method: 'POST', token, body: {} });
  assert.equal(first.status, 200);
  assert.ok(first.json.line.includes('سطر'), 'السطر رجع في الرد');
  assert.ok(first.json.alerts.length >= 2, 'التنبيهات اتحسبت');
  assert.ok(first.json.sent >= 2, 'السطر + تنبيه واحد على الأقل اتبعتوا');

  const second = await api(base, '/api/admin/ops/run', { method: 'POST', token, body: {} });
  assert.equal(second.status, 200);
  assert.equal(second.json.alerts.length, first.json.alerts.length, 'التنبيهات لسه محسوبة');
  assert.equal(second.json.sent, 1, 'التهدئة منعت تكرار التنبيه — السطر اليومي فقط');

  const daily = await api(base, '/api/admin/ops/daily', { token });
  assert.equal(daily.status, 200);
  assert.ok(daily.json.items.length >= 1, 'وثيقة اليوم محفوظة');
  assert.ok(daily.json.items[0].line.includes('سطر'));

  const live = await api(base, '/api/admin/ops/live', { token });
  assert.equal(live.status, 200);
  assert.ok(live.json.metrics.orders.created >= 2);
});

test('ops: المقاييس لأدمن المنصة فقط', async () => {
  const { base } = await startServer();
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  for (const path of ['/api/admin/ops/live', '/api/admin/ops/daily']) {
    const res = await api(base, path, { token });
    assert.equal(res.status, 403, `${path} مقفول على المالك`);
  }
  const run = await api(base, '/api/admin/ops/run', { method: 'POST', token, body: {} });
  assert.equal(run.status, 403);
});

test('ops: كرون الاحتفاظ اليومي بيشغّل المقاييس على نفس الكرون', async () => {
  const secret = randomBytes(16).toString('hex');
  const { base, db } = await startServer({ env: { CRON_SECRET: secret } });
  await seedOps(db, Date.now());
  const res = await api(base, '/api/cron/retention', { headers: { authorization: `Bearer ${secret}` } });
  assert.equal(res.status, 200);
  assert.ok(res.json.ops && res.json.ops.line, 'السطر اليومي رجع مع الكرون');
  assert.ok(Array.isArray(res.json.ops.alerts));
});
