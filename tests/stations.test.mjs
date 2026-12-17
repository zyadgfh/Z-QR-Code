// Stations: every menu item belongs to a kitchen, a bar or a station the shop names itself.
// The order line keeps the station it was ordered on, and a station ticket carries only its
// own lines, its name and each line's status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';
import { ticketBlocks, ticketLines, itemsForStation } from '../client/src/lib/escpos.mjs';

const orderById = async (base, token, id) => {
  const list = await api(base, '/api/shop/orders', { token });
  const rows = Array.isArray(list.json) ? list.json : (list.json && list.json.orders) || [];
  return rows.find((o) => o.id === id);
};

const posOrder = async (base, token, items) => {
  const created = await api(base, '/api/shop/orders/pos', {
    token,
    method: 'POST',
    body: { items, service: 'takeaway', payment_method: 'unpaid' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json.id;
};

const putStations = (base, token, stations) =>
  api(base, '/api/shop/stations', { token, method: 'PUT', body: { stations } });

test('the shop lists its stations with how many items sit on each', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const out = await api(base, '/api/shop/stations', { token: t });
  assert.equal(out.status, 200);
  assert.deepEqual(out.json.stations.map((s) => s.id), ['kitchen', 'bar', 'dessert']);
  assert.equal(out.json.default_station, 'kitchen');
  assert.equal(out.json.can_edit, true);
  const byId = new Map(out.json.stations.map((s) => [s.id, s]));
  assert.equal(byId.get('bar').name, 'البار');
  assert.equal(byId.get('bar').items, 7, 'the drinks and the tea sit on the bar');
  assert.equal(byId.get('dessert').items, 2, 'the named dessert station holds the sweets');
  assert.equal(byId.get('kitchen').items, 0);

  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const staffView = await api(base, '/api/shop/stations', { token: staff });
  assert.equal(staffView.status, 200, 'the kitchen screen can read the stations');
  assert.equal(staffView.json.can_edit, false);
});

test('the shop names its own station, and only settings staff may change the list', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  const next = [
    { id: 'kitchen', name: 'المطبخ', name_en: 'Kitchen' },
    { id: 'bar', name: 'البار', name_en: 'Bar' },
    { id: 'dessert', name: 'الحلويات', name_en: 'Dessert' },
    { id: 'grill', name: 'المشويات', name_en: 'Grill' },
  ];
  const denied = await putStations(base, staff, next);
  assert.equal(denied.status, 403, 'a cashier does not reshape the shop');

  const saved = await putStations(base, t, next);
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(saved.json.stations.map((s) => s.id), ['kitchen', 'bar', 'dessert', 'grill']);
  assert.equal(saved.json.stations[3].name, 'المشويات');

  const again = await api(base, '/api/shop/stations', { token: t });
  assert.deepEqual(again.json.stations.map((s) => s.id), ['kitchen', 'bar', 'dessert', 'grill'], 'the list sticks');
});

test('a malformed station list is refused whole', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const empty = await putStations(base, t, []);
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error.code, 'INVALID_STATIONS');

  const badId = await putStations(base, t, [{ id: 'Bar', name: 'البار' }]);
  assert.equal(badId.status, 400);
  assert.equal(badId.json.error.code, 'INVALID_STATION_ID');

  const noName = await putStations(base, t, [{ id: 'bar' }]);
  assert.equal(noName.status, 400);
  assert.equal(noName.json.error.code, 'INVALID_STATION_NAME');

  const twice = await putStations(base, t, [{ id: 'bar', name: 'البار' }, { id: 'bar', name: 'البار' }]);
  assert.equal(twice.status, 400);
  assert.equal(twice.json.error.code, 'DUPLICATE_STATION');

  const still = await api(base, '/api/shop/stations', { token: t });
  assert.equal(still.json.stations.length, 3, 'nothing was half-saved');
});

test('a station that still holds items cannot be dropped', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const out = await putStations(base, t, [
    { id: 'kitchen', name: 'المطبخ' },
    { id: 'bar', name: 'البار' },
  ]);
  assert.equal(out.status, 409);
  assert.equal(out.json.error.code, 'STATION_IN_USE');
  assert.match(out.json.error.message, /الحلويات/);
});

