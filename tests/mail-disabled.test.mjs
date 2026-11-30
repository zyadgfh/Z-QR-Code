import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

test('email services remain disabled with legacy credentials and never log reset secrets', async () => {
  const { base } = await startServer({ env: {
    RESEND_API_KEY: 'legacy', MAIL_FROM: 'sender@example.com',
    MAIL_MAILER: 'smtp', MAIL_HOST: 'smtp.example.com', MAIL_PORT: '587',
    MAIL_USERNAME: 'user', MAIL_PASSWORD: 'legacy-password',
  } });
  const calls = [];
  const logs = [];
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error('Unexpected external request'); };
  console.log = (...args) => logs.push(args.join(' '));
  try {
    const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    const changed = await api(base, '/api/auth/password', { method: 'PUT', token: owner,
      body: { current_password: NILE_OWNER.password, new_password: 'newpass123' } });
    assert.equal(changed.status, 200);
    const request = await api(base, '/api/auth/request-reset', { method: 'POST', body: { email: NILE_OWNER.email } });
    assert.equal(request.status, 503);
    const admin = await login(base, 'admin@qrmenu.app', 'admin123');
    const paid = await api(base, '/api/admin/shops/shop_nile/mark-paid', { method: 'POST', token: admin });
    assert.equal(paid.status, 200);
    const reset = await api(base, '/api/admin/shops/shop_nile/reset-owner-password', {
      method: 'POST', token: admin, body: { password: 'safepass123' },
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.password, 'safepass123');
    assert.deepEqual(calls, []);
    assert.equal(logs.some((line) => /mail:console|safepass123|newpass123/.test(line)), false);
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
  }
});
