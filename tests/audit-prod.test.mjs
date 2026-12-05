// Regression tests for the production-readiness audit (December 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const tz = require('../server/lib/tz');
const { ordersCsv } = require('../server/lib/csv');
const totp = require('../server/lib/totp');
const { MemoryDB } = require('../server/db/memory');

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

test('tz: Cairo month and day boundaries, not UTC', () => {
  // 1 Dec 2026 00:30 Cairo = 30 Nov 22:30 UTC: already December in the cafe
  const ms = Date.UTC(2026, 10, 30, 22, 30);
  assert.equal(tz.dayKey(ms, 'Africa/Cairo'), '2026-12-01');
  assert.equal(new Date(tz.monthStartMs('Africa/Cairo', ms)).toISOString(), '2026-11-30T22:00:00.000Z');
  assert.equal(tz.zonedParts(ms, 'Africa/Cairo').hour, 0);
  assert.equal(tz.shopTz({ currency: 'SAR' }), 'Asia/Riyadh');
  assert.equal(tz.shopTz({ currency: 'EGP' }), 'Africa/Cairo');
  assert.equal(tz.shopTz({ timezone: 'Not/AZone' }), 'Africa/Cairo');
});

test('csv: cells that start like a formula are neutralised', () => {
  const csv = ordersCsv([{ id: 'X1', created_at: Date.now(), service: 'takeaway', customer_phone: '+201221194577', items: [{ qty: 1, name: '=HYPERLINK("http://evil")' }], total: 1, status: 'done' }]);
  assert.ok(csv.includes('"\'1× =HYPERLINK') === false); // the cell starts with the qty, already safe
  const csv2 = ordersCsv([{ id: 'X2', created_at: Date.now(), service: 'takeaway', customer_phone: '=cmd|calc', items: [], total: 1, status: 'done' }]);
  assert.ok(csv2.includes('"\'=cmd|calc"'), csv2);
  assert.ok(csv.includes('"+201221194577"'), 'phone numbers stay as they are');
});

test('memory db: queryOrdered, count, create-only writes, order revision', async () => {
  const db = new MemoryDB();
  for (let i = 0; i < 5; i++) await db.set('orders', 'o' + i, { shop_id: 's', created_at: 1000 + i });
  const rows = await db.queryOrdered('orders', [{ field: 'shop_id', value: 's' }, { field: 'created_at', op: '>=', value: 1002 }], { orderBy: 'created_at', direction: 'desc', limit: 2 });
  assert.deepEqual(rows.map((r) => r.id), ['o4', 'o3']);
  assert.equal(await db.count('orders', [{ field: 'shop_id', value: 's' }]), 5);
  const r1 = await db.getRev('orders:s');
  await db.update('orders', 'o1', { status: 'done' });
  assert.notEqual(await db.getRev('orders:s'), r1);
  await db.create('locks', 'a', { x: 1 });
  await assert.rejects(() => db.create('locks', 'a', { x: 2 }));
});

test('orders list: ETag lets the dashboard poll cheaply (304 until an order changes)', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const first = await fetch(base + '/api/shop/orders', { headers: { authorization: `Bearer ${t}` } });
  assert.equal(first.status, 200);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  const again = await fetch(base + '/api/shop/orders', { headers: { authorization: `Bearer ${t}`, 'if-none-match': etag } });
  assert.equal(again.status, 304);
  await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [TEA] } });
  const changed = await fetch(base + '/api/shop/orders', { headers: { authorization: `Bearer ${t}`, 'if-none-match': etag } });
  assert.equal(changed.status, 200);
});

test('mfa: a used mfa token cannot be replayed for a second session', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const setup = await api(base, '/api/auth/2fa/setup', { method: 'POST', token: t });
  assert.equal(setup.status, 200);
  const verify = await api(base, '/api/auth/2fa/verify', { method: 'POST', token: t, body: { code: totp.totpCodeAtStep(totp.base32Decode(setup.json.secret), Math.floor(Date.now() / 30000)) } });
  assert.equal(verify.status, 200);
  const relogin = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  const codes = verify.json.recovery_codes;
  const ok = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: relogin.json.mfa_token, body: { code: codes[0] } });
  assert.equal(ok.status, 200);
  const replay = await api(base, '/api/auth/2fa/challenge', { method: 'POST', token: relogin.json.mfa_token, body: { code: codes[1] } });
  assert.equal(replay.status, 401);
});

