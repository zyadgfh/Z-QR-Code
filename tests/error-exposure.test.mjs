import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { MemoryDB } = require('../server/db/memory');
const { MissingIndexError } = require('../server/db/firestore');

/**
 * SEC-18: كشف الأخطاء في الإنتاج.
 *
 * القاعدة: العميل بياخد رمزًا قصيرًا + معرّف طلب. تتبّع المكدس، مسارات ملفات
 * السيرفر، ونصوص المزوّدين (Firestore / جوجل درايف / مزوّدو الصور / تيليجرام)
 * تبقى في سجل الخادم فقط — ولا يوجد علم تشخيص يشغّلها في الإنتاج.
 */

const GENERIC_500 = 'حدث خطأ غير متوقع، حاول مرة أخرى';

/** بيمسك سطور console.error أثناء تنفيذ دالة ويرجّع النص المتسجل */
async function captureConsoleError(fn) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map((a) => String(a)).join(' '));
  try {
    const out = await fn();
    return { out, logged: lines.join('\n') };
  } finally {
    console.error = original;
  }
}

/** محوّل بينج بتاعه بيرمي خطأ داخلي بنص مزوّد ومسار ملف — لاختبار الرد العام */
class BrokenPingDB extends MemoryDB {
  constructor() {
    super();
    this.kind = 'memory';
    this.seedError = null;
  }
  async ping() {
    const err = new Error(
      'Firestore: 14 UNAVAILABLE: connect ECONNREFUSED 10.0.0.5:8200 ' +
        'at /home/deploy/z-qr-code/server/db/firestore.js:212:19 (node_modules/@google-cloud/firestore/build/src/index.js)'
    );
    err.stack = `Error: ${err.message}\n    at FirestoreDB.ping (/home/deploy/z-qr-code/server/db/firestore.js:212:19)`;
    throw err;
  }
}

const PROD_ENV = {
  NODE_ENV: 'production',
  DB_ADAPTER: 'firestore',
  JWT_SECRET: 'production-secret-value-for-tests-0123456789',
};

test('SEC-18: خطأ غير متوقع في الإنتاج = رسالة عامة + معرّف طلب، بلا تتبّع ولا مسار ملف', async () => {
  const db = new BrokenPingDB();
  const { logged, out } = await captureConsoleError(async () => {
    const { base } = await startServer({ db, seed: false, env: PROD_ENV });
    const res = await raw(base, '/api/health');
    return { status: res.status, headers: res.headers, json: JSON.parse(res.buffer.toString('utf8')) };
  });
  const res = out;
  assert.equal(res.status, 500);
  assert.equal(res.json.error.code, 'SERVER_ERROR');
  assert.equal(res.json.error.message, GENERIC_500);
  assert.ok(res.json.error.request_id, 'الرد لازم يوصّل معرّف الطلب');
  assert.equal(res.headers['x-request-id'], res.json.error.request_id);

  const body = JSON.stringify(res.json);
  for (const leak of ['stack', 'at FirestoreDB', '/home/deploy', 'node_modules', 'ECONNREFUSED', '10.0.0.5', '.js:']) {
    assert.ok(!body.includes(leak), `الرد سرّب "${leak}": ${body}`);
  }
  // التفاصيل موجودة في السجل على السيرفر
  assert.ok(logged.includes('ECONNREFUSED'), 'التفاصيل لازم تتسجل على السيرفر');
  assert.equal(res.json.error.stack, undefined);
});

test('SEC-18: لا يوجد علم تشخيص يشغّل عرض التفاصيل — حتى لو اتحط في البيئة', async () => {
  const debugEnv = {
    ...PROD_ENV,
    DEBUG: '1',
    DEBUG_ERRORS: '1',
    DEBUG_MODE: '1',
    EXPOSE_ERRORS: '1',
    SHOW_STACK: '1',
    SHOW_ERRORS: '1',
    VERBOSE: '1',
  };
  const db = new BrokenPingDB();
  const { out } = await captureConsoleError(async () => {
    const { base } = await startServer({ db, seed: false, env: debugEnv });
    return api(base, '/api/health');
  });
  assert.equal(out.status, 500);
  assert.equal(out.json.error.code, 'SERVER_ERROR');
  assert.equal(out.json.error.message, GENERIC_500);
  assert.ok(!JSON.stringify(out.json).includes('/home/deploy'));
});

