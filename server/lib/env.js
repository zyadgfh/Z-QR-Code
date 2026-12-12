'use strict';

/**
 * مخطط متغيرات البيئة (ARCH: إدارة إعدادات صريحة).
 *
 * الهدف: فشل مبكر وواضح بدل سلوك غامض بعد النشر. يُستدعى من نقاط الإقلاع فقط
 * (server/index.js و api/index.js) — لا من createApp — حتى تبقى الاختبارات
 * قادرة على تشغيل التطبيق ببيئة جزئية مقصودة.
 *
 * قواعد التصميم:
 *   - لا تُطبع قيم الأسرار أبدًا في التقرير (أسماء فقط).
 *   - الخطأ لِما يمنع التشغيل فعلًا؛ التحذير لِما يُعطّل ميزة فقط.
 *   - كل رسالة عربية وقابلة للتنفيذ.
 */

const { isProduction } = require('./secrets');
const aiProviders = require('../ai');

const DB_ADAPTERS = ['memory', 'firestore'];
const KNOWN_PROVIDERS = Object.keys(aiProviders.PROVIDERS);

/** أرقام صحيحة موجبة */
function positiveInt(env, key, errors, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[key];
  if (raw === undefined || raw === '') return;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    errors.push(`${key}="${raw}" ليس عددًا صحيحًا بين ${min} و${max}`);
  }
}

/** تنسيق DSN الخاص بـ Sentry: https://key@host/project */
function looksLikeDsn(value) {
  return /^https:\/\/[0-9a-f]{16,64}(?::[0-9a-f]+)?@[A-Za-z0-9.-]+(\/.*)?\/\d+$/i.test(String(value || '').trim());
}

/**
 * تحقّق شامل.
 * @returns {{errors: string[], warnings: string[], info: object}}
 */
