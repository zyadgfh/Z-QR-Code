// SEC-14: جلسة لوحة الويب في كوكي HttpOnly، وتطبيقات الموبايل وأي عميل بهيدر Authorization زي ما هي.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startServer, raw, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp.js');
const ROOT = path.resolve(import.meta.dirname, '..');
const NAME = '__Host-qm_session';
const SAME = { 'sec-fetch-site': 'same-origin' };

async function call(base, url, { method = 'GET', headers = {}, body } = {}) {
  const r = await raw(base, url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = JSON.parse(r.buffer.toString('utf8')); } catch { /* بلا JSON */ }
  return { status: r.status, json, headers: r.headers, setCookie: (r.headers['set-cookie'] || [])[0] || '' };
}
const pair = (setCookie) => setCookie.split(';')[0];
const webLogin = (base, creds) =>
  call(base, '/api/auth/login', { method: 'POST', headers: { 'x-session-mode': 'cookie' }, body: creds });

test('دخول الويب: كوكي HttpOnly + Secure + SameSite=Lax، والتوكن مش في الرد', async () => {
  const { base } = await startServer();
  const r = await webLogin(base, NILE_OWNER);
  assert.equal(r.status, 200);
  assert.equal(r.json.token, undefined, 'التوكن مايوصلش لـ JS');
  assert.equal(r.json.session, 'cookie');
  assert.equal(r.json.user.email, NILE_OWNER.email);
  assert.match(r.setCookie, new RegExp(`^${NAME}=[\\w-]+\\.[\\w-]+\\.[\\w-]+;`));
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=43200']) assert.ok(r.setCookie.includes(attr), attr);
  assert.ok(!/domain=/i.test(r.setCookie), 'بلا Domain (شرط __Host-)');
  assert.equal(r.headers['cache-control'], 'no-store');

  const me = await call(base, '/api/auth/me', { headers: { cookie: pair(r.setCookie), ...SAME } });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, NILE_OWNER.email);
  assert.equal((await call(base, '/api/shop/orders', { headers: { cookie: `a=1; ${pair(r.setCookie)}; b=2`, ...SAME } })).status, 200);
});

test('الموبايل: الدخول من غير الهيدر بيرجع التوكن في JSON بلا أي كوكي، وBearer شغال', async () => {
  const { base } = await startServer();
  const r = await call(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['token', 'user']);
  assert.equal(r.setCookie, '');
  // تطبيق الموبايل مابيبعتش Origin ولا Sec-Fetch: مالوش علاقة بفحص المصدر
  const auth = { authorization: `Bearer ${r.json.token}` };
  assert.equal((await call(base, '/api/auth/me', { headers: auth })).status, 200);
  const line = await call(base, '/api/shop/settings', { method: 'PUT', headers: auth, body: { table_count: 9 } });
  assert.notEqual(line.status, 401);
  const pw = await call(base, '/api/auth/password', { method: 'PUT', headers: auth, body: { current_password: NILE_OWNER.password, new_password: 'brand-new-pass-1' } });
  assert.equal(pw.status, 200);
  assert.ok(pw.json.token, 'التوكن الجديد بيرجع في JSON زي الأول');
  assert.equal(pw.setCookie, '');
});

test('هيدر Authorization بيكسب الكوكي دايمًا، حتى لو توكنه بايظ', async () => {
  const { base } = await startServer();
  const owner = pair((await webLogin(base, NILE_OWNER)).setCookie);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const me = await call(base, '/api/auth/me', { headers: { cookie: owner, authorization: `Bearer ${staff}`, ...SAME } });
  assert.equal(me.json.user.email, NILE_STAFF.email);
  const bad = await call(base, '/api/auth/me', { headers: { cookie: owner, authorization: 'Bearer broken', ...SAME } });
  assert.equal(bad.status, 401);
});

test('CSRF: الكوكي من موقع تاني مالوش قيمة، ومن أصل مسموح في CORS_ORIGIN شغال', async () => {
  const { base } = await startServer({ env: { CORS_ORIGIN: 'https://app.example.com' } });
  const cookie = pair((await webLogin(base, NILE_OWNER)).setCookie);
  const write = (headers) => call(base, '/api/auth/logout-all', { method: 'POST', headers: { cookie, ...headers } });
  assert.equal((await write({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })).status, 401);
  assert.equal((await write({ 'sec-fetch-site': 'same-site', origin: 'https://sub.example' })).status, 401);
  assert.equal((await write({ origin: 'https://evil.example' })).status, 401, 'متصفح قديم بلا Sec-Fetch-Site');
  assert.equal((await write({})).status, 401, 'كتابة بلا أي دليل على المصدر');
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie, 'sec-fetch-site': 'cross-site' } })).status, 401);
  assert.equal((await write({ origin: base })).status, 200, 'متصفح قديم من نفس الأصل');
  assert.equal((await write({ 'sec-fetch-site': 'same-site', origin: 'https://app.example.com' })).status, 200);
  assert.equal((await write(SAME)).status, 200);
});

