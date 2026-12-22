// SEC-12: سياسة المحتوى مفروضة (مش تقريرية) على صفحات Vercel وعلى الخادم، وبنفس النص.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startServer, raw } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { contentSecurityPolicy } = require('../server/lib/csp.js');
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const parse = (csp) => Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));

const everyPage = JSON.parse(read('vercel.json')).headers.find((h) => h.source === '/(.*)').headers;

test('vercel.json: الترويسة مفروضة، ومفيش نسخة تقريرية، والنص هو نص الخادم', () => {
  const keys = everyPage.map((h) => h.key.toLowerCase());
  assert.ok(!keys.includes('content-security-policy-report-only'));
  assert.equal(everyPage.find((h) => h.key === 'Content-Security-Policy').value, contentSecurityPolicy());
});

test('السياسة: السكربت من الموقع بس، بلا unsafe-eval ولا unsafe-inline ولا نطاقات واسعة', () => {
  const p = parse(contentSecurityPolicy());
  assert.deepEqual(p['script-src'], ["'self'"]);
  assert.deepEqual(p['default-src'], ["'self'"]);
  assert.deepEqual(p['object-src'], ["'none'"]);
  assert.deepEqual(p['frame-ancestors'], ["'none'"]);
  assert.deepEqual(p['connect-src'], ["'self'", 'https://firestore.googleapis.com', 'http://*:9100']);
  assert.ok(!contentSecurityPolicy().includes('unsafe-eval'));
});

test('الخادم بيبعت نفس السياسة، والفرق الوحيد frame-ancestors', async () => {
  const { base } = await startServer();
  const r = await raw(base, '/api/health');
  assert.equal(r.headers['content-security-policy'], contentSecurityPolicy({ frameAncestors: "'self'" }));
  assert.equal(r.headers['content-security-policy-report-only'], undefined);
});

test('الصفحة متوافقة مع السياسة: مفيش سكربت تنفيذي مكتوب جوه index.html', () => {
  const scripts = [...read('client/index.html').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length);
  for (const [, attrs, body] of scripts)
    assert.ok(/application\/ld\+json/.test(attrs) || (/\bsrc="\//.test(attrs) && !body.trim()), attrs);
  assert.ok(!/\son\w+="/.test(read('client/index.html')), 'مفيش معالجات أحداث في الـ HTML');
});

test('شاشة المطبخ: عنوان جسر الطابعة المقترح على المنفذ المسموح', () => {
  const kds = read('client/src/pages/dash/KitchenDisplay.tsx');
  const [, url] = kds.match(/placeholder="(http:[^"]+)"/);
  assert.equal(new URL(url).port, '9100');
});
