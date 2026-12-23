'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const urlSafety = require('../lib/urlSafety');
const { isProduction } = require('../lib/secrets');

/**
 * ويب هوكس المستأجر (المرحلة 3، البند 6).
 *
 * المحل بيسجّل رابط واحد، وبيوصله حدث `order.created` موقّع بـHMAC-SHA256 بسر
 * خاص بالمحل. المحاولات محدودة (٣ كحد أقصى بتباعد قصير)، وكل محاولة بتتسجل
 * في `webhook_deliveries` بنتيجتها، والمالك بيشوف آخر المحاولات والفشل.
 *
 * بلا خدمة طابور وبلا اعتمادية مدفوعة: الإرسال بيحصل في نفس الطلب (fire and
 * forget من مسار إنشاء الطلب) وبسقف زمني كلي، وأي فشل بيتسجل ولا بيسقط الطلب.
 */

const ENDPOINTS = 'webhook_endpoints';
const DELIVERIES = 'webhook_deliveries';
const EVENTS = ['order.created'];
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [0, 400, 1200];
const ATTEMPT_TIMEOUT_MS = 3000;
const TOTAL_BUDGET_MS = 6000;
const MAX_DELIVERIES_KEPT = 50;

function newId(prefix) {
  return prefix + crypto.randomUUID();
}

/**
 * SEC-18: `ALLOW_INSECURE_WEBHOOKS=1` علم تجربة محلية (يسمح برابط http بلا TLS).
 * في الإنتاج يتجاهله الخادم دائمًا: لا يمكن تشغيل تسريب الحمولة/التوقيع بنص صريح
 * بمجرد متغير بيئة. فحص العناوين الداخلية (SSRF) لا يتأثر بالعلم أصلًا.
 */
function insecureAllowed(env = {}) {
  if (isProduction(env)) return false;
  return String(env.ALLOW_INSECURE_WEBHOOKS || '') === '1';
}

/**
 * تطبيع الرابط مع رفض أي عنوان داخلي (SSRF): النص أولًا، ثم تحليل DNS لكل
 * العناوين الناتجة. التفاصيل في server/lib/urlSafety.js.
 */
async function normalizeUrl(raw, { env = process.env, resolve } = {}) {
  return urlSafety.assertSafeUrl(raw, {
    allowInsecure: insecureAllowed(env),
    resolve,
  });
}

function sign(secret, timestamp, body) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

async function getEndpoint(db, shopId) {
  const rows = await db.query(ENDPOINTS, [{ field: 'shop_id', value: shopId }]);
  return rows[0] || null;
}

/** حفظ/تعديل الرابط: سر واحد لكل محل، بيتولد أول مرة وبيفضل ثابت */
async function saveEndpoint(db, shopId, { url, active = true }, { env = process.env, resolve } = {}) {
  const clean = await normalizeUrl(url, { env, resolve });
  const existing = await getEndpoint(db, shopId);
  const now = Date.now();
  if (existing) {
    const next = await db.update(ENDPOINTS, existing.id, {
      url: clean,
      active: active !== false,
      updated_at: now,
    });
    return next;
  }
  const doc = {
    id: newId('whk_'),
    shop_id: shopId,
    url: clean,
    secret: crypto.randomBytes(32).toString('hex'),
    active: active !== false,
    created_at: now,
    updated_at: now,
    last_success_at: null,
    last_failure_at: null,
  };
  await db.set(ENDPOINTS, doc.id, doc);
  return doc;
}

async function rotateSecret(db, shopId) {
  const existing = await getEndpoint(db, shopId);
  if (!existing) throw new HttpError(404, 'NO_WEBHOOK', 'مفيش ويب هوك مسجل للمحل');
  return db.update(ENDPOINTS, existing.id, { secret: crypto.randomBytes(32).toString('hex'), updated_at: Date.now() });
}

async function removeEndpoint(db, shopId) {
  const existing = await getEndpoint(db, shopId);
  if (!existing) return { removed: false };
  await db.delete(ENDPOINTS, existing.id);
  return { removed: true };
}

function deliveriesForShop(db, shopId, limit = 20) {
  return db.queryOrdered(DELIVERIES, [{ field: 'shop_id', value: shopId }], {
    orderBy: 'created_at',
    direction: 'desc',
    limit: Math.min(MAX_DELIVERIES_KEPT, Math.max(1, Number(limit) || 20)),
  });
}

/** المالك بيشوف السر عشان يتحقق من التوقيع عنده */
async function viewForShop(db, shopId) {
  const [endpoint, deliveries] = await Promise.all([
    getEndpoint(db, shopId),
    deliveriesForShop(db, shopId, 20),
  ]);
  return {
    endpoint: endpoint
      ? {
          id: endpoint.id,
          url: endpoint.url,
          secret: endpoint.secret,
          active: endpoint.active !== false,
          created_at: endpoint.created_at,
          last_success_at: endpoint.last_success_at || null,
          last_failure_at: endpoint.last_failure_at || null,
        }
      : null,
    deliveries,
  };
}

