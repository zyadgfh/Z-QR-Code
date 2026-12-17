// تصدير CSV: سقف صريح + قراءة على دفعات بدل 10 آلاف وثيقة في طلب واحد.
// العدّ الأول بيمنع القراءة أصلًا لما النافذة أكبر من السقف، والكتابة على دفعات
// بتخلي الذاكرة ثابتة وأول سطور توصل بدري.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, raw, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { MemoryDB } = require('../server/db/memory.js');
const { parseCsv } = require('../server/lib/csv.js');
const { exportLimits } = require('../server/services/orders.js');

function seedOrder(db, { id, at, total = 50, shopId = 'shop_nile' }) {
  return db.set('orders', id, {
    id,
    shop_id: shopId,
    status: 'done',
    total,
    tip: 0,
    discount_amount: 0,
    tax_total: 0,
    loyalty_discount: 0,
    points_earned: 0,
    created_at: at,
    items: [{ qty: 1, name: 'شاي', line_total: total }],
  });
}

/** محوّل بيعدّ نداءات القراءة عشان نتأكد إن التصدير مش بيحمّل كل حاجة مرة واحدة */
function countingDb() {
  const db = new MemoryDB();
  db.calls = [];
  const queryOrdered = db.queryOrdered.bind(db);
  db.queryOrdered = async (c, filters, opts = {}) => {
    db.calls.push({ collection: c, limit: opts.limit, after: Boolean(opts.after) });
    return queryOrdered(c, filters, opts);
  };
  return db;
}

test('سقف التصدير: قراءة واحدة للعدّ ثم 413 صريح برسالة فيها العدد — بلا قراءة أي وثيقة طلب', async () => {
  const db = countingDb();
  const now = Date.now();
  for (let i = 0; i < 30; i += 1) await seedOrder(db, { id: `ord_cap_${String(i).padStart(3, '0')}`, at: now - i * 1000 });
  db.calls.length = 0;
  const { base } = await startServer({ db, env: { ORDERS_EXPORT_MAX_ROWS: '10' } });
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const res = await api(base, '/api/shop/orders/export', { token: t });
  assert.equal(res.status, 413);
  assert.equal(res.json.error.code, 'EXPORT_TOO_LARGE');
  assert.match(res.json.error.message, /٣٤|34/, 'الرسالة بتقول عدد طلبات الفترة');
  assert.match(res.json.error.message, /10/, 'والسقف المسموح');
  assert.equal(db.calls.filter((c) => c.collection === 'orders').length, 0, 'ولا وثيقة طلب اتقرأت');
});

test('تصدير متدفق: الملف كامل، ومكتوب على دفعات بدل قراءة واحدة كبيرة', async () => {
  const db = countingDb();
  const now = Date.now();
  // 700 طلب > حجم الدفعة (500) عشان نتأكد إن الملف بيتكتب على أكتر من دفعة
  for (let i = 0; i < 700; i += 1) await seedOrder(db, { id: `ord_stream_${String(i).padStart(4, '0')}`, at: now - i * 1000 });
  const { base } = await startServer({ db, env: { ORDERS_EXPORT_MAX_ROWS: '1000' } });
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  db.calls.length = 0;

  const res = await raw(base, '/api/shop/orders/export', { headers: { authorization: `Bearer ${t}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  const exported = Number(res.headers['x-export-rows']);
  assert.ok(exported >= 700, `كل طلبات الفترة (${exported})`);
  const rows = parseCsv(res.buffer.toString('utf8'));
  assert.equal(rows.length, exported + 1, 'سطر عناوين + طلب لكل صف');
  assert.equal(rows[0][0].replace('\uFEFF', ''), 'رقم الطلب');

  const orderReads = db.calls.filter((c) => c.collection === 'orders');
  assert.ok(orderReads.length >= 2, `القراءة على دفعات (${orderReads.length} دفعة)`);
  for (const call of orderReads) assert.ok(call.limit <= 500, `دفعة صغيرة لا أكبر من 500: ${call.limit}`);
  assert.ok(orderReads.slice(1).every((c) => c.after), 'كل دفعة بعد الأولى بتكمل من مؤشر');
});

test('تصدير المنصة: نفس السقف والتدفق، وبيحترم نافذة from/to', async () => {
  const db = countingDb();
  const now = Date.now();
  for (let i = 0; i < 20; i += 1) await seedOrder(db, { id: `ord_win_${String(i).padStart(3, '0')}`, at: now - i * 1000 });
  const { base } = await startServer({ db, env: { ORDERS_EXPORT_MAX_ROWS: '5' } });
  const admin = await login(base, ADMIN.email, ADMIN.password);

  const capped = await api(base, '/api/admin/shops/shop_nile/orders/export', { token: admin });
  assert.equal(capped.status, 413);
  assert.equal(capped.json.error.code, 'EXPORT_TOO_LARGE');

  const narrow = await raw(base, `/api/admin/shops/shop_nile/orders/export?from=${now - 3000}`, {
    headers: { authorization: `Bearer ${admin}` },
  });
  assert.equal(narrow.status, 200);
  const rows = parseCsv(narrow.buffer.toString('utf8'));
  assert.ok(rows.length >= 2 && rows.length <= 6, `النافذة الضيقة رجعت ${rows.length - 1} طلب`);
});

test('سقف التصدير من البيئة: افتراضي 5000 وبينحصر بين 50 و20000', () => {
  assert.equal(exportLimits({}).maxRows, 5000);
  assert.equal(exportLimits({ ORDERS_EXPORT_MAX_ROWS: '700' }).maxRows, 700);
  assert.equal(exportLimits({ ORDERS_EXPORT_MAX_ROWS: '1' }).maxRows, 10);
  assert.equal(exportLimits({ ORDERS_EXPORT_MAX_ROWS: '999999' }).maxRows, 20000);
  assert.equal(exportLimits({ ORDERS_EXPORT_MAX_ROWS: 'abc' }).maxRows, 5000);
  assert.ok(exportLimits({}).batch <= 500);
});