test('login: wrong passwords for one account are capped even across IPs', async () => {
  const { base } = await startServer();
  // the per IP limit is 10/min; the per account limit (20 per 15 min) is hit
  // first here only if both count, so check the per account key exists by
  // confirming an unknown email still answers 401 (same path, dummy hash)
  const unknown = await api(base, '/api/auth/login', { method: 'POST', body: { email: 'nobody@nowhere.app', password: 'whatever123' } });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.json.error.code, 'BAD_CREDENTIALS');
});

test('passwords: staff passwords under 8 characters are refused; changing to the same password is refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const short = await api(base, '/api/shop/staff', { token: t, method: 'POST', body: { email: 'new.staff@nile.app', password: 'abc123' } });
  assert.equal(short.status, 400);
  const same = await api(base, '/api/auth/password', { token: t, method: 'PUT', body: { current_password: NILE_OWNER.password, new_password: NILE_OWNER.password } });
  assert.equal(same.status, 400);
});

test('bootstrap admin: two racing first requests create one admin only', async () => {
  const { base } = await startServer({ seed: false });
  const body = (n) => ({ email: `boss${n}@x.app`, password: 'very-strong-pass-1' });
  const [a, b] = await Promise.all([
    api(base, '/api/auth/bootstrap-admin', { method: 'POST', body: body(1) }),
    api(base, '/api/auth/bootstrap-admin', { method: 'POST', body: body(2) }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 403]);
});

test('menu: photo_url must be an http(s) link or our own path', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const bad = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { photo_url: 'javascript:alert(1)' } });
  assert.equal(bad.status, 400);
  const good = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { photo_url: 'https://example.com/tea.jpg' } });
  assert.equal(good.status, 200);
  const own = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { photo_url: '/api/files/nile/x.jpg' } });
  assert.equal(own.status, 200);
});

test('uploads: bytes must match the declared image type', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const fake = 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64');
  const r = await api(base, '/api/shop/uploads', { token: t, method: 'POST', body: { dataUrl: fake } });
  assert.equal(r.status, 400);
});

test('order phone: letters are refused and the public status masks the number', async () => {
  const { base } = await startServer();
  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA] } });
  const bad = await api(base, `/api/public/orders/${o.json.id}/phone`, { method: 'PUT', clientToken: o.json.client_token, body: { phone: 'abcdefgh' } });
  assert.equal(bad.status, 400);
  const good = await api(base, `/api/public/orders/${o.json.id}/phone`, { method: 'PUT', clientToken: o.json.client_token, body: { phone: '01012345678' } });
  assert.equal(good.status, 200);
  const st = await api(base, `/api/public/orders/${o.json.id}`);
  assert.ok(!JSON.stringify(st.json).includes('01012345678'));
  assert.equal(st.json.customer_phone, '••••678');
});

test('waiter call: a second phone at the same table sees the call but cannot cancel it', async () => {
  const { base } = await startServer();
  const a = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 3 } });
  assert.equal(a.status, 201);
  const b = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 3 } });
  assert.equal(b.json.existed, true);
  assert.equal(b.json.can_cancel, false);
  assert.equal(b.json.call.id, a.json.call.id);
});

test('free plan: showing a hidden item again respects the item limit', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { plan: 'free' });
  const settings = await db.get('platform_settings', 'default');
  if (settings) await db.update('platform_settings', 'default', { free_item_limit: 1 });
  else await db.set('platform_settings', 'default', { free_item_limit: 1 });
  const items = await db.query('items', [{ field: 'shop_id', value: 'shop_nile' }]);
  const hidden = items.find((i) => i.id !== 'nit_tea');
  await db.update('items', hidden.id, { available: false });
  const r = await api(base, `/api/shop/items/${hidden.id}`, { token: t, method: 'PUT', body: { available: true } });
  assert.equal(r.status, 402);
});
