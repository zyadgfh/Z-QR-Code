import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

test('اشتراك Push يحفظ الدور التشغيلي للحساب', async () => {
  const { base, db } = await startServer();
  const ownerToken = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const created = await api(base, '/api/shop/staff', {
    token: ownerToken,
    method: 'POST',
    body: { email: 'push-barista@nile.app', role: 'barista', password: 'barista123' },
  });
  const staffToken = await login(base, 'push-barista@nile.app', 'barista123');
  const sub = { endpoint: 'https://push.example/barista', keys: { p256dh: 'p', auth: 'a' } };
  const result = await api(base, '/api/shop/push/subscribe', {
    token: staffToken,
    method: 'POST',
    body: { subscription: sub },
  });
  assert.equal(result.status, 200);
  const rows = await db.query('push_subscriptions', [{ field: 'user_id', value: created.json.id }]);
  assert.equal(rows[0].role, 'barista');
});

test('Notifier يحدد الدور المستهدف لكل حدث مع fallback للمالك', async () => {
  const { createNotifier } = await import('../server/lib/notifier.js');
  assert.equal(createNotifier.eventRole('created'), 'cashier');
  assert.equal(createNotifier.eventRole('accepted'), 'barista');
  assert.equal(createNotifier.eventRole('ready'), 'waiter');
  assert.deepEqual(createNotifier.fallbackRoles('ready'), ['owner', 'cashier']);
});
