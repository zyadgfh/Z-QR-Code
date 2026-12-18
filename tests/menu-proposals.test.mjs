'use strict';

/**
 * المرحلة 4 — تعديلات المنيو بالذكاء الاصطناعي: مقترح معلّق، موافقة بشرية، وسجل قرار.
 * القاعدة اللي الاختبارات دي بتحرسها: مفيش اقتراح بيلمس المنيو الحقيقي بلا صف موافقة.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

async function tokenFor(base, who) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: who });
  return r.json.token;
}

async function publicPrice(base) {
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  const tea = menu.json.items.find((i) => i.id === 'nit_tea');
  return tea.price;
}

test('اقتراح السعر: معلّق ما بيغيّرش المنيو، والموافقة تطبّق وتكتب قبل/بعد ومين وافق', async () => {
  const { base, db } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);
  assert.equal(await publicPrice(base), 15);

  const created = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 18 },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'pending');
  assert.equal(created.json.source, 'manual');
  // الحدود بالجنيه (زي أي رد في المنتج) والتخزين بالقروش
  assert.deepEqual(created.json.before, { price: 15 });
  assert.deepEqual(created.json.after, { price: 18 });
  const stored = await db.get('menu_proposals', created.json.id);
  assert.equal(stored.before.price_minor, 1500);
  assert.equal(stored.after.price_minor, 1800);

  // المنيو الحقيقي ما اتغيّرش لا في القاعدة ولا للزبون
  const rawItem = await db.get('items', 'nit_tea');
  assert.equal(rawItem.price_minor, 1500);
  assert.equal(await publicPrice(base), 15);

  // المقترح ظاهر في القائمة المعلّقة
  const pending = await api(base, '/api/shop/ai/proposals', { token: t });
  assert.equal(pending.status, 200);
  assert.equal(pending.json.items.length, 1);
  assert.equal(pending.json.items[0].id, created.json.id);

  // الموافقة: التغيير بيحصل والسجل بيتكتب في نفس اللحظة
  const approved = await api(base, `/api/shop/ai/proposals/${created.json.id}/approve`, { token: t, method: 'POST', body: { note: 'سعر السوق' } });
  assert.equal(approved.status, 200);
  assert.equal(approved.json.status, 'approved');
  assert.equal(approved.json.applied, true);
  assert.equal(await publicPrice(base), 18);
  assert.equal((await db.get('items', 'nit_tea')).price_minor, 1800);

  const log = await api(base, '/api/shop/ai/approvals', { token: t });
  assert.equal(log.json.items.length, 1);
  const row = log.json.items[0];
  assert.equal(row.action, 'approve');
  assert.equal(row.proposal_id, created.json.id);
  assert.deepEqual(row.before, { price: 15 });
  assert.deepEqual(row.after, { price: 18 });
  const rawLog = await db.get('approval_log', row.id);
  assert.equal(rawLog.before.price_minor, 1500);
  assert.equal(rawLog.after.price_minor, 1800);
  assert.ok(row.actor_name, 'السجل لازم يوضح مين وافق');
  assert.ok(row.at > 0);

  // قرار تاني على نفس الاقتراح مرفوض
  const again = await api(base, `/api/shop/ai/proposals/${created.json.id}/approve`, { token: t, method: 'POST', body: {} });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'ALREADY_DECIDED');
  assert.equal((await api(base, '/api/shop/ai/approvals', { token: t })).json.items.length, 1);
});

test('الرفض بيتسجل في السجل والمنيو يفضل زي ما هو', async () => {
  const { base, db } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);

  const created = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'description', after: 'شاي بالنعناع الطازج على الطريقة المصرية' },
  });
  assert.equal(created.status, 201);

  const rejected = await api(base, `/api/shop/ai/proposals/${created.json.id}/reject`, {
    token: t,
    method: 'POST',
    body: { note: 'الوصف مش مناسب' },
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.status, 'rejected');
  assert.equal(rejected.json.applied, false);

  const item = await db.get('items', 'nit_tea');
  assert.ok(!item.description, 'المنيو ما اتغيّرش بعد الرفض');

  const log = await api(base, '/api/shop/ai/approvals', { token: t });
  assert.equal(log.json.items.length, 1);
  assert.equal(log.json.items[0].action, 'reject');
  assert.equal(log.json.items[0].note, 'الوصف مش مناسب');
});

test('اقتراح بايت: لو الصنف اتغيّر بعد الاقتراح، الموافقة بترفض وما بتكتبش فوق الأحدث', async () => {
  const { base, db } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);

  const created = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 20 },
  });
  assert.equal(created.status, 201);

  // المالك عدّل السعر بنفسه قبل ما يوافق
  const edited = await api(base, '/api/shop/items/nit_tea', { token: t, method: 'PUT', body: { price: 17 } });
  assert.equal(edited.status, 200);

  const approved = await api(base, `/api/shop/ai/proposals/${created.json.id}/approve`, { token: t, method: 'POST', body: {} });
  assert.equal(approved.status, 409);
  assert.equal(approved.json.error.code, 'PROPOSAL_STALE');
  assert.equal((await db.get('items', 'nit_tea')).price_minor, 1700, 'قيمة المالك الأحدث هي اللي تفضل');

  const proposal = await db.get('menu_proposals', created.json.id);
  assert.equal(proposal.status, 'stale');
  const log = await api(base, '/api/shop/ai/approvals', { token: t });
  assert.equal(log.json.items[0].action, 'blocked_stale');
});

test('تحقق المقترح: بلا تغيير، سعر غلط، تصنيف محل تاني، وعزل بين المحلات', async () => {
  const { base } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);
  const burger = await tokenFor(base, BURGER_OWNER);

  const same = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 15 },
  });
  assert.equal(same.status, 400);
  assert.equal(same.json.error.code, 'NO_CHANGE');

  const badPrice = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: -4 },
  });
  assert.equal(badPrice.status, 400);
  assert.equal(badPrice.json.error.code, 'INVALID_PRICE');

  const foreignItem = await api(base, '/api/shop/ai/proposals', {
    token: burger,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 18 },
  });
  assert.equal(foreignItem.status, 404);

  // اقتراح عند محل النيل ما ينفعش يتوافق عليه محل تاني
  const created = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 19 },
  });
  assert.equal(created.status, 201);
  const otherApprove = await api(base, `/api/shop/ai/proposals/${created.json.id}/approve`, { token: burger, method: 'POST', body: {} });
  assert.equal(otherApprove.status, 404);
  const otherList = await api(base, '/api/shop/ai/proposals', { token: burger });
  assert.equal(otherList.json.items.length, 0);
});

test('اقتراح جديد بيستبدل المعلّق القديم لنفس الصنف والنوع', async () => {
  const { base } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);

  const first = await api(base, '/api/shop/ai/proposals', { token: t, method: 'POST', body: { item_id: 'nit_tea', kind: 'price', after: 18 } });
  const second = await api(base, '/api/shop/ai/proposals', { token: t, method: 'POST', body: { item_id: 'nit_tea', kind: 'price', after: 21 } });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  const pending = await api(base, '/api/shop/ai/proposals', { token: t });
  assert.equal(pending.json.items.length, 1);
  assert.equal(pending.json.items[0].id, second.json.id);

  const old = await api(base, `/api/shop/ai/proposals/${first.json.id}/approve`, { token: t, method: 'POST', body: {} });
  assert.equal(old.status, 409);
  assert.equal(old.json.error.code, 'ALREADY_DECIDED');
});

test('الفرق بيتقري بأسماء وأرقام مفهومة: السعر بالجنيه على الحدود، والتصنيف باسمه مش بمعرّفه', async () => {
  const { base, db } = await startServer();
  const t = await tokenFor(base, NILE_OWNER);

  const price = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'price', after: 18 },
  });
  assert.equal(price.status, 201);
  // 1500 قرش = 15 جنيه: اللي بيطلع للوحة أرقام جنيه، والتخزين قروش
  assert.deepEqual(price.json.before, { price: 15 });
  assert.deepEqual(price.json.after, { price: 18 });
  assert.equal((await db.get('menu_proposals', price.json.id)).after.price_minor, 1800);

  const moved = await api(base, '/api/shop/ai/proposals', {
    token: t,
    method: 'POST',
    body: { item_id: 'nit_tea', kind: 'category', after: 'ncat_cold' },
  });
  assert.equal(moved.status, 201);
  assert.deepEqual(moved.json.display, { before: 'مشروبات ساخنة', after: 'مشروبات باردة' });
  // المعرّف بيتخزن للتنفيذ، والاسم للعرض بس
  assert.deepEqual(moved.json.after, { category_id: 'ncat_cold' });

  const approved = await api(base, `/api/shop/ai/proposals/${moved.json.id}/approve`, { token: t, method: 'POST', body: {} });
  assert.equal(approved.status, 200);
  assert.equal((await db.get('items', 'nit_tea')).category_id, 'ncat_cold');
  // اسم التصنيف مش بيتكتب على الصنف
  assert.equal((await db.get('items', 'nit_tea')).category_name, undefined);
});
