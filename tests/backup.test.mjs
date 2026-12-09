import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { startServer, api, raw, login, NILE_OWNER } from './helpers.mjs';
import tokenVault from '../server/lib/tokenVault.js';
import drive from '../server/services/googleDrive.js';
import backup from '../server/services/backup.js';
import { verifyState } from '../server/routes/backup.js';

const ENV = {
  BACKUP_TOKEN_KEY: 'k'.repeat(48),
  GOOGLE_OAUTH_CLIENT_ID: 'cid.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'csecret',
  PUBLIC_BASE_URL: 'https://z-qr-menu.test',
  CRON_SECRET: 'cron-secret-1234567890',
};

/** عميل Drive وهمي: بيرد على النداءات اللي الخدمة بتعملها بالظبط */
function fakeDrive({ failRefresh = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: (opts && opts.method) || 'GET' });
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      if (failRefresh) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      return new Response(JSON.stringify({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, scope: drive.DRIVE_SCOPE }), { status: 200 });
    }
    if (u.includes('/upload/drive/v3/files')) {
      return new Response(JSON.stringify({ id: 'file_1', name: 'z-qr-menu-backup-nile-cafe.json.gz', size: '1234' }), { status: 200 });
    }
    if (u.includes('/drive/v3/files?') && u.includes('mimeType')) {
      return new Response(JSON.stringify({ files: [{ id: 'folder_1', name: backup.FOLDER_NAME }] }), { status: 200 });
    }
    if (u.includes('/drive/v3/files?')) {
      return new Response(JSON.stringify({ files: [{ id: 'file_1', name: 'z-qr-menu-backup-nile-cafe.json.gz', size: '1234', createdTime: '2026-12-09T10:00:00Z' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected ' + u } }), { status: 500 });
  };
  return { fetchImpl, calls };
}

test('خزنة التوكن: تشفير وفك تشفير، ومفتاح قصير = غير متاح', () => {
  const env = { BACKUP_TOKEN_KEY: 'k'.repeat(40) };
  const blob = tokenVault.encrypt(env, 'rt-secret-value');
  assert.match(blob, /^v1:/);
  assert.equal(tokenVault.decrypt(env, blob), 'rt-secret-value');
  assert.equal(tokenVault.available({ BACKUP_TOKEN_KEY: 'short' }), false);
  assert.throws(() => tokenVault.decrypt({ BACKUP_TOKEN_KEY: 'z'.repeat(40) }, blob));
});

test('رابط الموافقة: صلاحية drive.file فقط وoffline', () => {
  const url = drive.authorizeUrl({ clientId: 'cid', redirect: 'https://x/api/backup/drive/callback', state: 'st' });
  const q = new URL(url).searchParams;
  assert.equal(q.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(q.get('prompt'), 'consent');
  assert.equal(q.get('state'), 'st');
  assert.equal(q.get('redirect_uri'), 'https://x/api/backup/drive/callback');
});

test('invalid_grant من جوجل = لازم إعادة ربط', async () => {
  const { fetchImpl } = fakeDrive({ failRefresh: true });
  await assert.rejects(
    drive.refreshAccessToken({ refreshToken: 'rt', clientId: 'c', clientSecret: 's', fetchImpl }),
    (err) => err.code === 'RECONNECT_REQUIRED'
  );
});

test('بناء النسخة: محل + أصناف + طلبات + صور مضمّنة', async () => {
  const { db } = await startServer();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const url = await db.saveImage('shop_nile', 'p.png', png, 'image/png');
  const items = await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }]);
  await db.update('items', items[0].id, { photo_url: url });

  const snap = await backup.buildBackup(db, 'shop_nile');
  assert.equal(snap.schema, backup.SCHEMA);
  assert.equal(snap.shop.slug, 'nile-cafe');
  assert.ok(snap.items.length >= 1);
  assert.equal(snap.images.length, 1);
  assert.equal(snap.images[0].url, url);
  assert.equal(snap.meta.images, 1);
  assert.ok(snap.orders.length >= 1);
  assert.equal(snap.shop.owner_email, undefined, 'بريد المالك مش بيتصدّر');
});

test('ترميز/فك ترميز النسخة ورفض الملفات الغلط', async () => {
  const { db } = await startServer();
  const snap = await backup.buildBackup(db, 'shop_nile');
  const gz = backup.encodeBackup(snap);
  const back = backup.decodeBackup(gz);
  assert.equal(back.shop.slug, 'nile-cafe');
  assert.throws(() => backup.decodeBackup(Buffer.from('not gzip')), /نسخة صالحة/);
  assert.throws(() => backup.validateBackup({ schema: 'other' }), /إصدار/);
  assert.throws(() => backup.validateBackup({ schema: backup.SCHEMA, shop: {} }), /محل/);
});

test('استرجاع في محل جديد: معرّفات جديدة، صور جديدة، والمحل الأصلي ما اتلمسش', async () => {
  const { db } = await startServer();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const url = await db.saveImage('shop_nile', 'p.png', png, 'image/png');
  const items = await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }]);
  await db.update('items', items[0].id, { photo_url: url });
  const before = {
    items: (await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }])).length,
    orders: (await db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }])).length,
  };
  const snap = await backup.buildBackup(db, 'shop_nile');

  const out = await backup.restoreIntoNewShop(db, snap, {
    name: 'نسخة نايل',
    slug: 'nile-copy',
    ownerEmail: 'copy@nile.app',
    ownerPasswordHash: 'salt:hash',
  });
  assert.equal(out.slug, 'nile-copy');
  const copyItems = await db.query('items', [{ field: 'shop_id', value: out.shop_id }]);
  assert.equal(copyItems.length, snap.items.length);
  assert.ok(copyItems.every((i) => i.id !== items[0].id || i.photo_url !== url));
  assert.notEqual(copyItems[0].photo_url, url, 'الصورة اتحفظت من جديد برابط جديد');
  assert.equal((await db.query('orders', [{ field: 'shop_id', value: out.shop_id }])).length, snap.orders.length);
  assert.equal((await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }])).length, before.items);
  const user = await db.query('users', [{ field: 'email', value: 'copy@nile.app' }]);
  assert.equal(user.length, 1);
  const mems = await db.query('memberships', [{ field: 'shop_id', value: out.shop_id }]);
  assert.equal(mems.length, 1);
  await assert.rejects(
    backup.restoreIntoNewShop(db, snap, { name: 'x', slug: 'nile-copy2', ownerEmail: 'copy@nile.app', ownerPasswordHash: 'a:b' }),
    /مستخدم/
  );
});

