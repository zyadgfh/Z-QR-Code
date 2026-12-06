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

/**
 * @returns {Promise<{status: 'skipped'|'unchanged'|'set'|'error', url?: string, error?: string}>}
 */
async function ensureTelegramWebhook({ db, env = {}, fetchImpl = null, force = false } = {}) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const url = webhookUrl(env);
  if (!token || !secret || !url) return { status: 'skipped' };
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) return { status: 'error', url, error: 'TELEGRAM_WEBHOOK_SECRET يجب أن يكون حروفًا وأرقامًا و _ - فقط' };

  const fp = fingerprint(url, env);
  const prev = db ? await db.get(STATE_COLLECTION, STATE_ID).catch(() => null) : null;
  if (!force && prev && prev.fingerprint === fp && prev.ok === true) return { status: 'unchanged', url };

  const f = fetchImpl || fetch;
  try {
    const res = await f(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: false }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok !== true) {
      const error = String(json.description || `HTTP ${res.status}`).replace(token, '***').slice(0, 160);
      if (db) await db.set(STATE_COLLECTION, STATE_ID, { fingerprint: fp, ok: false, url, error, at: Date.now() }).catch(() => {});
      return { status: 'error', url, error };
    }
    if (db) await db.set(STATE_COLLECTION, STATE_ID, { fingerprint: fp, ok: true, url, at: Date.now() }).catch(() => {});
    return { status: 'set', url };
  } catch (e) {
    return { status: 'error', url, error: String((e && e.message) || e).replace(token, '***').slice(0, 160) };
  }
}

module.exports = { ensureTelegramWebhook, webhookUrl, WEBHOOK_PATH };