test('SEC-18: مسح ثابت — مفيش كود بيقرا علم تشخيص لعرض الأخطاء', () => {
  const flagged = /(?:process\.env|env)\.(?:DEBUG|DEBUG_[A-Z0-9_]*|VERBOSE|EXPOSE_[A-Z0-9_]*|SHOW_STACK|SHOW_ERRORS|SHOW_DETAILS)\b/;
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name === 'node_modules') continue;
        walk(full);
        continue;
      }
      if (!/\.(?:js|mjs)$/.test(name)) continue;
      const text = readFileSync(full, 'utf8');
      const line = text.split('\n').findIndex((l) => flagged.test(l));
      if (line >= 0) hits.push(`${full.slice(ROOT.length)}:${line + 1}`);
    }
  };
  walk(join(ROOT, 'server'));
  walk(join(ROOT, 'api'));
  assert.deepEqual(hits, [], `أعلام تشخيص مقروءة من البيئة: ${hits.join(', ')}`);
});

test('SEC-18: فهرس Firestore ناقص — شكل الفهرس في الرد، ورابط المزوّد الخام لا يخرج في الإنتاج', async () => {
  class IndexBrokenDB extends MemoryDB {
    async queryOrdered(c, filters, opts) {
      if (c === 'orders') {
        const cause = new Error(
          'FAILED_PRECONDITION: The query requires an index. You can create it here: ' +
            'https://console.firebase.google.com/project/z-qr-prod/database/firestore/indexes?create_index=abc'
        );
        throw new MissingIndexError('orders', filters, opts, cause);
      }
      return super.queryOrdered(c, filters, opts);
    }
  }
  const { logged, out } = await captureConsoleError(async () => {
    const { base } = await startServer({ db: new IndexBrokenDB() });
    const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    return api(base, '/api/shop/orders', { token: t });
  });
  assert.equal(out.status, 500);
  assert.equal(out.json.error.code, 'MISSING_INDEX');
  assert.ok(Array.isArray(out.json.error.details.index.fields), 'شكل الفهرس المطلوب لازم يوصل');
  const body = JSON.stringify(out.json);
  assert.ok(logged.includes('console.firebase.google.com'), 'نص Firestore لازم يتسجل على السيرفر دائمًا');
  // في غير الإنتاج يظل الرابط متاحًا للمشرف (عقد قديم مثبّت في firestore-index-loud)
  assert.ok(String(out.json.error.details.hint).includes('console.firebase.google.com'));

  // وفي الإنتاج: نفس الخطأ بلا نص المزوّد — الشكل فقط
  const { safeDetails } = require('../server/lib/errors');
  const prodDetails = safeDetails(out.json.error.details, { production: true });
  assert.ok(Array.isArray(prodDetails.index.fields), 'شكل الفهرس يظل موجودًا في الإنتاج');
  assert.equal(prodDetails.hint, undefined, 'رابط مزوّد Firestore ما يخرجش في الإنتاج');
  const prodBody = JSON.stringify(prodDetails);
  for (const leak of ['console.firebase.google.com', 'FAILED_PRECONDITION', 'z-qr-prod']) {
    assert.ok(!prodBody.includes(leak), `تفاصيل الإنتاج سرّبت "${leak}": ${prodBody}`);
  }
  assert.equal(safeDetails({ stack: 'x', path: '/srv/app.js', code: 'KEEP' }, { production: true }).code, 'KEEP');
});

