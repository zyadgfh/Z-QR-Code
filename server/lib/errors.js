'use strict';

/** خطأ HTTP معروف — يتحول لرد JSON منسّق */
class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    // تفاصيل إضافية للواجهة (دعوة ترقية، شكل فهرس ناقص…) — اختيارية
    if (details) this.details = details;
  }
}

/** يلفّ دوال الـ routes والـ middleware الـ async حتى تصل الأخطاء للـ error handler */
function h(fn) {
  return (...args) => {
    const next = args[2];
    Promise.resolve(fn(...args)).catch((err) => {
      if (typeof next === 'function') next(err);
      else throw err;
    });
  };
}

/**
 * حقول تفاصيل ما تخرجش للعميل في الإنتاج: نص مزوّد خام أو تتبّع مكدس أو مسار ملف.
 * (SEC-18: الإنتاج يرجّع الشكل المفيد فقط — مثل شكل فهرس Firestore المطلوب.)
 */
const INTERNAL_DETAIL_KEYS = new Set(['hint', 'stack', 'cause', 'file', 'filepath', 'path', 'trace']);

function safeDetails(details, { production = false } = {}) {
  if (!details || typeof details !== 'object' || !production) return details;
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    if (INTERNAL_DETAIL_KEYS.has(String(key).toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

module.exports = { HttpError, h, safeDetails, INTERNAL_DETAIL_KEYS };
