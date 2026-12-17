import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const splitBills = require('../server/services/splitBills');

// تقسيم الفاتورة والدفع الجزئي: المال كله قروش صحيحة، ومجموع الأجزاء لازم
// يساوي الفاتورة بالقرش — والمدفوع بيتراكم على الفاتورة لحد ما تتسدد.

const SLUG = 'nile-cafe';

async function openTable(base, table = 2) {
  const r = await api(base, `/api/public/shops/${SLUG}/sessions`, { method: 'POST', body: { table } });
  assert.equal(r.status, 201, 'فتح جلسة ترابيزة');
  return r.json.id;
}

async function addOrder(base, sessionId, body) {
  const order = await api(base, `/api/public/shops/${SLUG}/orders`, { method: 'POST', body });
  assert.equal(order.status, 201, 'إنشاء طلب');
  const link = await api(base, `/api/public/sessions/${sessionId}/orders?slug=${SLUG}`, {
    method: 'POST',
    body: { order_id: order.json.id },
  });
  assert.equal(link.status, 200, 'ربط الطلب بالجلسة');
  return order.json.id;
}

async function ownerToken(base) {
  return login(base, NILE_OWNER.email, NILE_OWNER.password);
}

const bill = (base, token, sessionId) => api(base, `/api/shop/sessions/${sessionId}/bill`, { token });
const createSplit = (base, token, sessionId, body) =>
  api(base, `/api/shop/sessions/${sessionId}/split`, { token, method: 'POST', body });
const takePayment = (base, token, sessionId, body) =>
  api(base, `/api/shop/sessions/${sessionId}/split/payments`, { token, method: 'POST', body });
const closeSession = (base, token, sessionId) =>
  api(base, `/api/shop/sessions/${sessionId}/close`, { token, method: 'POST', body: { reason: 'cashier' } });
const refundPayment = (base, token, sessionId, paymentId, body) =>
  api(base, `/api/shop/sessions/${sessionId}/split/payments/${paymentId}/refund`, { token, method: 'POST', body });

const sum = (rows, key) => Math.round(rows.reduce((acc, r) => acc + Math.round(Number(r[key] || 0) * 100), 0));

// ================= ١) حساب التقسيم: المجموع مضبوط دايمًا =================

test('التقسيم المتساوي: أي إجمالي على أي عدد أفراد مجموعه يساوي الإجمالي بالقرش', () => {
  for (let total = 1; total <= 400; total += 1) {
    for (let people = 1; people <= 7; people += 1) {
      const shares = splitBills.equalShares(total, people);
      assert.equal(shares.length, people);
      assert.equal(shares.reduce((a, b) => a + b, 0), total, `${total} على ${people}`);
      // الفرق بين أكبر جزء وأصغر جزء أقل من قرشين — تقسيم عادل
      assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
      assert.ok(shares.every((s) => Number.isInteger(s) && s >= 0));
    }
  }
});

test('توزيع فروق الطلب على الأسطر: المجموع يساوي المبلغ بالظبط مهما كانت الأوزان', () => {
  const cases = [
    [1000, [333, 333, 334]],
    [999, [1, 1, 1]],
    [-450, [600, 300, 100]],
    [7, [5, 0, 0]],
    [0, [10, 20]],
    [12345, [1, 2, 3, 4, 5, 6, 7]],
  ];
  for (const [amount, weights] of cases) {
    const parts = splitBills.distribute(amount, weights);
    assert.equal(parts.reduce((a, b) => a + b, 0), amount, `${amount} على ${weights.join('/')}`);
    assert.ok(parts.every((p) => Number.isInteger(p)));
  }
});

// ================= ٢) تقسيم بالتساوي على طلب حقيقي =================

test('تقسيم بالتساوي: الشاي والكيك (95 جنيه) على 3 أفراد = 31.67 + 31.67 + 31.66', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 2);
  await addOrder(base, sessionId, {
    table: 2,
    items: [
      { item_id: 'nit_tea', qty: 2, option_ids: [] },
      { item_id: 'nit_cheesecake', qty: 1, option_ids: [] },
    ],
  });

  const before = await bill(base, token, sessionId);
  assert.equal(before.status, 200);
  assert.equal(before.json.bill.total, 95);
  assert.equal(before.json.split, null);

  const created = await createSplit(base, token, sessionId, { mode: 'persons', people: 3 });
  assert.equal(created.status, 201);
  const split = created.json.split;
  assert.equal(split.mode, 'persons');
  assert.equal(split.people, 3);
  assert.equal(split.total, 95);
  assert.equal(split.outstanding, 95);
  assert.deepEqual(split.shares.map((s) => s.amount), [31.67, 31.67, 31.66]);
  assert.equal(sum(split.shares, 'amount'), 9500);
});

