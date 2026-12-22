// سجل الزيارات: صف واحد لكل جلسة ترابيزة مهما اتكرر المسح، وعرض وتصدير للمالك بس.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory.js');
const visits = require('../server/services/visits.js');
const sessions = require('../server/services/sessions.js');
const tzLib = require('../server/lib/tz.js');

const TZ = 'Africa/Cairo';
const shop = { id: 'shop_x', slug: 'cafe-x', timezone: TZ };
const rows = (db) => [...db.col('customer_visits').values()];
const at = (y, m, d, h) => tzLib.zonedToUtc(y, m, d, h, 0, TZ);

test('مسح متكرر لنفس الترابيزة بيحدّث نفس الصف', async () => {
  const db = new MemoryDB();
  const { session } = await sessions.openTable(db, shop.id, { table: 4 });
  const t0 = Date.now();
  await visits.record(db, shop.id, { table: 4, sessionId: session.id, now: t0 });
  await visits.record(db, shop.id, { table: 4, sessionId: session.id, now: t0 + 5 * 60_000 });
  // موبايل تاني على نفس الترابيزة مامعهوش معرّف الجلسة
  await visits.record(db, shop.id, { table: 4, now: t0 + 9 * 60_000 });
  assert.equal(rows(db).length, 1);
  const [row] = rows(db);
  assert.equal(row.id, session.id);
  assert.equal(row.table_number, '4');
  assert.equal(row.first_seen, t0);
  assert.equal(row.last_seen, t0 + 9 * 60_000);
  for (const field of ['code', 'guest_name', 'guest_phone', 'phone', 'name']) assert.equal(field in row, false, field);
});

test('مسحات متزامنة لأول مرة: صف واحد', async () => {
  const db = new MemoryDB();
  await sessions.openTable(db, shop.id, { table: 2 });
  await Promise.all(Array.from({ length: 10 }, () => visits.record(db, shop.id, { table: 2 })));
  assert.equal(rows(db).length, 1);
});

test('مفيش زيارة من غير جلسة مفتوحة، ولا من جلسة محل أو ترابيزة أو فرع تاني', async () => {
  const db = new MemoryDB();
  const { session } = await sessions.openTable(db, shop.id, { table: 3 });
  assert.equal(await visits.record(db, shop.id, { table: 5 }), null);
  assert.equal(await visits.record(db, shop.id, { table: 5, sessionId: session.id }), null);
  assert.equal(await visits.record(db, 'shop_other', { table: 3, sessionId: session.id }), null);
  assert.equal(await visits.record(db, shop.id, { table: 3, branchId: 'br_2' }), null);
  assert.equal(rows(db).length, 0);
});

test('الجلسة اللي اتقفلت: زيارة جديدة بصف جديد، والقديمة بتتثبّت بعدد طلباتها', async () => {
  const db = new MemoryDB();
  const { session } = await sessions.openTable(db, shop.id, { table: 1 });
  await visits.record(db, shop.id, { table: 1 });
  await db.update('customer_sessions', session.id, { order_ids: ['ord_a', 'ord_b'] });
  let page = await visits.list(db, shop);
  assert.equal(page.items[0].order_count, 2, 'العدد من الجلسة مش من لحظة المسح');
  assert.equal(page.items[0].open, true);

  await db.update('customer_sessions', session.id, { status: 'closed' });
  page = await visits.list(db, shop);
  assert.equal(page.items[0].open, false);
  // بعد التثبيت الجلسة مابتتقريش تاني
  const get = db.get.bind(db);
  db.get = (c, id) => (c === 'customer_sessions' ? assert.fail('قراءة زيادة لجلسة مقفولة') : get(c, id));
  assert.equal((await visits.list(db, shop)).items[0].order_count, 2);
  db.get = get;

  await sessions.openTable(db, shop.id, { table: 1 });
  await visits.record(db, shop.id, { table: 1 });
  assert.equal(rows(db).length, 2);
});

async function seedVisits(db, list) {
  for (const [id, first_seen, extra = {}] of list)
    await db.set('customer_visits', id, { shop_id: shop.id, session_id: id, table_number: '1', branch_id: null, first_seen, last_seen: first_seen, order_count: 0, final: true, ...extra });
}

