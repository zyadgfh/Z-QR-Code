import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_STAFF } from './helpers.mjs';

/**
 * البند 3 — تدفق إعداد المقهى الأربعي:
 * تسجيل فوري (بلا مراجعة مؤسس) ← هوية/عملة/ضريبة ← ساعات وطاولات ← استيراد CSV ← نشر.
 * المحل الجديد مسودة (published:false): مخفي عن الجمهور حتى النشر، والمحال القائمة
 * (غياب الحقل) تبقى منشور كما كانت.
 */

const SIGNUP = '/api/auth/onboarding/signup';
const CSV = 'name,price,category\nشاي بالنعناع,12,مشروبات\nكرواسون جبن,30,ساندويتشات\n';

async function signupOwner(base, overrides = {}) {
  return api(base, SIGNUP, {
    method: 'POST',
    body: {
      shop_name: 'كافيه الخطوة',
      username: 'owner@onb.test',
      password: 'OnboardPass2026!',
      phone: '01012345678',
      slug: 'onb-cafe',
      ...overrides,
    },
  });
}

test('تسجيل فوري: ينشئ حسابًا ومحلًا مسودة وجلسة مباشرة بلا مراجعة مؤسس', async () => {
  const { base, db } = await startServer();
  const res = await signupOwner(base);
  assert.equal(res.status, 201);
  assert.equal(res.json.user.role, 'owner');
  assert.equal(res.json.shop.slug, 'onb-cafe');
  assert.equal(res.json.shop.published, false, 'المحل الجديد مسودة حتى النشر');
  assert.ok(res.json.token, 'الرد يعيد جلسة مباشرة (توكن بلا كوكي)');

  const reqs = await db.query('signup_requests', [{ field: 'username_normalized', value: 'owner@onb.test' }]);
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].status, 'approved', 'الطلب سُجّل معتمدًا في نفس اللحظة — أثر للمراجعة');
  assert.equal(reqs[0].created_slug, 'onb-cafe');
  assert.equal(reqs[0].password_hash, null, 'لا يبقى تجزئة بعد الاعتماد');

  const shop = await db.get('shops', 'shop_onb_cafe');
  assert.equal(shop.published, false);
  assert.equal(shop.currency, 'EGP', 'العملة الافتراضية حتى تغيّرها في الخطوة الأولى');
});

test('المسودة مخفية عن الجمهور: المنيو والطلبات 404 — والمحال القائمة تبقى منشورًا', async () => {
  const { base } = await startServer();
  const signed = await signupOwner(base);
  const slug = signed.json.shop.slug;

  assert.equal((await api(base, `/api/public/shops/${slug}/menu`)).status, 404);
  const order = await api(base, `/api/public/shops/${slug}/orders`, {
    method: 'POST',
    body: { table: 1, items: [{ item_id: 'x', qty: 1, option_ids: [] }] },
  });
  assert.equal(order.status, 404, 'طلب زبون على مسودة مرفوض');

  // محل قائم بلا حقل published (البيانات التجريبية) يظل منشورًا — لا انكسار للسلوك القديم
  assert.equal((await api(base, '/api/public/shops/nile-cafe/menu')).status, 200);
});

test('حالة الإعداد: تكشف الخطوات الثلاث والنقص بالاسم، ورفض المدخلات الخاطئة', async () => {
  const { base } = await startServer();
  const signed = await signupOwner(base);
  const token = signed.json.token;

  const st0 = await api(base, '/api/shop/onboarding', { token });
  assert.equal(st0.status, 200);
  assert.equal(st0.json.published, false);
  assert.deepEqual(st0.json.steps, { identity: false, hours: false, menu: false });
  assert.deepEqual([...st0.json.missing].sort(), ['hours', 'menu', 'tax_percent']);
  assert.equal(st0.json.shop.slug, 'onb-cafe');

  // إدخالات خاطئة تُرفض برسائل معروفة
  assert.equal((await api(base, '/api/shop/settings', { token, method: 'PUT', body: { tax_percent: 45 } })).status, 400);
  assert.equal((await api(base, '/api/shop/settings', { token, method: 'PUT', body: { currency: 'XXX' } })).status, 400);
  assert.equal((await api(base, '/api/shop/settings', { token, method: 'PUT', body: { hours: [{ open: '9am', close: '5pm' }] } })).status, 400);
  assert.equal((await api(base, '/api/shop/settings', { token, method: 'PUT', body: { table_count: 0 } })).status, 400);

  // الخطوة 1: هوية ومال
  const s1 = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { name: 'كافيه الخطوة', currency: 'SAR', tax_percent: 14 },
  });
  assert.equal(s1.status, 200);
  assert.equal(s1.json.currency, 'SAR');
  assert.equal(s1.json.tax_percent, 14);

  // الخطوة 2: ساعات (مفتوح دائمًا = null صريح) + طاولات
  const s2 = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { hours: null, table_count: 12 },
  });
  assert.equal(s2.status, 200);
  assert.equal(s2.json.table_count, 12);

  const st1 = await api(base, '/api/shop/onboarding', { token });
  assert.deepEqual(st1.json.steps, { identity: true, hours: true, menu: false });
  assert.deepEqual(st1.json.missing, ['menu']);
});

