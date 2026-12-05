// اختبارات انحدار لإصلاحات الدفعة الأولى من تقرير audit/ — كل اختبار يذكر معرّف البند.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAFF_MEM = 'mem_shop_nile_user_staff_nile';

// ---------------- SEC-01: صلاحية orders على مسارات الطلبات ----------------
test('SEC-01: موظف بلا صلاحية orders لا يرى ولا يقبل ولا يغيّر الطلبات ولا يفتح البث', async () => {
  const { base, db } = await startServer();
  await db.update('memberships', STAFF_MEM, { perms: { orders: false, menu: true, settings: false, prices: false, finance_read: true } });
  const t = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  for (const [method, p, body] of [
    ['GET', '/api/shop/orders'],
    ['POST', '/api/shop/orders/ord_x/accept', {}],
    ['POST', '/api/shop/orders/ord_x/stage', { stage: 'preparing' }],
    ['POST', '/api/shop/orders/ord_x/call-pickup', {}],
    ['GET', '/api/shop/orders/stream'],
  ]) {
    const r = await api(base, p, { token: t, method, body });
    assert.equal(r.status, 403, `${method} ${p}`);
    assert.equal(r.json.error.code, 'PERM_REQUIRED', `${method} ${p}`);
  }
});

test('SEC-01: finance_manage وحدها تسمح بقراءة الطلبات فقط، وorders=true تمر لمنطق الطلب', async () => {
  const { base, db } = await startServer();
  await db.update('memberships', STAFF_MEM, { perms: { orders: false, finance_manage: true } });
  let t = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  assert.equal((await api(base, '/api/shop/orders', { token: t })).status, 200);
  assert.equal((await api(base, '/api/shop/orders/ord_x/accept', { token: t, method: 'POST', body: {} })).status, 403);

  await db.update('memberships', STAFF_MEM, { perms: { orders: true } });
  t = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  assert.equal((await api(base, '/api/shop/orders', { token: t })).status, 200);
  // تجاوز فحص الصلاحية → يصل لمنطق الطلب (غير موجود)، لا 403
  const acc = await api(base, '/api/shop/orders/ord_missing/accept', { token: t, method: 'POST', body: {} });
  assert.notEqual(acc.status, 403);
});

test('SEC-01: /me يعيد perms الافتراضية نفسها التي يطبقها الخادم عند غيابها', async () => {
  const { base, db } = await startServer();
  await db.update('memberships', STAFF_MEM, { perms: null });
  const t = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const me = await api(base, '/api/auth/me', { token: t });
  const mem = me.json.memberships.find((m) => m.shop_id === 'shop_nile');
  assert.equal(mem.perms.orders, true);
  assert.equal(mem.perms.settings, false);
  assert.equal((await api(base, '/api/shop/orders', { token: t })).status, 200);
});

// ---------------- BUG-01: موظف بلا بريد ----------------
test('BUG-01: إضافة موظف بلا بريد أو ببريد غير نصي → 400 INVALID_EMAIL لا 500', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  for (const body of [{ password: 'staffpass1' }, { email: null, password: 'staffpass1' }, { email: 12345, password: 'staffpass1' }]) {
    const r = await api(base, '/api/shop/staff', { token: t, method: 'POST', body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error.code, 'INVALID_EMAIL');
  }
});

// ---------------- BUG-02: التغيير الإجباري لكلمة المرور ----------------
test('BUG-02: موظف جديد مُجبر على التغيير، والتغيير يرفع العلم من الحساب والعضوية', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const add = await api(base, '/api/shop/staff', { token: owner, method: 'POST', body: { email: 'newbie@nile.app', password: 'firstpass1', role: 'cashier' } });
  assert.equal(add.status, 201);

  const t1 = await login(base, 'newbie@nile.app', 'firstpass1');
  const me1 = await api(base, '/api/auth/me', { token: t1 });
  assert.equal(me1.json.memberships[0].must_change_password, true);

  const ch = await api(base, '/api/auth/password', { token: t1, method: 'PUT', body: { current_password: 'firstpass1', new_password: 'secondpass2' } });
  assert.equal(ch.status, 200);
  const me2 = await api(base, '/api/auth/me', { token: ch.json.token });
  assert.equal(me2.json.memberships[0].must_change_password, false);
  assert.equal(me2.json.user.must_change_password, false);
  // يبقى مرفوعًا بعد دخول جديد
  const t3 = await login(base, 'newbie@nile.app', 'secondpass2');
  const me3 = await api(base, '/api/auth/me', { token: t3 });
  assert.equal(me3.json.memberships[0].must_change_password, false);
});

