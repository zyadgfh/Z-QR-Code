// Full two-shop isolation matrix (docs/IMPLEMENTATION_PLAN.md §1.2 / arena-remaining-work item 1).
//
// Actor A: the owner of shop A (shop_nile) probing every surface of shop B
// (shop_burger) with `x-shop-id` — every foreign read, update and delete must
// be denied with 403 NO_ACCESS_TO_SHOP, never a guess and never a leak.
//
// Actor B: a limited-staff member of shop B (explicit orders-only perms) —
// role-gated surfaces must answer 403 PERM_REQUIRED / FORBIDDEN inside their
// own shop, while their legitimate own-shop calls (orders, POS menu, inventory
// reads, reservations, sessions, staff alerts) must still pass.
//
// Plus the positive control: the owner of each shop still passes on every
// surface of their own shop. Surfaces: menu, inventory, reservations,
// sessions, staff, reports, exports, notifications, images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { hashPassword } = require('../server/lib/auth');

const NILE = 'shop_nile';
const BURGER = 'shop_burger';
const H = (shopId) => ({ 'x-shop-id': shopId });
const DATE = '2026-12-20';

/** 1×1 transparent PNG — the smallest body POST /uploads accepts. */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** A staff user on shop B whose matrix is orders-only (the limited staff of the matrix). */
async function seedBurgerStaff(db) {
  await db.set('users', 'user_staff_burger', {
    email: 'staff@burger.app',
    password_hash: hashPassword('staff123'),
    role: 'staff',
    created_at: Date.now(),
  });
  await db.set('memberships', 'mem_shop_burger_user_staff_burger', {
    shop_id: BURGER,
    user_id: 'user_staff_burger',
    role: 'staff',
    // the default limited matrix: orders only — no menu, settings, prices,
    // payments and no finance_read/finance_manage
    perms: { orders: true, menu: false, settings: false, prices: false, payments: false },
    created_at: Date.now(),
  });
}

async function setup() {
  const { base, db } = await startServer();
  await seedBurgerStaff(db);
  const nileOwner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const burgerOwner = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const burgerStaff = await login(base, 'staff@burger.app', 'staff123');
  return { base, db, nileOwner, burgerOwner, burgerStaff };
}

/** Every foreign probe is denied the same way, whatever the verb or surface. */
function assertForeignDenied(res, label) {
  assert.equal(res.status, 403, `${label}: expected 403, got ${res.status} ${JSON.stringify(res.json)}`);
  assert.equal(res.json?.error?.code, 'NO_ACCESS_TO_SHOP', `${label}: wrong code`);
}

function assertPermDenied(res, label) {
  assert.equal(res.status, 403, `${label}: expected 403, got ${res.status} ${JSON.stringify(res.json)}`);
  assert.equal(res.json?.error?.code, 'PERM_REQUIRED', `${label}: wrong code`);
}

function assertOwnerDenied(res, label) {
  assert.equal(res.status, 403, `${label}: expected 403, got ${res.status} ${JSON.stringify(res.json)}`);
  assert.equal(res.json?.error?.code, 'FORBIDDEN', `${label}: wrong code`);
}

// ---------------------------------------------------------------- menu ------

test('matrix: menu — foreign read/update/delete denied, own passes, staff limited', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  // shop A → shop B
  assertForeignDenied(
    await api(base, '/api/shop/menu', { token: nileOwner, headers: H(BURGER) }),
    'menu foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/categories/bcat_burgers', {
      token: nileOwner,
      method: 'PUT',
      headers: H(BURGER),
      body: { name: 'Hijacked' },
    }),
    'menu foreign update',
  );
  assertForeignDenied(
    await api(base, '/api/shop/items/bit_classic', { token: nileOwner, method: 'DELETE', headers: H(BURGER) }),
    'menu foreign delete',
  );

  // own shop still passes, with the shop's own data
  const own = await api(base, '/api/shop/menu', { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  const itemIds = (own.json.items || []).map((i) => i.id);
  assert.ok(itemIds.includes('nit_tea'), 'own menu returns own items');
  assert.ok(!itemIds.includes('bit_classic'), 'own menu never mixes the other shop');

  // limited staff on their own shop: no menu editor, POS menu still open
  assertPermDenied(await api(base, '/api/shop/menu', { token: burgerStaff }), 'staff menu editor');
  const pos = await api(base, '/api/shop/pos/menu', { token: burgerStaff });
  assert.equal(pos.status, 200, 'staff POS menu is a legitimate own-shop read');

  // and the staff of B cannot jump to shop A either
  assertForeignDenied(
    await api(base, '/api/shop/menu', { token: burgerStaff, headers: H(NILE) }),
    'staff foreign read',
  );
});

// ------------------------------------------------------------ inventory -----