// ================= ٣) تقسيم بالصنف + الدفع الجزئي + الإقفال =================

test('تقسيم بالصنف: الدفعات بتتراكم، والإقفال مرفوض لحد ما الفاتورة تتسدد', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 3);
  const orderId = await addOrder(base, sessionId, {
    table: 3,
    items: [
      { item_id: 'nit_latte', qty: 1, option_ids: ['nopt_l_l'] }, // 48
      { item_id: 'nit_kunafa', qty: 1, option_ids: [] }, // 45
    ],
  });

  const created = await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [
      { label: 'أحمد', lines: [{ order_id: orderId, line_index: 0 }] },
      { label: 'سارة', lines: [{ order_id: orderId, line_index: 1 }] },
    ],
  });
  assert.equal(created.status, 201);
  let split = created.json.split;
  assert.equal(split.total, 93);
  assert.deepEqual(split.shares.map((s) => s.amount), [48, 45]);
  assert.deepEqual(split.shares.map((s) => s.label), ['أحمد', 'سارة']);

  // أول دفعة: نص الجزء الأول
  const first = await takePayment(base, token, sessionId, { amount: 20, method: 'cash', share_index: 0 });
  assert.equal(first.status, 200);
  assert.equal(first.json.paid, 20);
  assert.equal(first.json.outstanding, 73);
  assert.equal(first.json.settled, false);

  // دفعة أكبر من المتبقي على الجزء المطلوب (28) رغم إن الفاتورة لسه فيها متبقي
  const overShare = await takePayment(base, token, sessionId, { amount: 30, method: 'cash', share_index: 0 });
  assert.equal(overShare.status, 409);
  assert.equal(overShare.json.error.code, 'SPLIT_SHARE_OVERPAID');

  // محاولة إقفال الترابيزة: مرفوضة بكود واضح
  const blocked = await closeSession(base, token, sessionId);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'SPLIT_UNPAID');

  // الدفعة التانية على نفس الجزء
  const second = await takePayment(base, token, sessionId, { amount: 28, method: 'card', share_index: 0 });
  assert.equal(second.status, 200);
  assert.equal(second.json.paid, 48);

  const view = await bill(base, token, sessionId);
  split = view.json.split;
  assert.equal(split.paid, 48);
  assert.equal(split.outstanding, 45);
  assert.equal(split.shares[0].paid, 48);
  assert.equal(split.shares[0].outstanding, 0);
  assert.equal(split.shares[1].outstanding, 45);
  // كل دفعة مسجلة بمين خدها وطريقتها ووقتها
  assert.equal(split.payments.length, 2);
  assert.ok(split.payments.every((p) => p.method && p.by_name && p.at));
  assert.equal(split.payments[0].method, 'cash');
  assert.equal(split.payments[1].method, 'card');

  // دفعة أكبر من المتبقي على الفاتورة كلها مرفوضة
  const tooMuch = await takePayment(base, token, sessionId, { amount: 46, method: 'cash' });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.json.error.code, 'SPLIT_AMOUNT_TOO_LARGE');

  // سداد الجزء التاني → الفاتورة اتسددت
  const last = await takePayment(base, token, sessionId, { amount: 45, method: 'cash', share_index: 1 });
  assert.equal(last.status, 200);
  assert.equal(last.json.settled, true);
  assert.equal(last.json.outstanding, 0);

  const after = await bill(base, token, sessionId);
  assert.equal(after.json.split.status, 'settled');
  assert.equal(after.json.split.outstanding, 0);

  // الطلب بقى مدفوع مرة واحدة، والإقفال بقى زي الأول بالظبط
  const orders = await api(base, '/api/shop/orders', { token });
  const row = orders.json.find((o) => o.id === orderId);
  assert.equal(row.payment_status, 'paid');

  const closed = await closeSession(base, token, sessionId);
  assert.equal(closed.status, 200);
  assert.equal(closed.json.status, 'closed');
});

// ================= ٤) الإلغاء بعد التقسيم =================