test('فلتر التاريخ بأيام المحل كاملة، والترقيم من غير تكرار ولا نقص', async () => {
  const db = new MemoryDB();
  await seedVisits(db, [
    ['v_before', at(2026, 12, 10, 0) - 1],
    ['v_first', at(2026, 12, 10, 0)],
    ['v_mid', at(2026, 12, 10, 15)],
    ['v_last', at(2026, 12, 12, 0) - 1],
    ['v_after', at(2026, 12, 12, 0)],
    ['v_other', at(2026, 12, 10, 15), { shop_id: 'shop_other' }],
  ]);
  const range = { from: '2026-12-10', to: '2026-12-11' };
  const all = await visits.list(db, shop, range);
  assert.equal(all.total, 3);
  assert.deepEqual(all.items.map((v) => v.id), ['v_last', 'v_mid', 'v_first']);
  const p1 = await visits.list(db, shop, { ...range, limit: 2 });
  const p2 = await visits.list(db, shop, { ...range, limit: 2, cursor: require('../server/lib/cursor.js').decodeCursor(p1.next_cursor) });
  assert.deepEqual([...p1.items, ...p2.items].map((v) => v.id), ['v_last', 'v_mid', 'v_first']);
  assert.equal(p2.next_cursor, null);
});

test('فترة غلط = 400', async () => {
  const db = new MemoryDB();
  for (const bad of [{ from: '2026-12-12', to: '2026-12-10' }, { from: '2026-02-31', to: '2026-03-01' }, { from: 'abc' }, { from: ['2026-12-01'], to: '2026-12-02' }])
    await assert.rejects(visits.list(db, shop, bad), (e) => e.status === 400 && e.code === 'INVALID_RANGE');
});

test('مسارات HTTP: تسجيل، وصلاحية المالك، وعزل، وتصدير CSV', async () => {
  const { base, db } = await startServer({ env: { ORDERS_EXPORT_MAX_ROWS: '501' } });
  const visit = (body, slug = 'nile-cafe') => api(base, `/api/public/shops/${slug}/visits`, { method: 'POST', clientToken: 'device-12345678', body });
  assert.deepEqual((await visit({ table: 2 })).json, { recorded: false }, 'مفيش جلسة لسه');
  const opened = await api(base, '/api/public/shops/nile-cafe/sessions', { method: 'POST', body: { table: 2 } });
  assert.equal(opened.status, 201);
  assert.deepEqual((await visit({ table: 2, session_id: opened.json.id })).json, { recorded: true });
  assert.deepEqual((await visit({ table: 2 })).json, { recorded: true });
  assert.equal(rows(db).length, 1);
  assert.equal((await visit({ table: 0 })).status, 400);
  assert.equal((await visit({ table: 'x' })).status, 400);
  assert.equal((await visit({ table: 2 }, 'no-such-cafe')).status, 404);

  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const list = await api(base, '/api/shop/visits', { token: owner });
  assert.equal(list.status, 200);
  assert.equal(list.json.total, 1);
  assert.deepEqual(Object.keys(list.json.items[0]).sort(), ['first_seen', 'id', 'last_seen', 'open', 'order_count', 'table_number']);

  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  assert.equal((await api(base, '/api/shop/visits', { token: burger })).json.total, 0);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  for (const path of ['/api/shop/visits', '/api/shop/visits/export']) {
    assert.equal((await api(base, path, { token: staff })).status, 403, path);
    assert.equal((await api(base, path)).status, 401, path);
  }
  assert.equal((await api(base, '/api/shop/visits?from=2026-13-01', { token: owner })).status, 400);

  // 501 صف = دفعتين (500 + 1) على السقف بالظبط، وصيغة Excel في رقم الترابيزة بتتعطّل
  const shopId = rows(db)[0].shop_id;
  const now = rows(db)[0].first_seen;
  await seedVisits(db, [['cs_formula', now, { shop_id: shopId, table_number: '=1+1' }], ...Array.from({ length: 499 }, (_, i) => [`cs_fill_${i}`, now, { shop_id: shopId }])]);
  const auth = { headers: { authorization: `Bearer ${owner}` } };
  const csv = await raw(base, '/api/shop/visits/export', auth);
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /^text\/csv/);
  assert.match(csv.headers['content-disposition'], /visits-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv/);
  const text = csv.buffer.toString('utf8');
  assert.equal(text.charCodeAt(0), 0xfeff);
  const ids = text.split('\r\n').slice(1).map((l) => l.split(',').at(-1));
  assert.equal(ids.length, 501, 'كل الصفوف بلا رأس');
  assert.ok(text.includes("'=1+1"));

  await seedVisits(db, [['cs_over', now, { shop_id: shopId }]]);
  const big = await raw(base, '/api/shop/visits/export', auth);
  assert.equal(big.status, 413);
});

test('استعلام الزيارات له فهرس مركّب في firestore.indexes.json', () => {
  const { indexes } = require('../firestore.indexes.json');
  const found = indexes.find((i) => i.collectionGroup === 'customer_visits');
  assert.deepEqual(found.fields, [
    { fieldPath: 'shop_id', order: 'ASCENDING' },
    { fieldPath: 'first_seen', order: 'DESCENDING' },
  ]);
});
