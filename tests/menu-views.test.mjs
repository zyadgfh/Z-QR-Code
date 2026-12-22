// عدّاد فتحات المنيو: صفر قراءات لكل فتحة، وكتابة واحدة كحد أقصى في الدقيقة لكل محل،
// والأرقام بتظهر في لوحة التحليلات للمالك بس.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory.js');
const { FirestoreDB } = require('../server/db/firestore.js');
const menuViews = require('../server/services/menuViews.js');
const tzLib = require('../server/lib/tz.js');

const TZ = 'Africa/Cairo';
const MIN = 60_000;
/** 20 ديسمبر 2026، 12 ظهرًا بتوقيت القاهرة */
const NOON = tzLib.zonedToUtc(2026, 12, 20, 12, 0, TZ);

/** محل واحد وعدّ لكل قراءة وكل كتابة عدّاد */
async function meteredShop() {
  const db = new MemoryDB();
  await db.set('shops', 'shop_v', { id: 'shop_v', slug: 'cafe-v', name: 'كافيه', timezone: TZ, paid_until: NOON + 3650 * 86_400_000, created_at: NOON });
  const meter = { reads: 0, writes: 0 };
  for (const name of ['get', 'query', 'queryOrdered', 'count']) {
    const original = db[name].bind(db);
    db[name] = (...args) => { meter.reads += 1; return original(...args); };
  }
  const increment = db.increment.bind(db);
  db.increment = (...args) => { meter.writes += 1; return increment(...args); };
  return { db, meter };
}
const saved = (db, month = '2026-12') => db.col('menu_views').get(`shop_v__${month}`);

test('فتحات كتير في نفس الدقيقة: كتابة واحدة وقراءة واحدة للمحل مش لكل فتحة', async () => {
  const { db, meter } = await meteredShop();
  for (let i = 0; i < 200; i += 1) await menuViews.record(db, 'cafe-v', { scan: i % 4 === 0, now: NOON + i * 100 });
  assert.equal(meter.writes, 1, 'أول فتحة بس اللي اتكتبت');
  assert.equal(meter.reads, 1, 'قراءة المحل مرة واحدة من الكاش');
  assert.equal(saved(db).days['20'].views, 1);

  await menuViews.record(db, 'cafe-v', { now: NOON + MIN });
  assert.equal(meter.writes, 2, 'الفتحة اللي بعد الدقيقة كتبت المتجمّع كله مرة واحدة');
  assert.equal(meter.reads, 1);
  assert.deepEqual(saved(db).days['20'], { views: 201, scans: 50 });
});

test('فتحات متزامنة عند حد الدقيقة: كتابة واحدة ومفيش فتحة بتتعد مرتين', async () => {
  const { db, meter } = await meteredShop();
  await menuViews.record(db, 'cafe-v', { now: NOON });
  await Promise.all(Array.from({ length: 50 }, () => menuViews.record(db, 'cafe-v', { now: NOON + MIN })));
  assert.equal(meter.writes, 2);
  await menuViews.record(db, 'cafe-v', { now: NOON + 2 * MIN });
  assert.equal(saved(db).days['20'].views, 52);
});

test('المتجمّع بيتكتب بالمؤقت من غير ما تيجي فتحة جديدة', async (t) => {
  const { db, meter } = await meteredShop();
  menuViews.configure({ flushMs: 40 });
  t.after(() => menuViews.configure());
  await menuViews.record(db, 'cafe-v');
  await menuViews.record(db, 'cafe-v');
  assert.equal(meter.writes, 1);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(meter.writes, 2);
  const [day] = Object.values([...db.col('menu_views').values()][0].days);
  assert.equal(day.views, 2);
});

test('فتحة في محل بتكتب المتجمّع المستحق لمحل تاني', async () => {
  const { db } = await meteredShop();
  await db.set('shops', 'shop_w', { id: 'shop_w', slug: 'cafe-w', name: 'تاني', timezone: TZ, paid_until: NOON + 3650 * 86_400_000, created_at: NOON });
  await menuViews.record(db, 'cafe-v', { now: NOON });
  await menuViews.record(db, 'cafe-v', { now: NOON + 1000 });
  assert.equal(saved(db).days['20'].views, 1);
  await menuViews.record(db, 'cafe-w', { now: NOON + MIN + 1000 });
  assert.equal(saved(db).days['20'].views, 2);
});

