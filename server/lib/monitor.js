'use strict';

const crypto = require('crypto');

/**
 * مراقبة الأخطاء (MISS-07 / ARCH-14) بلا اعتماديات:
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

function buildEvent(err, req, env = {}) {
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const stack = String((err && err.stack) || '').split('\n').slice(0, 25).join('\n');
  return {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'node',
    level: 'error',
    environment: env.VERCEL_ENV || env.NODE_ENV || 'development',
    release: env.VERCEL_GIT_COMMIT_SHA ? String(env.VERCEL_GIT_COMMIT_SHA).slice(0, 12) : undefined,
    server_name: 'qr-menu-api',
    exception: { values: [{ type: (err && err.name) || 'Error', value: String((err && err.message) || err).slice(0, 500) }] },
    request: req ? { method: req.method, url: safePath(req) } : undefined,
    tags: { request_id: req && req.id ? String(req.id) : undefined },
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
  const sent = sendToSentry(event, env, fetchImpl).catch(() => false);
  return { event_id: event.event_id, sent };
}

module.exports = { requestId, parseDsn, buildEvent, sendToSentry, reportError };
