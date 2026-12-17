// Suppliers and purchase orders: the supplier record, the draft -> sent -> received
// lifecycle, partial receipts, cancel after a partial receipt, and the cost that
// receipts leave behind (two prices for the same ingredient included).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const ing = (over = {}) => ({ name: 'لحمة مفرومة', unit: 'kg', stock: 10, par_level: 2, unit_cost: 300, ...over });

async function setup() {
  const { base, db } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const meat = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing() });
  assert.equal(meat.status, 201);
  const sup = await api(base, '/api/shop/suppliers', {
    token: t,
    method: 'POST',
    body: { name: 'مورد اللحوم', phone: '01001234567', note: 'بيوصل الصبح', ingredient_ids: [meat.json.id] },
  });
  assert.equal(sup.status, 201);
  return { base, db, t, meat: meat.json, sup: sup.json };
}

const poBody = (supplierId, lines, over = {}) => ({ supplier_id: supplierId, lines, ...over });

test('suppliers: a real record with phone, note and the ingredients it supplies', async () => {
  const { base, t, meat, sup } = await setup();

  assert.equal(sup.name, 'مورد اللحوم');
  assert.equal(sup.phone, '01001234567');
  assert.deepEqual(sup.ingredient_ids, [meat.id]);
  assert.equal(sup.ingredients.length, 1);
  assert.equal(sup.ingredients[0].name, 'لحمة مفرومة');

  const list = await api(base, '/api/shop/suppliers', { token: t });
  assert.equal(list.status, 200);
  assert.equal(list.json.suppliers.length, 1);

  // المادة بتشاور على مورّدها الافتراضي، والمورّد بيعرف إنه بيوردها
  const linked = await api(base, `/api/shop/inventory/${meat.id}`, { token: t, method: 'PUT', body: { supplier_id: sup.id } });
  assert.equal(linked.status, 200);
  assert.equal(linked.json.supplier_id, sup.id);
  const after = await api(base, '/api/shop/suppliers', { token: t });
  assert.equal(after.json.suppliers[0].ingredients[0].is_default, true);
  const inv = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(inv.json.items[0].supplier_name, 'مورد اللحوم');

  // شيل المادة من قائمة المورّد ← الافتراضي بيتشال معاها
  const unlinked = await api(base, `/api/shop/suppliers/${sup.id}`, { token: t, method: 'PUT', body: { ingredient_ids: [] } });
  assert.equal(unlinked.status, 200);
  assert.equal(unlinked.json.ingredient_ids.length, 0);
  const inv2 = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(inv2.json.items[0].supplier_id, null);

  const badName = await api(base, '/api/shop/suppliers', { token: t, method: 'POST', body: { name: 'x' } });
  assert.equal(badName.status, 400);
  assert.equal(badName.json.error.code, 'INVALID_NAME');
  const badPhone = await api(base, '/api/shop/suppliers', { token: t, method: 'POST', body: { name: 'مورد تاني', phone: 'abc' } });
  assert.equal(badPhone.status, 400);
  assert.equal(badPhone.json.error.code, 'INVALID_PHONE');
  const foreign = await api(base, '/api/shop/suppliers', { token: t, method: 'POST', body: { name: 'مورد تالت', ingredient_ids: ['inv_nope'] } });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.json.error.code, 'INVALID_INGREDIENT');
});

