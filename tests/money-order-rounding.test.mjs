import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER } from './helpers.mjs';

// الحالات اللي المال بيتغلب فيها فعلًا في الإنتاج: تقريب نصف القرش على طلب
// حقيقي، استرداد أكبر من المدفوع، وسطر بيقلب سالب بعد الإلغاء.

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}

async function newItem(base, token, name, price) {
  const menu = (await api(base, '/api/shop/menu', { token })).json;
  const r = await api(base, '/api/shop/items', {
    token,
    method: 'POST',
    body: { category_id: menu.categories[0].id, name, price },
  });
  assert.equal(r.status, 201, `إنشاء الصنف ${name}`);
  return r.json;
}

// ================= ١) خصم بنسبة بيقع على نصف قرش =================

test('نصف القرش: خصم 10% على 0.05 جنيه بيتقرب قرشًا واحدًا مرة واحدة', async () => {
  const { base } = await startServer();
  const t = await owner(base);
  const item = await newItem(base, t, 'سعر نصف قرش', 0.05);
  const code = await api(base, '/api/shop/discounts', {
    token: t,
    method: 'POST',
    body: { code: 'HALF10', type: 'percent', value: 10 },
  });
  assert.equal(code.status, 201);

  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', items: [{ item_id: item.id, qty: 1, option_ids: [] }], discount_code: 'HALF10' },
  });
  assert.equal(order.status, 201);
  // 0.05 × 10% = 0.005 جنيه = نصف قرش بالضبط ← قرش واحد
  assert.equal(order.json.subtotal, 0.05);
  assert.equal(order.json.discount_amount, 0.01);
  assert.equal(order.json.total, 0.04);
});

test('جمع أصناف بكسر عشري ما بيسرّبش كسرًا عائمًا في الإجمالي', async () => {
  const { base } = await startServer();
  const t = await owner(base);
  const a = await newItem(base, t, 'عشرة قروش', 0.1);
  const b = await newItem(base, t, 'عشرين قرش', 0.2);
  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: {
      service: 'takeaway',
      items: [
        { item_id: a.id, qty: 1, option_ids: [] },
        { item_id: b.id, qty: 1, option_ids: [] },
      ],
    },
  });
  assert.equal(order.status, 201);
  // 0.1 + 0.2 = 0.30 بالضبط، لا 0.30000000000000004
  assert.equal(order.json.subtotal, 0.3);
  assert.equal(order.json.total, 0.3);
});

// ================= ٢) استرداد أكبر من المدفوع =================

test('الاسترداد بيساوي المدفوع بالظبط، ومحاولة تانية مرفوضة — مافيش استرداد أكبر من الدفعة', async () => {
  const { base, db } = await startServer();
  const t = await owner(base);
  const order = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: { service: 'pos', items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }], payment_method: 'unpaid' },
  });
  assert.equal(order.status, 201);
  assert.equal(order.json.total, 30);

  const paid = await api(base, `/api/shop/finance/orders/${order.json.id}/pay`, { token: t, method: 'POST', body: { method: 'cash' } });
  assert.equal(paid.status, 200);

  const refund = await api(base, `/api/shop/finance/orders/${order.json.id}/refund`, {
    token: t,
    method: 'POST',
    body: { description: 'إرجاع كامل', amount: 9999 },
  });
  assert.equal(refund.status, 200);
  // المبلغ المطلوب في الطلب بيتجاهل: الاسترداد دايمًا قيمة الدفعة نفسها
  assert.equal(refund.json.amount, 30);

  const again = await api(base, `/api/shop/finance/orders/${order.json.id}/refund`, {
    token: t,
    method: 'POST',
    body: { description: 'إرجاع تاني', amount: 9999 },
  });
  assert.equal(again.status, 409);

  // الدفتر: مدفوع 30، مسترد 30، صافي 0 — مفيش استرداد تراكمي أكبر من الدفعة
  const report = (await api(base, '/api/shop/finance/report?days=30', { token: t })).json;
  assert.equal(report.totals.payments, 30);
  assert.equal(report.totals.refunds, 30);
  assert.equal(report.totals.cash, 0);
  const events = await db.query('finance_events', [{ field: 'shop_id', value: 'shop_nile' }]);
  const refunded = events.filter((e) => e.type === 'refund').reduce((s, e) => s + (e.amount_minor ?? e.amount), 0);
  assert.equal(refunded, 3000, 'الاستردادات كلها = 3000 قرش بالظبط');
});

// ================= ٣) سطر بيقلب سالب بعد الإلغاء =================

test('إلغاء سطر ما بيقلبش إجمالي الطلب سالبًا ولا بيشيل السطر', async () => {
  const { base } = await startServer();
  const t = await owner(base);
  const order = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: {
      service: 'pos',
      items: [
        { item_id: 'nit_tea', qty: 2, option_ids: [] },
        { item_id: 'nit_tea', qty: 1, option_ids: [] },
      ],
      payment_method: 'unpaid',
    },
  });
  assert.equal(order.status, 201);
  const before = order.json.total;
  assert.equal(before, 45); // 2 × 15 + 15

  const voided = await api(base, `/api/shop/orders/${order.json.id}/lines/0/void`, {
    token: t,
    method: 'POST',
    body: { reason: 'الزبون غيّر طلبه' },
  });
  assert.equal(voided.status, 200);
  assert.equal(voided.json.total, before, 'الإجمالي المسجَّل ما بيتغيّرش بالإلغاء');
  assert.ok(voided.json.total >= 0);
  assert.equal(voided.json.items[0].status, 'voided');
  assert.equal(voided.json.items[0].line_total, 30, 'السطر بيتسجل بقيمته وقت الطلب');
  assert.equal((voided.json.items || []).filter((l) => l.status === 'voided').length, 1);

  // إلغاء السطر التاني كمان: الإجمالي يفضل كما هو وغير سالب
  const both = await api(base, `/api/shop/orders/${order.json.id}/lines/1/void`, {
    token: t,
    method: 'POST',
    body: { reason: 'إلغاء باقي الطلب' },
  });
  assert.equal(both.status, 200);
  assert.equal(both.json.total, before);
  assert.ok(both.json.total >= 0);
  assert.equal((both.json.items || []).filter((l) => l.status === 'voided').length, 2);
  const live = (both.json.items || []).filter((l) => l.status !== 'voided');
  assert.equal(live.length, 0);
});
