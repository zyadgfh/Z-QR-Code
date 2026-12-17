// Table reservations: create for a day, list by day, arrival / no-show / cancel, and the guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

const DATE = '2026-12-20';
const booking = (over = {}) => ({
  customer_name: 'أحمد سيد',
  phone: '01012345678',
  party_size: 4,
  date: DATE,
  time: '20:00',
  table_number: 3,
  ...over,
});

test('reservation lifecycle: create, list the day, arrive, and refuse going backwards', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const created = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking() });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'booked');
  assert.equal(created.json.table_number, 3);

  const day = await api(base, `/api/shop/reservations?date=${DATE}`, { token: t });
  assert.equal(day.status, 200);
  assert.equal(day.json.reservations.length, 1);
  assert.equal(day.json.summary.bookings, 1);
  assert.equal(day.json.summary.covers, 4);
  assert.equal(day.json.table_count, 8);

  const arrived = await api(base, `/api/shop/reservations/${created.json.id}`, { token: t, method: 'PATCH', body: { status: 'arrived' } });
  assert.equal(arrived.status, 200);
  assert.equal(arrived.json.status, 'arrived');
  assert.ok(arrived.json.arrived_at > 0);

  // وصل ← لا يمكن الرجوع إلى محجوز ولا تسجيله كغياب
  const backwards = await api(base, `/api/shop/reservations/${created.json.id}`, { token: t, method: 'PATCH', body: { status: 'no_show' } });
  assert.equal(backwards.status, 409);
  assert.equal(backwards.json.error.code, 'BAD_TRANSITION');

  const after = await api(base, `/api/shop/reservations?date=${DATE}`, { token: t });
  assert.equal(after.json.summary.arrived, 1);
});

test('reservation validation: name, phone, party size, date, time and table above the shop limit', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const noName = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ customer_name: 'أ' }) });
  assert.equal(noName.status, 400);
  assert.equal(noName.json.error.code, 'INVALID_NAME');

  const badPhone = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ phone: '12' }) });
  assert.equal(badPhone.status, 400);
  assert.equal(badPhone.json.error.code, 'INVALID_PHONE');

  const badParty = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ party_size: 0 }) });
  assert.equal(badParty.status, 400);
  assert.equal(badParty.json.error.code, 'INVALID_PARTY');

  const badDate = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ date: '20/12/2026' }) });
  assert.equal(badDate.status, 400);
  assert.equal(badDate.json.error.code, 'INVALID_DATE');

  const badTime = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '25:00' }) });
  assert.equal(badTime.status, 400);
  assert.equal(badTime.json.error.code, 'INVALID_TIME');

  // كافيه النيل عنده 8 ترابيزات
  const badTable = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ table_number: 9 }) });
  assert.equal(badTable.status, 400);
  assert.equal(badTable.json.error.code, 'INVALID_TABLE');

  const badListDate = await api(base, '/api/shop/reservations?date=nope', { token: t });
  assert.equal(badListDate.status, 400);
});

test('the same table cannot be booked twice within 90 minutes, but can be booked later', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  assert.equal((await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '20:00' }) })).status, 201);

  const clash = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '21:00', customer_name: 'منى' }) });
  assert.equal(clash.status, 409);
  assert.equal(clash.json.error.code, 'TABLE_TAKEN');

  // 22:00 بعيد 120 دقيقة ← مسموح
  assert.equal((await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '22:00', customer_name: 'منى' }) })).status, 201);

  // ترابيزة تانية في نفس الوقت ← مسموح
  assert.equal((await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '20:00', table_number: 5, customer_name: 'سامي' }) })).status, 201);

  // إلغاء الأول بيفك الترابيزة
  const first = (await api(base, `/api/shop/reservations?date=${DATE}`, { token: t })).json.reservations.find((r) => r.time === '20:00' && r.table_number === 3);
  assert.equal((await api(base, `/api/shop/reservations/${first.id}`, { token: t, method: 'PATCH', body: { status: 'cancelled' } })).status, 200);
  assert.equal((await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '20:30', customer_name: 'هدى' }) })).status, 201);
});

test('reservations are isolated per shop', async () => {
  const { base } = await startServer();
  const nile = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);

  const created = await api(base, '/api/shop/reservations', { token: nile, method: 'POST', body: booking() });
  assert.equal(created.status, 201);

  const burgerDay = await api(base, `/api/shop/reservations?date=${DATE}`, { token: burger });
  assert.equal(burgerDay.status, 200);
  assert.equal(burgerDay.json.reservations.length, 0);

  const steal = await api(base, `/api/shop/reservations/${created.json.id}`, { token: burger, method: 'PATCH', body: { status: 'arrived' } });
  assert.equal(steal.status, 404);
});

test('editing a booking keeps it in place and re-checks the table', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const a = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '19:00', table_number: 2 }) });
  const b = await api(base, '/api/shop/reservations', { token: t, method: 'POST', body: booking({ time: '20:00', table_number: 6, customer_name: 'كريم' }) });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);

  const moved = await api(base, `/api/shop/reservations/${a.json.id}`, { token: t, method: 'PUT', body: { party_size: 6 } });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.party_size, 6);
  assert.equal(moved.json.time, '19:00');

  const clash = await api(base, `/api/shop/reservations/${a.json.id}`, { token: t, method: 'PUT', body: { table_number: 6 } });
  assert.equal(clash.status, 409);

  // بعد ما يبدأ الحجز مفيش تعديل
  await api(base, `/api/shop/reservations/${b.json.id}`, { token: t, method: 'PATCH', body: { status: 'arrived' } });
  const late = await api(base, `/api/shop/reservations/${b.json.id}`, { token: t, method: 'PUT', body: { party_size: 2 } });
  assert.equal(late.status, 409);
  assert.equal(late.json.error.code, 'NOT_EDITABLE');
});
