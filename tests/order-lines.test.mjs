// Per-line status inside an order: the cashier or kitchen moves one dish at a time,
// the order follows its lines, and a line is never deleted or un-served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const orderById = async (base, token, id) => {
  const list = await api(base, '/api/shop/orders', { token });
  const rows = Array.isArray(list.json) ? list.json : (list.json && list.json.orders) || [];
  return rows.find((o) => o.id === id);
};

const posOrder = async (base, token, items, extra = {}) => {
  const created = await api(base, '/api/shop/orders/pos', {
    token,
    method: 'POST',
    body: { items, service: 'takeaway', payment_method: 'unpaid', ...extra },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json.id;
};

const setLine = (base, token, id, index, status, extra = {}) =>
  api(base, `/api/shop/orders/${id}/lines/${index}/status`, { token, method: 'POST', body: { status, ...extra } });

const voidLine = (base, token, id, index, reason) =>
  api(base, `/api/shop/orders/${id}/lines/${index}/void`, { token, method: 'POST', body: { reason } });

// شاي على البار + كنافة على الحلويات: سطران في محطتين مختلفتين
const TWO_LINES = [
  { item_id: 'nit_tea', qty: 1 },
  { item_id: 'nit_kunafa', qty: 1 },
];

const addStaff = async (base, ownerToken, email, role) => {
  const r = await api(base, '/api/shop/staff', {
    token: ownerToken,
    method: 'POST',
    body: { email, password: 'staff12345', role },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return login(base, email, 'staff12345');
};

test('a new order starts with every line pending and the order pending', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const order = await orderById(base, t, id);
  assert.deepEqual(order.items.map((i) => i.status), ['pending', 'pending']);
  assert.equal(order.status, 'pending');
  assert.ok(order.items.every((i) => i.served_at === null && i.voided_at === null));
});

test('lines move forward one at a time and the order follows them', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const first = await setLine(base, t, id, 0, 'preparing');
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.items[0].status, 'preparing');
  assert.equal(first.json.items[1].status, 'pending', 'the other line is untouched');
  assert.equal(first.json.status, 'preparing', 'the order is preparing once a line is');
  assert.ok(first.json.accepted_at, 'starting a line stamps accepted_at');

  const readyOne = await setLine(base, t, id, 0, 'ready');
  assert.equal(readyOne.json.status, 'preparing', 'one ready line does not make the order ready');

  // القفز للأمام مسموح: الكاشير بيسلّم الشاي من غير ما يعدي بمرحلة التحضير
  const readyBoth = await setLine(base, t, id, 1, 'ready');
  assert.equal(readyBoth.json.status, 'ready', 'the order is ready when its lines are');
  assert.ok(readyBoth.json.pickup_called_at, 'the order going ready rings the waiter');
});

test('a served line does not close the order, the last one does', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);
  await setLine(base, t, id, 0, 'ready');
  await setLine(base, t, id, 1, 'ready');

  const partial = await setLine(base, t, id, 0, 'served');
  assert.equal(partial.status, 200);
  assert.equal(partial.json.items[0].status, 'served');
  assert.ok(partial.json.items[0].served_at);
  assert.equal(partial.json.status, 'ready', 'the order stays open while a line is still unserved');
  assert.equal(partial.json.delivered_at ?? null, null);

  const last = await setLine(base, t, id, 1, 'served');
  assert.equal(last.json.status, 'done', 'the order closes with its last line');
  assert.ok(last.json.delivered_at);
});

test('backwards, sideways and duplicate transitions are refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);
  await setLine(base, t, id, 0, 'ready');

  const back = await setLine(base, t, id, 0, 'pending');
  assert.equal(back.status, 409);
  assert.equal(back.json.error.code, 'INVALID_LINE_TRANSITION');

  const same = await setLine(base, t, id, 0, 'ready');
  assert.equal(same.status, 409, 'a line already in that state is not moved again');

  const unknown = await setLine(base, t, id, 0, 'flying');
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.error.code, 'INVALID_LINE_STATUS');

  await setLine(base, t, id, 0, 'served');
  const unserve = await setLine(base, t, id, 0, 'ready');
  assert.equal(unserve.status, 409, 'a served line is terminal');

  const missing = await setLine(base, t, id, 9, 'preparing');
  assert.equal(missing.status, 404);
});

