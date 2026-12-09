// إعدادات النسخ الاحتياطي من غير أي خطوة في الاستضافة: المعرّف والسر من إعدادات
// المنصة (السر مشفّر وعمره ما بيرجع)، ومفتاح الخزنة مشتق من JWT_SECRET.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const CLIENT_ID = '922283416983-g78g5b9jvq17lbmmgvs8iju085oodmte.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-super-secret-value';

test('السر مشفّر ومش بيرجع في أي رد، والمعرّف العادي بيظهر للسوبر أدمن بس', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const bad = await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { google_oauth_client_id: 'not-a-google-id' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_CLIENT_ID');

  const saved = await api(base, '/api/admin/settings', {
    token: admin,
    method: 'PUT',
    body: { google_oauth_client_id: CLIENT_ID, google_oauth_client_secret: CLIENT_SECRET },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.google_oauth_client_id, CLIENT_ID);
  assert.equal(saved.json.google_oauth_client_secret_set, true);
  assert.equal(JSON.stringify(saved.json).includes(CLIENT_SECRET), false);

  const read = await api(base, '/api/admin/settings', { token: admin });
  assert.equal(read.json.google_oauth_client_id, CLIENT_ID);
  assert.equal(read.json.google_oauth_client_secret_set, true);
  assert.equal(JSON.stringify(read.json).includes(CLIENT_SECRET), false);
  assert.equal(read.json.google_oauth_client_secret, undefined);
  assert.equal(read.json.google_oauth_client_secret_enc, undefined);

  // متخزن مشفّر في قاعدة البيانات
  const raw = await db.get('platform_settings', 'default');
  assert.ok(raw.google_oauth_client_secret_enc.startsWith('v1:'), 'السر متخزن مشفّر');
  assert.equal(JSON.stringify(raw).includes(CLIENT_SECRET), false);

  // ولا بيتسرب للواجهة العامة ولا للمالك
  const pub = await api(base, '/api/public/platform');
  assert.equal(JSON.stringify(pub.json).includes(CLIENT_ID), false);
  assert.equal(JSON.stringify(pub.json).includes(CLIENT_SECRET), false);
  const ownerTry = await api(base, '/api/admin/settings', { token: owner });
  assert.equal(ownerTry.status, 403);
});

test('النسخ بيبقى جاهز من الإعدادات بس: مفيش env لـ OAuth، ورابط الرجوع من الطلب', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const before = await api(base, '/api/backup/status', { token: owner });
  assert.equal(before.json.available, false, 'قبل التسجيل مش جاهز');

  await api(base, '/api/admin/settings', {
    token: admin,
    method: 'PUT',
    body: { google_oauth_client_id: CLIENT_ID, google_oauth_client_secret: CLIENT_SECRET },
  });

  const after = await api(base, '/api/backup/status', { token: owner });
  assert.equal(after.json.available, true, 'جاهز بمجرد تسجيل المعرّف والسر');

  const connect = await api(base, '/api/backup/drive/connect', { token: owner, method: 'POST' });
  assert.equal(connect.status, 200);
  const url = new URL(connect.json.url);
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(url.searchParams.get('redirect_uri'), `${base}/api/backup/drive/callback`);
  assert.equal(url.searchParams.get('scope').includes('drive.file'), true);
  assert.equal(connect.json.url.includes(CLIENT_SECRET), false);
});

test('مفتاح الخزنة بيتشتق من JWT_SECRET لما BACKUP_TOKEN_KEY مش موجود', async () => {
  const { tokenVaultKey, encrypt, decrypt } = await import('../server/lib/tokenVault.js').then((m) => ({
    tokenVaultKey: m,
    encrypt: m.encrypt,
    decrypt: m.decrypt,
  }));
  const { vaultEnv } = await import('../server/services/backupConfig.js');
  const env = { JWT_SECRET: 'a-long-test-jwt-secret-value' };
  const derived = vaultEnv(env);
  assert.ok(derived.BACKUP_TOKEN_KEY.length >= 32);
  assert.equal(tokenVaultKey.available(derived), true);
  const blob = encrypt(derived, 'refresh-token-value');
  assert.equal(decrypt(derived, blob), 'refresh-token-value');
  // نفس السر → نفس المفتاح (ثابت عبر النشرات)
  assert.equal(vaultEnv(env).BACKUP_TOKEN_KEY, derived.BACKUP_TOKEN_KEY);
  // سر تاني → مفتاح تاني
  assert.notEqual(vaultEnv({ JWT_SECRET: 'another-secret-value-here' }).BACKUP_TOKEN_KEY, derived.BACKUP_TOKEN_KEY);
});

test('النسخ التلقائي: مقفول افتراضيًا، وبيتفتح من الإعدادات', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const off = await api(base, '/api/backup/cron/run');
  assert.equal(off.status, 503);
  assert.equal(off.json.error.code, 'BACKUP_DISABLED');

  const saved = await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { backup_enabled: true, backup_cron_limit: 3 } });
  assert.equal(saved.json.backup_enabled, true);
  assert.equal(saved.json.backup_cron_limit, 3);

  const on = await api(base, '/api/backup/cron/run');
  assert.notEqual(on.status, 503);
  assert.notEqual(on.json?.error?.code, 'BACKUP_DISABLED');
});