test('إلغاء سطر بعد التقسيم: بيتشال من كل الحسابات والأجزاء بتتحسب من جديد', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 4);
  const orderId = await addOrder(base, sessionId, {
    table: 4,
    items: [
      { item_id: 'nit_mojito', qty: 1, option_ids: ['nopt_m_l'] }, // 65
      { item_id: 'nit_tea', qty: 1, option_ids: [] }, // 15
    ],
  });

  const created = await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [
      { lines: [{ order_id: orderId, line_index: 0 }] },
      { lines: [{ order_id: orderId, line_index: 1 }] },
    ],
  });
  assert.equal(created.json.split.total, 80);

  // دفع كامل الجزء الأول
  const paid = await takePayment(base, token, sessionId, { amount: 65, method: 'cash', share_index: 0 });
  assert.equal(paid.status, 200);

  // إلغاء السطر التاني (الشاي) — مسموح لأنه لسه ما اتحسبش
  const voided = await api(base, `/api/shop/orders/${orderId}/lines/1/void`, {
    token,
    method: 'POST',
    body: { reason: 'الزبون غيّر طلبه' },
  });
  assert.equal(voided.status, 200);

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.bill.total, 65, 'الفاتورة بقت 65 بعد إلغاء الشاي');
  assert.equal(view.json.split.total, 65, 'مجموع الأجزاء اتحسب من جديد');
  assert.equal(view.json.split.shares[1].amount, 0);
  assert.equal(view.json.split.paid, 65);
  assert.equal(view.json.split.outstanding, 0);
  assert.equal(view.json.split.settled, true);

  // الإقفال بيمشي لأن المتبقي صفر
  const closed = await closeSession(base, token, sessionId);
  assert.equal(closed.status, 200);
});

test('إلغاء سطر بعد التقسيم والتسديد: المدفوع أكبر من الفاتورة فيبقى فيه استرداد مطلوب', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 5);
  const orderId = await addOrder(base, sessionId, {
    table: 5,
    items: [
      { item_id: 'nit_cappuccino', qty: 1, option_ids: [] }, // 35
      { item_id: 'nit_tea', qty: 1, option_ids: [] }, // 15
    ],
  });

  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  const paid = await takePayment(base, token, sessionId, { amount: 50, method: 'cash' });
  assert.equal(paid.json.settled, true);

  // الطلب مدفوع دلوقتي: إلغاء سطر عليه مرفوض قبل الاسترداد (سلوك موجود ومحفوظ)
  const blocked = await api(base, `/api/shop/orders/${orderId}/lines/1/void`, {
    token,
    method: 'POST',
    body: { reason: 'الزبون غيّر طلبه' },
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'REFUND_FIRST');
});

// ================= ٥) استرداد دفعة =================

test('استرداد دفعة: المتبقي بيرجع، والإقفال بيترفض تاني، والطلب بيرجع غير مدفوع', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 6);
  const orderId = await addOrder(base, sessionId, {
    table: 6,
    items: [{ item_id: 'nit_mango', qty: 1, option_ids: [] }], // 50
  });

  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  const first = await takePayment(base, token, sessionId, { amount: 25, method: 'cash', share_index: 0 });
  const second = await takePayment(base, token, sessionId, { amount: 25, method: 'cash', share_index: 1 });
  assert.equal(second.json.settled, true);

  const refund = await refundPayment(base, token, sessionId, first.json.payment_id, { reason: 'الزبون دفع مرتين' });
  assert.equal(refund.status, 200);
  assert.equal(refund.json.refunded, 25);
  assert.equal(refund.json.outstanding, 25);
  assert.equal(refund.json.settled, false);

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.split.status, 'open');
  assert.equal(view.json.split.payments[0].refunded, 25);
  assert.equal(view.json.split.payments[0].refunds[0].reason, 'الزبون دفع مرتين');

  // الإقفال اتقفل تاني
  const blocked = await closeSession(base, token, sessionId);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'SPLIT_UNPAID');

  // الطلب رجع غير مدفوع عشان ما يفضلش «مدفوع» على فاتورة فيها متبقي
  const orders = await api(base, '/api/shop/orders', { token });
  assert.equal(orders.json.find((o) => o.id === orderId).payment_status, 'unpaid');

  // استرداد تاني لنفس الدفعة مرفوض (مفيش حاجة تترجع)
  const again = await refundPayment(base, token, sessionId, first.json.payment_id, { reason: 'تكرار' });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'ALREADY_REFUNDED');
});

