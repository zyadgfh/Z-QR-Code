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
    body: { role: 'waiter', phone: '01000000002', display_name: 'نادل النيل' },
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
