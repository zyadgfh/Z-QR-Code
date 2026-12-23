'use strict';

/**
 * تسجيل ويب هوك بوت تيليجرام تلقائيًا عند إقلاع الإنتاج — بلا خطوة يدوية.
 * - العنوان: TELEGRAM_WEBHOOK_URL صراحةً، أو في إنتاج Vercel: https://<VERCEL_PROJECT_PRODUCTION_URL>/api/public/notify/telegram
 * - يحفظ بصمة (العنوان + هاش السر + هاش التوكن) في system_state/telegram_webhook، فلا يستدعي setWebhook
 *   إلا عند أول تشغيل أو عند تغيير التوكن/السر/النطاق — الإقلاعات الباردة التالية قراءة واحدة فقط.
 * - لا يكشف التوكن أو السر في الأخطاء أو /api/health.
 */

const crypto = require('crypto');

const WEBHOOK_PATH = '/api/public/notify/telegram';
const STATE_COLLECTION = 'system_state';
const STATE_ID = 'telegram_webhook';

function webhookUrl(env = {}) {
  const explicit = String(env.TELEGRAM_WEBHOOK_URL || '').trim();
  if (explicit) return explicit;
  const host = String(env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (env.VERCEL_ENV === 'production' && host) return `https://${host}${WEBHOOK_PATH}`;
  return null;
}

function fingerprint(url, env) {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
  return `${url}|${h(env.TELEGRAM_WEBHOOK_SECRET)}|${h(env.TELEGRAM_BOT_TOKEN)}`;
}

const TG_TIMEOUT_MS = 9000;
const timeoutSignal = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TG_TIMEOUT_MS) : undefined);
const scrub = (v, token) => String(v || '').split(token).join('***').slice(0, 160);

/** قراءة إعداد محفوظ مايعلقش الفحص للأبد: لو Firestore اتأخر، نكمل بالافتراض «مفيش إعداد سابق» */
const withTimeout = (promise, ms, fallback = null) =>
  Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);

/** أعطال الشبكة/المهلة عابرة وتستحق محاولة ثانية؛ رفض تيليجرام نفسه (توكن غلط) ليس عابرًا */
const transientError = (e) => {
  if (!e) return true;
  if (e.status) return e.status >= 500 || e.status === 429;
  return true;
};

/** قراءة حالة الويب هوك الفعلية من تيليجرام — المصدر الوحيد للحقيقة (البصمة المحفوظة لا تكفي: أي جهة تملك التوكن قد تمسحه) */
async function getWebhookInfo(f, token, attempt = 0) {
  try {
    const res = await f(`https://api.telegram.org/bot${token}/getWebhookInfo`, { method: 'GET', signal: timeoutSignal() });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok !== true || !json.result) {
      const err = new Error(String(json.description || `HTTP ${res.status}`));
      err.status = res.status;
      throw err;
    }
    return json.result;
  } catch (e) {
    // محاولة ثانية واحدة: إقلاع بارد أو شبكة متعثرة لا يجب أن تُظهر تيليجرام «معطلًا»
    if (attempt < 1 && transientError(e)) {
      await new Promise((r) => setTimeout(r, 400));
      return getWebhookInfo(f, token, attempt + 1);
    }
    throw e;
  }
}

/**
 * خطأ التسليم الأخير الذي يبلغ عنه تيليجرام (مثل 401 عند اختلاف السر) — أحدث من ساعة فقط.
 * SEC-18: /api/health مسار عام، فلا نعيد نص المزوّد الخام — رمز الحالة فقط،
 * والتفاصيل (منقّاة من التوكن) تذهب إلى السجل.
 */
function deliveryError(info, token) {
  if (!info || !info.last_error_message) return null;
  const at = Number(info.last_error_date || 0) * 1000;
  if (at && Date.now() - at > 3600_000) return null;
  const raw = scrub(info.last_error_message, token);
  require('./monitor').logServerError('telegram:delivery', new Error(raw));
  const status = /\b([45]\d\d)\b/.exec(raw);
  return status ? `HTTP ${status[1]}` : 'DELIVERY_FAILED';
}

