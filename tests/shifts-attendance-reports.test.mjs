import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF, BURGER_OWNER } from './helpers.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { zonedParts } = require('../server/lib/tz');

const post = (base, path, token, body) => api(base, path, { method: 'POST', token, body });
const DAY = 86400000;
// تاريخ التقويم بتوقيت المحل (القاهرة): الحضور والتقارير يفرّزان بالطابع المحلي،
// فاختيار تاريخ UTC يفشل يوميًا بين 22:00 و24:00 UTC حين يسبق فيه محل الليل يوم UTC.
const cairoDate = (ms) => {
  const p = zonedParts(ms, 'Africa/Cairo');
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

async function nileShop(db) {
  return (await db.query('shops', [{ field: 'slug', value: 'nile-cafe' }]))[0];
}

test('shift closes with a counted difference, keeps the totals and the note', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const shop = await nileShop(db);
  // العهدة الافتتاحية 100.50 جنيه = 10050 قرش (لا 100.5 قرش ولا 10050 جنيه)
  const opened = await post(base, '/api/shop/finance/shift/open', owner, { opening_cash: 100.5 });
  assert.equal(opened.status, 201);
  assert.equal(opened.json.opening_cash, 100.5);
  const stored = await db.get('finance_shifts', opened.json.id);
  assert.equal(stored.opening_cash_minor, 10050);
  assert.equal((await post(base, '/api/shop/finance/expenses', owner, { amount: 20, description: 'Cleaning', method: 'cash' })).status, 201);
  const closed = await post(base, '/api/shop/finance/shift/close', owner, { counted_cash: 75.5, note: 'ناقص 5 جنيه فكة' });
  assert.equal(closed.status, 200);
  assert.equal(closed.json.expected_cash, 80.5);
  assert.equal(closed.json.counted_cash, 75.5);
  assert.equal(closed.json.difference, -5);
  assert.equal(closed.json.close_note, 'ناقص 5 جنيه فكة');
  assert.equal(closed.json.expected_breakdown.opening_cash, 100.5);
  assert.equal(closed.json.expected_breakdown.cash_expenses, 20);
  const history = await api(base, '/api/shop/finance/shifts', { token: owner });
  assert.equal(history.status, 200);
  assert.equal(history.json[0].id, closed.json.id);
  assert.equal(history.json[0].difference, -5);
  const detail = await api(base, `/api/shop/finance/shifts/${closed.json.id}`, { token: owner });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.shift.status, 'closed');
  assert.equal(detail.json.events.length, 1);
  assert.equal(detail.json.events[0].amount, 20);
  assert.equal((await api(base, `/api/shop/finance/shifts/${closed.json.id}`, { token: await login(base, BURGER_OWNER.email, BURGER_OWNER.password) })).status, 404);
});

test('a shift that crosses midnight keeps its own totals and its own attendance', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const shop = await nileShop(db);
  const opened = await post(base, '/api/shop/finance/shift/open', owner, { opening_cash: 200 });
  const id = opened.json.id;
  // الوردية اتفتحت أمس 23:50، والدفع حصل بعد نص الليل
  const tzMidnight = new Date();
  tzMidnight.setHours(0, 0, 0, 0);
  await db.update('finance_shifts', id, { opened_at: tzMidnight.getTime() - 10 * 60000 });
  const menu = (await api(base, '/api/public/shops/nile-cafe/menu')).json;
  const pos = await post(base, '/api/shop/orders/pos', owner, { payment_method: 'cash', items: [{ item_id: menu.items[0].id, qty: 2 }] });
  assert.equal(pos.status, 201);
  const closed = await post(base, '/api/shop/finance/shift/close', owner, { counted_cash: 200 + pos.json.total });
  assert.equal(closed.json.expected_cash, 200 + pos.json.total);
  assert.equal(closed.json.difference, 0);
  assert.equal(closed.json.totals.cash, pos.json.total);
  // الفتح قبل نص الليل لا يمنع الوردية من الظهور في سجل اليوم
  const history = await api(base, '/api/shop/finance/shifts', { token: owner });
  assert.ok(history.json.some((s) => s.id === id));
});

