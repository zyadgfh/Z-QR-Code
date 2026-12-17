// Tenant isolation: a user with two shops must say which shop they mean, a suspended
// membership opens nothing, and the backup restore guards follow the same rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, api, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const NILE_MEM = 'mem_shop_nile_user_owner_nile';
const BURGER_MEM = 'mem_shop_burger_user_owner_nile';

/** يدي مالك كافيه النيل عضوية تانية على برجر سبوت — الحالة اللي العيب ظهر فيها */
const giveSecondShop = (db, extra = {}) =>
  db.set('memberships', BURGER_MEM, {
    shop_id: 'shop_burger',
    user_id: 'user_owner_nile',
    role: 'owner',
    created_at: Date.now(),
    ...extra,
  });

test('a two-shop owner is refused, not guessed, when no shop header arrives', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // قبل العضوية التانية: محل واحد، والطلبات بتشتغل زي ما هي
  const single = await api(base, '/api/shop/orders', { token: t });
  assert.equal(single.status, 200, 'one shop needs no header');

  await giveSecondShop(db);
  const refused = await api(base, '/api/shop/orders', { token: t });
  assert.equal(refused.status, 400, 'the server refuses instead of silently picking a shop');
  assert.equal(refused.json.error.code, 'SHOP_REQUIRED');
});

test('the shop header picks the shop for reads and writes, and shops do not leak into each other', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await giveSecondShop(db);

  const nile = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_nile' } });
  assert.equal(nile.status, 200);
  assert.ok(Array.isArray(nile.json) && nile.json.length > 0, 'the nile shop keeps its demo orders');

  const burger = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_burger' } });
  assert.equal(burger.status, 200);
  assert.equal(burger.json.length, 0, 'the other shop shows its own (empty) list, not nile orders');

  // الكتابة كمان بتحترم الهيدر: طلب على برجر سبوت ما يظهرش في النيل
  const created = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    headers: { 'x-shop-id': 'shop_burger' },
    body: { items: [{ item_id: 'bit_classic', qty: 1 }], service: 'takeaway', payment_method: 'unpaid' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));

  const burgerAfter = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_burger' } });
  assert.equal(burgerAfter.json.length, 1, 'the order landed in the shop the header named');
  const nileAfter = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_nile' } });
  assert.ok(
    nileAfter.json.every((o) => o.id !== created.json.id),
    'and it is nowhere in the other shop'
  );
});

test('a shop the user has no membership in is refused, and a single-shop owner is untouched', async () => {
  const { base } = await startServer();
  const nileOwner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const foreign = await api(base, '/api/shop/orders', { token: nileOwner, headers: { 'x-shop-id': 'shop_burger' } });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.json.error.code, 'NO_ACCESS_TO_SHOP');

  const junk = await api(base, '/api/shop/orders', { token: nileOwner, headers: { 'x-shop-id': '   ' } });
  assert.equal(junk.status, 200, 'an empty header is the same as no header');

  const burgerOwner = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const own = await api(base, '/api/shop/orders', { token: burgerOwner });
  assert.equal(own.status, 200, 'a one-shop owner still works without any header');
});

test('a suspended membership opens nothing, and all-suspended is reported as such', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await giveSecondShop(db, { active: false });

  const suspended = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_burger' } });
  assert.equal(suspended.status, 403);
  assert.equal(suspended.json.error.code, 'NO_ACCESS_TO_SHOP', 'a suspended membership is not a membership');

  const stillWorks = await api(base, '/api/shop/orders', { token: t, headers: { 'x-shop-id': 'shop_nile' } });
  assert.equal(stillWorks.status, 200, 'the active one keeps working');

  await db.set('memberships', NILE_MEM, {
    shop_id: 'shop_nile',
    user_id: 'user_owner_nile',
    role: 'owner',
    created_at: Date.now(),
    active: false,
  });
  const none = await api(base, '/api/shop/orders', { token: t });
  assert.equal(none.status, 403);
  assert.equal(none.json.error.code, 'MEMBERSHIP_INACTIVE');
});

test('backup restore is owner-only', async () => {
  const { base } = await startServer();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const body = { file_id: 'any', mode: 'same_shop', confirm: true };

  const restore = await api(base, '/api/backup/restore', { token: staff, method: 'POST', body });
  assert.equal(restore.status, 403, 'staff never reaches a restore');
  assert.equal(restore.json.error.code, 'FORBIDDEN');

  const status = await api(base, '/api/backup/status', { token: staff });
  assert.equal(status.status, 403, 'nor the backup page');
});

test('backup restore refuses a two-shop owner with no header, and follows the header when given', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const body = { file_id: 'any', mode: 'same_shop', confirm: true };

  await giveSecondShop(db);
  const ambiguous = await api(base, '/api/backup/restore', { token: owner, method: 'POST', body });
  assert.equal(ambiguous.status, 400);
  assert.equal(ambiguous.json.error.code, 'SHOP_REQUIRED');

  // بهيدر واضح بيعدي حارس العزل (وبعدها بيفشل لأن مفيش اتصال درايف/ملف — مش حارس صلاحية)
  const named = await api(base, '/api/backup/restore', { token: owner, method: 'POST', body, headers: { 'x-shop-id': 'shop_burger' } });
  assert.notEqual(named.status, 400);
  assert.notEqual(named.status, 403);
});

test('a suspended membership cannot reach backup either', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await giveSecondShop(db, { active: false });

  const out = await api(base, '/api/backup/restore', {
    token: owner,
    method: 'POST',
    headers: { 'x-shop-id': 'shop_burger' },
    body: { file_id: 'any', mode: 'same_shop', confirm: true },
  });
  assert.equal(out.status, 403);
  assert.equal(out.json.error.code, 'NO_ACCESS_TO_SHOP');
});

// ---------- العميل: نفس القاعدة من ناحية الويب ----------

test('the web client sends the shop header on every shop-scoped request', () => {
  const api = read('client/src/lib/api.ts');
  assert.match(api, /'x-shop-id': shopId/, 'api() sends the chosen shop');
  assert.match(api, /export function authHeaders/, 'and so do the hand-written fetches');

  const manual = [
    'client/src/hooks/useOrdersLive.ts',
    'client/src/lib/signal.ts',
    'client/src/pages/dash/DashLayout.tsx',
    'client/src/pages/dash/DashOrders.tsx',
    'client/src/pages/dash/DashFinance.tsx',
    'client/src/components/BackupCard.tsx',
    'client/src/pages/dash/ImportCsv.tsx',
  ];
  for (const rel of manual) {
    const src = read(rel);
    assert.ok(/\/api\/shop/.test(src), `${rel} talks to the shop API`);
    assert.match(src, /authHeaders\(/, `${rel} must carry the shop header`);
  }
});

test('no client code falls back to the first membership', () => {
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
    );
  const files = walk(path.join(ROOT, 'client/src')).filter((f) => /\.(ts|tsx)$/.test(f));
  const offenders = files.filter((f) => /memberships\[0\]/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(offenders.map((f) => path.relative(ROOT, f)), [], 'use currentMembership() instead of memberships[0]');
});

test('the shop is chosen from active memberships only, and one shop needs no choice', async () => {
  const store = read('client/src/stores/auth.ts');
  assert.match(store, /m\.active !== false/, 'suspended memberships are filtered out');
  assert.match(store, /list\.length === 1 \? list\[0\]\.shop_id : null/, 'a single shop is chosen automatically');
  assert.match(store, /SHOP_KEY/, 'the choice is remembered across reloads');
});