test('a voided line is recorded with who voided it and why, never deleted', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const out = await voidLine(base, t, id, 1, 'الزبون غيّر رأيه');
  assert.equal(out.status, 200, JSON.stringify(out.json));
  assert.equal(out.json.items.length, 2, 'the line stays on the order');
  const line = out.json.items[1];
  assert.equal(line.status, 'voided');
  assert.equal(line.voided_reason, 'الزبون غيّر رأيه');
  assert.equal(line.voided_by, NILE_OWNER.email, 'who voided it is recorded');
  assert.ok(line.voided_at > 0);
  assert.equal(line.name, 'كنافة بالمانجو', 'the line keeps its name');
  assert.equal(line.line_total, 45, 'and its price, for the books');
  assert.equal(out.json.status, 'pending', 'the order itself is still open');

  const order = await orderById(base, t, id);
  assert.equal(order.items[1].voided_reason, 'الزبون غيّر رأيه', 'the record survives a fresh read');
});

test('voiding needs a reason, and a served line cannot be voided', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const noReason = await voidLine(base, t, id, 0, ' ');
  assert.equal(noReason.status, 400);
  assert.equal(noReason.json.error.code, 'REASON_REQUIRED');

  await setLine(base, t, id, 0, 'served');
  const servedVoid = await voidLine(base, t, id, 0, 'اتأخر');
  assert.equal(servedVoid.status, 409, 'a dish the guest already has is not voided, it is refunded');
});

test('an order cannot be closed while a line is neither served nor voided', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const blocked = await api(base, `/api/shop/orders/${id}/close`, { token: t, method: 'POST' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'LINES_NOT_SERVED');
  assert.match(blocked.json.error.message, /2/);

  // سطر مسلَّم + سطر ملغي: الطلب مقفول فعليًا، ومفيش حاجة معلّقة
  await setLine(base, t, id, 0, 'served');
  await voidLine(base, t, id, 1, 'خلص من المنيو');
  const after = await orderById(base, t, id);
  assert.equal(after.status, 'done', 'serving the last live line closes the order');

  // طلب قديم (قبل الميزة) أسطره مسلَّمة وحالته لسه مفتوحة: الإقفال ينجح ويثبّت الحالة
  await db.set('orders', 'ord_legacy_close', {
    shop_id: 'shop_nile',
    table_number: 4,
    status: 'preparing',
    total: 30,
    created_at: Date.now(),
    items: [{ item_id: 'nit_tea', name: 'شاي بالنعناع', name_en: 'Mint Tea', qty: 1, unit_price: 15, options: [], line_total: 15, status: 'served' }],
  });
  const legacy = await api(base, '/api/shop/orders/ord_legacy_close/close', { token: t, method: 'POST' });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.json));
  assert.equal(legacy.json.status, 'done');
  assert.ok(legacy.json.delivered_at);

  const twice = await api(base, '/api/shop/orders/ord_legacy_close/close', { token: t, method: 'POST' });
  assert.equal(twice.status, 409);
  assert.equal(twice.json.error.code, 'ALREADY_DONE');
});

test('a closed order is frozen, and a cancelled one refuses line changes', async () => {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);
  await setLine(base, t, id, 0, 'served');
  await setLine(base, t, id, 1, 'served');

  const frozen = await setLine(base, t, id, 0, 'preparing');
  assert.equal(frozen.status, 409);
  assert.equal(frozen.json.error.code, 'ORDER_CLOSED');

  await db.set('orders', 'ord_cancelled_lines', {
    shop_id: 'shop_nile',
    status: 'cancelled',
    cancel_reason: 'اختبار',
    total: 15,
    created_at: Date.now(),
    items: [{ item_id: 'nit_tea', name: 'شاي بالنعناع', name_en: 'Mint Tea', qty: 1, unit_price: 15, options: [], line_total: 15, status: 'pending' }],
  });
  const cancelled = await setLine(base, t, 'ord_cancelled_lines', 0, 'preparing');
  assert.equal(cancelled.status, 409);
  assert.equal(cancelled.json.error.code, 'ORDER_CANCELLED');
});