// ---------------- BUG-03: slugs محجوزة ----------------
test('BUG-03: الـ slugs المحجوزة مرفوضة والعادية مقبولة', () => {
  const { isSlug, RESERVED_SLUGS } = require('../server/lib/validate.js');
  for (const s of ['admin', 'api', 'dash', 'privacy', 'terms', 'assets', 'login', 'www']) {
    assert.ok(RESERVED_SLUGS.has(s));
    assert.equal(isSlug(s), false, s);
  }
  for (const s of ['nile-cafe', 'admin-cafe', 'my-api-burger']) assert.equal(isSlug(s), true, s);
});

// ---------------- SEC-03: الاستيلاء المسبق على الدومين ----------------
test('SEC-03: المطالبة المعلقة لا تحجز الدومين، والتحقق يحسمه للمالك ويُسقط المطالبات الأخرى', async () => {
  const { db } = await startServer();
  const dom = require('../server/services/domains.js');
  const squat = await dom.setDomain(db, 'shop_burger', 'menu.nile.eg');
  assert.equal(squat.domain_status, 'pending');
  const real = await dom.setDomain(db, 'shop_nile', 'menu.nile.eg');
  assert.equal(real.domain_status, 'pending');
  // المحتل لا يملك سجل TXT للمالك الحقيقي
  await assert.rejects(() => dom.verifyDomain(db, 'shop_burger', { lookupTxt: async () => [[`z-qr-code=${real.domain_token}`]] }), (e) => e.status === 400);
  const ok = await dom.verifyDomain(db, 'shop_nile', { lookupTxt: async () => [[`z-qr-code=${real.domain_token}`]] });
  assert.equal(ok.domain_status, 'verified');
  assert.equal((await db.get('shops', 'shop_burger')).custom_domain, null);
  await assert.rejects(() => dom.setDomain(db, 'shop_burger', 'menu.nile.eg'), (e) => e.status === 409 && e.code === 'DOMAIN_TAKEN');
  const hit = await dom.findByHost(db, 'menu.nile.eg');
  assert.equal(hit && hit.id, 'shop_nile');
});

// ---------------- SEC-08: إعادة تعيين كلمة المالك ----------------
test('SEC-08: إعادة تعيين كلمة المالك تُسجَّل بلا الكلمة، وتُجبر التغيير، والمولّد بصيغة 3×4', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const r = await api(base, '/api/admin/shops/shop_nile/reset-owner-password', { token: admin, method: 'POST', body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.generated, true);
  assert.match(r.json.password, /^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);

  const logs = (await db.query('audit_log', [])).filter((e) => e.action === 'admin.reset_owner_password');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].shop_id, 'shop_nile');
  assert.equal(logs[0].role, 'platform_admin');
  assert.ok(!logs[0].detail.includes(r.json.password), 'كلمة المرور لا تُكتب في سجل التدقيق');

  const t = await login(base, NILE_OWNER.email, r.json.password);
  const me = await api(base, '/api/auth/me', { token: t });
  assert.equal(me.json.user.must_change_password, true);

  const src = fs.readFileSync(path.join(ROOT, 'server/services/admin.js'), 'utf8');
  assert.ok(!/Math\.random/.test(src.slice(src.indexOf('function genPassword'))), 'genPassword بلا Math.random');
});

