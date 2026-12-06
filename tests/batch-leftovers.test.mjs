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