function validateEnv(env = process.env, { production = isProduction(env) } = {}) {
  const errors = [];
  const warnings = [];

  // 1) محوّل قاعدة البيانات
  const db = String(env.DB_ADAPTER || 'memory').trim();
  if (!DB_ADAPTERS.includes(db)) {
    errors.push(`DB_ADAPTER="${db}" غير معروف — المسموح: ${DB_ADAPTERS.join(' | ')}`);
  }
  if (db === 'firestore' && !env.FIREBASE_SERVICE_ACCOUNT_B64 && !env.GOOGLE_APPLICATION_CREDENTIALS) {
    warnings.push('DB_ADAPTER=firestore بدون FIREBASE_SERVICE_ACCOUNT_B64 — سيعتمد على صلاحيات الحساب الافتراضي للمنصة');
  }

  // 2) الأسرار في الإنتاج
  if (production) {
    const secret = String(env.JWT_SECRET || '');
    if (secret.length < 24) {
      errors.push('JWT_SECRET مطلوب في الإنتاج بطول 24 حرفًا على الأقل — ولّده: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
    } else if (/change-me|dev-secret/i.test(secret)) {
      errors.push('JWT_SECRET يحتوي قيمة تطوير معروفة ("change-me"/"dev-secret") — ممنوع في الإنتاج');
    }
    if (db === 'memory' && env.ALLOW_DEMO_IN_PRODUCTION !== '1') {
      errors.push('DB_ADAPTER=memory في الإنتاج يعرض حسابات ديمو معروفة — استخدم firestore، أو ALLOW_DEMO_IN_PRODUCTION=1 لعرض تجريبي واعٍ');
    }
  }

  // 3) الشبكة
  positiveInt(env, 'PORT', errors, { min: 1, max: 65535 });

  // 4) الذكاء الاصطناعي
  const requested = String(env.AI_PROVIDER || '').trim().toLowerCase();
  if (requested && !KNOWN_PROVIDERS.includes(requested)) {
    warnings.push(`AI_PROVIDER="${requested}" غير معروف — سيُستخدم ${aiProviders.DEFAULT_PROVIDER}. المسموح: ${KNOWN_PROVIDERS.join(' | ')}`);
  }
  const aiCaps = aiProviders.capabilities({ ...env, AI_PROVIDER: KNOWN_PROVIDERS.includes(requested) ? requested : '' });
  if (requested === 'noop') {
    // اختيار صريح للتعطيل — لا تحذير
  } else if (!aiCaps.configured) {
    warnings.push('لا يوجد مفتاح مزوّد AI (GEMINI_API_KEY/GROQ_API_KEY) — ميزات الذكاء الاصطناعي ستظهر «غير مهيّأة» وتبقى مغلقة');
  } else if (!aiCaps.vision) {
    warnings.push('GEMINI_API_KEY غير مضبوط — استخراج المنيو من صورة معطّل (Groq نصوص فقط)');
  }
  for (const key of ['AI_DAILY_EXTRACT_PER_SHOP', 'AI_DAILY_TRANSLATE_PER_SHOP', 'AI_DAILY_ASK_PER_CUSTOMER', 'AI_DAILY_ASK_PER_SHOP', 'AI_DAILY_PLATFORM', 'AI_GROQ_SHARE']) {
    positiveInt(env, key, errors, { min: 0, max: 1000000 });
  }

  // 5) المراقبة
  if (env.SENTRY_DSN && !looksLikeDsn(env.SENTRY_DSN)) {
    warnings.push('SENTRY_DSN لا يطابق صيغة Sentry (https://key@host/project) — لن تُرسل الأخطاء');
  }

  // 6) الدفع: تحويلات يدوية فقط (قرار المالك) — أي بوابة أونلاين تُنبَّه لا تُقبل
  if (env.PAYMENT_GATEWAY && env.PAYMENT_GATEWAY !== 'manual') {
    warnings.push(`PAYMENT_GATEWAY="${env.PAYMENT_GATEWAY}" — المنصة مضبوطة على التحويل اليدوي (manual) حسب قرار المالك`);
  }

  const info = {
    nodeEnv: String(env.NODE_ENV || 'development'),
    dbAdapter: db,
    production: Boolean(production),
    ai: {
      ...aiProviders.describe({ ...env, AI_PROVIDER: KNOWN_PROVIDERS.includes(requested) ? requested : '' }),
      // القيمة المجهولة تُبلَّغ في التقرير حتى لو عاد الاختيار للافتراضي
      unknownProvider: Boolean(requested) && !KNOWN_PROVIDERS.includes(requested),
    },
    // «مفعّل» تعني DSN صالح يُرسل فعلًا، لا مجرد وجود المتغير
    sentry: Boolean(env.SENTRY_DSN) && looksLikeDsn(env.SENTRY_DSN),
  };

  return { errors, warnings, info };
}

/** سطر واحد مقروء لكل تحذير */
function formatReport({ errors, warnings, info }) {
  const lines = [];
  lines.push(`[env] ${info.nodeEnv} · db=${info.dbAdapter} · ai=${info.ai.provider}${info.ai.configured ? '' : ' (غير مهيّأ)'} · sentry=${info.sentry ? 'on' : 'off'}`);
  for (const w of warnings) lines.push(`[env] تحذير: ${w}`);
  for (const e of errors) lines.push(`[env] خطأ: ${e}`);
  return lines.join('\n');
}

/**
 * يفشل الإقلاع عند خطأ، ويعرض التحذيرات في السجل.
 * @throws {Error} عند وجود أخطاء
 */
function assertEnv(env = process.env, opts = {}) {
  const report = validateEnv(env, opts);
  const log = opts.log || ((line) => console.log(line));
  log(formatReport(report));
  if (report.errors.length) {
    const err = new Error(`إعدادات البيئة غير صالحة (${report.errors.length}):\n- ${report.errors.join('\n- ')}`);
    err.code = 'ENV_INVALID';
    err.report = report;
    throw err;
  }
  return report;
}

module.exports = { DB_ADAPTERS, KNOWN_PROVIDERS, validateEnv, formatReport, assertEnv, looksLikeDsn };