// ================= ٦) دفعتان متزامنتان على جزئين =================

test('دفعتان متزامنتان على جزئين مختلفين: الاتنين بيتسجلوا والفاتورة بتتسدد مرة واحدة', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 7);
  const orderId = await addOrder(base, sessionId, {
    table: 7,
    items: [
      { item_id: 'nit_turkish', qty: 1, option_ids: ['nopt_t_l'] }, // 30
      { item_id: 'nit_ice_latte', qty: 1, option_ids: ['nopt_i_l'] }, // 53
    ],
  });

  await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [
      { lines: [{ order_id: orderId, line_index: 0 }] },
      { lines: [{ order_id: orderId, line_index: 1 }] },
    ],
  });

  const [a, b] = await Promise.all([
    takePayment(base, token, sessionId, { amount: 30, method: 'cash', share_index: 0 }),
    takePayment(base, token, sessionId, { amount: 53, method: 'card', share_index: 1 }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.json.payment_id, b.json.payment_id);

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.split.payments.length, 2);
  assert.equal(view.json.split.paid, 83);
  assert.equal(view.json.split.outstanding, 0);
  assert.equal(view.json.split.overpaid, 0);
  assert.equal(view.json.split.settled, true);
});

test('دفعتان متزامنتان بنفس مفتاح التكرار: دفعة واحدة بس', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 1);
  await addOrder(base, sessionId, { table: 1, items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });

  const key = 'split-pay-key-0001';
  const [a, b] = await Promise.all([
    api(base, `/api/shop/sessions/${sessionId}/split/payments`, {
      token,
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: { amount: 15, method: 'cash', share_index: 0 },
    }),
    api(base, `/api/shop/sessions/${sessionId}/split/payments`, {
      token,
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: { amount: 15, method: 'cash', share_index: 0 },
    }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.json.payment_id, b.json.payment_id);

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.split.payments.length, 1);
  assert.equal(view.json.split.paid, 15);
});

// ================= ٧) فروق الطلب (خصم/إكرامية) في التقسيم بالصنف =================

test('تقسيم بالصنف مع خصم وإكرامية: الأجزاء بتغطي الإجمالي بعد الفروق بالقرش', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const code = await api(base, '/api/shop/discounts', {
    token,
    method: 'POST',
    body: { code: 'SPLIT10', type: 'percent', value: 10 },
  });
  assert.equal(code.status, 201);

  const sessionId = await openTable(base, 8);
  const orderId = await addOrder(base, sessionId, {
    table: 8,
    discount_code: 'SPLIT10',
    tip: 3,
    items: [
      { item_id: 'nit_cheesecake', qty: 1, option_ids: [] }, // 65
      { item_id: 'nit_tea', qty: 1, option_ids: [] }, // 15
    ],
  });

  const view = await bill(base, token, sessionId);
  // 80 - 8 خصم + 3 إكرامية = 75
  assert.equal(view.json.bill.total, 75);

  const created = await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [
      { lines: [{ order_id: orderId, line_index: 0 }] },
      { lines: [{ order_id: orderId, line_index: 1 }] },
    ],
  });
  assert.equal(created.status, 201);
  assert.equal(sum(created.json.split.shares, 'amount'), 7500, 'مجموع الأجزاء = إجمالي الفاتورة بعد الفروق');
  // الفروق اتوزعت بنسبة قيمة كل سطر: 65 و15 من 80
  assert.ok(created.json.split.shares[0].amount > created.json.split.shares[1].amount);
});

// ================= ٨) الرفض والصلاحيات =================

