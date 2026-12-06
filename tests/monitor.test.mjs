// MISS-07 / ARCH-14: معرّف الطلب، سجل JSON منظم، وSentry اختياري عبر SENTRY_DSN
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer } from './helpers.mjs';

const require = createRequire(import.meta.url);
const monitor = require('../server/lib/monitor');
const { MemoryDB } = require('../server/db/memory');

test('parseDsn يقبل صيغ Sentry ويرفض غيرها', () => {
  const d = monitor.parseDsn('https://0123456789abcdef0123456789abcdef@o12.ingest.sentry.io/4507');
  assert.equal(d.url, 'https://o12.ingest.sentry.io/api/4507/envelope/');
  assert.equal(d.key, '0123456789abcdef0123456789abcdef');
  assert.equal(monitor.parseDsn('http://x@y/1'), null);
  assert.equal(monitor.parseDsn(''), null);
});

async function brokenServer(env, fetchImpl) {
  const db = new MemoryDB();
  const realQuery = db.query.bind(db);
  db.query = async (c, f) => { if (c === 'shops' && f && f[0] && f[0].value === 'boom-cafe') throw new Error('db exploded secret=abc'); return realQuery(c, f); };
  return startServer({ env, db, fetchImpl });
}

test('خطأ 500: request_id في الاستجابة والترويسة، وسطر JSON بلا query، وإرسال لـ Sentry عند ضبط DSN فقط', async () => {
  const sentry = [];
  const fetchImpl = async (url, init) => { sentry.push({ url: String(url), init }); return { ok: true, status: 200, json: async () => ({}) }; };
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try {
    const off = await brokenServer({}, fetchImpl);
    const r1 = await fetch(`${off.base}/api/public/shops/boom-cafe/menu?phone=0100`);
    assert.equal(r1.status, 500);
    const j1 = await r1.json();
    assert.equal(j1.error.code, 'SERVER_ERROR');
    assert.equal(j1.error.request_id, r1.headers.get('x-request-id'));
    assert.equal(sentry.length, 0, 'no external call without SENTRY_DSN');
    const line = logs.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x && x.level === 'error');
    assert.ok(line, 'structured JSON line');
    assert.equal(line.request_id, j1.error.request_id);
    assert.equal(line.path, '/api/public/shops/boom-cafe/menu');
    assert.ok(!JSON.stringify(line).includes('phone=0100'), 'query string never logged');

    const on = await brokenServer({ SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/42', VERCEL_ENV: 'production' }, fetchImpl);
    const r2 = await fetch(`${on.base}/api/public/shops/boom-cafe/menu`, { headers: { 'x-request-id': 'req-abc-12345' } });
    assert.equal(r2.headers.get('x-request-id'), 'req-abc-12345');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(sentry.length, 1);
    assert.equal(sentry[0].url, 'https://o1.ingest.sentry.io/api/42/envelope/');
    assert.match(sentry[0].init.headers['x-sentry-auth'], /sentry_key=0123456789abcdef0123456789abcdef/);
    const event = JSON.parse(sentry[0].init.body.split('\n')[2]);
    assert.equal(event.environment, 'production');
    assert.equal(event.tags.request_id, 'req-abc-12345');
    assert.equal(event.exception.values[0].value, 'db exploded secret=abc');
  } finally {
    console.error = orig;
  }
});

test('أخطاء HttpError (4xx) لا تُسجل كأعطال ولا تُرسل', async () => {
  const sentry = [];
  const { base } = await startServer({ env: { SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/42' }, fetchImpl: async (u) => { sentry.push(u); return { ok: true }; } });
  const r = await fetch(`${base}/api/public/shops/no-such-cafe/menu`);
  assert.equal(r.status, 404);
  assert.ok(r.headers.get('x-request-id'));
  assert.equal(sentry.filter((u) => String(u).includes('sentry')).length, 0);
});