test('SEC-08: تغيير خطة المحل وإعدادات المنصة يُسجَّلان في التدقيق', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/admin/shops/shop_nile/plan', { token: admin, method: 'POST', body: { plan: 'pro' } });
  await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { monthly_price: 300 } });
  const actions = (await db.query('audit_log', [])).map((e) => e.action);
  assert.ok(actions.includes('shop.plan'));
  assert.ok(actions.includes('platform.settings'));
});

// ---------------- PERF-01: scrypt غير متزامن ----------------
test('PERF-01: النسخ غير المتزامنة متوافقة مع الهاشات القديمة ولا تحجب الـ event loop', async () => {
  const a = require('../server/lib/auth.js');
  const legacy = a.hashPassword('owner123');
  assert.equal(await a.verifyPasswordAsync('owner123', legacy), true);
  assert.equal(await a.verifyPasswordAsync('wrong', legacy), false);
  assert.equal(await a.verifyPasswordAsync('x', 'garbage'), false);
  const fresh = await a.hashPasswordAsync('newpass12');
  assert.equal(a.verifyPassword('newpass12', fresh), true);

  // 8 تحققات متوازية: المؤقت يستمر بالعمل أثناءها (المتزامن كان يجمّده كليًا)
  let ticks = 0;
  const iv = setInterval(() => ticks++, 1);
  await Promise.all(Array.from({ length: 8 }, () => a.verifyPasswordAsync('owner123', legacy)));
  clearInterval(iv);
  assert.ok(ticks > 0, `ticks=${ticks}`);

  const src = fs.readFileSync(path.join(ROOT, 'server/routes/auth.js'), 'utf8');
  assert.ok(!/[^c]verifyPassword\(/.test(src), 'مسارات الدخول تستخدم verifyPasswordAsync');
});

// ---------------- PERF-07: كاش المنيو العام ----------------
test('PERF-07: المنيو العام بكاش حافة قصير وETag يعيد 304', async () => {
  const { base } = await startServer();
  const r = await raw(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(r.status, 200);
  assert.match(r.headers['cache-control'], /public/);
  assert.match(r.headers['cache-control'], /s-maxage=10/);
  assert.ok(r.headers.etag);
  const again = await raw(base, '/api/public/shops/nile-cafe/menu', { headers: { 'if-none-match': r.headers.etag } });
  assert.equal(again.status, 304);
  // المحل غير الموجود لا يُخزَّن
  const miss = await raw(base, '/api/public/shops/no-such-shop/menu');
  assert.equal(miss.status, 404);
  assert.ok(!/s-maxage/.test(miss.headers['cache-control'] || ''));
});

// ---------------- CODE-01 / CODE-02 ----------------
test('CODE-01: google-auth-library مُعلن صراحةً في server/package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf8'));
  assert.ok(pkg.dependencies['google-auth-library']);
});

test('CODE-02: preflight يسمح بـ PATCH وx-client-session للأصل المسموح فقط', async () => {
  const { base } = await startServer({ env: { CORS_ORIGIN: 'https://app.example.com' } });
  const ok = await raw(base, '/api/auth/me', { method: 'OPTIONS', headers: { origin: 'https://app.example.com', 'access-control-request-method': 'PATCH' } });
  assert.equal(ok.status, 204);
  assert.match(ok.headers['access-control-allow-methods'], /PATCH/);
  assert.match(ok.headers['access-control-allow-headers'], /x-client-session/);
  const bad = await raw(base, '/api/auth/me', { method: 'OPTIONS', headers: { origin: 'https://evil.example.com' } });
  assert.equal(bad.headers['access-control-allow-origin'], undefined);
});

// ---------------- FLOW-01 / FLOW-06 ----------------
test('FLOW-01/FLOW-06: CI يفحص حجم الحزمة والثغرات العالية، وVercel يثبّت بـ npm ci', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /npm run check:bundle/);
  assert.match(ci, /npm audit --audit-level=high/);
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(vercel.installCommand, 'npm ci');
});
