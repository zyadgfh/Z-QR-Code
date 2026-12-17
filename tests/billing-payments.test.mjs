// Manual billing: a payment recorded against a shop (amount, method, reference, the
// period it covers, who recorded it), the period it extends, and the receipt the shop
// can see. No gateway, no automatic charge — money stays integer piastres.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const DAY = 86400000;
const admin = (base) => login(base, ADMIN.email, ADMIN.password);
const pay = (base, token, shopId, body) => api(base, `/api/admin/shops/${shopId}/payments`, { token, method: 'POST', body });

test('recording a payment extends the period, issues an invoice and shows the shop its receipt', async () => {
  const { base, db } = await startServer();
  const a = await admin(base);
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const before = Date.now();
  const out = await pay(base, a, 'shop_nile', {
    amount: 399,
    method: 'instapay',
    reference: 'IP-2026-88121',
    months: 1,
    note: 'دفعة أول شهر',
  });
  assert.equal(out.status, 201);
  assert.equal(out.json.amount, 399);
  assert.equal(out.json.currency, 'EGP');
  assert.equal(out.json.method, 'instapay');
  assert.equal(out.json.method_label_ar, 'إنستاباي');
  assert.equal(out.json.reference, 'IP-2026-88121');
  assert.equal(out.json.months, 1);
  assert.equal(out.json.kind, 'payment');
  assert.ok(out.json.invoice_no && out.json.invoice_no.startsWith('INV-'), 'a real invoice number');
  assert.equal(out.json.recorded_by_email, ADMIN.email);
  assert.ok(out.json.period_end > before + 29 * DAY && out.json.period_end < before + 31 * DAY);
  assert.equal(out.json.period_start >= before, true);

  // the period on the shop itself moved, in the same amount the receipt says
  const shop = await db.get('shops', 'shop_nile');
  assert.equal(shop.paid_until, out.json.period_end);

  // the shop sees the receipt, with the same numbers
  const mine = await api(base, '/api/shop/payments', { token: t });
  assert.equal(mine.status, 200);
  assert.equal(mine.json.items.length, 1);
  assert.equal(mine.json.items[0].id, out.json.id);
  assert.equal(mine.json.items[0].amount, 399);
  assert.equal(mine.json.items[0].method, 'instapay');
  assert.equal(mine.json.items[0].reference, 'IP-2026-88121');
  assert.equal(mine.json.items[0].invoice_no, out.json.invoice_no);
  const one = await api(base, `/api/shop/payments/${out.json.id}`, { token: t });
  assert.equal(one.status, 200);
  assert.equal(one.json.period_end, out.json.period_end);

  // money is stored as integer piastres, never a float
  const row = await db.get('platform_payments', out.json.id);
  assert.equal(row.amount_minor, 39900);
  assert.equal(Number.isSafeInteger(row.amount_minor), true);
  assert.equal(row.amount, undefined);
});

test('periods accumulate from the current end date, and a second payment makes a second receipt', async () => {
  const { base, db } = await startServer();
  const a = await admin(base);
  const future = Date.now() + 10 * DAY;
  await db.update('shops', 'shop_nile', { paid_until: future });

  const two = await pay(base, a, 'shop_nile', { amount: 599, method: 'vodafone_cash', reference: 'VF-1', months: 2 });
  assert.equal(two.status, 201);
  assert.equal(two.json.period_start, future);
  assert.ok(two.json.period_end > future + 59 * DAY && two.json.period_end < future + 61 * DAY);

  const three = await pay(base, a, 'shop_nile', { amount: 399.5, method: 'cash', months: 1 });
  assert.equal(three.status, 201);
  assert.equal(three.json.amount, 399.5);
  assert.equal((await db.get('platform_payments', three.json.id)).amount_minor, 39950);
  // one piastre-precise chain: each payment starts where the previous one ended
  assert.equal(three.json.period_start, two.json.period_end);

  const list = await api(base, '/api/shop/payments', { token: (await login(base, NILE_OWNER.email, NILE_OWNER.password)) });
  assert.equal(list.json.items.length, 2);
  const sum = list.json.items.reduce((s, p) => s + Math.round(p.amount * 100), 0);
  assert.equal(sum, 59900 + 39950);
});

test('a payment without money is a logged extension, not a fake invoice', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  const ext = await api(base, '/api/admin/shops/shop_nile/extend', {
    token: a,
    method: 'POST',
    body: { months: 1, note: 'تسوية أسبوع تعطّل' },
  });
  assert.equal(ext.status, 201);
  assert.equal(ext.json.kind, 'extension');
  assert.equal(ext.json.amount, 0);
  assert.equal(ext.json.method, 'waived');
  assert.equal(ext.json.invoice_no, null);
  assert.equal(ext.json.note, 'تسوية أسبوع تعطّل');
  assert.ok(ext.json.period_end > Date.now() + 29 * DAY);

  const noReason = await api(base, '/api/admin/shops/shop_nile/extend', { token: a, method: 'POST', body: { months: 1 } });
  assert.equal(noReason.status, 400);
  assert.equal(noReason.json.error.code, 'REASON_REQUIRED');
});