test('voiding a line on a paid order needs the refund first', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES, { payment_method: 'cash' });

  const order = await orderById(base, t, id);
  assert.equal(order.payment_status, 'paid');

  const refused = await voidLine(base, t, id, 0, 'الزبون مش عايزه');
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error.code, 'REFUND_FIRST');
});

test('barista, waiter and staff each move only the lines their job owns', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const barista = await addStaff(base, t, 'barista@nile.app', 'barista');
  const waiter = await addStaff(base, t, 'waiter@nile.app', 'waiter');
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const id = await posOrder(base, t, TWO_LINES);

  assert.equal((await setLine(base, barista, id, 0, 'preparing')).status, 200, 'the bar starts its own line');
  assert.equal((await setLine(base, barista, id, 0, 'ready')).status, 200, 'and calls it ready');
  const baristaServe = await setLine(base, barista, id, 0, 'served');
  assert.equal(baristaServe.status, 403, 'the bar does not declare delivery');
  assert.equal((await voidLine(base, barista, id, 0, 'غلط')).status, 403, 'nor void a line');

  assert.equal((await setLine(base, waiter, id, 1, 'preparing')).status, 403, 'the waiter does not run the kitchen');
  assert.equal((await setLine(base, waiter, id, 0, 'served')).status, 200, 'but does hand the dish over');
  assert.equal((await voidLine(base, waiter, id, 1, 'مش موجود')).status, 403);

  assert.equal((await setLine(base, staff, id, 1, 'ready')).status, 200, 'staff can run the line');
  const staffVoid = await voidLine(base, staff, id, 1, 'مش موجود');
  assert.equal(staffVoid.status, 403, 'voiding stays with the cashier and the owner');
});

test('the guest order page shows each line and how far the order has got', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);
  await setLine(base, t, id, 0, 'ready');

  const st = await api(base, `/api/public/orders/${id}`);
  assert.equal(st.status, 200);
  assert.equal(st.json.stage, 'preparing');
  assert.deepEqual(st.json.items.map((i) => i.status), ['ready', 'pending']);
  assert.deepEqual(st.json.progress, { total: 2, pending: 1, preparing: 0, ready: 1, served: 0, voided: 0 });
  assert.equal(st.json.items[0].station, undefined, 'the kitchen station stays internal');
  assert.equal(st.json.items[0].voided_by, undefined, 'and so does who voided a line');
});

test('cancelling an order records its open lines as voided with the same reason', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);
  await setLine(base, t, id, 0, 'ready');

  const cancelled = await api(base, `/api/shop/orders/${id}/cancel`, {
    token: t,
    method: 'POST',
    body: { reason: 'المطبخ قفل' },
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
  assert.equal(cancelled.json.status, 'cancelled');
  assert.equal(cancelled.json.items.length, 2, 'nothing is dropped from the order');
  assert.deepEqual(cancelled.json.items.map((i) => i.status), ['voided', 'voided']);
  assert.equal(cancelled.json.items[0].voided_reason, 'المطبخ قفل');
  assert.ok(cancelled.json.items[0].voided_by);
});

test('the order-level stages keep the lines in step, so a done order has no unserved line', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  await api(base, `/api/shop/orders/${id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 10 } });
  const ready = await api(base, `/api/shop/orders/${id}/stage`, { token: t, method: 'POST', body: { stage: 'ready' } });
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.json.items.map((i) => i.status), ['ready', 'ready'], 'order ready means every line is ready');

  const done = await api(base, `/api/shop/orders/${id}/stage`, { token: t, method: 'POST', body: { stage: 'done' } });
  assert.equal(done.status, 200);
  assert.deepEqual(done.json.items.map((i) => i.status), ['served', 'served'], 'order done means every line is served');

  const order = await orderById(base, t, id);
  assert.equal(order.status, 'done');
  assert.ok(order.items.every((i) => i.status === 'served'));
});

test('two taps on the same line at once: one wins, the other is refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, TWO_LINES);

  const results = await Promise.all([1, 2, 3].map(() => setLine(base, t, id, 0, 'preparing')));
  const ok = results.filter((r) => r.status === 200);
  const refused = results.filter((r) => r.status === 409);
  assert.equal(ok.length, 1, 'exactly one transition lands');
  assert.equal(refused.length, 2);

  const order = await orderById(base, t, id);
  assert.equal(order.items[0].status, 'preparing');
});