test('matrix: inventory — foreign read/update/delete denied, own passes, staff reads only', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/inventory', { token: nileOwner, headers: H(BURGER) }),
    'inventory foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/inventory/inv_x', {
      token: nileOwner,
      method: 'PUT',
      headers: H(BURGER),
      body: { stock: 999 },
    }),
    'inventory foreign update',
  );
  assertForeignDenied(
    await api(base, '/api/shop/inventory/inv_x', { token: nileOwner, method: 'DELETE', headers: H(BURGER) }),
    'inventory foreign delete',
  );

  const own = await api(base, '/api/shop/inventory', { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  assert.ok(Array.isArray(own.json.items) && Array.isArray(own.json.units), 'snapshot shape');

  // staff: reads with orders perm, writes need menu perm
  const staffRead = await api(base, '/api/shop/inventory', { token: burgerStaff });
  assert.equal(staffRead.status, 200, 'staff inventory read is legitimate');
  assertPermDenied(
    await api(base, '/api/shop/inventory', {
      token: burgerStaff,
      method: 'POST',
      body: { name: 'Staff item', unit: 'kg', stock: 1, par_level: 0, unit_cost: 10 },
    }),
    'staff inventory write',
  );
});

// --------------------------------------------------------- reservations -----

test('matrix: reservations — foreign create/read/update denied, own passes, staff orders-level', async () => {
  const { base, nileOwner, burgerStaff } = await setup();
  const day = { customer_name: 'زبون العزل', phone: '01012345678', party_size: 2, date: DATE, time: '20:00' };

  assertForeignDenied(
    await api(base, `/api/shop/reservations?date=${DATE}`, { token: nileOwner, headers: H(BURGER) }),
    'reservations foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/reservations', { token: nileOwner, method: 'POST', headers: H(BURGER), body: day }),
    'reservations foreign create',
  );
  assertForeignDenied(
    await api(base, '/api/shop/reservations/r_x', {
      token: nileOwner,
      method: 'PATCH',
      headers: H(BURGER),
      body: { status: 'cancelled' },
    }),
    'reservations foreign update',
  );

  const own = await api(base, `/api/shop/reservations?date=${DATE}`, { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  assert.equal(own.json.table_count, 8, 'own day view reports own shop tables');
  assert.ok(Array.isArray(own.json.reservations));

  // staff has orders perm: own-day read and own create are legitimate
  const staffRead = await api(base, `/api/shop/reservations?date=${DATE}`, { token: burgerStaff });
  assert.equal(staffRead.status, 200, 'staff reservation read is legitimate');
  assert.equal(staffRead.json.table_count, 5, 'staff sees their own shop, not shop A');
  const staffCreate = await api(base, '/api/shop/reservations', {
    token: burgerStaff,
    method: 'POST',
    body: { ...day, customer_name: 'حجز الموظف' },
  });
  assert.equal(staffCreate.status, 201, JSON.stringify(staffCreate.json));
  const staffDay = await api(base, `/api/shop/reservations?date=${DATE}`, { token: burgerStaff });
  assert.ok(
    staffDay.json.reservations.some((r) => r.id === staffCreate.json.id),
    'the reservation landed in shop B only',
  );
});

// ------------------------------------------------------------- sessions -----

test('matrix: sessions — foreign read/close denied, own passes, staff close reaches own shop', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/sessions', { token: nileOwner, headers: H(BURGER) }),
    'sessions foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/sessions/sess_x/close', {
      token: nileOwner,
      method: 'POST',
      headers: H(BURGER),
      body: {},
    }),
    'sessions foreign close',
  );

  const own = await api(base, '/api/shop/sessions', { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  assert.ok(Array.isArray(own.json), 'open sessions list');

  // staff: own list passes; a close of a missing session fails as NOT_FOUND —
  // it reached the own-shop service, i.e. the guard let them in and the
  // lookup stayed scoped to their shop
  const staffList = await api(base, '/api/shop/sessions', { token: burgerStaff });
  assert.equal(staffList.status, 200, 'staff session list is legitimate');
  const staffClose = await api(base, '/api/shop/sessions/sess_missing/close', {
    token: burgerStaff,
    method: 'POST',
    body: {},
  });
  assert.equal(staffClose.status, 404, JSON.stringify(staffClose.json));
  assert.equal(staffClose.json.error.code, 'SESSION_NOT_FOUND');
});

// ---------------------------------------------------------------- staff -----

test('matrix: staff management — foreign read/create/delete denied, owner passes, staff forbidden', async () => {
  const { base, nileOwner, burgerOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/staff', { token: nileOwner, headers: H(BURGER) }),
    'staff foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/staff', {
      token: nileOwner,
      method: 'POST',
      headers: H(BURGER),
      body: { email: 'intruder@burger.app', role: 'staff' },
    }),
    'staff foreign create',
  );
  assertForeignDenied(
    await api(base, '/api/shop/staff/user_staff_burger', {
      token: nileOwner,
      method: 'DELETE',
      headers: H(BURGER),
    }),
    'staff foreign delete',
  );

  // owner of B lists their own team
  const own = await api(base, '/api/shop/staff', { token: burgerOwner });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  const rows = Array.isArray(own.json) ? own.json : own.json.items || [];
  assert.ok(rows.length > 0, 'own staff list is not empty');
  assert.ok(
    rows.every((row) => row.user_id !== 'user_owner_nile'),
    'no user of the other shop in the list',
  );

  // owner-only surface: the limited staff member never reaches it
  assertOwnerDenied(await api(base, '/api/shop/staff', { token: burgerStaff }), 'staff own list');
  assertOwnerDenied(
    await api(base, '/api/shop/staff/user_owner_burger', { token: burgerStaff, method: 'DELETE' }),
    'staff own delete',
  );
});