test('attendance: clock in and out by code, tied to the open shift', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const staffId = (await api(base, '/api/auth/me', { token: staff })).json.user.id;
  const cards = await api(base, '/api/shop/attendance/staff', { token: owner });
  assert.equal(cards.status, 200);
  const card = cards.json.find((c) => c.user_id === staffId);
  assert.match(card.code, /^[2-9A-HJKMNP-Z]{8}$/);
  assert.equal(card.code_display, `ZQR-${card.code}`);
  // بلا وردية مفتوحة مفيش حضور
  assert.equal((await post(base, '/api/shop/attendance/scan', owner, { code: card.code_display })).status, 409);
  assert.equal((await post(base, '/api/shop/finance/shift/open', owner, { opening_cash: 0 })).status, 201);
  const inScan = await post(base, '/api/shop/attendance/scan', owner, { code: ` ${card.code.toLowerCase()} ` });
  assert.equal(inScan.status, 201);
  assert.equal(inScan.json.kind, 'in');
  assert.equal(inScan.json.staff.user_id, staffId);
  const now = await api(base, '/api/shop/attendance/now', { token: staff });
  assert.equal(now.json.count, 1);
  assert.equal(now.json.on_now[0].user_id, staffId);
  const outScan = await post(base, '/api/shop/attendance/scan', owner, { code: card.code });
  assert.equal(outScan.status, 201);
  assert.equal(outScan.json.kind, 'out');
  assert.equal(typeof outScan.json.minutes, 'number');
  assert.equal((await api(base, '/api/shop/attendance/now', { token: owner })).json.count, 0);
  const today = cairoDate(Date.now());
  const summary = await api(base, `/api/shop/attendance/summary?from=${today}&to=${today}`, { token: owner });
  assert.equal(summary.status, 200);
  const row = summary.json.staff.find((s) => s.user_id === staffId);
  assert.equal(row.sessions_count, 1);
  assert.equal(row.open, false);
  assert.ok(row.minutes >= 0);
  // كود من محل تاني مرفوض، والصلاحية مطلوبة
  const other = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);
  assert.equal((await post(base, '/api/shop/attendance/scan', other, { code: card.code })).status, 404);
  assert.equal((await api(base, '/api/shop/attendance/summary', { token: staff })).status, 403);
  assert.equal((await api(base, '/api/shop/attendance/staff', { token: staff })).status, 403);
  // كود جديد يلغي القديم
  const rotated = await post(base, `/api/shop/attendance/staff/${staffId}/code`, owner, {});
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.json.code, card.code);
  assert.equal((await post(base, '/api/shop/attendance/scan', owner, { code: card.code })).status, 404);
  assert.equal((await post(base, '/api/shop/attendance/scan', owner, { code: rotated.json.code })).status, 201);
});

test('attendance session that started before midnight is clipped to the period', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const staffId = (await api(base, '/api/auth/me', { token: staff })).json.user.id;
  const shop = await nileShop(db);
  await post(base, '/api/shop/finance/shift/open', owner, { opening_cash: 0 });
  // بداية اليوم بتوقيت المحل بتجي من الخادم نفسه (series[0].ts) — مش من ساعة جهاز الاختبار،
  // فالاختبار مش بيتغيّر نتيجته لو الجهاز بتوقيت تاني (CI على UTC).
  const day = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const dayStart = (await api(base, `/api/shop/reports?from=${day}&to=${day}`, { token: owner })).json.sales.series[0].ts;
  // دخول قبل نص الليل بساعتين، وخروج بعد نص الليل بثلاث ساعات
  const startedAt = dayStart - 2 * 3600000;
  const endedAt = dayStart + 3 * 3600000;
  await db.set('attendance_events', 'att_span_in', { shop_id: shop.id, staff_user_id: staffId, staff_name: 'Staff', kind: 'in', at: startedAt, shift_id: null });
  await db.set('attendance_events', 'att_span_out', { shop_id: shop.id, staff_user_id: staffId, staff_name: 'Staff', kind: 'out', at: endedAt, started_at: startedAt, minutes: 300, shift_id: null });
  const summary = await api(base, `/api/shop/attendance/summary?from=${day}&to=${day}`, { token: owner });
  const row = summary.json.staff.find((s) => s.user_id === staffId);
  // الجزء اللي جوّه اليوم بس: من نص الليل لحد الخروج = 180 دقيقة، والجلسة كلها 300
  assert.equal(row.minutes, 180);
  assert.equal(row.sessions_count, 1);
  assert.equal(row.open, false);
  assert.equal(row.hours, 3);
});