async function postOnce(fetchImpl, url, body, headers) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS) : null;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      // ممنوع اتباع التحويلات: تحويل إلى نطاق آخر بيسمح بتجاوز فحص العنوان
      redirect: 'manual',
      signal: controller ? controller.signal : undefined,
    });
    return {
      ok: Boolean(res && res.ok),
      status: res ? res.status : null,
      location: res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * إرسال حدث لويب هوك المحل. بترجع نتيجة المحاولة (أو null لو مفيش ويب هوك شغال)،
 * وعمرها ما بترمي: مسار الطلب بيتنادي عليها fire-and-forget.
 */
async function emit(db, env, { shop, event, payload, fetchImpl }) {
  try {
    if (!shop || !EVENTS.includes(event)) return null;
    const endpoint = await getEndpoint(db, shop.id);
    if (!endpoint || endpoint.active === false) return null;

    // فحص العنوان وقت الإرسال (DNS حقيقي): النطاق ممكن يحل لعنوان داخلي بعد التسجيل
    try {
      await urlSafety.assertSafeUrl(endpoint.url, {
        allowInsecure: insecureAllowed(env),
        strictDns: true,
      });
    } catch (blocked) {
      const blockedId = newId('whd_');
      const blockedNow = Date.now();
      const blockedDoc = {
        id: blockedId,
        endpoint_id: endpoint.id,
        shop_id: shop.id,
        event,
        status: 'failed',
        http_status: null,
        attempts: 0,
        error: 'blocked_url',
        duration_ms: 0,
        created_at: blockedNow,
      };
      await db.set(DELIVERIES, blockedId, blockedDoc).catch(() => {});
      await db.update(ENDPOINTS, endpoint.id, { last_failure_at: blockedNow }).catch(() => {});
      return blockedDoc;
    }

    const deliveryId = newId('whd_');
    const timestamp = Math.floor(Date.now() / 1000);
    const envelope = {
      id: deliveryId,
      event,
      created_at: Date.now(),
      shop_id: shop.id,
      data: payload || {},
    };
    const body = JSON.stringify(envelope);
    const headers = {
      'content-type': 'application/json',
      'user-agent': 'Z-QR-Menu-Webhooks/1',
      'x-zqr-event': event,
      'x-zqr-delivery': deliveryId,
      'x-zqr-timestamp': String(timestamp),
      'x-zqr-signature': `sha256=${sign(endpoint.secret, timestamp, body)}`,
    };

    const impl = fetchImpl || globalThis.fetch;
    const started = Date.now();
    let attempts = 0;
    let status = null;
    let error = null;
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      if (Date.now() - started > TOTAL_BUDGET_MS) break;
      if (BACKOFF_MS[i]) await new Promise((r) => setTimeout(r, BACKOFF_MS[i]));
      attempts += 1;
      try {
        const out = await postOnce(impl, endpoint.url, body, headers);
        status = out.status;
        if (out.ok) {
          error = null;
          break;
        }
        if (out.status >= 300 && out.status < 400) {
          // تحويل: ما بنتبعهوش (كان ممكن يودّينا لعنوان داخلي)
          error = 'redirect_blocked';
          break;
        }
        error = `HTTP ${out.status}`;
      } catch (e) {
        // SEC-18: رسالة fetch قد تحمل عنوانًا داخليًا/سبب شبكة — تُسجَّل ولا تُخزَّن للعميل
        require('../lib/monitor').logServerError('webhook:deliver', e);
        error = 'NETWORK_ERROR';
      }
    }
    const ok = !error;
    const now = Date.now();
    const doc = {
      id: deliveryId,
      endpoint_id: endpoint.id,
      shop_id: shop.id,
      event,
      status: ok ? 'delivered' : 'failed',
      http_status: status,
      attempts,
      error,
      duration_ms: now - started,
      created_at: now,
    };
    await db.set(DELIVERIES, deliveryId, doc).catch(() => {});
    await db
      .update(ENDPOINTS, endpoint.id, ok ? { last_success_at: now } : { last_failure_at: now })
      .catch(() => {});
    return doc;
  } catch {
    // الويب هوك عمره ما بيسقط الطلب
    return null;
  }
}

/** إرسال حدث تجريبي للمالك — نفس التوقيع ونفس التسجيل */
async function sendTest(db, env, { shop, fetchImpl }) {
  const endpoint = await getEndpoint(db, shop.id);
  if (!endpoint) throw new HttpError(404, 'NO_WEBHOOK', 'سجّل رابط ويب هوك الأول');
  const doc = await emit(db, env, {
    shop,
    event: 'order.created',
    payload: { test: true, note: 'delivery test from the dashboard' },
    fetchImpl,
  });
  if (!doc) throw new HttpError(502, 'DELIVERY_FAILED', 'الإرسال فشل — راجع الرابط');
  return doc;
}

module.exports = {
  EVENTS,
  MAX_ATTEMPTS,
  normalizeUrl,
  getEndpoint,
  saveEndpoint,
  rotateSecret,
  removeEndpoint,
  deliveriesForShop,
  viewForShop,
  emit,
  sendTest,
  sign,
};