test('استرجاع الكتالوج لنفس المحل: لازم اسم المحل بالظبط، والطلبات ما بتتلمسش', async () => {
  const { db } = await startServer();
  const snap = await backup.buildBackup(db, 'shop_nile');
  const ordersBefore = (await db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }])).length;
  await assert.rejects(backup.restoreCatalog(db, 'shop_nile', snap, { confirmName: 'غلط' }), /تأكيد/);
  const shop = await db.get('shops', 'shop_nile');
  const out = await backup.restoreCatalog(db, 'shop_nile', snap, { confirmName: shop.name });
  assert.equal(out.shop_id, 'shop_nile');
  const items = await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }]);
  assert.equal(items.length, snap.items.length);
  assert.equal((await db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }])).length, ordersBefore);
});

test('المسارات: الحالة، الربط، الكرون المقفول', async () => {
  const { base } = await startServer({ env: ENV });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const status = await api(base, '/api/backup/status', { token });
  assert.equal(status.status, 200);
  assert.equal(status.json.available, true);
  assert.equal(status.json.connection, null);

  const connect = await api(base, '/api/backup/drive/connect', { method: 'POST', token, body: {} });
  assert.equal(connect.status, 200);
  const q = new URL(connect.json.url).searchParams;
  assert.equal(q.get('scope'), drive.DRIVE_SCOPE);
  const state = q.get('state');
  const payload = verifyState({ ...ENV, JWT_SECRET: 'test-secret' }, state);
  assert.equal(payload.shop_id, 'shop_nile');

  const bad = await raw(base, '/api/backup/drive/callback?state=forged&code=x');
  assert.equal(bad.status, 302);
  assert.match(String(bad.headers.location || ''), /backup=bad_state/);

  const cron = await api(base, '/api/backup/cron/run');
  assert.equal(cron.status, 503);
});

test('الكرون: مفتوح بالعلم وبالسر الصح فقط', async () => {
  const { base } = await startServer({ env: { ...ENV, BACKUP_ENABLED: '1' } });
  const noAuth = await api(base, '/api/backup/cron/run');
  assert.equal(noAuth.status, 401);
  const ok = await api(base, '/api/backup/cron/run', { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ran, 0);
});

test('نسخ الآن: يرفع الملف ويحدّث حالة الاتصال', async () => {
  const { fetchImpl } = fakeDrive();
  const { db } = await startServer({ env: ENV, fetchImpl });
  await backup.saveConnection(db, 'shop_nile', { refreshToken: 'rt-1', scope: drive.DRIVE_SCOPE, userId: 'user_1', env: ENV });
  const out = await backup.runBackup(db, 'shop_nile', { env: ENV, fetchImpl });
  assert.equal(out.file_id, 'file_1');
  assert.ok(out.bytes > 0);
  const conn = await backup.getConnection(db, 'shop_nile');
  assert.equal(conn.last_status, 'ok');
  assert.ok(conn.last_backup_at > 0);
  assert.equal(conn.folder_id, 'folder_1');
  const files = await backup.listBackups(db, 'shop_nile', { env: ENV, fetchImpl });
  assert.equal(files.length, 1);
});

test('نسخ الآن من غير ربط = خطأ واضح', async () => {
  const { db } = await startServer({ env: ENV });
  await assert.rejects(backup.runBackup(db, 'shop_nile', { env: ENV }), /مش مربوط/);
});
