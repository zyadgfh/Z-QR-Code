import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, api, login, ADMIN } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepoFile = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('1) طلب تسجيل حساب جديد بالبريد الإلكتروني + إشعار تيليجرام وشريط إشعارات السوبر أدمن + التفعيل والدخول الفوري', async () => {
  const telegramSent = [];
  const { server, base } = await startServer({
    env: {
      MFA_ENFORCED: '0',
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
      ADMIN_TELEGRAM_CHAT_ID: '99887766',
    },
    fetchImpl: async (url, init) => {
      if (String(url).includes('api.telegram.org')) {
        telegramSent.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      throw new Error('unexpected fetch: ' + url);
    },
  });

  try {
    const adminToken = await login(base, ADMIN.email, ADMIN.password);

    const createRes = await api(base, '/api/public/signup-requests', {
      method: 'POST',
      body: {
        shop_name: 'كافيه ركن البن',
        username: 'Owner@RoknBunn.com',
        password: 'MyCafePass2026!',
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.json.identifier_kind, 'email');
    assert.equal(createRes.json.username_normalized, 'owner@roknbunn.com');
    assert.equal(createRes.json.password_hash, undefined, 'يجب عدم كشف تجزئة كلمة المرور في الرد العام');

    // منع تكرار الطلب المعلق لنفس المستخدم
    const dupRes = await api(base, '/api/public/signup-requests', {
      method: 'POST',
      body: {
        shop_name: 'كافيه ركن البن',
        username: 'owner@roknbunn.com',
        password: 'MyCafePass2026!',
      },
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.json.error.code, 'REQUEST_PENDING');

    // وصل إشعار تيليجرام للسوبر أدمن فورًا
    assert.equal(telegramSent.length, 1);
    assert.equal(telegramSent[0].chat_id, '99887766');
    assert.match(telegramSent[0].text, /كافيه ركن البن/);
    assert.match(telegramSent[0].text, /owner@roknbunn\.com/);

    // وصل إشعار غير مقروء في شريط إشعارات السوبر أدمن داخل التطبيق واللوحة
    const notifs = await api(base, '/api/admin/notifications', { token: adminToken });
    assert.equal(notifs.status, 200);
    const signupNotif = notifs.json.items.find((n) => n.type === 'signup_created' && n.signup_request_id === createRes.json.id);
    assert.ok(signupNotif, 'يجب تسجيل إشعار signup_created للسوبر أدمن');
    assert.equal(signupNotif.read_at, null);

    // FUNC-06: طلب بالبريد بلا هاتف لا يُعتمد برقم وهمي — الأدمن يكتب رقم المحل
    const noPhone = await api(base, `/api/admin/signup-requests/${createRes.json.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved', slug: 'rokn-elbunn' },
    });
    assert.equal(noPhone.status, 400);
    assert.equal(noPhone.json.error.code, 'PHONE_REQUIRED');

    // مراجعة وقبول الطلب من السوبر أدمن
    const reviewRes = await api(base, `/api/admin/signup-requests/${createRes.json.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved', slug: 'rokn-elbunn', phone: '01011112222' },
    });
    assert.equal(reviewRes.status, 200);
    assert.equal(reviewRes.json.request.status, 'approved');
    assert.equal(reviewRes.json.shop.slug, 'rokn-elbunn');
    assert.notEqual(reviewRes.json.shop.phone, '+201000000000');

    // تسجيل دخول العميل مباشرة بنفس بريده وكلمة المرور التي اختارها
    const ownerLogin = await api(base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@roknbunn.com', password: 'MyCafePass2026!' },
    });
    assert.equal(ownerLogin.status, 200);
    assert.ok(ownerLogin.json.token);

    // تعليم الإشعارات كمقروءة في شريط الإشعارات
    const markRead = await api(base, '/api/admin/notifications/read-all', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(markRead.status, 200);
    assert.ok(markRead.json.updated >= 1);
  } finally {
    server.close();
  }
});

test('2) طلب تسجيل حساب جديد برقم الهاتف + تسجيل الدخول بالصيغة المحلية والدولية + رفض الطلبات', async () => {
  const { server, base } = await startServer({
    env: { MFA_ENFORCED: '0' },
  });

  try {
    const adminToken = await login(base, ADMIN.email, ADMIN.password);

    const phoneReq = await api(base, '/api/public/signup-requests', {
      method: 'POST',
      body: {
        shop_name: 'كافيه الصفا',
        username: '01098765432',
        password: 'PhoneLogin#2026',
      },
    });
    assert.equal(phoneReq.status, 201);
    assert.equal(phoneReq.json.identifier_kind, 'phone');
    assert.equal(phoneReq.json.username_normalized, '+201098765432');

    // قبول الطلب وتفعيله
    const approveRes = await api(base, `/api/admin/signup-requests/${phoneReq.json.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved', slug: 'el-safa-cafe' },
    });
    assert.equal(approveRes.status, 200);

    // تسجيل الدخول بالرقم المحلي المصري 01098765432
    const localLogin = await api(base, '/api/auth/login', {
      method: 'POST',
      body: { email: '01098765432', password: 'PhoneLogin#2026' },
    });
    assert.equal(localLogin.status, 200);
    assert.ok(localLogin.json.token);

    // تسجيل الدخول بالصيغة الدولية +201098765432
    const intlLogin = await api(base, '/api/auth/login', {
      method: 'POST',
      body: { email: '+201098765432', password: 'PhoneLogin#2026' },
    });
    assert.equal(intlLogin.status, 200);

    const meRes = await api(base, '/api/auth/me', { token: localLogin.json.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.memberships[0].shop.slug, 'el-safa-cafe');

    // اختبار رفض طلب آخر وإيقاف استقبال الطلبات عند تعطيل shop_creation_enabled
    const rejectCandidate = await api(base, '/api/public/signup-requests', {
      method: 'POST',
      body: {
        shop_name: 'كافيه تجريبي مرفوض',
        username: '01122334455',
        password: 'RejectPass123',
      },
    });
    assert.equal(rejectCandidate.status, 201);

    const rejected = await api(base, `/api/admin/signup-requests/${rejectCandidate.json.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'rejected', reason: 'بيانات غير مكتملة' },
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.request.status, 'rejected');

    await api(base, '/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { shop_creation_enabled: false },
    });

    const disabledRes = await api(base, '/api/public/signup-requests', {
      method: 'POST',
      body: {
        shop_name: 'كافيه مغلق',
        username: 'closed@cafe.com',
        password: 'ClosedPass123',
      },
    });
    assert.equal(disabledRes.status, 403);
    assert.equal(disabledRes.json.error.code, 'SHOP_CREATION_DISABLED');
  } finally {
    server.close();
  }
});

test('3) التحقق المعماري من الصفحة الترحيبية ونسختي APK المستقلتين (المشتركين مقابل السوبر أدمن)', async () => {
  // الصفحة الترحيبية تبرز دخول الكافيهات وبجانبه تسجيل حساب جديد
  const landing = readRepoFile('client/src/pages/Landing.tsx');
  assert.match(landing, /دخول الكافيهات/);
  assert.match(landing, /تسجيل حساب جديد/);
  // البند3: التسجيل الفوري بدل طلب المراجعة — الصفحة الترحيبية تنشئ الحساب والمحال مباشرة
  assert.match(landing, /\/api\/auth\/onboarding\/signup/);

  // إعدادات Gradle تفصل بين نسخة المشتركين (com.zqrmenu.app) ونسخة السوبر أدمن (com.zqrmenu.admin)
  const gradle = readRepoFile('mobile/android/app/build.gradle.kts');
  assert.match(gradle, /create\("subscriber"\)/);
  assert.match(gradle, /applicationId\s*=\s*"com\.zqrmenu\.app"/);
  assert.match(gradle, /create\("superadmin"\)/);
  assert.match(gradle, /applicationId\s*=\s*"com\.zqrmenu\.admin"/);

  // نقطة إقلاع السوبر أدمن المستقلة وعزل نسخة المشتركين عن لوحة المنصة
  const mainAdmin = readRepoFile('mobile/lib/main_admin.dart');
  assert.match(mainAdmin, /AppEdition\.superAdmin/);
  const homeHub = readRepoFile('mobile/lib/features/home/home_hub_screen.dart');
  assert.ok(!homeHub.includes('PlatformAdminShellScreen'), 'نسخة المشتركين لا تعرض لوحة السوبر أدمن');

  // خط أنابيب GitHub Actions يبني ويوقّع وينشر كلتا النسختين
  const ci = readRepoFile('.github/workflows/flutter-ci.yml');
  assert.match(ci, /--flavor subscriber -t lib\/main\.dart/);
  assert.match(ci, /--flavor superadmin -t lib\/main_admin\.dart/);
  assert.match(ci, /Z-QR-Menu-Subscribers-v1\.2\.0-release\.apk/);
  assert.match(ci, /Z-QR-SuperAdmin-v1\.2\.0-release\.apk/);

  // assetlinks.json يوثّق كلتا الحزمتين
  const sampleSha =
    'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  const { server, base } = await startServer({
    env: {
      ANDROID_PACKAGE_NAME: 'com.zqrmenu.app',
      ANDROID_SHA256_CERT_FINGERPRINTS: sampleSha,
    },
  });
  try {
    const res = await fetch(`${base}/.well-known/assetlinks.json`);
    const body = await res.json();
    assert.equal(body.length, 2);
    assert.equal(body[0].target.package_name, 'com.zqrmenu.app');
    assert.equal(body[1].target.package_name, 'com.zqrmenu.admin');
  } finally {
    server.close();
  }
});