/**
 * @returns {Promise<{status: 'skipped'|'unchanged'|'set'|'error', url?: string, error?: string, delivery_error?: string, pending?: number}>}
 */
async function ensureTelegramWebhook({ db, env = {}, fetchImpl = null, force = false } = {}) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const url = webhookUrl(env);
  if (!token || !secret || !url) return { status: 'skipped' };
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) return { status: 'error', url, error: 'TELEGRAM_WEBHOOK_SECRET يجب أن يكون حروفًا وأرقامًا و _ - فقط' };

  const f = fetchImpl || fetch;
  const fp = fingerprint(url, env);
  const prev = db ? await withTimeout(db.get(STATE_COLLECTION, STATE_ID), 4000, null) : null;
  const sameConfig = prev && prev.fingerprint === fp && prev.ok === true;

  try {
    // نفس الإعداد المسجَّل سابقًا ← نتحقق من تيليجرام نفسه؛ لا نعيد التسجيل إلا إن كان العنوان ممسوحًا أو مختلفًا
    // (السر لا يظهر في getWebhookInfo، فتغييره يُكتشف بالبصمة)
    if (!force && sameConfig) {
      const info = await getWebhookInfo(f, token).catch(() => null);
      if (info && info.url === url) {
        const derr = deliveryError(info, token);
        return { status: 'unchanged', url, ...(derr ? { delivery_error: derr } : {}), pending: Number(info.pending_update_count || 0) };
      }
      if (!info) {
        // فشل عابر بعد إعداد سليم مسجَّل مسبقًا: لا نعلن خطأ ولا نمسح الحالة الخضراء،
        // لكن نعلّمها stale ليعيد /api/health التحقق بعد دقيقة بدل عشر
        if (prev && prev.ok === true) return { status: 'unchanged', url, stale: true };
        return { status: 'unchanged', url, error: 'تعذر التحقق من تيليجرام الآن' };
      }
    }

    const res = await f(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: false }),
      signal: timeoutSignal(),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok !== true) {
      const error = scrub(json.description || `HTTP ${res.status}`, token);
      if (db) await db.set(STATE_COLLECTION, STATE_ID, { fingerprint: fp, ok: false, url, error, at: Date.now() }).catch(() => {});
      return { status: 'error', url, error };
    }
    if (db) await db.set(STATE_COLLECTION, STATE_ID, { fingerprint: fp, ok: true, url, at: Date.now(), repaired: Boolean(sameConfig) }).catch(() => {});
    return { status: 'set', url };
  } catch (e) {
    return { status: 'error', url, error: scrub((e && e.message) || e, token) };
  }
}

/**
 * كم يمرّ قبل إعادة الفحص؟ (يستخدمه /api/health)
 * - pending: الحالة الأولية اللي بتفضل لو مهلة الإقلاع خلصت قبل ما الفحص يكمل. كانت مش داخلة في
 *   شروط إعادة المحاولة خالص، فكانت بتفضل pending للأبد والسيرفر مايعرفش حالة الويب هوك.
 * - error / stale: إعادة بتأخير متزايد (retryMs ثم ضعفه… حتى recheckMs) عشان تعطّل تيليجرام
 *   مايولّدش محاولة كل دقيقة للأبد.
 * - set / unchanged: إعادة تحقق دورية عادية.
 * - skipped: مفيش إعداد أصلًا، مفيش حاجة تتعمل.
 * @returns {number|null} المدة بالمللي ثانية، أو null لو مفيش حاجة تستحق إعادة الفحص
 */
function recheckDelay(state, { retryMs = 60_000, recheckMs = 600_000 } = {}) {
  if (!state) return null;
  const status = state.status;
  if (status === 'skipped') return null;
  const failed = status === 'error' || status === 'pending' || state.stale === true;
  if (failed) {
    const attempts = Math.max(0, Number(state.attempts) || 0);
    return Math.min(recheckMs, retryMs * 2 ** Math.min(attempts, 6));
  }
  if (status === 'set' || status === 'unchanged') return recheckMs;
  return retryMs;
}

module.exports = { ensureTelegramWebhook, webhookUrl, WEBHOOK_PATH, recheckDelay };
