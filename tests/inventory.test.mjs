// Inventory & recipes: stock CRUD, par levels, recorded moves, recipe costs, and
// the stock deduction that follows an order (and its reversal on cancel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';

const ing = (over = {}) => ({ name: 'لحمة مفرومة', unit: 'kg', stock: 12, par_level: 5, unit_cost: 320, ...over });

test('inventory: create, list with units and par flags, edit, and delete', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const meat = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing() });
  assert.equal(meat.status, 201);
  assert.equal(meat.json.unit, 'kg');
  assert.equal(meat.json.unit_label, 'كجم');
  assert.equal(meat.json.low, false);
  assert.equal(meat.json.value, 3840);

  const bread = await api(base, '/api/shop/inventory', {
    token: t,
    method: 'POST',
    body: { name: 'عيش بلدي', unit: 'piece', stock: 20, par_level: 40, unit_cost: 2 },
  });
  assert.equal(bread.status, 201);
  assert.equal(bread.json.low, true, 'below par is flagged');

  const list = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(list.status, 200);
  assert.equal(list.json.items.length, 2);
  assert.equal(list.json.summary.items, 2);
  assert.equal(list.json.summary.low, 1);
  assert.ok(list.json.units.some((u) => u.value === 'kg' && u.label === 'كجم'));
  assert.equal(list.json.items[0].name, 'عيش بلدي', 'low items sort first');

  const edited = await api(base, `/api/shop/inventory/${meat.json.id}`, {
    token: t,
    method: 'PUT',
    body: { par_level: 20 },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.par_level, 20);
  assert.equal(edited.json.low, true, 'raising par above stock makes it low');
  assert.equal(edited.json.name, 'لحمة مفرومة', 'fields not sent are kept');

  const gone = await api(base, `/api/shop/inventory/${bread.json.id}`, { token: t, method: 'DELETE' });
  assert.equal(gone.status, 200);
  assert.equal(gone.json.deleted, true);
  const after = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(after.json.items.length, 1);
});

test('inventory: a stock change is recorded as a move with the delta the shop actually saw', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const row = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing({ stock: 10 }) });

  const set = await api(base, `/api/shop/inventory/${row.json.id}/stock`, {
    token: t,
    method: 'POST',
    body: { stock: 7, reason: 'waste', note: 'باظ في التلاجة' },
  });
  assert.equal(set.status, 200);
  assert.equal(set.json.stock, 7);

  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(moves.status, 200);
  assert.equal(moves.json.moves.length, 1);
  assert.equal(moves.json.moves[0].delta, -3);
  assert.equal(moves.json.moves[0].stock_after, 7);
  assert.equal(moves.json.moves[0].reason, 'waste');
  assert.equal(moves.json.moves[0].note, 'باظ في التلاجة');

  const badReason = await api(base, `/api/shop/inventory/${row.json.id}/stock`, {
    token: t,
    method: 'POST',
    body: { stock: 5, reason: 'order' },
  });
  assert.equal(badReason.status, 400);
  assert.equal(badReason.json.error.code, 'INVALID_REASON');
});

test('inventory: bad units, bad numbers and empty names are refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const unit = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing({ unit: 'kilo' }) });
  assert.equal(unit.status, 400);
  assert.equal(unit.json.error.code, 'INVALID_UNIT');

  const stock = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing({ stock: -4 }) });
  assert.equal(stock.status, 400);
  assert.equal(stock.json.error.code, 'INVALID_STOCK');

  const name = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: ing({ name: 'x' }) });
  assert.equal(name.status, 400);
  assert.equal(name.json.error.code, 'INVALID_NAME');
});