test('رفض: تقسيم بالصنف لازم يغطي كل الأسطر، والتقسيم التاني مرفوض، وإلغاء تقسيم عليه دفعات مرفوض', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 3);
  const orderId = await addOrder(base, sessionId, {
    table: 3,
    items: [
      { item_id: 'nit_tea', qty: 1, option_ids: [] },
      { item_id: 'nit_cappuccino', qty: 1, option_ids: [] },
    ],
  });

  // جزء واحد بس من سطرين
  const partial = await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [{ lines: [{ order_id: orderId, line_index: 0 }] }],
  });
  assert.equal(partial.status, 400);
  assert.equal(partial.json.error.code, 'SPLIT_LINES_MISMATCH');

  // نفس السطر في جزئين
  const dup = await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [
      { lines: [{ order_id: orderId, line_index: 0 }] },
      { lines: [{ order_id: orderId, line_index: 0 }, { order_id: orderId, line_index: 1 }] },
    ],
  });
  assert.equal(dup.status, 400);
  assert.equal(dup.json.error.code, 'SPLIT_LINE_DUPLICATED');

  const ok = await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  assert.equal(ok.status, 201);

  // تقسيم تاني على نفس الجلسة
  const twice = await createSplit(base, token, sessionId, { mode: 'persons', people: 3 });
  assert.equal(twice.status, 409);
  assert.equal(twice.json.error.code, 'SPLIT_EXISTS');

  // إلغاء تقسيم عليه دفعة
  await takePayment(base, token, sessionId, { amount: 10, method: 'cash' });
  const cancel = await api(base, `/api/shop/sessions/${sessionId}/split/cancel`, { token, method: 'POST' });
  assert.equal(cancel.status, 409);
  assert.equal(cancel.json.error.code, 'SPLIT_HAS_PAYMENTS');

  // الموظف العادي ما يقسمش فاتورة
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const session2 = await openTable(base, 4);
  await addOrder(base, session2, { table: 4, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] });
  const byStaff = await createSplit(base, staff, session2, { mode: 'persons', people: 2 });
  assert.equal(byStaff.status, 403);
  assert.equal(byStaff.json.error.code, 'ROLE_REQUIRED');
});

test('رفض: دفعة أكبر من المتبقي، وجلسة من غير حساب، وجلسة مقفولة', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);

  const empty = await openTable(base, 5);
  const noBill = await createSplit(base, token, empty, { mode: 'persons', people: 2 });
  assert.equal(noBill.status, 400);
  assert.equal(noBill.json.error.code, 'EMPTY_BILL');

  const sessionId = await openTable(base, 6);
  await addOrder(base, sessionId, { table: 6, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });

  const tooMuch = await takePayment(base, token, sessionId, { amount: 20, method: 'cash' });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.json.error.code, 'SPLIT_AMOUNT_TOO_LARGE');

  const badMethod = await takePayment(base, token, sessionId, { amount: 5, method: 'bitcoin' });
  assert.equal(badMethod.status, 400);
  assert.equal(badMethod.json.error.code, 'INVALID_PAYMENT_METHOD');
});

// ================= ٩) دفتر الوردية =================

test('كل دفعة جزئية بتتسجل في المالية مرة واحدة، والتسديد ما بيضاعفش الصندوق', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 7);
  const orderId = await addOrder(base, sessionId, {
    table: 7,
    items: [{ item_id: 'nit_ice_latte', qty: 1, option_ids: ['nopt_i_l'] }], // 53
  });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });

  await takePayment(base, token, sessionId, { amount: 20, method: 'cash' });
  await takePayment(base, token, sessionId, { amount: 33, method: 'cash' });

  const report = await api(base, '/api/shop/finance/report?days=1', { token });
  assert.equal(report.status, 200);
  assert.equal(report.json.totals.payments, 53, 'الصندوق فيه 53 مرة واحدة بس');
  const splitEvents = report.json.events.filter((e) => e.session_id === sessionId);
  assert.equal(splitEvents.length, 2);
  assert.equal(splitEvents.reduce((acc, e) => acc + Math.round(e.amount * 100), 0), 5300);

  const orders = await api(base, '/api/shop/orders', { token });
  assert.equal(orders.json.find((o) => o.id === orderId).payment_status, 'paid');
});

// ================= ١٠) ما فيش انحدار: جلسة من غير تقسيم =================

test('جلسة من غير تقسيم بتتقفل زي ما كانت بالظبط', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 1);
  await addOrder(base, sessionId, { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] });

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.split, null);
  assert.equal(view.json.bill.total, 15);

  const closed = await closeSession(base, token, sessionId);
  assert.equal(closed.status, 200);
  assert.equal(closed.json.status, 'closed');
});

