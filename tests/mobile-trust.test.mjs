import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('Digital Asset Links (/.well-known/assetlinks.json) يرجع JSON موثّق بصيغة Google Play الرسمية', async () => {
  const sampleSha =
    'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  const { base } = await startServer({
    env: {
      ANDROID_PACKAGE_NAME: 'com.zqrmenu.app',
      ANDROID_SHA256_CERT_FINGERPRINTS: sampleSha,
    },
  });
  const res = await fetch(`${base}/.well-known/assetlinks.json`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /application\/json/i);

  const body = await res.json();
  assert.ok(Array.isArray(body) && body.length >= 1);
  assert.deepEqual(body[0].relation, [
    'delegate_permission/common.handle_all_urls',
    'delegate_permission/common.get_login_creds',
  ]);
  assert.equal(body[0].target.namespace, 'android_app');
  assert.equal(body[0].target.package_name, 'com.zqrmenu.app');
  assert.deepEqual(body[0].target.sha256_cert_fingerprints, [sampleSha]);
});

test('Apple Universal Links (/.well-known/apple-app-site-association) يرجع AASA JSON صالح ويستثني /api', async () => {
  const { base } = await startServer({
    env: {
      APPLE_TEAM_ID: '9X8Y7Z6W5V',
      IOS_BUNDLE_ID: 'com.zqrmenu.app',
    },
  });
  const res = await fetch(`${base}/.well-known/apple-app-site-association`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /application\/json/i);

  const body = await res.json();
  assert.ok(body.applinks && Array.isArray(body.applinks.details));
  const detail = body.applinks.details[0];
  assert.deepEqual(detail.appIDs, ['9X8Y7Z6W5V.com.zqrmenu.app']);
  assert.ok(detail.components.some((c) => c['/'] === '/api/*' && c.exclude === true));
  assert.ok(detail.components.some((c) => c['/'] === '/*/t/*'));
});

test('vercel.json يمرّر /.well-known/* إلى الخادم قبل قاعدة SPA index.html', () => {
  const vercelCfg = JSON.parse(readRepoFile('vercel.json'));
  const wellKnownIdx = vercelCfg.rewrites.findIndex((r) => r.source.includes('.well-known'));
  const spaIdx = vercelCfg.rewrites.findIndex((r) => r.destination === '/index.html');
  assert.ok(wellKnownIdx >= 0, 'يجب وجود قاعدة rewrite صريحة لـ /.well-known/*');
  assert.equal(vercelCfg.rewrites[wellKnownIdx].destination, '/api/index');
  assert.ok(wellKnownIdx < spaIdx, 'قاعدة /.well-known/* يجب أن تسبق قاعدة SPA الشاملة');
});

test('Android Play Protect Hardening: لا أذونات خطرة ولا cleartext وتوقيع إنتاج إلزامي (v2/v3/v4)', () => {
  const manifest = readRepoFile('mobile/android/app/src/main/AndroidManifest.xml');

  // منع cleartext والنسخ الاحتياطي السحابي غير المشفّر
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:autoVerify="true"/);

  // التأكد من الحذف القسري لكل الأذونات التي تسبب حظر Google Play Protect
  const bannedPermissions = [
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.QUERY_ALL_PACKAGES',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.READ_PHONE_STATE',
    'android.permission.RECORD_AUDIO',
    'com.google.android.gms.permission.AD_ID',
  ];
  for (const perm of bannedPermissions) {
    assert.ok(
      manifest.includes(`${perm}`) && manifest.includes('tools:node="remove"'),
      `يجب حذف الإذن عالي الخطورة ${perm} عبر tools:node="remove"`,
    );
  }

  // التحقق من ملف إعداد الشبكة
  const netCfg = readRepoFile('mobile/android/app/src/main/res/xml/network_security_config.xml');
  assert.match(netCfg, /<base-config\s+cleartextTrafficPermitted="false"/);

  // التحقق من حارس التوقيع ومخططات التوقيع الحديثة في Gradle
  const gradle = readRepoFile('mobile/android/app/build.gradle.kts');
  assert.match(gradle, /compileSdk\s*=\s*35/);
  assert.match(gradle, /targetSdk\s*=\s*35/);
  assert.match(gradle, /enableV2Signing\s*=\s*true/);
  assert.match(gradle, /enableV3Signing\s*=\s*true/);
  assert.match(gradle, /enableV4Signing\s*=\s*true/);
  assert.match(gradle, /isMinifyEnabled\s*=\s*true/);
  assert.match(gradle, /GradleException/);
});

test('iOS App Store & Gatekeeper Compliance: PrivacyInfo.xcprivacy + ATS + Impeller 120Hz', () => {
  const privacy = readRepoFile('mobile/ios/Runner/PrivacyInfo.xcprivacy');
  assert.match(privacy, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(privacy, /CA92\.1/);
  assert.match(privacy, /C617\.1/);

  const plist = readRepoFile('mobile/ios/Runner/Info.plist');
  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  assert.match(plist, /<key>FLTEnableImpeller<\/key>\s*<true\/>/);
  assert.match(plist, /<key>CADisableMinimumFrameDurationOnPhone<\/key>\s*<true\/>/);
  assert.match(plist, /NSCameraUsageDescription/);

  const gitignore = readRepoFile('.gitignore');
  for (const pattern of ['*.jks', '*.keystore', 'key.properties', '*.p12', '*.mobileprovision']) {
    assert.ok(gitignore.includes(pattern), `.gitignore يجب أن يستبعد ${pattern}`);
  }
});

test('تطابق محرك الفيزياء UI Moments ونظام التصميم بين الويب (TypeScript) والجوال (Flutter Dart)', () => {
  const webPhysics = readRepoFile('client/src/lib/ui-moments.ts');
  const dartPhysics = readRepoFile('mobile/lib/core/motion/ui_moments_physics.dart');
  const webWidgets = readRepoFile('client/src/components/ui-moments.tsx');
  const dartWidgets = readRepoFile('mobile/lib/widgets/ui_moments/ui_moments_widgets.dart');

  // كلا المحركين يطبقان الحل التحليلي للزنبرك وحفظ الحجم والمقاومة المطاطية
  assert.match(webPhysics, /class MomentSpring/);
  assert.match(dartPhysics, /class MomentSpring/);
  assert.match(webPhysics, /Math\.exp/);
  assert.match(dartPhysics, /math\.exp/);
  assert.match(webPhysics, /rubberBand/);
  assert.match(dartPhysics, /rubberBand/);

  // كلا الواجهتين توفران المكونات التفاعلية الأساسية
  for (const name of ['OdometerStepper', 'StretchSwitch', 'LiquidSegmented', 'PebbleRating']) {
    assert.ok(webWidgets.includes(name), `مكون الويب ${name} موجود`);
    assert.ok(dartWidgets.includes(name), `مكون الجوال ${name} موجود`);
  }
});