test('reports: period over snapshots, a dish with no recipe says so, and an empty period', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const shop = await nileShop(db);
  const now = Date.now();
  const day = (n) => cairoDate(now - n * DAY);
  // مادة بتكلفة 300 جنيه للكيلو (الكتابة هنا على محوّل خام: القيمة بالجنيه زي بيانات قديمة،
  // وطبقة المال بتقراها قروش صح) — ووصفة للصنف الأول بس
  await db.set('inventory_items', 'ing_beans', { shop_id: shop.id, name: 'بن', unit: 'kg', stock: 10, unit_cost: 300, stock_value: 3000, active: true });
  await db.set('recipes', 'rec_latte', { shop_id: shop.id, item_id: 'nit_latte', lines: [{ ingredient_id: 'ing_beans', qty: 0.01 }], cost: 300, updated_at: now });
  const mk = (id, at, items) => db.set('orders', id, {
    shop_id: shop.id, created_at: at, status: 'done', total: items.reduce((s, i) => s + i.line_total, 0), items,
  });
  await mk('rep_1', now - 3 * DAY, [{ item_id: 'nit_latte', name: 'لاتيه', qty: 2, unit_price: 40, line_total: 80, status: 'served' }]);
  await mk('rep_2', now - 2 * DAY, [{ item_id: 'nit_mojito', name: 'موهيتو', qty: 3, unit_price: 55, line_total: 165, status: 'served' }]);
  await db.set('stock_moves', 'mov_rep_1', { shop_id: shop.id, ingredient_id: 'ing_beans', ingredient_name: 'بن', unit: 'kg', delta: -0.02, stock_after: 9.98, reason: 'order', created_at: now - 2 * DAY });

  // النهاية عند day(2) لا day(1): طلبات الديمو تُزرع عند الآن-دقائق، وتاريخها
  // يتذبذب حول حدود الليل (UTC/القاهرة) — day(2) يستبعدها في أي ساعة،
  // والبداية day(9) تبقي عدد الأيام = 8 كما تفرض التخريجات.
  const from = day(9);
  const to = day(2);
  const report = await api(base, `/api/shop/reports?from=${from}&to=${to}`, { token: owner });
  assert.equal(report.status, 200);
  const body = report.json;
  assert.equal(body.has_data, true);
  assert.equal(body.days, 8);
  assert.equal(body.sales.series.length, 8);
  // السلسلة هي الإيراد نفسه: مجموع الأيام = إجمالي الفترة
  const seriesTotal = Math.round(body.sales.series.reduce((s, d) => s + d.revenue, 0) * 100) / 100;
  assert.equal(seriesTotal, body.sales.revenue);
  assert.equal(body.sales.orders, 2);
  assert.equal(body.sales.revenue, 245);
  const latte = body.dishes.find((d) => d.item_id === 'nit_latte');
  assert.equal(latte.has_recipe, true);
  assert.equal(latte.unit_cost, 3);
  assert.equal(latte.cost, 6);
  assert.equal(latte.margin, 74);
  assert.equal(latte.margin_bp, 9250);
  const mojito = body.dishes.find((d) => d.item_id === 'nit_mojito');
  assert.equal(mojito.has_recipe, false);
  assert.equal(mojito.margin, null);
  assert.equal(mojito.cost, null);
  assert.equal(mojito.note, 'no_recipe');
  assert.equal(body.dishes_without_recipe, 1);
  assert.equal(body.inventory.usage.length, 1);
  assert.equal(body.inventory.usage[0].qty, 0.02);
  assert.equal(body.inventory.usage[0].value, 6);

  // فترة في المستقبل: أصفار بلا أخطاء، والسلسلة بطول الفترة
  const empty = await api(base, `/api/shop/reports?from=${day(-1)}&to=${day(-3)}`, { token: owner });
  assert.equal(empty.status, 200);
  assert.equal(empty.json.has_data, false);
  assert.equal(empty.json.sales.orders, 0);
  assert.equal(empty.json.sales.revenue, 0);
  assert.equal(empty.json.sales.series.length, 3);
  assert.deepEqual(empty.json.dishes, []);
  assert.equal(empty.json.inventory.usage_total, 0);
  assert.equal(empty.json.dishes_without_recipe, 0);
  // تقويم مقلوب مرفوض
  assert.equal((await api(base, `/api/shop/reports?from=${day(0)}&to=${day(3)}`, { token: owner })).status, 400);
  assert.equal((await api(base, '/api/shop/reports', { token: await login(base, NILE_STAFF.email, NILE_STAFF.password) })).status, 403);
  assert.equal((await api(base, `/api/shop/reports?from=${from}&to=${to}`, { token: await login(base, BURGER_OWNER.email, BURGER_OWNER.password) })).json.sales.orders, 0);
});