test('bad payment input is refused before anything is written', async () => {
  const { base, db } = await startServer();
  const a = await admin(base);
  const before = await db.get('shops', 'shop_nile');

  const zero = await pay(base, a, 'shop_nile', { amount: 0, method: 'instapay' });
  assert.equal(zero.status, 400);
  assert.equal(zero.json.error.code, 'INVALID_AMOUNT');

  const negative = await pay(base, a, 'shop_nile', { amount: -5, method: 'cash' });
  assert.equal(negative.status, 400);
  assert.equal(negative.json.error.code, 'INVALID_AMOUNT');

  const thirds = await pay(base, a, 'shop_nile', { amount: '399.999', method: 'cash' });
  assert.equal(thirds.status, 400);
  assert.equal(thirds.json.error.code, 'INVALID_AMOUNT');

  const noMethod = await pay(base, a, 'shop_nile', { amount: 399 });
  assert.equal(noMethod.status, 400);
  assert.equal(noMethod.json.error.code, 'INVALID_METHOD');
  assert.deepEqual(noMethod.json.error.details.methods, ['instapay', 'vodafone_cash', 'cash', 'bank_transfer', 'waived']);

  const stripe = await pay(base, a, 'shop_nile', { amount: 399, method: 'stripe' });
  assert.equal(stripe.status, 400);
  assert.equal(stripe.json.error.code, 'INVALID_METHOD');

  const months = await pay(base, a, 'shop_nile', { amount: 399, method: 'cash', months: 0 });
  assert.equal(months.status, 400);
  assert.equal(months.json.error.code, 'INVALID_MONTHS');

  const tooLong = await pay(base, a, 'shop_nile', { amount: 399, method: 'cash', months: 25 });
  assert.equal(tooLong.status, 400);

  // nothing was written by any of the refused calls
  const after = await db.get('shops', 'shop_nile');
  assert.equal(after.paid_until, before.paid_until);
  assert.equal((await db.query('platform_payments', [{ field: 'shop_id', value: 'shop_nile' }])).length, 0);

  const missing = await pay(base, a, 'shop_nope', { amount: 399, method: 'cash' });
  assert.equal(missing.status, 404);
});

test('a retried record with the same idempotency key does not extend twice', async () => {
  const { base, db } = await startServer();
  const a = await admin(base);
  const body = { amount: 399, method: 'instapay', reference: 'IP-9', months: 1, idempotency_key: 'ip-9-once' };
  const first = await pay(base, a, 'shop_nile', body);
  assert.equal(first.status, 201);
  const again = await pay(base, a, 'shop_nile', body);
  assert.equal(again.status, 201);
  assert.equal(again.json.id, first.json.id);
  assert.equal(again.json.period_end, first.json.period_end);
  assert.equal((await db.query('platform_payments', [{ field: 'shop_id', value: 'shop_nile' }])).length, 1);
});

test('the admin subscription screen carries plan, limits, usage and the payment history', async () => {
  const { base } = await startServer();
  const a = await admin(base);
  await pay(base, a, 'shop_nile', { amount: 599, method: 'bank_transfer', reference: 'TRF-77', months: 1 });

  const sub = await api(base, '/api/admin/shops/shop_nile/subscription', { token: a });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.plan, 'free');
  assert.equal(sub.json.limits.staff, 2);
  assert.equal(sub.json.usage.items >= 8, true);
  assert.equal(sub.json.payments.length, 1);
  assert.equal(sub.json.payments[0].amount, 599);
  assert.equal(sub.json.payments[0].method, 'bank_transfer');
  assert.equal(sub.json.read_only, false);

  const list = await api(base, '/api/admin/shops/shop_nile/payments', { token: a });
  assert.equal(list.status, 200);
  assert.equal(list.json.items.length, 1);

  // the shops list the platform admin scans carries the subscription columns
  const shops = await api(base, '/api/admin/shops', { token: a });
  const nile = shops.json.find((s) => s.id === 'shop_nile');
  assert.equal(nile.plan_id, 'free');
  assert.equal(nile.plan_name_ar, 'تجربة مجانية');
  assert.equal(nile.read_only, false);
  assert.ok(nile.trial_days_left >= 1);
  assert.ok(nile.paid_until > Date.now() + 29 * DAY);
  assert.equal(nile.status, 'active');
});
