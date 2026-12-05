import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_STAFF, NILE_OWNER } from './helpers.mjs';
import { randomBytes } from 'node:crypto';

const deviceToken = () => randomBytes(32).toString('base64url');

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

test('محادثة الترابيزة: إنشاء الجلسة ورسائل الطرفين والاستقصاء بـ since', async () => {
  const { base } = await startServer();

  // الزبون على طاولة 3 يفتح المحادثة ويحصل على توكن الجلسة
  const clientToken = deviceToken();
  const m1 = await api(base, '/api/public/shops/nile-cafe/chat/messages', {
    method: 'POST',
    clientToken,
    body: { table: 3, body: 'المزيد من الخبز لو سمحت ' },
  });
  assert.equal(m1.status, 201);
  assert.equal(m1.json.sender, 'customer');

  // قراءة الجلسة من جهة الزبون
  const chat = await api(base, '/api/public/shops/nile-cafe/chat?table=3', { clientToken });
  assert.equal(chat.status, 200);
  assert.ok(chat.json.session.id.startsWith('CS-'));
  assert.equal(chat.json.session.table_number, 3);
  assert.equal(chat.json.messages.length, 1);
  const sid = chat.json.session.id;

  // الكاشير يرى الجلسة مع الترابيزة والمعاينة
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const list = await api(base, '/api/shop/chats', { token: staffT });
  assert.equal(list.status, 200);
  const found = list.json.find((s) => s.id === sid);
  assert.ok(found);
  assert.equal(found.table_number, 3);
  assert.equal(found.message_count, 1);
  assert.ok(found.last_message.body.includes('الخبز'));

  // رد الكاشير → الزبون يستلمه عبر since
  const reply = await api(base, `/api/shop/chats/${sid}/reply`, { token: staffT, method: 'POST', body: { body: 'طالبك في الطريق ' } });
  assert.equal(reply.status, 201);
  const since = chat.json.messages[0].created_at;
  const poll = await api(base, `/api/public/shops/nile-cafe/chat?table=3&since=${since}`, { clientToken });
  assert.equal(poll.json.messages.length, 1);
  assert.equal(poll.json.messages[0].sender, 'staff');
  assert.ok(poll.json.messages[0].body.includes('الطريق'));
  // والجلسة نفسها (لا جلسة جديدة) — نفس المعرف
  assert.equal(poll.json.session.id, sid);
});

test('طلبات متعددة في جلسة واحدة: الجلسة تدوم عبر طلبين وتربط الطلبات بترتيبها', async () => {
  const { base } = await startServer();

  // الطلب الأول ثم رسالة مربوطة به
  const o1 = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA] } });
  assert.equal(o1.status, 201);
  const clientToken = deviceToken();
  const m1 = await api(base, '/api/public/shops/nile-cafe/chat/messages', {
    method: 'POST',
    clientToken,
    body: { table: 2, body: 'بديتي بالشاي', order_id: o1.json.id },
  });
  assert.equal(m1.status, 201);
  const chat = await api(base, '/api/public/shops/nile-cafe/chat?table=2', { clientToken });
  const sid = chat.json.session.id;
  assert.ok(chat.json.session.order_ids.includes(o1.json.id));

  // الطلب الثاني بعد قليل — نفس الجلسة تُكمِل ولا جلسة جديدة
  const o2 = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA, TEA] } });
  assert.equal(o2.status, 201);
  const m2 = await api(base, '/api/public/shops/nile-cafe/chat/messages', {
    method: 'POST',
    clientToken,
    body: { table: 2, body: 'زودني بشاي تاني ', order_id: o2.json.id },
  });
  assert.equal(m2.status, 201);
  const chat2 = await api(base, '/api/public/shops/nile-cafe/chat?table=2', { clientToken });
  assert.equal(chat2.json.session.id, sid);
  assert.equal(chat2.json.session.order_ids.length, 2);
  assert.ok(chat2.json.session.order_ids.includes(o2.json.id));

  // رسائل الجلسة تراكمت (2 زبون) — الجلسة الواحدة عبر طلبين 
  assert.equal(chat2.json.messages.length, 2);
});

test('المحاسبة والمغادرة: إغلاق الجلسة يحذفها ورسائلها نهائيًا والمحادثة التالية تبدأ جلسة جديدة', async () => {
  const { base, db } = await startServer();
  const clientToken = deviceToken();
  await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken, body: { table: 4, body: 'رسالة قبل المحاسبة' } });
  const chat = await api(base, '/api/public/shops/nile-cafe/chat?table=4', { clientToken });
  const sid = chat.json.session.id;

  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const close = await api(base, `/api/shop/chats/${sid}/close`, { token: staffT, method: 'POST' });
  assert.equal(close.status, 200);
  assert.equal(close.json.deleted, true);

  // الحذف من قاعدة البيانات فعليًا — لا جلسة ولا رسائل
  assert.equal(await db.get('chat_sessions', sid), null);
  const leftovers = await db.query('chat_messages', [{ field: 'session_id', value: sid }]);
  assert.equal(leftovers.length, 0);

  // اختفت من قائمة الكاشير
  const list = await api(base, '/api/shop/chats', { token: staffT });
  assert.equal(list.json.find((s) => s.id === sid), undefined);

  // الزبون يعيد فتح المحادثة → مفيش جلسة لحد ما يبعت، وأول رسالة تفتح جلسة جديدة تمامًا
  const chat2 = await api(base, '/api/public/shops/nile-cafe/chat?table=4', { clientToken });
  assert.equal(chat2.json.session, null);
  assert.equal(chat2.json.messages.length, 0);
  await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken, body: { table: 4, body: 'زيارة جديدة' } });
  const chat3 = await api(base, '/api/public/shops/nile-cafe/chat?table=4', { clientToken });
  assert.ok(chat3.json.session.id.startsWith('CS-'));
  assert.notEqual(chat3.json.session.id, sid);
  assert.equal(chat3.json.messages.length, 1);

  // الرد على الجلسة المغلقة مرفوض
  const r2 = await api(base, `/api/shop/chats/${sid}/reply`, { token: staffT, method: 'POST', body: { body: 'x' } });
  assert.equal(r2.status, 404);
});