test('recipes: a dish points at ingredients, costs add up, and foreign ids are refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const milk = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'لبن', unit: 'l', stock: 30, par_level: 10, unit_cost: 28 } });
  const beans = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'بن', unit: 'kg', stock: 5, par_level: 2, unit_cost: 400 } });

  const saved = await api(base, '/api/shop/recipes/nit_latte', {
    token: t,
    method: 'PUT',
    body: {
      lines: [
        { ingredient_id: milk.json.id, qty: 0.2 },
        { ingredient_id: beans.json.id, qty: 0.018 },
      ],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.lines.length, 2);
  assert.equal(saved.json.cost, 12.8, '0.2L milk + 0.018kg beans = 5.6 + 7.2');

  const list = await api(base, '/api/shop/recipes', { token: t });
  assert.equal(list.status, 200);
  const latte = list.json.recipes.find((r) => r.item_id === 'nit_latte');
  assert.ok(latte);
  assert.equal(latte.lines[0].unit_label, 'لتر');
  assert.equal(latte.lines[1].unit_label, 'كجم');

  const dup = await api(base, '/api/shop/recipes/nit_latte', {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: milk.json.id, qty: 1 }, { ingredient_id: milk.json.id, qty: 2 }] },
  });
  assert.equal(dup.status, 400);
  assert.equal(dup.json.error.code, 'DUPLICATE_INGREDIENT');

  const foreign = await api(base, '/api/shop/recipes/nit_latte', {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: 'inv_nope', qty: 1 }] },
  });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.json.error.code, 'INVALID_INGREDIENT');

  const unknownDish = await api(base, '/api/shop/recipes/nit_nope', { token: t, method: 'PUT', body: { lines: [] } });
  assert.equal(unknownDish.status, 404);

  const cleared = await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'PUT', body: { lines: [] } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.lines.length, 0);
  const after = await api(base, '/api/shop/recipes', { token: t });
  assert.equal(after.json.recipes.length, 0);
});

test('recipes: an ingredient used in a recipe cannot be deleted out from under it', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const milk = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'لبن', unit: 'l', stock: 30, par_level: 10, unit_cost: 28 } });
  await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'PUT', body: { lines: [{ ingredient_id: milk.json.id, qty: 0.2 }] } });

  const blocked = await api(base, `/api/shop/inventory/${milk.json.id}`, { token: t, method: 'DELETE' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'INGREDIENT_IN_USE');

  await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'DELETE' });
  const freed = await api(base, `/api/shop/inventory/${milk.json.id}`, { token: t, method: 'DELETE' });
  assert.equal(freed.status, 200);
});

test('an order takes the recipe down from stock, and cancelling puts it back once', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const milk = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'لبن', unit: 'l', stock: 10, par_level: 3, unit_cost: 28 } });
  const beans = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'بن', unit: 'kg', stock: 2, par_level: 0.5, unit_cost: 400 } });
  await api(base, '/api/shop/recipes/nit_latte', {
    token: t,
    method: 'PUT',
    body: { lines: [{ ingredient_id: milk.json.id, qty: 0.2 }, { ingredient_id: beans.json.id, qty: 0.018 }] },
  });

  const order = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: { items: [{ item_id: 'nit_latte', qty: 2, option_ids: ['nopt_l_m'] }], service: 'dine_in', table_number: 2, payment_method: 'unpaid' },
  });
  assert.equal(order.status, 201);

  const afterOrder = await api(base, '/api/shop/inventory', { token: t });
  const milkAfter = afterOrder.json.items.find((i) => i.id === milk.json.id);
  const beansAfter = afterOrder.json.items.find((i) => i.id === beans.json.id);
  assert.equal(milkAfter.stock, 9.6, 'two lattes take 0.4L of milk');
  assert.equal(beansAfter.stock, 1.964, 'and 0.036kg of beans');

  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  const orderMoves = moves.json.moves.filter((m) => m.reason === 'order');
  assert.equal(orderMoves.length, 2);
  assert.ok(orderMoves.every((m) => m.order_id === order.json.id));
  assert.ok(orderMoves.some((m) => m.ingredient_name === 'لبن' && m.delta === -0.4));

  const cancelled = await api(base, `/api/shop/orders/${order.json.id}/cancel`, {
    token: t,
    method: 'POST',
    body: { reason: 'الزبون مشي' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.status, 'cancelled');

  const afterCancel = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(afterCancel.json.items.find((i) => i.id === milk.json.id).stock, 10);
  assert.equal(afterCancel.json.items.find((i) => i.id === beans.json.id).stock, 2);

  const again = await api(base, `/api/shop/orders/${order.json.id}/cancel`, { token: t, method: 'POST', body: { reason: 'تاني' } });
  assert.equal(again.status, 409);
  const finalMoves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(finalMoves.json.moves.filter((m) => m.reason === 'cancel').length, 2, 'restored once, not twice');
});

test('an order for a dish with no recipe leaves stock alone', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const tea = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'شاي', unit: 'g', stock: 500, par_level: 100, unit_cost: 0.4 } });
  const order = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: { items: [{ item_id: 'nit_tea', qty: 3 }], service: 'takeaway' },
  });
  assert.equal(order.status, 201);
  const list = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(list.json.items.find((i) => i.id === tea.json.id).stock, 500);
  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(moves.json.moves.length, 0);
});

