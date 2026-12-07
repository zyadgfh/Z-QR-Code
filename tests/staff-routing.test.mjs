import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

test('المالك ينشئ موظفًا بدور cashier دون كشف كلمة المرور', async () => {
  const { base } = await startServer();
  const ownerToken = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await api(base, '/api/shop/staff', {
    token: ownerToken,
    method: 'POST',
    body: {
      email: 'cashier@nile.app',
      phone: '+201001234567',
      display_name: 'كاشير النيل',
      role: 'cashier',
      password: 'cashier123',
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.role, 'cashier');
  assert.equal(created.json.phone, '+201001234567');
  assert.equal(created.json.must_change_password, true);
  assert.equal('password' in created.json, false);
  assert.equal('password_hash' in created.json, false);
});

test('المالك يعدل دور الموظف وهاتفه ثم يعيد تعيين كلمة المرور ويبطل الجلسة القديمة', async () => {
  const { base } = await startServer();
  const ownerToken = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await api(base, '/api/shop/staff', {
    token: ownerToken,
    method: 'POST',
    body: { email: 'barista@nile.app', phone: '01000000001', role: 'barista', password: 'barista123' },
  });
  assert.equal(created.status, 201);
  const userId = created.json.id;
  const oldToken = await login(base, 'barista@nile.app', 'barista123');

  const updated = await api(base, `/api/shop/staff/${userId}`, {
    token: ownerToken,
    method: 'PUT',
    body: { role: 'waiter', phone: '01000000002', display_name: 'ويتر النيل' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.role, 'waiter');
  assert.equal(updated.json.phone, '01000000002');

  const reset = await api(base, `/api/shop/staff/${userId}/reset-password`, {
    token: ownerToken,
    method: 'POST',
    body: { password: 'waiter456' },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.must_change_password, true);
  assert.equal('password' in reset.json, false);

  const oldSession = await api(base, '/api/shop/summary', { token: oldToken });
  assert.equal(oldSession.status, 401);
  const newSession = await api(base, '/api/auth/login', {
    method: 'POST',
    body: { email: 'barista@nile.app', password: 'waiter456' },
  });
  assert.equal(newSession.status, 200);
  assert.equal(newSession.json.user.role, 'waiter');
});

test('المالك لا يستطيع تعطيل آخر مالك عبر إدارة الموظفين', async () => {
  const { base } = await startServer();
  const ownerToken = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const res = await api(base, '/api/shop/staff/user_nile_owner', {
    token: ownerToken,
    method: 'PUT',
    body: { active: false },
  });
  assert.equal(res.status, 404);
});

test('مسار الطلب: الكاشير يقبل ثم الباريستا يعلن الجاهزية فيُنبه الويتر تلقائيًا ثم الويتر يسلم', async () => {
  const { base } = await startServer();
  const ownerToken = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const accounts = [
    ['cashier2@nile.app', 'cashier', 'cashier234'],
    ['barista2@nile.app', 'barista', 'barista234'],
    ['waiter2@nile.app', 'waiter', 'waiter234'],
  ];
  const tokens = {};
  for (const [email, role, password] of accounts) {
    const created = await api(base, '/api/shop/staff', {
      token: ownerToken,
      method: 'POST',
      body: { email, role, password },
    });
    assert.equal(created.status, 201);
    tokens[role] = await login(base, email, password);
  }
  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 2, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(order.status, 201);
  const id = order.json.id;

  const baristaAccept = await api(base, `/api/shop/orders/${id}/accept`, {
    token: tokens.barista,
    method: 'POST',
    body: { eta_minutes: 15 },
  });
  assert.equal(baristaAccept.status, 403);

  const accepted = await api(base, `/api/shop/orders/${id}/accept`, {
    token: tokens.cashier,
    method: 'POST',
    body: { eta_minutes: 15 },
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.accepted_by, 'cashier2@nile.app');
  assert.equal(accepted.json.status, 'preparing');

  // الباريستا يعلن انتهاء التحضير: الحالة تصبح ready والتنبيه يصل الويتر تلقائيًا
  const ready = await api(base, `/api/shop/orders/${id}/stage`, {
    token: tokens.barista,
    method: 'POST',
    body: { stage: 'ready' },
  });
  assert.equal(ready.status, 200);
  assert.equal(ready.json.status, 'ready');
  assert.equal(ready.json.ready_by, 'barista2@nile.app');
  assert.ok(ready.json.pickup_called_at, 'وقت نداء الاستلام يُسجَّل مع الجاهزية');

  const waiterAlerts = await api(base, '/api/shop/staff-alerts', { token: tokens.waiter });
  assert.equal(waiterAlerts.status, 200);
  assert.ok(waiterAlerts.json.some((a) => a.kind === 'pickup_call' && a.order_id === id));

  const cashierAlerts = await api(base, '/api/shop/staff-alerts', { token: tokens.cashier });
  assert.equal(cashierAlerts.status, 200);
  assert.ok(cashierAlerts.json.some((a) => a.kind === 'pickup_call' && a.order_id === id));

  // إعادة النداء يدويًا ممكنة والطلب جاهز
  const reRing = await api(base, `/api/shop/orders/${id}/call-pickup`, {
    token: tokens.barista,
    method: 'POST',
  });
  assert.equal(reRing.status, 201);

  // الباريستا لا يسلّم الطلب بنفسه
  const baristaDone = await api(base, `/api/shop/orders/${id}/stage`, {
    token: tokens.barista,
    method: 'POST',
    body: { stage: 'done' },
  });
  assert.equal(baristaDone.status, 403);

  const done = await api(base, `/api/shop/orders/${id}/stage`, {
    token: tokens.waiter,
    method: 'POST',
    body: { stage: 'done' },
  });
  assert.equal(done.status, 200);
  assert.equal(done.json.delivered_by, 'waiter2@nile.app');

  // التسليم يغلق تنبيه الاستلام
  const afterDone = await api(base, '/api/shop/staff-alerts', { token: tokens.waiter });
  assert.ok(!afterDone.json.some((a) => a.order_id === id));
});