test('قائمة الجلسات بتعرض ملخص التقسيم: مدفوع ومتبقي', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 2);
  await addOrder(base, sessionId, { table: 2, items: [{ item_id: 'nit_cheesecake', qty: 1, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  await takePayment(base, token, sessionId, { amount: 30, method: 'cash' });

  const list = await api(base, '/api/shop/sessions', { token });
  assert.equal(list.status, 200);
  const row = list.json.find((s) => s.id === sessionId);
  assert.ok(row.split, 'الصف فيه ملخص التقسيم');
  assert.equal(row.split.total, 65);
  assert.equal(row.split.paid, 30);
  assert.equal(row.split.outstanding, 35);
});

// ================= ١١) الفاتورة بتتغير بعد التقسيم بالصنف =================

test('طلب جديد بعد التقسيم بالصنف: التقسيم بيبقى بايت والتحصيل والإقفال بيترفضوا', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 2);
  const first = await addOrder(base, sessionId, {
    table: 2,
    items: [{ item_id: 'nit_cheesecake', qty: 1, option_ids: [] }],
  });
  await createSplit(base, token, sessionId, {
    mode: 'items',
    shares: [{ lines: [{ order_id: first, line_index: 0 }] }],
  });

  // الزبون طلب حاجة تانية على نفس الترابيزة: الفاتورة بقت أكبر من الأجزاء
  await addOrder(base, sessionId, { table: 2, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] });

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.bill.total, 80);
  assert.equal(view.json.split.stale, true);
  assert.equal(view.json.split.stale_reason, 'uncovered_lines');

  const pay = await takePayment(base, token, sessionId, { amount: 10, method: 'cash' });
  assert.equal(pay.status, 409);
  assert.equal(pay.json.error.code, 'SPLIT_STALE');

  const blocked = await closeSession(base, token, sessionId);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'SPLIT_STALE');
});

test('تقسيم بالتساوي بعد طلب جديد: بيتحسب من جديد على الإجمالي الجديد', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 3);
  await addOrder(base, sessionId, { table: 3, items: [{ item_id: 'nit_cheesecake', qty: 1, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  await addOrder(base, sessionId, { table: 3, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] });

  const view = await bill(base, token, sessionId);
  assert.equal(view.json.bill.total, 80);
  assert.equal(view.json.split.total, 80);
  assert.equal(view.json.split.stale, false);
  assert.deepEqual(view.json.split.shares.map((s) => s.amount), [40, 40]);
});

// ================= ١٢) طلب مدفوع على الجلسة =================

test('رفض التقسيم لو فيه طلب مدفوع على الجلسة (مايتدفعش مرتين)', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 4);
  const orderId = await addOrder(base, sessionId, {
    table: 4,
    items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }],
  });

  const pay = await api(base, `/api/shop/finance/orders/${orderId}/pay`, { token, method: 'POST', body: { method: 'cash' } });
  assert.equal(pay.status, 200);

  const split = await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });
  assert.equal(split.status, 409);
  assert.equal(split.json.error.code, 'SPLIT_ORDER_PAID');
});

// ================= ١٣) استرداد جزء من دفعة، وإقفال الزبون =================

test('استرداد جزء من دفعة: المتبقي بيزيد بالجزء المسترد بس', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 5);
  await addOrder(base, sessionId, { table: 5, items: [{ item_id: 'nit_cheesecake', qty: 1, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });

  const pay = await takePayment(base, token, sessionId, { amount: 30, method: 'cash' });
  assert.equal(pay.status, 200);
  const refund = await refundPayment(base, token, sessionId, pay.json.payment_id, { amount: 10, reason: 'حساب غلط' });
  assert.equal(refund.status, 200);
  assert.equal(refund.json.refunded, 10);
  assert.equal(refund.json.outstanding, 45);

  // أكبر من المتبقي من الدفعة نفسها مرفوض
  const tooBig = await refundPayment(base, token, sessionId, pay.json.payment_id, { amount: 25, reason: 'زيادة' });
  assert.equal(tooBig.status, 409);
  assert.equal(tooBig.json.error.code, 'REFUND_TOO_LARGE');

  // الاسترداد محتاج سبب مكتوب
  const noReason = await refundPayment(base, token, sessionId, pay.json.payment_id, { amount: 5 });
  assert.equal(noReason.status, 400);
  assert.equal(noReason.json.error.code, 'REASON_REQUIRED');
});

test('الزبون نفسه ما يقفلش الجلسة وهي فيها متبقي', async () => {
  const { base } = await startServer();
  const token = await ownerToken(base);
  const sessionId = await openTable(base, 6);
  await addOrder(base, sessionId, { table: 6, items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }] });
  await createSplit(base, token, sessionId, { mode: 'persons', people: 2 });

  const guest = await api(base, `/api/public/sessions/${sessionId}/close?slug=${SLUG}`, { method: 'POST', body: {} });
  assert.equal(guest.status, 409);
  assert.equal(guest.json.error.code, 'SPLIT_UNPAID');
});