test('purchase order: draft -> sent -> received, and receiving is what raises stock', async () => {
  const { base, t, meat, sup } = await setup();

  const created = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 5, unit_cost: 320 }], { note: 'توريد الأسبوع' }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'draft');
  assert.equal(created.json.number, 'PO-00001');
  assert.equal(created.json.total, 1600, '5 كجم × 320 = 1600 جنيه');
  assert.equal(created.json.lines[0].remaining, 5);
  assert.equal(created.json.lines[0].unit_label, 'كجم');

  const beforeSend = await api(base, `/api/shop/purchase-orders/${created.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: created.json.lines[0].line_id, qty: 5 }] },
  });
  assert.equal(beforeSend.status, 409);
  assert.equal(beforeSend.json.error.code, 'PO_NOT_SENT');

  const sent = await api(base, `/api/shop/purchase-orders/${created.json.id}/send`, { token: t, method: 'POST' });
  assert.equal(sent.status, 200);
  assert.equal(sent.json.status, 'sent');
  assert.ok(sent.json.sent_at);

  const stockBefore = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(stockBefore.stock, 10, 'الإرسال لوحده مابيرفعش الرصيد');

  const received = await api(base, `/api/shop/purchase-orders/${created.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: created.json.lines[0].line_id, qty: 5 }] },
  });
  assert.equal(received.status, 200);
  assert.equal(received.json.status, 'received');
  assert.equal(received.json.lines[0].qty_received, 5);
  assert.equal(received.json.received_value, 1600);
  assert.ok(received.json.received_at);

  const invAfter = (await api(base, '/api/shop/inventory', { token: t })).json;
  const stock = invAfter.items[0];
  // قيمة المخزون في الملخص = مجموع قيم الصفوف بالظبط (قروش صحيحة، مفيش فرق تقريب)
  assert.equal(invAfter.summary.value, invAfter.items.reduce((s, i) => s + i.value, 0));
  assert.equal(stock.stock, 15);
  // متوسط مرجّح على اللي في الرف: (10×300 + 5×320) ÷ 15 = 306.67
  assert.equal(stock.unit_cost, 306.67, 'التكلفة بقت من اللي اتدفع فعلًا، مرجّحة بالكمية');
  assert.equal(stock.last_unit_cost, 320, 'وآخر سعر مدفوع محفوظ زي ما هو');

  // الحركة في نفس سجل الحركة المعتاد، ومربوطة بأمر الشراء
  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(moves.json.moves.length, 1);
  assert.equal(moves.json.moves[0].reason, 'receive');
  assert.equal(moves.json.moves[0].delta, 5);
  assert.equal(moves.json.moves[0].stock_after, 15);
  assert.equal(moves.json.moves[0].purchase_order_id, created.json.id);

  const cancelReceived = await api(base, `/api/shop/purchase-orders/${created.json.id}/cancel`, { token: t, method: 'POST' });
  assert.equal(cancelReceived.status, 409);
  assert.equal(cancelReceived.json.error.code, 'PO_RECEIVED');
});

test('partial receipt: the rest arrives later and only then is the order complete', async () => {
  const { base, t, meat, sup } = await setup();
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 10, unit_cost: 300 }]),
  });
  await api(base, `/api/shop/purchase-orders/${po.json.id}/send`, { token: t, method: 'POST' });
  const line = po.json.lines[0].line_id;

  const first = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 4 }] },
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.status, 'partial');
  assert.equal(first.json.lines[0].qty_received, 4);
  assert.equal(first.json.lines[0].remaining, 6);
  assert.equal(first.json.received_at, null, 'الأمر لسه ما استلمش بالكامل');

  const tooMuch = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 7 }] },
  });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.json.error.code, 'OVER_RECEIPT');

  const zero = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 0 }] },
  });
  assert.equal(zero.status, 400);
  assert.equal(zero.json.error.code, 'INVALID_QTY');

  const second = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 6 }] },
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.status, 'received');
  assert.equal(second.json.lines[0].qty_received, 10);
  assert.equal(second.json.receipts.length, 2);

  const stock = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(stock.stock, 20, '10 اللي كانوا + 10 اللي وصلوا');
  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(moves.json.moves.filter((m) => m.reason === 'receive').length, 2);
});

test('cancel after a partial receipt puts the stock back exactly where it was', async () => {
  const { base, t, meat, sup } = await setup();
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 8, unit_cost: 310 }]),
  });
  await api(base, `/api/shop/purchase-orders/${po.json.id}/send`, { token: t, method: 'POST' });
  const line = po.json.lines[0].line_id;

  await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 3 }] },
  });
  const mid = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(mid.stock, 13);
  assert.equal(mid.unit_cost, 302.31, '(10×300 + 3×310) ÷ 13 = 302.307… ← 302.31');

  const cancelled = await api(base, `/api/shop/purchase-orders/${po.json.id}/cancel`, {
    token: t,
    method: 'POST',
    body: { reason: 'البضاعة رجعت للمورّد' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.status, 'cancelled');
  assert.equal(cancelled.json.stock_reversed, true);

  const stock = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(stock.stock, 10, 'الرصيد رجع زي ما كان');
  assert.equal(stock.unit_cost, 300, 'والتكلفة رجعت لسعرها القديم');
  assert.equal(stock.value, 3000, 'وقيمة الرصيد كمان');

  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  const cancelMove = moves.json.moves.find((m) => m.reason === 'purchase_cancel');
  assert.ok(cancelMove);
  assert.equal(cancelMove.delta, -3);
  assert.equal(cancelMove.stock_after, 10);
  assert.equal(cancelMove.purchase_order_id, po.json.id);

  const again = await api(base, `/api/shop/purchase-orders/${po.json.id}/cancel`, { token: t, method: 'POST' });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'PO_CANCELLED');

  const afterCancel = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: line, qty: 1 }] },
  });
  assert.equal(afterCancel.status, 409);
  assert.equal(afterCancel.json.error.code, 'PO_CLOSED');
});

