import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateEnv, formatReport, assertEnv, looksLikeDsn } = require('../server/lib/env');

const base = { DB_ADAPTER: 'memory', NODE_ENV: 'development' };

test('بيئة تطوير بسيطة: بلا أخطاء، تحذير واحد لغياب مفتاح AI', () => {
  const { errors, warnings, info } = validateEnv(base);
  assert.deepEqual(errors, []);
  assert.equal(info.dbAdapter, 'memory');
  assert.equal(info.ai.provider, 'gemini');
  assert.equal(info.ai.configured, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /GEMINI_API_KEY/);
});

test('DB_ADAPTER مجهول خطأ صريح يمنع الإقلاع', () => {
  const { errors } = validateEnv({ ...base, DB_ADAPTER: 'postgres' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /DB_ADAPTER/);
  assert.match(errors[0], /memory \| firestore/);
});

test('الإنتاج: سر قصير أو ديمو في الذاكرة يمنعان الإقلاع', () => {
  const short = validateEnv({ DB_ADAPTER: 'firestore', NODE_ENV: 'production', JWT_SECRET: 'short' });
  assert.ok(short.errors.some((e) => /JWT_SECRET/.test(e)));

  const weak = validateEnv({ DB_ADAPTER: 'firestore', NODE_ENV: 'production', JWT_SECRET: 'dev-secret-change-me-0123456789' });
  assert.ok(weak.errors.some((e) => /تطوير معروفة/.test(e)));

  const memoryProd = validateEnv({ DB_ADAPTER: 'memory', NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(48) });
  assert.ok(memoryProd.errors.some((e) => /DB_ADAPTER=memory/.test(e)));

  const fine = validateEnv({ DB_ADAPTER: 'firestore', NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(48) });
  assert.deepEqual(fine.errors, [], 'إنتاج سليم لا يجب أن يُرفض');
});

test('متغيرات غير رقمية تُرفض، وAI_PROVIDER مجهول تحذير لا خطأ', () => {
  const bad = validateEnv({ ...base, PORT: 'abc', AI_DAILY_PLATFORM: 'مش-رقم' });
  assert.ok(bad.errors.some((e) => /PORT/.test(e)));
  assert.ok(bad.errors.some((e) => /AI_DAILY_PLATFORM/.test(e)));

  const provider = validateEnv({ ...base, AI_PROVIDER: 'openai' });
  assert.deepEqual(provider.errors, [], 'قيمة مزوّد مجهولة لا تمنع الإقلاع');
  assert.ok(provider.warnings.some((w) => /AI_PROVIDER/.test(w)));
  assert.equal(provider.info.ai.provider, 'gemini');
  assert.equal(provider.info.ai.unknownProvider, true);
});

test('AI_PROVIDER=noop اختيار صريح بلا تحذير', () => {
  const { warnings } = validateEnv({ ...base, AI_PROVIDER: 'noop' });
  assert.deepEqual(warnings, []);
});

test('SENTRY_DSN غير صالح تحذير، والصالح يُقرأ كمراقبة مفعّلة', () => {
  assert.equal(looksLikeDsn('not-a-dsn'), false);
  const key = 'a'.repeat(32);
  assert.equal(looksLikeDsn(`https://${key}@o1.ingest.sentry.io/42`), true);

  const bad = validateEnv({ ...base, SENTRY_DSN: 'not-a-dsn' });
  assert.ok(bad.warnings.some((w) => /SENTRY_DSN/.test(w)));
  assert.equal(bad.info.sentry, false);

  const good = validateEnv({ ...base, SENTRY_DSN: `https://${key}@o1.ingest.sentry.io/42` });
  assert.equal(good.info.sentry, true);
  assert.equal(good.warnings.some((w) => /SENTRY_DSN/.test(w)), false);
});

test('التقرير لا يطبع قيم الأسرار أبدًا', () => {
  const secret = 'dev-secret-change-me-must-not-leak-0123456789';
  const report = validateEnv({ DB_ADAPTER: 'firestore', NODE_ENV: 'production', JWT_SECRET: secret });
  const text = formatReport(report);
  assert.equal(text.includes(secret), false);
  assert.match(text, /JWT_SECRET/);
});

test('assertEnv يرمي ENV_INVALID ويطبع التقرير قبل الرمي', () => {
  const lines = [];
  assert.throws(
    () => assertEnv({ DB_ADAPTER: 'nope' }, { log: (l) => lines.push(l), production: false }),
    (err) => {
      assert.equal(err.code, 'ENV_INVALID');
      assert.ok(err.report.errors.length >= 1);
      return true;
    }
  );
  assert.ok(lines.length >= 1, 'التقرير يُطبع دائمًا');
  assert.match(lines.join('\n'), /\[env\]/);
});

test('الدفع: بوابات أونلاين تُنبَّه لأن قرار المالك تحويل يدوي', () => {
  const { warnings } = validateEnv({ ...base, PAYMENT_GATEWAY: 'stripe' });
  assert.ok(warnings.some((w) => /PAYMENT_GATEWAY/.test(w)));
});
