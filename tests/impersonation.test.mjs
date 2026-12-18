import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, raw, ADMIN, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

/** انتحال دعم مسجَّل: جلسة قراءة فقط، محل واحد، وبتنتهي، ومسجلة في تدقيق المحل */

async function token(base, cred) {
  return (await api(base, '/api/auth/login', { method: 'POST', body: cred })).json.token;
}

async function startImp(base, admin, shopId, body = {}) {
  return api(base, `/api/admin/shops/${shopId}/impersonate`, { method: 'POST', token: admin, body });
}

test('جلسة دعم: توكن قراءة فقط على محل واحد، وبتنتهي', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');
  const burger = shops.find((s) => s.slug === 'burger-spot');

  const started = await startImp(base, a, nile.id, { minutes: 15, reason: 'مساعده في المنيو' });
  assert.equal(started.status, 201);
  assert.ok(started.json.token);
  assert.equal(started.json.session.shop_id, nile.id);
  assert.equal(started.json.session.minutes, 15);
  assert.equal(started.json.session.active, true);

  const imp = started.json.token;

  // القراءة شغالة، والرد بيقول إنه جلسة دعم
  const read = await raw(base, '/api/shop/audit', { headers: { authorization: `Bearer ${imp}` } });
  assert.equal(read.status, 200);
  assert.equal(read.headers['x-impersonation'], 'read-only');

  // المحل بيجي من التوكن: x-shop-id لمحل تاني بيتجاهل
  const me = await api(base, '/api/auth/me', { token: imp, headers: { 'x-shop-id': burger.id } });
  assert.equal(me.status, 200);
  assert.equal(me.json.memberships.length, 1);
  assert.equal(me.json.memberships[0].shop.id, nile.id);
  assert.equal(me.json.impersonation.shop_id, nile.id);
  assert.equal(me.json.impersonation.admin_email, ADMIN.email);

  // الكتابة مرفوضة
  const write = await api(base, '/api/shop/support/tickets', {
    method: 'POST',
    token: imp,
    body: { subject: 'من جلسة الدعم', body: 'المفروض تترفض' },
  });
  assert.equal(write.status, 403);
  assert.equal(write.json.error.code, 'IMPERSONATION_READ_ONLY');

  // توكن الانتحال ما بيفتحش مسارات المنصة
  const adminTry = await api(base, '/api/admin/overview', { token: imp });
  assert.equal(adminTry.status, 401);

  // البداية مسجلة في تدقيق المحل — المالك بيشوفها
  const audit = await api(base, '/api/shop/audit', { token: o });
  const start = audit.json.find((e) => e.action === 'support.impersonation.start');
  assert.ok(start, 'start event missing from the shop audit log');
  assert.equal(start.email, ADMIN.email);
  assert.match(start.detail, /15 min/);

  // القائمة اللي المالك بيشوفها فيها الجلسة ومدةها
  const access = await api(base, '/api/shop/support/access', { token: o });
  assert.equal(access.status, 200);
  assert.equal(access.json.length, 1);
  assert.equal(access.json[0].id, started.json.session.id);

  // الإنهاء: التوكن يبطل فورًا، والنهاية بمدةها تتسجل
  const ended = await api(base, `/api/admin/impersonation/${started.json.session.id}/end`, { method: 'POST', token: a });
  assert.equal(ended.status, 200);
  assert.ok(ended.json.ended_at >= ended.json.started_at);
  assert.ok(ended.json.duration_ms >= 0);

  const after = await api(base, '/api/shop/audit', { token: imp });
  assert.equal(after.status, 401);
  assert.equal(after.json.error.code, 'IMPERSONATION_ENDED');

  const audit2 = await api(base, '/api/shop/audit', { token: o });
  assert.ok(audit2.json.some((e) => e.action === 'support.impersonation.end'));
});

test('الجلسة بتنتهي بوقتها: بعد expires_at التوكن بيترفض', async () => {
  const { base, db } = await startServer();
  const a = await token(base, ADMIN);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');
  const started = await startImp(base, a, nile.id, { minutes: 5 });
  const imp = started.json.token;

  // نقدّم الانتهاء بدل ما نستنى 5 دقايق
  await db.update('impersonation_sessions', started.json.session.id, { expires_at: Date.now() - 1000 });

  const res = await api(base, '/api/shop/audit', { token: imp });
  assert.equal(res.status, 401);
  assert.equal(res.json.error.code, 'IMPERSONATION_EXPIRED');

  const row = await db.get('impersonation_sessions', started.json.session.id);
  assert.ok(row.ended_at, 'expired session should be closed lazily');
  assert.equal(row.ended_reason, 'expired');
});

test('مدة الجلسة محدودة: أقصى 60 دقيقة وأقل من دقيقة بترجع للافتراضي', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');

  const tooLong = await startImp(base, a, nile.id, { minutes: 100000 });
  assert.equal(tooLong.json.session.minutes, 60);
  const zero = await startImp(base, a, nile.id, { minutes: 0 });
  assert.equal(zero.json.session.minutes, 1);
  const none = await startImp(base, a, nile.id, {});
  assert.equal(none.json.session.minutes, 20);
});

test('الأدمن بس اللي يفتح جلسة دعم، والمحل لازم يكون موجود', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');

  const ownerTry = await startImp(base, o, nile.id, { minutes: 10 });
  assert.equal(ownerTry.status, 403);

  const missing = await startImp(base, a, 'shop_does_not_exist', { minutes: 10 });
  assert.equal(missing.status, 404);

  const list = await api(base, `/api/admin/impersonation?shop_id=${nile.id}`, { token: a });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.json));
});

test('جلسات الدعم على محل تاني ما تظهرش لمالك المحل', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);
  const burgerOwner = await token(base, BURGER_OWNER);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');

  await startImp(base, a, nile.id, { minutes: 10 });

  const nileAccess = await api(base, '/api/shop/support/access', { token: o });
  assert.equal(nileAccess.json.length, 1);
  const burgerAccess = await api(base, '/api/shop/support/access', { token: burgerOwner });
  assert.equal(burgerAccess.json.length, 0);

  // وسجل تدقيق المحل التاني ما فيهوش الحدث
  const burgerAudit = await api(base, '/api/shop/audit', { token: burgerOwner });
  assert.ok(!burgerAudit.json.some((e) => e.action === 'support.impersonation.start'));
});