test('العزل والصحة: رسالة فارغة 400، طاولة خارج النطاق 400، طلب لا يخص المحل 404، ومحل آخر لا يرى الجلسات', async () => {
  const { base, db } = await startServer();
  assert.equal((await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', body: { table: 1, body: '   ' } })).status, 400);
  assert.equal((await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', body: { table: 99, body: 'x' } })).status, 400);

  const burgerOrd = await api(base, '/api/public/shops/burger-spot/orders', { method: 'POST', body: { service: 'takeaway', items: [{ item_id: (await api(base, '/api/public/shops/burger-spot/menu')).json.items[0].id, qty: 1, option_ids: [] }] } });
  const nileOpened = { json: { client_token: deviceToken() } };
  assert.equal((await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: nileOpened.json.client_token, body: { table: 1, body: 'x', order_id: burgerOrd.json.id } })).status, 404);

  // جلسة نيل → موظف برجر لا يراها ولا يرد عليها
  const nileChat = await api(base, '/api/public/shops/nile-cafe/chat?table=1', { clientToken: nileOpened.json.client_token });
  await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: nileOpened.json.client_token, body: { table: 1, body: 'سر بيني وبين النيل' } });
  const chat = await api(base, '/api/public/shops/nile-cafe/chat?table=1', { clientToken: nileOpened.json.client_token });
  const burgerT = await login(base, 'owner@burger.app', 'owner123');
  const list = await api(base, '/api/shop/chats', { token: burgerT });
  assert.equal(list.json.find((s) => s.id === chat.json.session.id), undefined);
  const reply = await api(base, `/api/shop/chats/${chat.json.session.id}/reply`, { token: burgerT, method: 'POST', body: { body: 'hi' } });
  assert.equal(reply.status, 404);

  // الموظف بلا صلاحية الطلبات مرفوض من المحادثات كليًا
  const mems = await db.query('memberships', [{ field: 'user_id', value: 'user_staff_nile' }]);
  await db.update('memberships', mems[0].id, { perms: { orders: false, menu: false, settings: false, prices: false } });
  const staffT2 = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const denied = await api(base, '/api/shop/chats', { token: staffT2 });
  assert.equal(denied.status, 403);
});

test('الخمول: جلسة بلا نشاط أكثر من 3 ساعات تُحذف تلقائيًا مع رسائلها عند أول قراءة', async () => {
  const { base, db } = await startServer();
  const opened = { json: { client_token: deviceToken() } };
  await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: opened.json.client_token, body: { table: 6, body: 'قديمة' } });
  const chat = await api(base, '/api/public/shops/nile-cafe/chat?table=6', { clientToken: opened.json.client_token });
  const sid = chat.json.session.id;
  // نرجع آخر نشاط لأربع ساعات خلفنا
  const old = Date.now() - 4 * 60 * 60 * 1000;
  await db.update('chat_sessions', sid, { last_message_at: old, created_at: old });
  const msgs = await db.query('chat_messages', [{ field: 'session_id', value: sid }]);
  for (const m of msgs) await db.update('chat_messages', m.id, { created_at: old });

  // أول قراءة من الكاشير تنظفها
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const list = await api(base, '/api/shop/chats', { token: staffT });
  assert.equal(list.json.find((s) => s.id === sid), undefined);
  assert.equal(await db.get('chat_sessions', sid), null);
  const left = await db.query('chat_messages', [{ field: 'session_id', value: sid }]);
  assert.equal(left.length, 0);
});

test('two phones at the same table each get their own chat, and neither sees the other', async () => {
  const { base } = await startServer();
  const a = deviceToken();
  const b = deviceToken();
  const ma = await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: a, body: { table: 5, body: 'from A' } });
  const mb = await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', clientToken: b, body: { table: 5, body: 'from B' } });
  assert.equal(ma.status, 201);
  assert.equal(mb.status, 201);
  const ca = await api(base, '/api/public/shops/nile-cafe/chat?table=5', { clientToken: a });
  const cb = await api(base, '/api/public/shops/nile-cafe/chat?table=5', { clientToken: b });
  assert.notEqual(ca.json.session.id, cb.json.session.id);
  assert.deepEqual(ca.json.messages.map((m) => m.body), ['from A']);
  assert.deepEqual(cb.json.messages.map((m) => m.body), ['from B']);
  // a phone with no token yet: no session, nothing leaks, nothing is created
  const anon = await api(base, '/api/public/shops/nile-cafe/chat?table=5');
  assert.equal(anon.status, 200);
  assert.equal(anon.json.session, null);
  assert.equal(anon.json.messages.length, 0);
  // first message without a token gets a token back
  const fresh = await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', body: { table: 5, body: 'no token' } });
  assert.equal(fresh.status, 201);
  assert.ok(fresh.json.client_token && fresh.json.client_token.length >= 32);
  // invalid tables are rejected on read too
  assert.equal((await api(base, '/api/public/shops/nile-cafe/chat?table=999')).status, 400);
});
