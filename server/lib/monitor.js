'use strict';

const crypto = require('crypto');

/**
 * مراقبة الأخطاء (MISS-07 / ARCH-14) بلا اعتماديات، بتكامل Sentry كامل عبر
 * بروتوكول Envelope الرسمي (بدل SDK ثقيل: لا يزيد حزمة المتصفح ولا زمن الإقلاع البارد):
 * - معرّف لكل طلب (x-request-id) يظهر في الاستجابة وفي سجل الخطأ، فيربط شكوى المستخدم بالسجل.
 * - سجل JSON منظم للأخطاء غير المتوقعة (500) — مسار بلا query، بلا جسم ولا ترويسات (لا بيانات شخصية).
 * - إرسال اختياري لـ Sentry عبر Envelope API عند ضبط SENTRY_DSN فقط؛ بدونه لا اتصال خارجي.
 */

function requestId() {
  return (req, res, next) => {
    const incoming = String(req.headers['x-request-id'] || req.headers['x-vercel-id'] || '');
    const id = /^[A-Za-z0-9:._-]{8,128}$/.test(incoming) ? incoming : crypto.randomUUID();
    req.id = id;
    res.set('x-request-id', id);
    next();
  };
}

function parseDsn(dsn) {
  const m = /^https:\/\/([0-9a-f]{16,64})(?::[0-9a-f]+)?@([A-Za-z0-9.-]+(?::\d+)?)\/(?:(.*)\/)?(\d+)$/i.exec(String(dsn || '').trim());
  if (!m) return null;
  const [, key, host, pathPrefix, project] = m;
  return { key, host, project, url: `https://${host}/${pathPrefix ? `${pathPrefix}/` : ''}api/${project}/envelope/` };
}

function safePath(req) {
  return String((req && (req.originalUrl || req.url)) || '').split('?')[0].slice(0, 200);
}

/** إصدار الإطلاق: يُقرأ من Sentry أو من هوية نشر Vercel */
function releaseOf(env = {}) {
  const raw = String(env.SENTRY_RELEASE || env.VERCEL_GIT_COMMIT_SHA || '').trim();
  return raw ? raw.slice(0, 40) : undefined;
}

function environmentOf(env = {}) {
  return String(env.SENTRY_ENVIRONMENT || env.VERCEL_ENV || env.NODE_ENV || 'development').slice(0, 40);
}

/** إزالة ما يمكن أن يكون بيانات شخصية من نص قادم من العميل */
function scrubPII(text) {
  let out = String(text || '');
  out = out.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  out = out.replace(/(\+?\d[\d\s()-]{7,}\d)/g, '[number]');
  out = out.replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}\b/g, '[token]');
  out = out.replace(/([?&](?:token|key|code|password|secret)=)[^&#\s]+/gi, '$1[redacted]');
  return out;
}

/** مسار بلا query ولا معرّفات (لا نسجّل بيانات الزبون في مسار الخطأ) */
function scrubPath(path) {
  return String(path || '').split('?')[0].split('#')[0].slice(0, 200);
}

/**
 * كاشف عواصف الأخطاء: نفس البصمة لا تُرسل أكثر من STORM_MAX مرة كل STORM_WINDOW.
 * يمنع خطأ واحدًا متكررًا من استهلاك حصة Sentry المجانية في دقائق.
 */
const STORM_WINDOW = 60_000;
const STORM_MAX = 5;
const storm = new Map();

function stormAllows(fingerprint, now = Date.now()) {
  const entry = storm.get(fingerprint);
  if (!entry || now - entry.at >= STORM_WINDOW) {
    storm.set(fingerprint, { at: now, count: 1 });
    if (storm.size > 500) {
      for (const [k, v] of storm) if (now - v.at >= STORM_WINDOW) storm.delete(k);
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= STORM_MAX;
}

function buildEvent(err, req, env = {}) {
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const stack = String((err && err.stack) || '').split('\n').slice(0, 25).join('\n');
  return {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'node',
    level: 'error',
    environment: environmentOf(env),
    release: releaseOf(env),
    server_name: 'qr-menu-api',
    exception: { values: [{ type: (err && err.name) || 'Error', value: String((err && err.message) || err).slice(0, 500) }] },
    request: req ? { method: req.method, url: safePath(req) } : undefined,
    tags: {
      request_id: req && req.id ? String(req.id) : undefined,
      runtime: `node ${process.version}`,
      source: 'server',
      ...(err && err.code ? { error_code: String(err.code).slice(0, 40) } : {}),
    },
    extra: { stack },
  };
}

async function sendToSentry(event, env = {}, fetchImpl = globalThis.fetch) {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn || typeof fetchImpl !== 'function') return false;
  const body = [
    JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const r = await fetchImpl(dsn.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        'x-sentry-auth': `Sentry sentry_version=7, sentry_client=qr-menu/1.0, sentry_key=${dsn.key}`,
      },
      body,
      signal: ctrl.signal,
    });
    return Boolean(r && r.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * سجل خطأ داخلي موجز (بلا Sentry وبلا كشف للعميل): يُستخدم حيث نُرجع للعميل
 * رمزًا عامًا بدل نص المزوّد/القاعدة. لا يرمي أبدًا.
 */
function logServerError(label, err, req = null) {
  try {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'server_error',
        label: String(label || 'internal').slice(0, 80),
        error: String((err && err.message) || err).slice(0, 500),
        type: (err && err.name) || 'Error',
        request_id: req && req.id ? String(req.id) : undefined,
        method: req && req.method,
        path: safePath(req),
      })
    );
  } catch {
    /* never throw from the error path */
  }
}

