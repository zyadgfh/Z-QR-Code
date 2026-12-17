import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory');
const { migrate, convertDoc } = require('../server/scripts/migrate-money-minor');
const { SCHEMA } = require('../server/db/moneyStore');
const store = require('../server/db/moneyStore');

async function legacyDb() {
  const db = new MemoryDB();
  await db.set('shops', 's1', { shop_id: 's1', delivery_fee: 12.5 });
  await db.set('items', 'i1', { shop_id: 's1', price: 15 });
  await db.set('orders', 'o1', {
    shop_id: 's1',
    subtotal: 60,
    discount_amount: 0,
    delivery_fee: 12.5,
    tax_total: 0,
    tip: 5,
    total: 77.5,
    items: [{ unit_price: 30, line_total: 60, options: [{ price_delta: 5 }] }],
  });
  await db.set('finance_shifts', 'f1', { shop_id: 's1', opening_cash: 100, cash_expenses: 0, totals: { cash: 50 } });
  await db.set('discounts', 'd1', { shop_id: 's1', type: 'percent', value: 50, min_total: 20 });
  return db;
}

test('migration: بتحوّل الجنيه لقروش وتخلي الوثيقة تتقرا زي ما هي', async () => {
  const db = await legacyDb();
  const report = await migrate(db, { apply: true });
  assert.equal(report.refused.length, 0);
  const raw = await db.get('orders', 'o1');
  assert.equal(raw.total_minor, 7750);
  assert.equal(raw.total, undefined);
  assert.equal(raw.items[0].unit_price_minor, 3000);
  assert.equal(raw.items[0].options[0].price_delta_minor, 500);
  const read = store.readDoc('orders', raw);
  assert.equal(read.total, 7750);
  assert.equal(read.delivery_fee, 1250);
  assert.equal((await db.get('shops', 's1')).delivery_fee_minor, 1250);
  assert.equal((await db.get('finance_shifts', 'f1')).totals.cash_minor, 5000);
  const percentDoc = await db.get('discounts', 'd1');
  assert.equal(percentDoc.value, 50, 'النسبة مش فلوس ومابتتحولش');
  assert.equal(percentDoc.min_total_minor, 2000);
});

test('migration: التشغيل التاني ما بيكتبش حاجة (idempotent)', async () => {
  const db = await legacyDb();
  const first = await migrate(db, { apply: true });
  assert.ok(first.written > 0);
  const second = await migrate(db, { apply: true });
  assert.equal(second.written, 0);
  assert.equal(second.changed, 0);
  assert.equal(second.skipped, second.scanned);
});

test('migration: بترفض القيم اللي مش قرش كامل وما بتكتبش حاجة', async () => {
  const db = await legacyDb();
  await db.set('orders', 'o2', { shop_id: 's1', total: 60.333, items: [] });
  const report = await migrate(db, { apply: true });
  assert.equal(report.refused.length, 1);
  assert.equal(report.refused[0].id, 'o2');
  assert.equal(report.written, 0);
  const untouched = await db.get('orders', 'o1');
  assert.equal(untouched.total, 77.5, 'مافيش كتابة قبل الرفض');
});

test('migration: --skip-bad بيسيب الوثيقة الغلط ويكمّل', async () => {
  const db = await legacyDb();
  await db.set('orders', 'o2', { shop_id: 's1', total: 60.333, items: [] });
  const report = await migrate(db, { apply: true, skipBad: true });
  assert.equal(report.refused.length, 1);
  assert.ok(report.written > 0);
  assert.equal((await db.get('orders', 'o2')).total, 60.333);
});

test('migration: --dry-run بيحسب وبلا كتابة', async () => {
  const db = await legacyDb();
  const report = await migrate(db, { apply: false });
  assert.ok(report.changed > 0);
  assert.equal(report.written, 0);
  assert.equal((await db.get('orders', 'o1')).total, 77.5);
});

test('migration: convertDoc بيتعامل مع فرق الوردية السالب', () => {
  const res = convertDoc(SCHEMA.finance_shifts, { opening_cash: 100, difference: -7.5, totals: {} });
  assert.equal(res.bad.length, 0);
  assert.equal(res.doc.difference_minor, -750);
  assert.equal(res.doc.opening_cash_minor, 10000);
});

test('migration: قيمة سالبة في حقل مش مسموح له بالسالب بترفض', () => {
  const res = convertDoc(SCHEMA.orders, { total: -5 });
  assert.equal(res.bad.length, 1);
});

test('migration: الرجوع بيرجّع الجنيه بالظبط (عكسي تمامًا)', async () => {
  const { revert } = require('../server/scripts/migrate-money-minor');
  const db = await legacyDb();
  const before = await db.get('orders', 'o1');
  await migrate(db, { apply: true });
  const back = await revert(db, { apply: true });
  assert.ok(back.written > 0);
  const after = await db.get('orders', 'o1');
  assert.equal(after.total, before.total);
  assert.equal(after.delivery_fee, before.delivery_fee);
  assert.equal(after.items[0].line_total, before.items[0].line_total);
  assert.equal(after.total_minor, undefined);
});
