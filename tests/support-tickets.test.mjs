import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, ADMIN, NILE_OWNER, BURGER_OWNER, NILE_STAFF } from './helpers.mjs';

/** تذاكر الدعم: دورة كاملة + عزل بين المحلات + الملاحظات الداخلية مخفية عن المالك */

async function token(base, cred) {
  return (await api(base, '/api/auth/login', { method: 'POST', body: cred })).json.token;
}

async function openTicket(base, owner, body = {}) {
  const r = await api(base, '/api/shop/support/tickets', {
    method: 'POST',
    token: owner,
    body: { subject: 'المنيو مش بيفتح', body: 'المنيو واقف على الموبايل من الصبح', ...body },
  });
  assert.equal(r.status, 201);
  return r.json;
}

test('تذكرة دعم: المالك يفتح، المنصة ترد، والمالك يشوف الرد', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);

  const ticket = await openTicket(base, o);
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.awaiting, 'platform');
  assert.equal(ticket.shop_id, 'shop_nile');

  // قائمة المالك: التذكرة ظاهرة، والعدّاد بيقول مفيش حاجة مستنية المالك
  const list = await api(base, '/api/shop/support/tickets', { token: o });
  assert.equal(list.status, 200);
  assert.equal(list.json.tickets.length, 1);
  assert.deepEqual(list.json.counts, { open: 1, awaiting_owner: 0 });

  // طابور المنصة: بيشوف التذكرة باسم المحل من غير قراءة إضافية
  const queue = await api(base, '/api/admin/support/tickets', { token: a });
  assert.equal(queue.status, 200);
  assert.equal(queue.json.length, 1);
  assert.equal(queue.json[0].shop_name, 'كافيه النيل');
  assert.equal(queue.json[0].subject, 'المنيو مش بيفتح');

  // رد المنصة → الدور على المالك
  const reply = await api(base, `/api/admin/support/tickets/${ticket.id}/messages`, {
    method: 'POST',
    token: a,
    body: { body: 'شكرًا، بنراجع المنيو دلوقتي' },
  });
  assert.equal(reply.status, 201);
  assert.equal(reply.json.ticket.awaiting, 'owner');

  const detail = await api(base, `/api/shop/support/tickets/${ticket.id}`, { token: o });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.messages.length, 2);
  assert.equal(detail.json.messages[1].author_type, 'platform');
  assert.equal(detail.json.messages[1].body, 'شكرًا، بنراجع المنيو دلوقتي');

  const counts = await api(base, '/api/shop/support/tickets', { token: o });
  assert.equal(counts.json.counts.awaiting_owner, 1);
});

test('الملاحظة الداخلية ما توصلش للمالك، وبتظهر للمنصة', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);
  const ticket = await openTicket(base, o);

  const note = await api(base, `/api/admin/support/tickets/${ticket.id}/messages`, {
    method: 'POST',
    token: a,
    body: { body: 'العميل ده متأخر في الدفع — راجعوا الفاتورة قبل الرد', internal: true },
  });
  assert.equal(note.status, 201);
  // الملاحظة ما بتغيّرش الدور: لسه مستني رد المنصة
  assert.equal(note.json.ticket.awaiting, 'platform');
  assert.equal(note.json.message.internal, true);

  const ownerView = await api(base, `/api/shop/support/tickets/${ticket.id}`, { token: o });
  assert.equal(ownerView.json.messages.length, 1);
  assert.ok(!ownerView.json.messages.some((m) => m.internal === true));
  assert.ok(!JSON.stringify(ownerView.json).includes('متأخر في الدفع'));

  // قائمة المالك ما بتسرّبش نص الملاحظة كمان
  const ownerList = await api(base, '/api/shop/support/tickets', { token: o });
  assert.ok(!JSON.stringify(ownerList.json).includes('متأخر في الدفع'));

  const adminView = await api(base, `/api/admin/support/tickets/${ticket.id}`, { token: a });
  assert.equal(adminView.json.messages.length, 2);
  assert.equal(adminView.json.messages[1].internal, true);
});

test('الإغلاق بيتسجل في سجل تدقيق المحل، ورد المالك بيفتح التذكرة تاني', async () => {
  const { base } = await startServer();
  const a = await token(base, ADMIN);
  const o = await token(base, NILE_OWNER);
  const ticket = await openTicket(base, o);

  await api(base, `/api/admin/support/tickets/${ticket.id}/messages`, {
    method: 'POST',
    token: a,
    body: { body: 'اتحلت المشكلة' },
  });
  const closed = await api(base, `/api/admin/support/tickets/${ticket.id}/close`, { method: 'POST', token: a });
  assert.equal(closed.status, 200);
  assert.equal(closed.json.status, 'closed');
  assert.ok(closed.json.closed_at > 0);

  // المالك بيشوف كل ده في سجل التدقيق بتاعه (نفس الشاشة اللي فيها باقي أحداث المحل)
  const audit = await api(base, '/api/shop/audit', { token: o });
  const actions = audit.json.map((e) => e.action);
  for (const action of ['support.ticket.create', 'support.ticket.reply', 'support.ticket.close'])
    assert.ok(actions.includes(action), `missing ${action} in ${actions.join(',')}`);
  const closeEntry = audit.json.find((e) => e.action === 'support.ticket.close');
  assert.equal(closeEntry.email, ADMIN.email);

  // رد المالك على تذكرة مقفولة بيفتحها تاني ويرجّع الدور للمنصة
  const again = await api(base, `/api/shop/support/tickets/${ticket.id}/messages`, {
    method: 'POST',
    token: o,
    body: { body: 'المشكلة رجعت تاني' },
  });
  assert.equal(again.status, 201);
  assert.equal(again.json.ticket.status, 'open');
  assert.equal(again.json.ticket.awaiting, 'platform');
});

test('عزل التذاكر: مالك محل تاني مايشوفش التذكرة، والموظف مايفتحش تذاكر', async () => {
  const { base } = await startServer();
  const o = await token(base, NILE_OWNER);
  const other = await token(base, BURGER_OWNER);
  const staff = await token(base, NILE_STAFF);
  const ticket = await openTicket(base, o);

  const peek = await api(base, `/api/shop/support/tickets/${ticket.id}`, { token: other });
  assert.equal(peek.status, 404);
  const reply = await api(base, `/api/shop/support/tickets/${ticket.id}/messages`, {
    method: 'POST',
    token: other,
    body: { body: 'محاولة رد من محل تاني' },
  });
  assert.equal(reply.status, 404);

  const otherList = await api(base, '/api/shop/support/tickets', { token: other });
  assert.equal(otherList.json.tickets.length, 0);

  const staffOpen = await api(base, '/api/shop/support/tickets', {
    method: 'POST',
    token: staff,
    body: { subject: 'من الموظف', body: 'مش المفروض تنجح' },
  });
  assert.equal(staffOpen.status, 403);
});

test('تحقق المدخلات: موضوع أو نص قصير جدًا بيترفض', async () => {
  const { base } = await startServer();
  const o = await token(base, NILE_OWNER);

  const noSubject = await api(base, '/api/shop/support/tickets', {
    method: 'POST',
    token: o,
    body: { subject: ' ', body: 'تفاصيل كافية' },
  });
  assert.equal(noSubject.status, 400);
  assert.equal(noSubject.json.error.code, 'BAD_SUBJECT');

  const noBody = await api(base, '/api/shop/support/tickets', {
    method: 'POST',
    token: o,
    body: { subject: 'موضوع واضح', body: 'x' },
  });
  assert.equal(noBody.status, 400);
  assert.equal(noBody.json.error.code, 'BAD_MESSAGE');
});
