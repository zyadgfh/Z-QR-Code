// بقايا الدفعات السابقة: FUNC-12 (حد أصناف الخطة المجانية بلا سباق).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory');
const menu = require('../server/services/menu');
const adminService = require('../server/services/admin');

async function freeShop(base) {
  const a = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/admin/settings', { token: a, method: 'PUT', body: { free_item_limit: 2 } });
  const shop = await api(base, '/api/admin/shops', {
    token: a, method: 'POST',
    body: { name: 'محل سباق', slug: 'race-shop', phone: '01000000001', table_count: 2, menu_language: 'ar', owner_email: 'race@x.io', owner_password: 'race1234' },
  });
  assert.equal(shop.status, 201);
  const t = await login(base, 'race@x.io', 'race1234');
  const cat = await api(base, '/api/shop/categories', { token: t, method: 'POST', body: { name: 'أصناف' } });
  return { t, cat: cat.json.id };
}

test('FUNC-12: إنشاء أصناف متزامن لا يتجاوز حد الخطة المجانية', async () => {
  const { base, db } = await startServer();
  const { t, cat } = await freeShop(base);
  assert.equal((await api(base, '/api/shop/items', { token: t, method: 'POST', body: { category_id: cat, name: 'أول', price: 10 } })).status, 201);
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    api(base, '/api/shop/items', { token: t, method: 'POST', body: { category_id: cat, name: `متزامن ${i}`, price: 10 } })));
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [201, 402, 402, 402, 402, 402], JSON.stringify(codes));
  const shopId = (await db.query('shops', [{ field: 'slug', value: 'race-shop' }]))[0].id;
  assert.equal((await db.query('items', [{ field: 'shop_id', value: shopId }])).length, 2);
});

test('FUNC-12: إظهار أصناف مخفية بالتوازي لا يتجاوز الحد، والصنف المخفي لا يستهلك منه', async () => {
  const { base } = await startServer();
  const { t, cat } = await freeShop(base);
  const hidden = [];
  for (let i = 0; i < 3; i += 1) {
    const r = await api(base, '/api/shop/items', { token: t, method: 'POST', body: { category_id: cat, name: `مخفي ${i}`, price: 10, available: false } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    hidden.push(r.json.id);
  }
  assert.equal((await api(base, '/api/shop/items', { token: t, method: 'POST', body: { category_id: cat, name: 'ظاهر', price: 10 } })).status, 201);
  const results = await Promise.all(hidden.map((id) => api(base, `/api/shop/items/${id}`, { token: t, method: 'PUT', body: { available: true } })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 402, 402]);
});

test('FUNC-12: مع تأخير قراءات حقيقي (كما في Firestore) الطلبات المتداخلة لا تتجاوز الحد', async () => {
  const db = new MemoryDB();
  await adminService.getSettings(db);
  await db.update('platform_settings', 'default', { free_item_limit: 3 });
  await db.set('shops', 's1', { name: 'x', slug: 'x', plan: 'free' });
  await db.set('categories', 'c1', { shop_id: 's1', name: 'c' });
  for (let i = 0; i < 2; i += 1) await db.set('items', `i${i}`, { shop_id: 's1', category_id: 'c1', name: `i${i}`, price: 1 });
  const q = db.query.bind(db);
  db.query = async (...a) => { await new Promise((r) => setTimeout(r, 5)); return q(...a); };
  const out = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => menu.createItem(db, 's1', { category_id: 'c1', name: `n${i}`, price: 1 })));
  const ok = out.filter((r) => r.status === 'fulfilled').length;
  assert.equal(ok, 1, out.map((r) => r.status + (r.reason ? ':' + r.reason.code : '')).join(','));
  assert.ok(out.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'PLAN_LIMIT'));
  assert.equal((await q('items', [{ field: 'shop_id', value: 's1' }])).length, 3);
});