test('two prices for the same ingredient: weighted average, and both prices stay visible', async () => {
  const { base, t, meat, sup } = await setup();
  // نبدأ من رصيد صفر عشان المتوسط يبان من الأرقام بوضوح
  await api(base, `/api/shop/inventory/${meat.id}/stock`, { token: t, method: 'POST', body: { stock: 0, reason: 'count' } });

  const first = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 10, unit_cost: 300 }]),
  });
  await api(base, `/api/shop/purchase-orders/${first.json.id}/send`, { token: t, method: 'POST' });
  await api(base, `/api/shop/purchase-orders/${first.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: first.json.lines[0].line_id, qty: 10 }] },
  });
  const one = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(one.unit_cost, 300);
  assert.equal(one.last_unit_cost, 300);

  const second = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 10, unit_cost: 400 }]),
  });
  await api(base, `/api/shop/purchase-orders/${second.json.id}/send`, { token: t, method: 'POST' });
  const received = await api(base, `/api/shop/purchase-orders/${second.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: second.json.lines[0].line_id, qty: 10 }] },
  });
  assert.equal(received.status, 200);

  const two = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(two.stock, 20);
  assert.equal(two.unit_cost, 350, 'متوسط مرجّح: (10×300 + 10×400) ÷ 20');
  assert.equal(two.last_unit_cost, 400, 'وآخر سعر مدفوع فعلًا ظاهر جنبه');
  assert.equal(two.value, 7000);

  // السجل بيوضّح السعرين، مش متوسط مخفي
  const costs = await api(base, `/api/shop/inventory/${meat.id}/costs`, { token: t });
  assert.equal(costs.status, 200);
  assert.equal(costs.json.costs.length, 2);
  const prices = costs.json.costs.map((c) => c.unit_cost).sort((a, b) => a - b);
  assert.deepEqual(prices, [300, 400]);
  assert.equal(costs.json.ingredient.unit_cost, 350);

  // تكلفة الوصفة وهامش الطبق بيستخدموا المتوسط الجديد
  const recipe = await api(base, '/api/shop/recipes/nit_latte', {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: meat.id, qty: 0.1 }] },
  });
  assert.equal(recipe.status, 200);
  assert.equal(recipe.json.cost, 35, '0.1 كجم × 350');
  const recipes = await api(base, '/api/shop/recipes', { token: t });
  const latte = recipes.json.recipes.find((r) => r.item_id === 'nit_latte');
  assert.equal(latte.price, 40);
  assert.equal(latte.margin_bp, 1250, '(40 − 35) ÷ 40 = 12.5%');
});

test('an ingredient that belongs to another shop is refused, and nothing moves', async () => {
  const { base, db, t, meat, sup } = await setup();
  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);

  const foreignLine = await api(base, '/api/shop/purchase-orders', {
    token: burger,
    method: 'POST',
    body: { supplier_id: sup.id, lines: [{ ingredient_id: meat.id, qty: 1, unit_cost: 100 }] },
  });
  assert.ok([400, 404].includes(foreignLine.status), 'مادة محل تاني مايتبناش عليها أمر شراء');

  const foreignSupplier = await api(base, '/api/shop/suppliers', {
    token: burger,
    method: 'POST',
    body: { name: 'مورد برجر', ingredient_ids: [meat.id] },
  });
  assert.equal(foreignSupplier.status, 400);
  assert.equal(foreignSupplier.json.error.code, 'INVALID_INGREDIENT');

  // أمر شراء سليم، وبعدين سطر بيشاور على مادة محل تاني (كتابة مباشرة على الواعدة)
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 5, unit_cost: 300 }]),
  });
  await api(base, `/api/shop/purchase-orders/${po.json.id}/send`, { token: t, method: 'POST' });
  const foreignMeat = await api(base, '/api/shop/inventory', {
    token: burger,
    method: 'POST',
    body: ing({ name: 'لحمة برجر', stock: 4 }),
  });
  const stored = await db.get('purchase_orders', po.json.id);
  await db.update('purchase_orders', po.json.id, {
    lines: stored.lines.map((l) => ({ ...l, ingredient_id: foreignMeat.json.id })),
  });
  const refused = await api(base, `/api/shop/purchase-orders/${po.json.id}/receive`, {
    token: t,
    method: 'POST',
    body: { lines: [{ line_id: po.json.lines[0].line_id, qty: 5 }] },
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.json.error.code, 'INVALID_INGREDIENT');

  const mine = (await api(base, '/api/shop/inventory', { token: t })).json.items[0];
  assert.equal(mine.stock, 10, 'مفيش رصيد اتحرك');
  const theirs = await api(base, '/api/shop/inventory', { token: burger });
  assert.equal(theirs.json.items.find((i) => i.id === foreignMeat.json.id).stock, 4);

  const peek = await api(base, `/api/shop/purchase-orders/${po.json.id}`, { token: burger });
  assert.equal(peek.status, 404, 'محل تاني مايشوفش أمر الشراء');
});

