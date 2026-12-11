import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import backup from '../server/services/backup.js';

/**
 * BACKUP_TOKEN_KEY مش موجود في البيئة عمدًا: لازم يتشتق من JWT_SECRET داخل
 * backupConfig.resolve. المسارين اللي بيشغّلوا النسخة (الكروْن واليدوي) كانوا
 * بيمرروا env الخام بدل req.backupEnv، فكل تشغيل كان بيفشل بـBACKUP_NOT_CONFIGURED.
 */
const ENV = {
  JWT_SECRET: 'j'.repeat(48),
  GOOGLE_OAUTH_CLIENT_ID: 'cid.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'csecret',
  PUBLIC_BASE_URL: 'https://z-qr-menu.test',
  CRON_SECRET: 'cron-secret-1234567890',
  BACKUP_ENABLED: '1',
};

test('مساري تشغيل النسخ بيمرروا البيئة المحلولة مع مفتاح الخزنة المشتق', async () => {
  const { base, db } = await startServer({ env: ENV });
  await db.set(backup.CONNECTIONS, 'shop_nile', { shop_id: 'shop_nile', auto: true, refresh_token: 'rt-1' });

  const captured = [];
  const original = backup.runBackup;
  backup.runBackup = async (d, shopId, opts) => {
    captured.push({ shopId, opts });
    return { bytes: 42 };
  };
  try {
    const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    const manual = await api(base, '/api/backup/drive/run', { method: 'POST', token });
    assert.equal(manual.status, 200, JSON.stringify(manual.json));

    const cron = await api(base, '/api/backup/cron/run', { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } });
    assert.equal(cron.status, 200, JSON.stringify(cron.json));
  } finally {
    backup.runBackup = original;
  }

  const byTrigger = Object.fromEntries(captured.map((c) => [c.opts.trigger, c]));
  assert.ok(byTrigger.manual, 'المسار اليدوي وصّل للنسخة');
  assert.ok(byTrigger.cron, 'مسار الكروْن وصّل للنسخة');

  for (const [trigger, run] of Object.entries(byTrigger)) {
    const key = String((run.opts.env && run.opts.env.BACKUP_TOKEN_KEY) || '');
    assert.ok(key.length >= 32, `${trigger}: BACKUP_TOKEN_KEY مش مشتق (${key.length})`);
    assert.notEqual(key, ENV.JWT_SECRET, `${trigger}: مرّر المفتاح الخام بدل المشتق`);
  }
  assert.equal(byTrigger.manual.shopId, 'shop_nile');
  assert.equal(byTrigger.cron.shopId, 'shop_nile');
});