test('permissions and shop isolation: staff can look, only the menu permission can change', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const burger = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);

  const row = await api(base, '/api/shop/inventory', { token: owner, method: 'POST', body: ing() });
  assert.equal(row.status, 201);

  const staffList = await api(base, '/api/shop/inventory', { token: staff });
  assert.equal(staffList.status, 200);
  assert.equal(staffList.json.items.length, 1);
  assert.equal(staffList.json.items[0].unit_cost, undefined, 'cost stays with the menu permission');
  assert.equal(staffList.json.summary.value, undefined);

  const staffWrite = await api(base, '/api/shop/inventory', { token: staff, method: 'POST', body: ing({ name: 'سكر' }) });
  assert.equal(staffWrite.status, 403);
  assert.equal(staffWrite.json.error.code, 'PERM_REQUIRED');

  const staffStock = await api(base, `/api/shop/inventory/${row.json.id}/stock`, { token: staff, method: 'POST', body: { stock: 1 } });
  assert.equal(staffStock.status, 403);

  const foreignEdit = await api(base, `/api/shop/inventory/${row.json.id}`, { token: burger, method: 'PUT', body: { name: 'مسروق' } });
  assert.equal(foreignEdit.status, 404);

  const foreignDelete = await api(base, `/api/shop/inventory/${row.json.id}`, { token: burger, method: 'DELETE' });
  assert.equal(foreignDelete.status, 404);

  const foreignRecipe = await api(base, '/api/shop/recipes/nit_latte', { token: burger, method: 'PUT', body: { lines: [] } });
  assert.equal(foreignRecipe.status, 404, 'a dish from another shop is not found');
});

// الإرجاع بالظبط اللي اتخصم: الطلب بيسجّل الكميات اللي خدها، والإلغاء بيقرأ منها.
// تعديل الوصفة بعد الطلب مبيغيّرش اللي بيرجع.
test('cancel restores exactly what the order took, even if the recipe changed since', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const milk = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'لبن', unit: 'l', stock: 10, par_level: 3, unit_cost: 28 } });
  await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'PUT', body: { lines: [{ ingredient_id: milk.json.id, qty: 0.2 }] } });

  const order = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: { items: [{ item_id: 'nit_latte', qty: 2, option_ids: ['nopt_l_m'] }], service: 'dine_in', table_number: 2, payment_method: 'unpaid' },
  });
  assert.equal(order.status, 201);
  const afterOrder = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(afterOrder.json.items.find((i) => i.id === milk.json.id).stock, 9.6, 'two lattes took 0.4L');

  // الوصفة اتغيّرت بعد الطلب وقبل الإلغاء
  await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'PUT', body: { lines: [{ ingredient_id: milk.json.id, qty: 0.5 }] } });

  const cancelled = await api(base, `/api/shop/orders/${order.json.id}/cancel`, { token: t, method: 'POST', body: { reason: 'الزبون مشي' } });
  assert.equal(cancelled.status, 200);

  const afterCancel = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(afterCancel.json.items.find((i) => i.id === milk.json.id).stock, 10, 'the 0.4L that was taken comes back, not the 1.0L the new recipe would say');

  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  const cancelMove = moves.json.moves.find((m) => m.reason === 'cancel');
  assert.equal(cancelMove.delta, 0.4);
});

test('an order from before inventory existed cancels without touching stock', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const milk = await api(base, '/api/shop/inventory', { token: t, method: 'POST', body: { name: 'لبن', unit: 'l', stock: 10, par_level: 3, unit_cost: 28 } });
  await api(base, '/api/shop/recipes/nit_latte', { token: t, method: 'PUT', body: { lines: [{ ingredient_id: milk.json.id, qty: 0.2 }] } });

  // ord_demo_1 من البيانات التجريبية: اتعمل قبل المخزون، فمفيش stock_taken عليه
  const cancelled = await api(base, '/api/shop/orders/ord_demo_1/cancel', { token: t, method: 'POST', body: { reason: 'طلب قديم' } });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.status, 'cancelled');

  const list = await api(base, '/api/shop/inventory', { token: t });
  assert.equal(list.json.items.find((i) => i.id === milk.json.id).stock, 10, 'nothing to restore, nothing invented');
  const moves = await api(base, '/api/shop/inventory/moves', { token: t });
  assert.equal(moves.json.moves.length, 0, 'and no fake move is written');
});
