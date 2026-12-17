import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const money = require('../server/lib/money');
const store = require('../server/db/moneyStore');
const view = require('../server/lib/moneyView');

// ================= أساسيات: قروش صحيحة بلا فواصل عائمة =================

test('money: 0.1 + 0.2 بالجنيه = 30 قرش بالضبط', () => {
  assert.equal(money.parse(0.1), 10);
  assert.equal(money.parse(0.2), 20);
  assert.equal(money.sum([money.parse(0.1), money.parse(0.2)]), 30);
  assert.equal(money.toMajor(30), 0.3);
  assert.equal(money.format(30), '0.30');
});

test('money: جمع أصناف كسور ما بيسرّبش كسور عائمة', () => {
  const lines = [money.mul(1999, 3), money.mul(1, 1), money.mul(333, 7)];
  assert.equal(money.sum(lines), 5997 + 1 + 2331);
  assert.ok(Number.isInteger(money.sum(lines)));
});

test('money: parse بيرفض أكثر من خانتين عشريتين وبيرجع null', () => {
  assert.equal(money.parse('12.345'), null);
  assert.equal(money.parse(12.345), null);
  assert.equal(money.parse(-1), null);
  assert.equal(money.parse('abc'), null);
  assert.equal(money.parse(100001), null);
  assert.equal(money.parse('60.5'), 6050);
  assert.equal(money.parse(''), null);
  assert.equal(money.parse(null), null);
});

test('money: نسبة على نصف قرش بالضبط بتتقرب لفوق مرة واحدة', () => {
  // 12.5% من 0.05 جنيه = 0.00625 جنيه = 0.625 قرش ← قرش واحد
  assert.equal(money.percent(5, 12.5), 1);
  // 10% من 0.05 = 0.5 قرش بالضبط ← قرش واحد (نصف لفوق)
  assert.equal(money.percent(5, 10), 1);
  // 10% من 0.04 = 0.4 قرش ← صفر
  assert.equal(money.percent(4, 10), 0);
  assert.equal(money.percent(6000, 12.5), 750);
  assert.equal(money.percent(1999, 14), 280);
});

test('money: assertMinor بيرفض الكسور العائمة بصوت عالٍ', () => {
  assert.throws(() => money.assertMinor(10.5), /MONEY_NOT_INTEGER|عددًا صحيحًا/);
  assert.throws(() => money.assertMinor(Number.NaN));
  assert.equal(money.assertMinor(1050), 1050);
});

test('money: fromMajor بتفهم القيم القديمة وتقرّبها للقرش', () => {
  assert.equal(money.fromMajor(60.5), 6050);
  assert.equal(money.fromMajor('12.34'), 1234);
  assert.equal(money.fromMajor(null), null);
});

// ================= التخزين: _minor في القاعدة، أسماء عادية في الخدمات =================

test('store: الكتابة بتخزّن _minor صحيحة والقراءة بترجع الاسم العادي', () => {
  const stored = store.writeDoc('orders', {
    id: 'o1',
    subtotal: 6000,
    total: 7000,
    items: [{ unit_price: 3000, line_total: 6000, options: [{ price_delta: 500 }] }],
  });
  assert.equal(stored.total_minor, 7000);
  assert.equal(stored.total, undefined);
  assert.equal(stored.items[0].unit_price_minor, 3000);
  assert.equal(stored.items[0].options[0].price_delta_minor, 500);
  const back = store.readDoc('orders', stored);
  assert.equal(back.total, 7000);
  assert.equal(back.items[0].line_total, 6000);
  assert.equal(back.items[0].options[0].price_delta, 500);
});

test('store: الوثيقة القديمة بالجنيه بتتقرا صح بدون ترحيل', () => {
  const legacy = { id: 'o2', subtotal: 60, delivery_fee: 12.5, tip: 5, total: 77.5 };
  const read = store.readDoc('orders', legacy);
  assert.equal(read.subtotal, 6000);
  assert.equal(read.delivery_fee, 1250);
  assert.equal(read.tip, 500);
  assert.equal(read.total, 7750);
});

test('store: تحديث جزئي بيحافظ على وحدة الحقل المخزَّن', () => {
  const patch = store.writeDoc('finance_shifts', { totals: { cash: 5000 }, cash_expenses: 0 });
  assert.equal(patch.totals.cash_minor, 5000);
  assert.equal(patch.cash_expenses_minor, 0);
});

test('store: قيمة خصم بالنسبة مش فلوس ومابتتحولش', () => {
  const percentDoc = store.writeDoc('discounts', { type: 'percent', value: 50, min_total: 2000 });
  assert.equal(percentDoc.value, 50);
  assert.equal(percentDoc.value_minor, undefined);
  assert.equal(percentDoc.min_total_minor, 2000);
  const fixedDoc = store.writeDoc('discounts', { type: 'fixed', value: 2000 });
  assert.equal(fixedDoc.value_minor, 2000);
});

test('store: كتابة مبلغ غير صحيح بترفض بدل ما تتخزن غلط', () => {
  assert.throws(() => store.writeDoc('orders', { total: 60.5 }), /عددًا صحيحًا/);
});

// ================= العرض على الحدود =================

test('view: العرض بيرجع الجنيه للواجهة زي قبل كده بالظبط', () => {
  const shown = view.of('orders', { total: 7000, items: [{ line_total: 6000, options: [{ price_delta: 500 }] }] });
  assert.equal(shown.total, 70);
  assert.equal(shown.items[0].line_total, 60);
  assert.equal(shown.items[0].options[0].price_delta, 5);
});