test('purchase order rules: draft only edits, staff without the menu permission is refused', async () => {
  const { base, t, meat, sup } = await setup();
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 2, unit_cost: 250 }]),
  });
  const edited = await api(base, `/api/shop/purchase-orders/${po.json.id}`, {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: meat.id, qty: 3, unit_cost: 250 }] },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.total, 750);

  await api(base, `/api/shop/purchase-orders/${po.json.id}/send`, { token: t, method: 'POST' });
  const afterSend = await api(base, `/api/shop/purchase-orders/${po.json.id}`, {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: meat.id, qty: 9, unit_cost: 250 }] },
  });
  assert.equal(afterSend.status, 409);
  assert.equal(afterSend.json.error.code, 'PO_NOT_DRAFT');
  const deleted = await api(base, `/api/shop/purchase-orders/${po.json.id}`, { token: t, method: 'DELETE' });
  assert.equal(deleted.status, 409);

  // الملخص بيتعرض بنفس وحدة السطور (جنيه)، مش قروش
  const listed = await api(base, '/api/shop/purchase-orders', { token: t });
  const rowTotal = listed.json.orders.find((o) => o.id === po.json.id).total;
  assert.equal(listed.json.summary.ordered_value, rowTotal, 'قيمة الأوامر المفتوحة بنفس وحدة السطور');
  assert.equal(rowTotal, 750);

  const staffRead = await api(base, '/api/shop/purchase-orders', { token: staff });
  assert.equal(staffRead.status, 200);
  assert.equal(staffRead.json.orders.length, 1);
  assert.equal(staffRead.json.orders[0].total, null, 'الموظف بلا صلاحية منيو مايشوفش الأسعار');
  const staffWrite = await api(base, '/api/shop/purchase-orders', {
    token: staff,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 1, unit_cost: 100 }]),
  });
  assert.equal(staffWrite.status, 403);
  const staffSupplier = await api(base, '/api/shop/suppliers', { token: staff, method: 'POST', body: { name: 'محاولة' } });
  assert.equal(staffSupplier.status, 403);

  const noLines = await api(base, '/api/shop/purchase-orders', { token: t, method: 'POST', body: { supplier_id: sup.id, lines: [] } });
  assert.equal(noLines.status, 400);
  assert.equal(noLines.json.error.code, 'INVALID_LINES');
  const badSupplier = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: { supplier_id: 'sup_nope', lines: [{ ingredient_id: meat.id, qty: 1, unit_cost: 100 }] },
  });
  assert.equal(badSupplier.status, 404);
  const supplierInUse = await api(base, `/api/shop/suppliers/${sup.id}`, { token: t, method: 'DELETE' });
  assert.equal(supplierInUse.status, 409, 'مورّد مرتبط بأمر شراء مفتوح مايتحذفش');
});

test('money stays in whole piastres: a fractional quantity rounds once, half up', async () => {
  const { base, t, meat, sup } = await setup();
  const po = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [
      { ingredient_id: meat.id, qty: 0.333, unit_cost: 3.33 },
      { ingredient_id: meat.id, qty: 0.5, unit_cost: 1.01 },
    ]),
  });
  // السطر المكرر مرفوض
  assert.equal(po.status, 400);
  assert.equal(po.json.error.code, 'DUPLICATE_INGREDIENT');

  const single = await api(base, '/api/shop/purchase-orders', {
    token: t,
    method: 'POST',
    body: poBody(sup.id, [{ ingredient_id: meat.id, qty: 0.333, unit_cost: 3.33 }]),
  });
  assert.equal(single.status, 201);
  // 333 قرش × 0.333 = 110.889 قرش ← 111 قرش بالضبط
  assert.equal(single.json.lines[0].line_total, 1.11);
  assert.equal(single.json.total, 1.11);
});
