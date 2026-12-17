import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { createInvoice, INVOICES } = require('../server/lib/payments');
const { MemoryDB } = require('../server/db/memory');

const ADMIN = { email: 'admin@qrmenu.app', password: 'admin123' };

async function admin(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: ADMIN });
  return r.json.token;
}

// ================= فاتورة الاشتراك: رقم محفوظ وتسلسلي (D7) =================

test('invoices: نفس الاشتراك مرتين بيرجع نفس رقم الفاتورة', async () => {
  const { base } = await startServer();
  const t = await admin(base);
  const first = await api(base, '/api/admin/shops/shop_burger/mark-paid', { token: t, method: 'POST', body: { months: 2 } });
  const second = await api(base, '/api/admin/shops/shop_burger/mark-paid', { token: t, method: 'POST', body: { months: 2 } });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.ok(first.json.invoice.invoice_no.startsWith('INV-'));
  assert.equal(first.json.invoice.invoice_no, second.json.invoice.invoice_no);
  assert.equal(first.json.invoice.seq, second.json.invoice.seq);
});

test('invoices: الفاتورة بتتحفظ في القاعدة برقمها ومبلغها', async () => {
  const { base, db } = await startServer();
  const t = await admin(base);
  const r = await api(base, '/api/admin/shops/shop_burger/mark-paid', { token: t, method: 'POST', body: { months: 1 } });
  const rows = await db.query(INVOICES, [{ field: 'tenant_id', value: 'shop_burger' }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoice_no, r.json.invoice.invoice_no);
  const storedMinor = rows[0].amount_minor ?? rows[0].amount; // شكل التخزين قبل ربط طبقة القروش وبعدها
  assert.equal(storedMinor, Math.round(r.json.invoice.amount * 100)); // مخزَّنة بالقروش، معروضة بالجنيه
  assert.ok(Number.isInteger(storedMinor));
});

test('invoices: الأرقام تسلسلية لكل مستأجر ومفيش رقم بيتكرر', async () => {
  const db = new MemoryDB();
  const a = await createInvoice(db, { tenant_id: 'shop_a', amount_minor: 39900, months: 1 });
  const b = await createInvoice(db, { tenant_id: 'shop_a', amount_minor: 39900, months: 2 });
  const c = await createInvoice(db, { tenant_id: 'shop_b', amount_minor: 39900, months: 1 });
  assert.equal(a.seq, 1);
  assert.equal(b.seq, 2);
  assert.equal(c.seq, 1, 'كل مستأجر له تسلسله');
  const all = await db.query(INVOICES, []);
  assert.equal(new Set(all.map((i) => `${i.tenant_id}/${i.invoice_no}`)).size, all.length);
});

test('invoices: إنشاء متزامن ما بيصدرش نفس الرقم مرتين', async () => {
  const db = new MemoryDB();
  const made = await Promise.all(
    Array.from({ length: 8 }, (_, i) => createInvoice(db, { tenant_id: 'shop_race', amount_minor: 39900, months: 1, idempotency_key: `key-${i}` }))
  );
  const seqs = made.map((i) => i.seq).sort((x, y) => x - y);
  assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8]);
  const rows = await db.query(INVOICES, [{ field: 'tenant_id', value: 'shop_race' }]);
  assert.equal(rows.length, 8);
  assert.equal(new Set(rows.map((i) => i.invoice_no)).size, 8);
});

test('invoices: نفس المفتاح بالتوازي بيرجع فاتورة واحدة', async () => {
  const db = new MemoryDB();
  const made = await Promise.all(
    Array.from({ length: 5 }, () => createInvoice(db, { tenant_id: 'shop_same', amount_minor: 59900, months: 1, idempotency_key: 'same-key' }))
  );
  assert.equal(new Set(made.map((i) => i.invoice_no)).size, 1);
  const rows = await db.query(INVOICES, [{ field: 'tenant_id', value: 'shop_same' }]);
  assert.equal(rows.length, 1);
});

test('invoices: المبلغ لازم يكون قروشًا صحيحة', async () => {
  const db = new MemoryDB();
  await assert.rejects(() => createInvoice(db, { tenant_id: 'shop_x', amount_minor: 399.5 }), /عددًا صحيحًا/);
});
