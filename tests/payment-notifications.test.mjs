import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, ADMIN, NILE_OWNER, login } from './helpers.mjs';

test('FCM token محصور بأدمن المنصة، والإشعار يسجل دون كشف التوكن', async () => {
  const { base, db } = await startServer({ env: { SUPPORT_WHATSAPP_NUMBER: '201000000000' } });
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const denied = await api(base, '/api/admin/notifications/fcm-token', { token: owner, method: 'POST', body: { token: 'x'.repeat(40), platform: 'android' } });
  assert.equal(denied.status, 403);
  const registered = await api(base, '/api/admin/notifications/fcm-token', { token: admin, method: 'POST', body: { token: 'fcm-test-token-'.padEnd(40, 'x'), platform: 'android' } });
  assert.equal(registered.status, 201);
  assert.equal(registered.json.token, undefined);

  const proof = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const created = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: { filename: 'receipt.png', mime: 'image/png', base64: proof } } });
  assert.equal(created.status, 201);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const inbox = await api(base, '/api/admin/notifications', { token: admin });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.json.items.length, 1);
  assert.equal(inbox.json.items[0].body.includes('fcm-test-token'), false);

  const escalation = await api(base, `/api/admin/payment-requests/${created.json.id}/escalation-whatsapp`, { token: admin });
  assert.equal(escalation.status, 200);
  assert.equal(escalation.json.url, null);
  await db.update('payment_requests', created.json.id, { created_at: Date.now() - 25 * 60 * 60 * 1000 });
  const staleEscalation = await api(base, `/api/admin/payment-requests/${created.json.id}/escalation-whatsapp`, { token: admin });
  assert.equal(staleEscalation.status, 200);
  assert.match(staleEscalation.json.url, /^https:\/\/wa\.me\/201000000000\?text=/);
  assert.equal(staleEscalation.json.url.includes(created.json.id), true);
  const staleList = await api(base, '/api/admin/payment-requests/stale', { token: admin });
  assert.equal(staleList.status, 200);
  assert.equal(staleList.json.items[0].id, created.json.id);
  assert.equal(staleList.json.items[0].proof_storage_key, undefined);
});