test('الخروج بيقفل الجلسة على الخادم وبيمسح الكوكي، وطلب خارجي مايقدرش يخرّج حد', async () => {
  const { base } = await startServer();
  const cookie = pair((await webLogin(base, NILE_OWNER)).setCookie);
  const forged = await call(base, '/api/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', cookie } });
  assert.equal(forged.setCookie, '');
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie, ...SAME } })).status, 200);

  const out = await call(base, '/api/auth/logout', { method: 'POST', headers: { cookie, ...SAME } });
  assert.equal(out.status, 200);
  assert.match(out.setCookie, new RegExp(`^${NAME}=; Max-Age=0;`));
  // نسخة مسروقة من الكوكي ماتنفعش بعد الخروج
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie, ...SAME } })).status, 401);
});

test('تغيير كلمة السر و2FA بيجددوا الكوكي، والقديم بيموت، والتوكن مابيظهرش', async () => {
  const { base } = await startServer();
  const first = pair((await webLogin(base, NILE_OWNER)).setCookie);
  const pw = await call(base, '/api/auth/password', { method: 'PUT', headers: { cookie: first, ...SAME }, body: { current_password: NILE_OWNER.password, new_password: 'brand-new-pass-1' } });
  assert.equal(pw.status, 200);
  assert.equal(pw.json.token, undefined);
  const second = pair(pw.setCookie);
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie: first, ...SAME } })).status, 401);
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie: second, ...SAME } })).status, 200);

  const setup = await call(base, '/api/auth/2fa/setup', { method: 'POST', headers: { cookie: second, ...SAME }, body: {} });
  assert.equal(setup.status, 200);
  const verify = await call(base, '/api/auth/2fa/verify', { method: 'POST', headers: { cookie: second, ...SAME }, body: { code: totp.generate(setup.json.secret) } });
  assert.equal(verify.status, 200);
  assert.equal(verify.json.token, undefined);
  assert.equal(verify.json.recovery_codes.length, 8);
  assert.equal((await call(base, '/api/auth/me', { headers: { cookie: pair(verify.setCookie), ...SAME } })).status, 200);

  // دخول بخطوتين من الويب: توكن الخطوة التانية في الهيدر حتى لو فيه كوكي قديم، والجلسة في كوكي
  const step1 = await webLogin(base, { ...NILE_OWNER, password: 'brand-new-pass-1' });
  assert.equal(step1.json.mfa_required, true);
  assert.equal(step1.setCookie, '', 'مفيش جلسة قبل الكود');
  const step2 = await call(base, '/api/auth/2fa/challenge', {
    method: 'POST',
    headers: { 'x-session-mode': 'cookie', authorization: `Bearer ${step1.json.mfa_token}`, cookie: second, ...SAME },
    body: { code: verify.json.recovery_codes[0] },
  });
  assert.equal(step2.status, 200);
  assert.equal(step2.json.token, undefined);
  assert.equal((await call(base, '/api/shop/orders', { headers: { cookie: pair(step2.setCookie), ...SAME } })).status, 200);
});

test('تاب الدعم: توكن الانتحال في الهيدر بيشتغل جنب كوكي الأدمن، ولسه للقراءة بس', async () => {
  const { base, db } = await startServer();
  const cookie = pair((await webLogin(base, ADMIN)).setCookie);
  const [shop] = await db.query('shops', [{ field: 'slug', value: 'nile-cafe' }]);
  const start = await call(base, `/api/admin/shops/${shop.id}/impersonate`, { method: 'POST', headers: { cookie, ...SAME }, body: { minutes: 15, reason: 'مراجعة مشكلة' } });
  assert.ok(start.json.token, `${start.status}`);
  const tab = { cookie, authorization: `Bearer ${start.json.token}`, ...SAME };
  assert.equal((await call(base, '/api/shop/orders', { headers: tab })).headers['x-impersonation'], 'read-only');
  assert.equal((await call(base, '/api/shop/settings', { method: 'PUT', headers: tab, body: { table_count: 3 } })).json.error.code, 'IMPERSONATION_READ_ONLY');
});

test('واجهة الويب: مفيش توكن جلسة بيتكتب في التخزين، وكل طلب يدوي للوحة معاه الكوكي', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = walk(path.join(ROOT, 'client/src')).filter((f) => /\.tsx?$/.test(f));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const rel = path.relative(ROOT, f);
    assert.ok(!/setItem\(\s*['"]qm-token/.test(src), `${rel} بيحفظ التوكن`);
    for (const m of src.matchAll(/fetch\(`\$\{(?:API_BASE|BASE)\}\/api\/(?:shop|admin|auth\/me|auth\/logout)[^`]*`[\s\S]{0,60}/g))
      assert.match(m[0], /credentials: 'include'/, `${rel}: ${m[0].slice(0, 80)}`);
  }
  const store = fs.readFileSync(path.join(ROOT, 'client/src/stores/auth.ts'), 'utf8');
  assert.match(store, /localStorage\.removeItem\('qm-token'\)/, 'نسخة الإصدار القديم بتتمسح');
  assert.match(store, /\/api\/auth\/logout/, 'الخروج بينادي الخادم');
});