test('الطلب الملغى: لا يظهر نشطًا في المطبخ (ويب + موبايل)، وله تسمية في لوحة الأدمن والتحليلات', async () => {
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('client/src/pages/dash/KitchenDisplay.tsx'), /o\.status === 'done' \|\| o\.status === 'cancelled'/);
  const admin = read('client/src/pages/admin/AdminPanel.tsx');
  assert.match(admin, /cancelled: \{ label: ar \? 'ملغى'/);
  assert.match(admin, /\}\[status\] \?\? \{/);
  assert.match(read('client/src/pages/dash/DashAnalytics.tsx'), /status_counts\.cancelled/);
  const shell = read('mobile/lib/features/merchant/merchant_shell_screen.dart');
  assert.equal((shell.match(/o\.status != 'done' && o\.status != 'cancelled'/g) || []).length, 2);
});

test('رفض طلب تسجيل أثناء اعتماده (approving) يُرفض بـ 409 ولا يكتب فوقه', async () => {
  const signup = require('../server/services/signupRequests');
  const db = new MemoryDB();
  await db.set('signup_requests', 'r1', { status: 'pending', shop_name: 'x', username_normalized: 'x@x.io' });
  // نحاكي اعتمادًا بدأ بعد قراءة الرفض الأولى: الحالة تتحول بين الفحص والكتابة
  const get = db.get.bind(db);
  let first = true;
  db.get = async (c, id) => {
    const doc = await get(c, id);
    if (c === 'signup_requests' && first) { first = false; await db.update('signup_requests', 'r1', { status: 'approving', approving_at: Date.now() }); }
    return doc;
  };
  await assert.rejects(signup.reviewRequest(db, 'r1', { decision: 'rejected', reviewerId: 'a' }), (e) => e.code === 'ALREADY_REVIEWED');
  assert.equal((await get('signup_requests', 'r1')).status, 'approving');
});

test('PERF-02: تحليلات المحل من لقطات يومية + اليوم حيّ، وتحليلات المنصة لا تعيد المسح', async () => {
  const analytics = require('../server/services/analytics');
  const db = new MemoryDB();
  await db.set('shops', 's1', { name: 'x', slug: 'x' });
  // طلبات أيام مقفولة: بتتجمّع مرة واحدة في لقطة اليوم، وبعدها النافذة بتتقرا من اللقطات
  const DAY = 24 * 60 * 60 * 1000;
  for (let i = 0; i < 4; i += 1) {
    // 3..6 أيام назад = جوّه نافذة 7 أيام كاملة، وبره النافذة الحيّة (اليوم وأمس)
    await db.set('orders', `old_${i}`, { shop_id: 's1', status: 'done', total: 10, created_at: Date.now() - (i + 3) * DAY, items: [] });
  }
  let scans = 0;
  const q = db.queryOrdered.bind(db);
  db.queryOrdered = async (...a) => { scans += 1; return q(...a); };
  const a1 = await analytics.shopAnalytics(db, 's1', 7);
  assert.equal(a1.orders_count, 4);
  const coldScans = scans;
  const a2 = await analytics.shopAnalytics(db, 's1', 7);
  assert.equal(scans, coldScans, 'second call served from cache');
  assert.equal(a2.orders_count, a1.orders_count);

  // طلب جديد: النهارده بيتحسب حيّ، فاستعلام واحد بس (مش مسح النافذة كلها) والنتيجة بتتغير فورًا
  await db.set('orders', 'o1', { shop_id: 's1', status: 'done', total: 40, created_at: Date.now(), items: [] });
  const a3 = await analytics.shopAnalytics(db, 's1', 7);
  assert.equal(scans, coldScans + 1, 'order change invalidates through the live day only');
  assert.equal(a3.orders_count, a1.orders_count + 1);

  // ولقطة الأيام القديمة اتكتبت فعلًا: قراءة النافذة بعد كده مش بتقرا وثائق الطلبات القديمة
  const snap = await db.get('analytics_daily', `s1__${require('../server/lib/tz').dayKey(Date.now() - 3 * DAY, 'Africa/Cairo')}`);
  assert.ok(snap && snap.orders >= 1, 'لقطة اليوم القديم متخزنة');
  assert.equal(snap.revenue_minor, 1000, 'اللقطة بتخزن قروش صحيحة (10 جنيه = 1000 قرش)');

  let platformScans = 0;
  const qq = db.query.bind(db);
  db.query = async (c, f) => { if (c === 'orders') platformScans += 1; return qq(c, f); };
  const p1 = await analytics.platformAnalytics(db, 30);
  await analytics.platformAnalytics(db, 30);
  assert.equal(platformScans, 1);
  assert.equal(p1.orders.count, 5, 'كل طلبات المنصة في النافذة (4 قديمة + الجديد)');
});