/** يسجل الخطأ كسطر JSON ويرسله لـ Sentry إن كان مضبوطًا. لا يرمي أبدًا. */
function reportError(err, req, env = {}, fetchImpl = globalThis.fetch) {
  const event = buildEvent(err, req, env);
  try {
    console.error(JSON.stringify({
      level: 'error',
      msg: event.exception.values[0].value,
      type: event.exception.values[0].type,
      request_id: event.tags.request_id,
      method: req && req.method,
      path: safePath(req),
      release: event.release,
      stack: event.extra.stack,
    }));
  } catch { /* never throw from the error path */ }
  const fingerprint = `${event.exception.values[0].type}:${event.exception.values[0].value}:${event.request ? safePath(req) : ''}`;
  if (!stormAllows(fingerprint)) return { event_id: event.event_id, sent: Promise.resolve(false), throttled: true };
  const sent = sendToSentry(event, env, fetchImpl).catch(() => false);
  return { event_id: event.event_id, sent };
}

/**
 * حدث خطأ من المتصفح → نفس مظروف Sentry لكن tags مختلفة.
 * لا نثق بالعميل: النصوص تُقصّ وتُنقّى من PII، والمسار يُجرَّد من query.
 */
function buildClientEvent(payload = {}, req = null, env = {}) {
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const message = scrubPII(String(payload.message || 'Unknown client error')).slice(0, 500);
  const stack = scrubPII(String(payload.stack || '')).slice(0, 4000);
  const route = scrubPath(payload.route || '');
  return {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: payload.level === 'warning' ? 'warning' : 'error',
    environment: environmentOf(env),
    release: releaseOf(env),
    logger: 'browser',
    server_name: 'qr-menu-web',
    exception: { values: [{ type: 'ClientError', value: message }] },
    request: { url: route, method: 'GET' },
    tags: {
      source: 'browser',
      route,
      request_id: req && req.id ? String(req.id) : undefined,
      build: releaseOf(env),
    },
    extra: { stack, agent: String(payload.agent || '').slice(0, 200) },
  };
}

/**
 * استقبال خطأ من الواجهة وإرساله لـ Sentry.
 * لا يرمي أبدًا: مسار القياس ليس مسار عمل.
 */
async function reportClientError(payload, req, env = {}, fetchImpl = globalThis.fetch) {
  const event = buildClientEvent(payload, req, env);
  if (!stormAllows(`client:${event.exception.values[0].value}:${event.tags.route}`)) {
    return { event_id: event.event_id, sent: false, throttled: true };
  }
  const sent = await sendToSentry(event, env, fetchImpl).catch(() => false);
  return { event_id: event.event_id, sent: Boolean(sent) };
}

module.exports = {
  requestId,
  parseDsn,
  buildEvent,
  sendToSentry,
  reportError,
  logServerError,
  buildClientEvent,
  reportClientError,
  scrubPII,
  scrubPath,
  releaseOf,
  environmentOf,
  stormAllows,
};