// -------------------------------------------------------------- reports -----

test('matrix: reports — foreign reads denied, owner passes, staff without finance_read denied', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/reports', { token: nileOwner, headers: H(BURGER) }),
    'reports foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/analytics', { token: nileOwner, headers: H(BURGER) }),
    'analytics foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/finance/report', { token: nileOwner, headers: H(BURGER) }),
    'finance report foreign read',
  );

  const own = await api(base, '/api/shop/reports', { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json));
  const fin = await api(base, '/api/shop/finance/report', { token: nileOwner, headers: H(NILE) });
  assert.equal(fin.status, 200, 'own finance report');

  // staff matrix has no finance_read / finance_manage
  assertPermDenied(await api(base, '/api/shop/reports', { token: burgerStaff }), 'staff reports');
  assertPermDenied(await api(base, '/api/shop/analytics', { token: burgerStaff }), 'staff analytics');
});

// -------------------------------------------------------------- exports -----

test('matrix: exports — foreign reads denied, owner passes, staff denied', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/export', { token: nileOwner, headers: H(BURGER) }),
    'export foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/orders/export', { token: nileOwner, headers: H(BURGER) }),
    'orders export foreign read',
  );

  const own = await api(base, '/api/shop/export', { token: nileOwner, headers: H(NILE) });
  assert.equal(own.status, 200, JSON.stringify(own.json).slice(0, 200));
  assert.ok(own.json.shop, 'own export carries own shop data');

  assertOwnerDenied(await api(base, '/api/shop/export', { token: burgerStaff }), 'staff export');
  assertPermDenied(await api(base, '/api/shop/orders/export', { token: burgerStaff }), 'staff orders export');
});

// --------------------------------------------------------- notifications ----

test('matrix: notifications — foreign register/list/unregister denied, own register lands in own shop', async () => {
  const { base, db, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/staff-alerts', { token: nileOwner, headers: H(BURGER) }),
    'staff-alerts foreign read',
  );
  assertForeignDenied(
    await api(base, '/api/shop/notifications/fcm-token', {
      token: nileOwner,
      method: 'POST',
      headers: H(BURGER),
      body: { token: 'foreign-token-0123456789abcdef' },
    }),
    'fcm foreign register',
  );
  assertForeignDenied(
    await api(base, '/api/shop/notifications/fcm-token?token=foreign-token-0123456789abcdef', {
      token: nileOwner,
      method: 'DELETE',
      headers: H(BURGER),
    }),
    'fcm foreign unregister',
  );

  // own register: the token must be stored against shop A, not shop B
  const ownToken = 'token-of-nile-owner-0123456789';
  const own = await api(base, '/api/shop/notifications/fcm-token', {
    token: nileOwner,
    method: 'POST',
    headers: H(NILE),
    body: { token: ownToken, platform: 'android' },
  });
  assert.equal(own.status, 201, JSON.stringify(own.json));
  const tokens = await db.query('merchant_fcm_tokens', [{ field: 'shop_id', value: NILE }]);
  assert.ok(
    tokens.some((row) => row.token === ownToken),
    'registered token belongs to shop A',
  );
  const leaked = await db.query('merchant_fcm_tokens', [{ field: 'shop_id', value: BURGER }]);
  assert.ok(
    !leaked.some((row) => row.token === ownToken),
    'the token never appears under shop B',
  );

  const staffList = await api(base, '/api/shop/staff-alerts', { token: burgerStaff });
  assert.equal(staffList.status, 200, 'staff alert list is a legitimate own-shop read');
});

// --------------------------------------------------------------- images -----

test('matrix: images — foreign upload/generate denied, owner passes, staff without perms denied', async () => {
  const { base, nileOwner, burgerStaff } = await setup();

  assertForeignDenied(
    await api(base, '/api/shop/uploads', {
      token: nileOwner,
      method: 'POST',
      headers: H(BURGER),
      body: { dataUrl: TINY_PNG },
    }),
    'upload foreign write',
  );
  assertForeignDenied(
    await api(base, '/api/shop/items/nit_tea/generate-image', {
      token: nileOwner,
      method: 'POST',
      headers: H(BURGER),
      body: {},
    }),
    'generate-image foreign write',
  );

  const own = await api(base, '/api/shop/uploads', {
    token: nileOwner,
    method: 'POST',
    headers: H(NILE),
    body: { dataUrl: TINY_PNG },
  });
  assert.equal(own.status, 201, JSON.stringify(own.json));
  // the memory adapter serves /api/files/<id>, the Firestore store
  // /api/public/images/<key> — either way it is a served API path
  assert.ok(typeof own.json.url === 'string' && own.json.url.startsWith('/api/'), 'served image url');

  assertPermDenied(
    await api(base, '/api/shop/uploads', { token: burgerStaff, method: 'POST', body: { dataUrl: TINY_PNG } }),
    'staff upload',
  );
});
