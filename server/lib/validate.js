'use strict';

/** أدوات تحقق صغيرة — كل مدخلات العميل تمر من هنا */

function asStr(v, { max = 200, min = 0 } = {}) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length < min || s.length > max) return null;
  return s;
}

function asInt(v, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

/**
 * مبلغ مالي من العميل (جنيه، بحد أقصى خانتين عشريتين) ← قروش صحيحة.
 * `null` لأي قيمة غير صالحة، زي `asMoney` القديمة بالظبط — التحقق في
 * الخدمات بيفضل زي ما هو: `if (v === null) throw ...`.
 */
function asMinor(v) {
  return require('./money').parse(v);
}

/** نسبة مئوية (0..100) بخانتين عشريتين — النسب مش فلوس ومابتتحولش لقروش */
function asPercent(v, { max = 100 } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > max) return null;
  const rounded = Math.round(n * 100) / 100;
  return Math.abs(n - rounded) > 1e-9 ? null : rounded;
}

function asBool(v) {
  return v === true;
}

const { toE164 } = require('./sms');

function isEmail(v) {
  return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** رقم هاتف صالح لتسجيل الدخول: أرقام وعلامات هاتف فقط (8..15 خانة رقمية) */
function isPhoneLogin(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s || !/^\+?[\d\s\-()]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

/** تحليل اسم المستخدم: يقبل بريدًا إلكترونيًا أو رقم هاتف ويوحّده إلى صيغة معيارية */
function parseUserIdentifier(raw, fallbackCountry = '20') {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 160) return null;
  if (s.includes('@')) {
    if (!isEmail(s)) return null;
    const lower = s.toLowerCase();
    return { kind: 'email', value: lower, email: lower, phone: null };
  }
  if (isPhoneLogin(s)) {
    const e164 = toE164(s, fallbackCountry);
    if (!/^\+\d{8,15}$/.test(e164)) return null;
    return { kind: 'phone', value: e164, email: e164, phone: e164 };
  }
  return null;
}

// مسارات الواجهة/الخادم التي تُطابق قبل /:slug — محل بهذا الاسم لن يفتح منيوه أبدًا (BUG-03)
const RESERVED_SLUGS = new Set([
  'admin', 'api', 'dash', 'privacy', 'terms', 'assets', 'media', 'branding', 'static',
  'health', 'login', 'logout', 'signup', 'register', 'www', 'app', 'help', 'support',
]);

function isSlug(v) {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(v) && !RESERVED_SLUGS.has(v);
}

/** image links we render in <img>: https, http, or our own relative paths only */
function asImageUrl(v) {
  const s = asStr(v, { max: 500 });
  if (!s) return null;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s) || /^\/[^\s"'<>]*$/.test(s)) return s;
  return null;
}

module.exports = { asStr, asInt, asMinor, asPercent, asBool, isEmail, isPhoneLogin, parseUserIdentifier, isSlug, RESERVED_SLUGS, asImageUrl };