test('SEC-18: فشل مزوّد صور = رمز وحالة فقط، ونص المزوّد في السجل', async () => {
  const providers = require('../server/services/aiImageProviders');
  const upstream = {
    ok: false,
    status: 500,
    json: async () => ({
      success: false,
      errors: [{ message: 'internal quota breach at /var/run/cf/worker.js:12 (account 8871)' }],
    }),
  };
  const { logged, out } = await captureConsoleError(() =>
    providers
      .generateItemImage({
        prompt: 'x',
        env: { CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_AI_TOKEN: 'tok' },
        fetchImpl: async () => upstream,
      })
      .then(
        () => assert.fail('لازم يرمي'),
        (err) => err
      )
  );
  const err = out;
  assert.equal(err.status, 502);
  assert.equal(err.code, 'AI_ERROR');
  assert.ok(err.message.includes('Cloudflare'));
  for (const leak of ['internal quota', 'worker.js', '8871', '/var/run']) {
    assert.ok(!err.message.includes(leak), `رسالة المزوّد سرّبت "${leak}": ${err.message}`);
  }
  assert.ok(logged.includes('internal quota breach'), 'نص المزوّد لازم يتسجل على السيرفر');
});

test('SEC-18: فشل تجديد صلاحية درايف = رسالة عربية عامة، وتفاصيل OAuth في السجل', async () => {
  const backup = require('../server/services/backup');
  const drive = require('../server/services/googleDrive');
  const tokenVault = require('../server/lib/tokenVault');

  const env = { BACKUP_TOKEN_KEY: 'backup-token-key-for-tests-0123456789' };
  const db = new MemoryDB();
  await db.set('backup_connections', 'shop1', {
    shop_id: 'shop1',
    refresh_token_enc: tokenVault.encrypt(env, 'refresh-token'),
    refresh_fp: 'abc',
    scope: 'drive.file',
    folder_id: null,
    connected_at: Date.now(),
  });

  const original = drive.refreshAccessToken;
  drive.refreshAccessToken = async () => {
    throw new Error(
      'invalid_grant: Token has been expired or revoked. POST https://oauth2.googleapis.com/token failed at /srv/app/server/services/googleDrive.js:88'
    );
  };
  try {
    const { logged, out } = await captureConsoleError(() =>
      backup.accessTokenFor(db, 'shop1', { env }).then(
        () => assert.fail('لازم يرمي'),
        (err) => err
      )
    );
    const err = out;
    assert.equal(err.status, 502);
    assert.equal(err.code, 'DRIVE_AUTH_FAILED');
    for (const leak of ['invalid_grant', 'oauth2.googleapis.com', '/srv/app', 'googleDrive.js']) {
      assert.ok(!err.message.includes(leak), `رسالة درايف سرّبت "${leak}": ${err.message}`);
    }
    assert.ok(logged.includes('invalid_grant'), 'تفاصيل OAuth لازم تتسجل على السيرفر');
  } finally {
    drive.refreshAccessToken = original;
  }
});

test('SEC-18: خطأ خطوة احتفاظ = رمز، بلا نص قاعدة البيانات', async () => {
  const { runRetention } = require('../server/services/retention');
  class BrokenRetentionDB extends MemoryDB {
    async queryOrdered() {
      throw new Error('firestore: PERMISSION_DENIED at /home/deploy/server/db/firestore.js:99');
    }
  }
  const { logged, out } = await captureConsoleError(() => runRetention(new BrokenRetentionDB(), { env: {} }));
  const results = out;
  const entry = Object.values(results).find((r) => r && r.error);
  assert.ok(entry, 'لازم تسجل خطوة فاشلة');
  assert.equal(entry.error, 'RETENTION_STEP_FAILED');
  const body = JSON.stringify(results);
  assert.ok(!body.includes('PERMISSION_DENIED') && !body.includes('/home/deploy'));
  assert.ok(logged.includes('PERMISSION_DENIED'), 'نص قاعدة البيانات لازم يتسجل على السيرفر');
});

test('SEC-18: ALLOW_INSECURE_WEBHOOKS لا يفتح روابط http في الإنتاج', async () => {
  const { normalizeUrl } = require('../server/services/webhooks');
  await assert.rejects(
    normalizeUrl('http://93.184.216.34/hook', { env: { NODE_ENV: 'production', ALLOW_INSECURE_WEBHOOKS: '1' } }),
    (err) => err.status === 400 && err.code === 'BAD_URL'
  );
  // خارج الإنتاج يظل العلم مفيدًا للتجربة المحلية
  const dev = await normalizeUrl('http://93.184.216.34/hook', { env: { ALLOW_INSECURE_WEBHOOKS: '1' } });
  assert.equal(dev, 'http://93.184.216.34/hook');
});
