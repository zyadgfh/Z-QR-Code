'use strict';

/**
 * سجل مزوّدي الذكاء الاصطناعي + قرار الاختيار من البيئة.
 *
 * AI_PROVIDER = gemini (افتراضي) | groq (نصوص فقط) | noop (معطّل)
 * أي قيمة غير معروفة → gemini مع تحذير، لأن التعطّل الصامت أسوأ من خطأ واضح.
 *
 * ما لا تفعله هذه الطبقة: تحضير البرومبت، تحقّق المخطط، الحصص اليومية،
 * أو تسجيل الاستخدام — هذه مسؤولية services/ai.js و aiQuota.js فوقها.
 */

const gemini = require('./adapters/gemini');
const groq = require('./adapters/groq');
const noop = require('./adapters/noop');
const { validateAdapter } = require('./port');

const PROVIDERS = Object.freeze({ gemini, groq, noop });
const DEFAULT_PROVIDER = 'gemini';

/** اسم المزوّد المطلوب من البيئة (مع تطبيع ورسالة عند قيمة مجهولة) */
function providerName(env = process.env) {
  const raw = String((env && env.AI_PROVIDER) || '').trim().toLowerCase();
  if (!raw) return DEFAULT_PROVIDER;
  return PROVIDERS[raw] ? raw : DEFAULT_PROVIDER;
}

/** هل القيمة المكتوبة في البيئة غير معروفة؟ (للاستخدام في تقرير الإقلاع) */
function isUnknownProvider(env = process.env) {
  const raw = String((env && env.AI_PROVIDER) || '').trim().toLowerCase();
  return Boolean(raw) && !PROVIDERS[raw];
}

/** المحوّل المختار */
function getAdapter(env = process.env) {
  return PROVIDERS[providerName(env)];
}

/** قدرات المحوّل المختار مع مراعاة وجود المفتاح فعليًا */
function capabilities(env = process.env) {
  const adapter = getAdapter(env);
  const keyed = providerName(env) === 'gemini' ? Boolean(env.GEMINI_API_KEY) : Boolean(env.GROQ_API_KEY);
  return {
    provider: adapter.NAME,
    text: adapter.CAPABILITIES.text && keyed,
    vision: adapter.CAPABILITIES.vision && Boolean(env.GEMINI_API_KEY),
    image: adapter.CAPABILITIES.image && Boolean(env.GEMINI_API_KEY),
    configured: keyed,
  };
}

/** هل الميزة متاحة؟ vision=true تعني أن المهمة تحتاج قراءة صور */
function isConfigured(env = process.env, { vision = false } = {}) {
  const caps = capabilities(env);
  if (vision) return caps.vision;
  return Boolean(caps.text || (env.GROQ_API_KEY && providerName(env) !== 'noop'));
}

/** تقرير مقروء لسجلات الإقلاع و /api/health */
function describe(env = process.env) {
  const caps = capabilities(env);
  return {
    provider: caps.provider,
    requested: String((env && env.AI_PROVIDER) || '') || null,
    unknownProvider: isUnknownProvider(env),
    configured: caps.configured,
    capabilities: { text: caps.text, vision: caps.vision, image: caps.image },
  };
}

for (const [name, adapter] of Object.entries(PROVIDERS)) {
  const check = validateAdapter(adapter);
  if (!check.ok) throw new Error(`محوّل AI غير مطابق للعقد (${name}): ناقص ${check.missing.join(', ')}`);
}

module.exports = {
  PROVIDERS,
  DEFAULT_PROVIDER,
  providerName,
  isUnknownProvider,
  getAdapter,
  capabilities,
  isConfigured,
  describe,
};
