import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, api, ADMIN, NILE_OWNER, BURGER_OWNER, NILE_STAFF } from './helpers.mjs';

/** ويب هوكس المستأجر: توقيع HMAC، محاولات محدودة، وكل محاولة متسجلة */

async function token(base, cred) {
  return (await api(base, '/api/auth/login', { method: 'POST', body: cred })).json.token;
}

function recorder({ ok = true, status = 200 } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return { ok, status };
  };
  return { calls, impl };
}

async function placeOrder(base) {
  return api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
}

test('الطلب الجديد بيبعت حدثًا موقّعًا على رابط المحل', async () => {
  const rec = recorder();
  const { base } = await startServer({ fetchImpl: rec.impl });
  const o = await token(base, NILE_OWNER);

  const saved = await api(base, '/api/shop/webhooks', { method: 'PUT', token: o, body: { url: 'https://example.com/hook' } });
  assert.equal(saved.status, 200);
  assert.ok(saved.json.endpoint.secret);
  const secret = saved.json.endpoint.secret;

  await placeOrder(base);
  await new Promise((r) => setTimeout(r, 200));

  const hook = rec.calls.find((c) => String(c.url).includes('example.com/hook'));
  assert.ok(hook, 'webhook was not called');
  const body = hook.init.body;
  const headers = hook.init.headers;
  assert.equal(headers['x-zqr-event'], 'order.created');
  const expected = crypto.createHmac('sha256', secret).update(`${headers['x-zqr-timestamp']}.${body}`).digest('hex');
  assert.equal(headers['x-zqr-signature'], `sha256=${expected}`);
  assert.equal(JSON.parse(body).shop_id, 'shop_nile');

  const view = await api(base, '/api/shop/webhooks', { token: o });
  assert.equal(view.json.deliveries.length, 1);
  assert.equal(view.json.deliveries[0].status, 'delivered');
  assert.equal(view.json.deliveries[0].attempts, 1);
});

test('رابط بيفشل: ٣ محاولات، المحاولة بتتسجل فاشلة، والمالك بيشوفها', async () => {
  const rec = recorder({ ok: false, status: 500 });
  const { base } = await startServer({ fetchImpl: rec.impl });
  const o = await token(base, NILE_OWNER);
  await api(base, '/api/shop/webhooks', { method: 'PUT', token: o, body: { url: 'https://broken.example/hook' } });

  await placeOrder(base);
  await new Promise((r) => setTimeout(r, 2500));

  assert.equal(rec.calls.filter((c) => String(c.url).includes('broken.example')).length, 3);

  const view = await api(base, '/api/shop/webhooks', { token: o });
  const failed = view.json.deliveries[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 3);
  assert.equal(failed.http_status, 500);
});

test('مفيش ويب هوك = مفيش أي نداء شبكة', async () => {
  const rec = recorder();
  const { base } = await startServer({ fetchImpl: rec.impl });
  await placeOrder(base);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(rec.calls.length, 0);
});

test('تحقق الرابط + العزل: مالك تاني مايشوفش السر، والموظف ممنوع', async () => {
  const { base } = await startServer();
  const o = await token(base, NILE_OWNER);
  const other = await token(base, BURGER_OWNER);
  const staff = await token(base, NILE_STAFF);

  const bad = await api(base, '/api/shop/webhooks', { method: 'PUT', token: o, body: { url: 'not a url' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'BAD_URL');

  await api(base, '/api/shop/webhooks', { method: 'PUT', token: o, body: { url: 'https://example.com/hook' } });

  const otherView = await api(base, '/api/shop/webhooks', { token: other });
  assert.equal(otherView.json.endpoint, null);

  const staffView = await api(base, '/api/shop/webhooks', { token: staff });
  assert.equal(staffView.status, 403);

  // تدوير السر بيغيّر التوقيع
  const before = (await api(base, '/api/shop/webhooks', { token: o })).json.endpoint.secret;
  const rotated = await api(base, '/api/shop/webhooks/rotate', { method: 'POST', token: o, body: {} });
  assert.notEqual(rotated.json.endpoint.secret, before);

  // والحذف بيرجّع الحالة فاضية
  const removed = await api(base, '/api/shop/webhooks', { method: 'DELETE', token: o });
  assert.equal(removed.json.endpoint, null);
});

test('صحة الكافيه: كل الحقول من البيانات المتخزنة', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const shops = (await api(base, '/api/admin/shops', { token: a })).json;
  const nile = shops.find((s) => s.slug === 'nile-cafe');

  const before = await api(base, `/api/admin/shops/${nile.id}/health`, { token: a });
  assert.equal(before.status, 200);
  assert.equal(before.json.shop.id, nile.id);
  assert.ok(before.json.menu.items_total > 0);
  assert.equal(before.json.menu.reachable, true);
  assert.equal(before.json.backup.connected, false);
  assert.equal(before.json.push.subscribed, false);
  assert.ok(['trial', 'active', 'grace', 'suspended'].includes(before.json.subscription.status));

  await placeOrder(base);
  const after = await api(base, `/api/admin/shops/${nile.id}/health`, { token: a });
  assert.ok(after.json.orders.last_order_at > 0);
  assert.ok(after.json.orders.last_order_age_ms >= 0);

  const overview = await api(base, '/api/admin/health', { token: a });
  assert.equal(overview.status, 200);
  assert.ok(overview.json.some((r) => r.shop_id === nile.id && r.menu_reachable === true));

  const ownerTry = await api(base, `/api/admin/shops/${nile.id}/health`, { token: await token(base, NILE_OWNER) });
  assert.equal(ownerTry.status, 403);
});