test('INC-05: مهمة الاحتفاظ تحذف المنتهي/القديم فقط', async () => {
  const { runRetention } = require('../server/services/retention');
  const db = new MemoryDB();
  const now = Date.now();
  const DAY = 86400000;
  await db.set('used_mfa_tokens', 'old', { expires_at: now - 1000 });
  await db.set('used_mfa_tokens', 'live', { expires_at: now + 60000 });
  await db.set('loyalty_sessions', 'old', { expires_at: now - 1 });
  await db.set('loyalty_tg_links', 'live', { expires_at: now + 1000 });
  await db.set('user_sessions', 'dead', { user_id: 'u', created_at: now - 3 * DAY });
  await db.set('user_sessions', 'live', { user_id: 'u', created_at: now - 3600000 });
  await db.set('audit_log', 'ancient', { shop_id: 's', created_at: now - 400 * DAY });
  await db.set('audit_log', 'recent', { shop_id: 's', created_at: now - 30 * DAY });
  await db.set('platform_notifications', 'old', { created_at: now - 100 * DAY });
  await db.set('orders', 'o', { shop_id: 's', created_at: now - 1000 * DAY });
  const r = await runRetention(db, { now });
  assert.equal(r.used_mfa_tokens.deleted, 1);
  assert.equal(r.loyalty_sessions.deleted, 1);
  assert.equal(r.loyalty_tg_links.deleted, 0);
  assert.equal(r.user_sessions.deleted, 1);
  assert.equal(r.audit_log.deleted, 1);
  assert.equal(r.platform_notifications.deleted, 1);
  assert.ok(await db.get('used_mfa_tokens', 'live'));
  assert.ok(await db.get('user_sessions', 'live'));
  assert.ok(await db.get('audit_log', 'recent'));
  assert.ok(await db.get('orders', 'o'), 'orders are never touched');
  const r2 = await runRetention(db, { now, env: { AUDIT_RETENTION_DAYS: '7' } });
  assert.equal(r2.audit_log.deleted, 1);
});

test('INC-05: مسار الـ cron مغلق بدون CRON_SECRET ويتطلب الترويسة الصحيحة', async () => {
  const off = await startServer();
  assert.equal((await api(off.base, '/api/cron/retention')).status, 503);
  const secret = 'cron-secret-0123456789abcdef';
  const on = await startServer({ env: { CRON_SECRET: secret } });
  assert.equal((await api(on.base, '/api/cron/retention')).status, 401);
  const bad = await fetch(`${on.base}/api/cron/retention`, { headers: { authorization: 'Bearer nope' } });
  assert.equal(bad.status, 401);
  const ok = await fetch(`${on.base}/api/cron/retention`, { headers: { authorization: `Bearer ${secret}` } });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.ok('audit_log' in body.results);
  const fs = await import('node:fs');
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  // كل كرون لازم يكون مسارًا محميًا بسر CRON_SECRET — ممنوع كرون جديد من غير بوابة
  const allowed = new Set(['/api/cron/retention', '/api/backup/cron/run']);
  const paths = cfg.crons.map((c) => c.path);
  assert.ok(paths.includes('/api/cron/retention'));
  assert.ok(paths.every((p) => allowed.has(p)), `cron غير معروف: ${paths.join(',')}`);
  assert.equal(cfg.crons.find((c) => c.path === '/api/cron/retention').schedule, '30 2 * * *');
});
