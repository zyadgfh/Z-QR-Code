// Per-item notes: the note a guest leaves on one dish has to survive to the order
// line and then to the kitchen ticket, not just the order-level note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import { ticketBlocks, ticketLines } from '../client/src/lib/escpos.mjs';

const orderById = async (base, token, id) => {
  const list = await api(base, '/api/shop/orders', { token });
  const rows = Array.isArray(list.json) ? list.json : list.json.orders || [];
  return rows.find((o) => o.id === id);
};

test('an item note lands on its own order line and reaches the kitchen ticket', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const created = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: {
      items: [
        { item_id: 'nit_tea', qty: 1, note: 'سكر زيادة' },
        { item_id: 'nit_kunafa', qty: 2, note: 'من غير شربات' },
      ],
      service: 'takeaway',
      payment_method: 'unpaid',
    },
  });
  assert.equal(created.status, 201);

  const order = await orderById(base, t, created.json.id);
  assert.ok(order, 'the order is listed back');
  assert.equal(order.items[0].note, 'سكر زيادة');
  assert.equal(order.items[1].note, 'من غير شربات');

  const blocks = ticketBlocks(order, { shopName: 'Z-Cafe', currency: 'EGP' });
  const texts = blocks.map((b) => b.text || '');
  assert.ok(texts.some((x) => x.includes('سكر زيادة')), 'the note is printed under its dish on the raster ticket');
  assert.ok(texts.some((x) => x.includes('من غير شربات')));

  const lines = ticketLines(order, { shopName: 'Z-Cafe', currency: 'EGP', width: 42 });
  // المسار النصي ASCII بس: بيطبع سطر الملاحظة، لكن العربي بيطلع '?' — ده حد معروف في المسار النصي
  const noteLine = lines.find((l) => l.startsWith('   * '));
  assert.ok(noteLine, 'the text fallback prints a note line under the dish');
  assert.ok(noteLine.includes('?'), 'and the Arabic turns into placeholders there, which is why raster is the default');

  // الترتيب: ملاحظة الصنف تيجي بعد سطره، مش بعد سطر صنف تاني
  // اسم الصنف على التذكرة هو الاسم الإنجليزي لو موجود، والعربي لو مش موجود
  const teaAt = blocks.findIndex((b) => b.qty === 1 && b.text === 'Mint Tea');
  assert.ok(teaAt >= 0);
  assert.ok((texts[teaAt + 1] || '').includes('سكر زيادة'), 'the note sits directly under the dish it belongs to');
});

test('a note with no dish context stays off the other lines, and an over-long note is dropped', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const created = await api(base, '/api/shop/orders/pos', {
    token: t,
    method: 'POST',
    body: {
      items: [
        { item_id: 'nit_tea', qty: 1, note: 'سخن' },
        { item_id: 'nit_kunafa', qty: 1, note: 'x'.repeat(200) },
      ],
      service: 'takeaway',
      payment_method: 'unpaid',
    },
  });
  assert.equal(created.status, 201);

  const order = await orderById(base, t, created.json.id);
  assert.equal(order.items[0].note, 'سخن');
  assert.equal(order.items[1].note, null, 'a note over the 120-character limit is dropped, not truncated');

  const blocks = ticketBlocks(order, { shopName: 'Z-Cafe', currency: 'EGP' });
  const texts = blocks.map((b) => b.text || '');
  assert.ok(texts.filter((x) => x.includes('سخن')).length === 1, 'the note appears once');
  assert.ok(!texts.some((x) => x.includes('xxxx')), 'the dropped note never reaches the ticket');
});