test('النشر بلا منيو مرفوض 409 بنقص مسمى — وبعد الاستيراد ينجح ويفتح المنيو للجمهور', async () => {
  const { base } = await startServer();
  const signed = await signupOwner(base);
  const token = signed.json.token;
  const slug = signed.json.shop.slug;

  await api(base, '/api/shop/settings', { token, method: 'PUT', body: { tax_percent: 14, hours: null, table_count: 8 } });

  const early = await api(base, '/api/shop/onboarding/publish', { token, method: 'POST', body: {} });
  assert.equal(early.status, 409);
  assert.equal(early.json.error.code, 'ONBOARDING_INCOMPLETE');
  assert.deepEqual(early.json.error.details.missing, ['menu']);

  // الخطوة 3: استيراد CSV — معاينة جافة بلا كتابة ثم اعتماد
  const dry = await api(base, '/api/shop/menu/import', { token, method: 'POST', body: { csv: CSV, dry_run: true } });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.dry_run, true);
  assert.equal(dry.json.created_items, 0, 'المعاينة لا تكتب');
  assert.ok(dry.json.errors.some((e) => String(e.error).includes('تصنيف جديد')), 'المعاينة تنبه للتصنيفات الجديدة');

  const mid = await api(base, '/api/shop/onboarding', { token });
  assert.equal(mid.json.steps.menu, false, 'المعاينة لا تكفي خطوة المنيو');

  const imp = await api(base, '/api/shop/menu/import', { token, method: 'POST', body: { csv: CSV } });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.created_items, 2);
  assert.equal(imp.json.created_categories, 2);
  assert.deepEqual(imp.json.errors, []);

  const ready = await api(base, '/api/shop/onboarding', { token });
  assert.deepEqual(ready.json.steps, { identity: true, hours: true, menu: true });
  assert.deepEqual(ready.json.missing, []);
  assert.equal(ready.json.menu_items, 2);

  // الخطوة 4: النشر — مرة واحدة بنجاح ومرة ثانية بلا انكسار
  const pub = await api(base, '/api/shop/onboarding/publish', { token, method: 'POST', body: {} });
  assert.equal(pub.status, 200);
  assert.equal(pub.json.published, true);
  assert.equal(pub.json.url, '/onb-cafe');
  const pub2 = await api(base, '/api/shop/onboarding/publish', { token, method: 'POST', body: {} });
  assert.equal(pub2.status, 200);
  assert.equal(pub2.json.published, true, 'النشر متكرر بلا أثر');

  // المنيو متاح للجمهور + طلب زبون يمر فعليًا
  const menu = await api(base, `/api/public/shops/${slug}/menu`);
  assert.equal(menu.status, 200);
  assert.equal(menu.json.items.length, 2);
  const itemId = menu.json.items[0].id;
  const order = await api(base, `/api/public/shops/${slug}/orders`, {
    method: 'POST',
    body: { table: 1, items: [{ item_id: itemId, qty: 1, option_ids: [] }] },
  });
  assert.equal(order.status, 201, 'بعد النشر يقبل المنيو طلب زبون');
});

test('بوابة الإعداد للمالك فقط: الموظف يُمنع على الحالة والنشر', async () => {
  const { base } = await startServer();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  assert.equal((await api(base, '/api/shop/onboarding', { token: staff })).status, 403);
  assert.equal((await api(base, '/api/shop/onboarding/publish', { token: staff, method: 'POST', body: {} })).status, 403);
});

test('تحقق التسجيل: slug خاطئ بلا طلب معلق، تكرار الحساب، وكلمة سر قصيرة', async () => {
  const { base, db } = await startServer();

  const badSlug = await signupOwner(base, { slug: 'Not A Slug!' });
  assert.equal(badSlug.status, 400);
  assert.equal(badSlug.json.error.code, 'INVALID_SLUG');
  const reqs = await db.query('signup_requests', [{ field: 'username_normalized', value: 'owner@onb.test' }]);
  assert.equal(reqs.length, 0, 'لا يُنشأ طلب عند رفض الـslug — إعادة المحاولة ممكنة مباشرة');

  const ok = await signupOwner(base);
  assert.equal(ok.status, 201);

  const dup = await signupOwner(base, { slug: 'onb-cafe-2' });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, 'ACCOUNT_EXISTS');

  const shortPass = await signupOwner(base, { username: 'other@onb.test', slug: 'onb-cafe-2', password: 'short' });
  assert.equal(shortPass.status, 400);
  assert.equal(shortPass.json.error.code, 'INVALID_PASSWORD');
});

test('إيقاف إنشاء المحال من المنصة يمنع التسجيل الفوري أيضًا', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const off = await api(base, '/api/admin/settings', {
    token: admin,
    method: 'PUT',
    body: { shop_creation_enabled: false },
  });
  assert.equal(off.status, 200);

  const res = await signupOwner(base, { username: 'blocked@onb.test', slug: 'onb-blocked' });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.code, 'SHOP_CREATION_DISABLED');
});