test('اليوم بتوقيت المحل، والشهر الجديد مستند جديد', async () => {
  const { db } = await meteredShop();
  const midnight = tzLib.zonedToUtc(2027, 1, 1, 0, 0, TZ);
  await menuViews.record(db, 'cafe-v', { now: midnight - 1000 });
  await menuViews.record(db, 'cafe-v', { now: midnight + 1000 });
  await menuViews.record(db, 'cafe-v', { now: midnight + 2 * MIN });
  assert.equal(saved(db, '2026-12').days['31'].views, 1);
  assert.equal(saved(db, '2027-01').days['01'].views, 2);
});

test('فشل الكتابة مابيضيعش العدّ: بيتكتب الدقيقة اللي بعدها', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { db } = await meteredShop();
  const increment = db.increment;
  db.increment = async () => { throw new Error('quota'); };
  assert.equal(await menuViews.record(db, 'cafe-v', { now: NOON }), true, 'الزبون مايشوفش خطأ');
  db.increment = increment;
  await menuViews.record(db, 'cafe-v', { now: NOON + MIN });
  assert.equal(saved(db).days['20'].views, 2);
});

test('ملخص 30 يومًا: سلسلة كاملة، والمتجمّع لسه في الذاكرة محسوب', async () => {
  const { db } = await meteredShop();
  await db.increment('menu_views', 'shop_v__2026-11', { 'days.21.views': 5, 'days.20.views': 90 }, { shop_id: 'shop_v' });
  await menuViews.record(db, 'cafe-v', { scan: true, now: NOON });
  await menuViews.record(db, 'cafe-v', { now: NOON + 1000 });
  const s = await menuViews.summary(db, 'shop_v', { days: 7, tz: TZ, now: NOON + 2000 });
  assert.deepEqual(s.today, { views: 2, scans: 1 });
  assert.deepEqual(s.last_30_days, { views: 7, scans: 1 }, '21 نوفمبر أول يوم في النافذة، و20 نوفمبر برّاها');
  assert.equal(s.series.length, 7);
  assert.deepEqual(s.series.at(-1), { date: '2026-12-20', views: 2, scans: 1 });
  assert.deepEqual(s.window, { views: 2, scans: 1 });
});

test('محوّل Firestore: زيادة ذرّية merge من غير أي قراءة', async () => {
  const { FieldValue } = require('firebase-admin/firestore');
  const db = Object.create(FirestoreDB.prototype);
  const calls = [];
  db._col = (c) => ({ doc: (id) => ({
    set: async (doc, opts) => { calls.push({ c, id, doc, opts }); },
    get: async () => assert.fail('العدّاد مايقراش المستند'),
  }) });
  await db.increment('menu_views', 'x__2026-12', { 'days.20.views': 3, 'days.20.scans': 1 }, { shop_id: 'x' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].opts, { merge: true });
  assert.equal(calls[0].doc.shop_id, 'x');
  assert.ok(calls[0].doc.days['20'].views.isEqual(FieldValue.increment(3)));
  assert.ok(calls[0].doc.days['20'].scans.isEqual(FieldValue.increment(1)));
});

test('المسار العام + لوحة المالك: عدّ وعزل وصلاحيات', async () => {
  const { base, db } = await startServer();
  const hit = (slug, body) => raw(base, `/api/public/shops/${slug}/menu-views`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const first = await hit('nile-cafe', { scan: true });
  assert.equal(first.status, 204);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal((await hit('nile-cafe', {})).status, 204);
  assert.equal((await hit('no-such-cafe', {})).status, 404);

  const nile = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const { status, json } = await api(base, '/api/shop/analytics/views?days=30', { token: nile });
  assert.equal(status, 200);
  assert.deepEqual(json.views.today, { views: 2, scans: 1 });
  assert.deepEqual(json.views.last_30_days, { views: 2, scans: 1 });
  assert.equal(json.views.series.length, 30);

  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  const other = await api(base, '/api/shop/analytics/views', { token: burger });
  assert.deepEqual(other.json.views.last_30_days, { views: 0, scans: 0 });

  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  assert.equal((await api(base, '/api/shop/analytics/views', { token: staff })).status, 403);
  assert.equal((await api(base, '/api/shop/analytics/views')).status, 401);
  assert.equal(db.col('menu_views').size, 1);
});

test('محل مؤرشف مابيتعدّش', async () => {
  const { db, meter } = await meteredShop();
  await db.update('shops', 'shop_v', { archived: true });
  assert.equal(await menuViews.record(db, 'cafe-v', { now: NOON }), false);
  assert.equal(meter.writes, 0);
});