test('an item takes the station it is given, and a station the shop does not have is refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  const onBar = await api(base, '/api/shop/items', {
    token: t,
    method: 'POST',
    body: { category_id: 'ncat_cold', name: 'ليمون بالنعناع', price: 30, station: 'bar' },
  });
  assert.equal(onBar.status, 201, JSON.stringify(onBar.json));
  assert.equal(onBar.json.station, 'bar');

  const byDefault = await api(base, '/api/shop/items', {
    token: t,
    method: 'POST',
    body: { category_id: 'ncat_hot', name: 'سحلب', price: 45 },
  });
  assert.equal(byDefault.status, 201);
  assert.equal(byDefault.json.station, 'kitchen', 'an item with no station lands on the default one');

  const nowhere = await api(base, '/api/shop/items', {
    token: t,
    method: 'POST',
    body: { category_id: 'ncat_hot', name: 'صنف تايه', price: 10, station: 'spa' },
  });
  assert.equal(nowhere.status, 400);
  assert.equal(nowhere.json.error.code, 'INVALID_STATION');

  const staffCreate = await api(base, '/api/shop/items', {
    token: staff,
    method: 'POST',
    body: { category_id: 'ncat_hot', name: 'صنف الموظف', price: 10, station: 'bar' },
  });
  assert.equal(staffCreate.status, 403, 'pricing an item stays with the owner');

  const moved = await api(base, `/api/shop/items/${onBar.json.id}`, { token: t, method: 'PUT', body: { station: 'kitchen' } });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.station, 'kitchen');

  const badMove = await api(base, `/api/shop/items/${onBar.json.id}`, { token: t, method: 'PUT', body: { station: 'spa' } });
  assert.equal(badMove.status, 400);
});

test('an order line keeps the station it was ordered on, even after the menu changes', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, [
    { item_id: 'nit_tea', qty: 1 },
    { item_id: 'nit_kunafa', qty: 1 },
  ]);

  const order = await orderById(base, t, id);
  assert.deepEqual(order.items.map((i) => i.station), ['bar', 'dessert']);

  const moved = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { station: 'kitchen' } });
  assert.equal(moved.status, 200);

  const after = await orderById(base, t, id);
  assert.equal(after.items[0].station, 'bar', 'yesterday ticket still says the tea came from the bar');
});

test('the kitchen ticket carries no tea, and the bar ticket carries no kunafa', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, [
    { item_id: 'nit_tea', qty: 1 },
    { item_id: 'nit_kunafa', qty: 1 },
  ]);
  const order = await orderById(base, t, id);

  const kitchen = ticketBlocks(order, { station: 'kitchen', stationName: 'المطبخ', shopName: 'كافيه النيل', currency: 'EGP' });
  const kitchenText = kitchen.map((b) => b.text || '').join(' | ');
  assert.ok(kitchenText.includes('المطبخ'), 'the kitchen ticket names its station');
  assert.ok(!kitchenText.includes('Mint Tea'), 'the tea does not go to the kitchen printer');
  assert.ok(!kitchenText.includes('شاي'), 'not even by its Arabic name');

  const bar = ticketBlocks(order, { station: 'bar', stationName: 'البار', shopName: 'كافيه النيل', currency: 'EGP' });
  const barTexts = bar.map((b) => b.text || '');
  assert.ok(barTexts.includes('البار'), 'the bar ticket names its station');
  assert.ok(barTexts.includes('Mint Tea'), 'the tea is on the bar ticket');
  assert.ok(!barTexts.some((x) => x.includes('كنافة') || x.includes('Kunafa')), 'the kunafa is not');
  assert.ok(barTexts.includes('قيد الانتظار'), 'and each line carries its status');
  assert.ok(!barTexts.includes('الإجمالي'), 'a station ticket carries no order total');
});

test('the text ticket filters by station too and prints an ASCII status', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const id = await posOrder(base, t, [{ item_id: 'nit_tea', qty: 2 }]);
  await api(base, `/api/shop/orders/${id}/lines/0/status`, { token: t, method: 'POST', body: { status: 'ready' } });
  const order = await orderById(base, t, id);

  const lines = ticketLines(order, { station: 'bar', stationName: 'Bar', shopName: 'Z-Cafe', currency: 'EGP', width: 42 });
  assert.equal(lines[0], 'Z-Cafe');
  assert.equal(lines[1], 'Bar', 'the station name sits under the shop name');
  assert.ok(lines.includes('2x Mint Tea'));
  assert.ok(lines.includes('   [ready]'), 'the line status prints in the text path');
  assert.ok(!lines.some((l) => l.startsWith('TOTAL')), 'no total on a station ticket');

  const kitchenLines = ticketLines(order, { station: 'kitchen', stationName: 'Kitchen', shopName: 'Z-Cafe' });
  assert.ok(!kitchenLines.some((l) => l.includes('Mint Tea')), 'nothing for the kitchen here');
});

test('a line with no station still prints on the kitchen ticket', async () => {
  const legacy = {
    id: 'ord-legacy-1',
    table_number: 2,
    service: 'dine_in',
    created_at: Date.now(),
    items: [{ name: 'برجر', name_en: 'Burger', qty: 1, options: [], note: null, status: 'pending' }],
  };
  assert.equal(itemsForStation(legacy, 'kitchen').length, 1, 'no station means the default one, not nowhere');
  assert.equal(itemsForStation(legacy, 'bar').length, 0);
  const lines = ticketLines(legacy, { station: 'kitchen', stationName: 'Kitchen', shopName: 'Z-Cafe' });
  assert.ok(lines.includes('1x Burger'));
});
