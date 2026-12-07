// تنبيه نقاط الولاء: وصول الزبون لحد المكافأة يوصل تيليجرام للمالك والكاشير
// مع رسالة جاهزة ورابط شاشة أكواد الخصم، وأكواد الخصم المخصصة لرقم واحد.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 2, option_ids: [] }; // 2 × 15 = 30 جنيهًا
const PHONE = '01150000099';
const OTHER_PHONE = '01150000098';
const OWNER_CHAT = '900700111';
const CASHIER_CHAT = '900700222';

function telegramMock() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected fetch: ' + url);
  };
  return { sent, fetchImpl };
}

async function enableLoyalty(base, token, loyalty = {}) {
  const res = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { loyalty: { enabled: true, points_per_unit: 1, reward_threshold: 30, ...loyalty } },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json;
}

test('وصول الزبون لحد المكافأة يبعت تيليجرام للمالك والكاشير مرة واحدة، ورسالة جاهزة ورابط أكواد الخصم', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'tok' }, fetchImpl: tg.fetchImpl });
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  const cfg = await enableLoyalty(base, owner);
  assert.equal(cfg.loyalty.reward_threshold, 30);

  // محادثة المالك الموثقة + محادثة الكاشير المربوطة بحسابه
  await db.update('shops', 'shop_nile', { notify_telegram_chat_id: OWNER_CHAT, notify_telegram_verified: true });
  await db.update('memberships', 'mem_shop_nile_user_staff_nile', {
    telegram_chat_id: CASHIER_CHAT,
    telegram_verified: true,
    active: true,
  });

  // طلب 30 جنيهًا → 30 نقطة = حد المكافأة
  const order = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: PHONE, customer_name: 'أحمد', items: [TEA] },
  });
  assert.equal(order.status, 201, JSON.stringify(order.json));
  assert.equal(order.json.points_earned, 30);

  const rewardAlerts = tg.sent.filter((m) => String(m.text || '').includes('حد المكافأة'));
  assert.equal(rewardAlerts.length, 2, JSON.stringify(tg.sent));
  const chats = rewardAlerts.map((m) => String(m.chat_id)).sort();
  assert.deepEqual(chats, [OWNER_CHAT, CASHIER_CHAT].sort());

  const text = rewardAlerts[0].text;
  assert.match(text, /أحمد/);
  assert.match(text, /01150000099/);
  assert.match(text, /النقاط: 30/);
  assert.match(text, /رسالة جاهزة تبعتها للزبون/);
  assert.match(text, /كود خصمك/);
  assert.match(text, /\/dash\/discounts\?phone=01150000099/);
  assert.match(text, /wa\.me\/201150000099/);

  // الطلب التاني لنفس الزبون مايبعتش تنبيه تاني (حد واحد لكل وصول)
  const second = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: PHONE, customer_name: 'أحمد', items: [TEA] },
  });
  assert.equal(second.status, 201, JSON.stringify(second.json));
  assert.equal(tg.sent.filter((m) => String(m.text || '').includes('حد المكافأة')).length, 2);

  // سجل التنبيه محفوظ للمراجعة
  const logged = await db.query('loyalty_reward_alerts', [{ field: 'shop_id', value: 'shop_nile' }]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].points, 30);
  assert.equal(logged[0].delivered, 2);
});

test('حد المكافأة قابل للتغيير لكل كافيه، والرصيد اللي تحت الحد مايبعتش تنبيه', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'tok' }, fetchImpl: tg.fetchImpl });
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await enableLoyalty(base, owner, { reward_threshold: 50 });
  await db.update('shops', 'shop_nile', { notify_telegram_chat_id: OWNER_CHAT, notify_telegram_verified: true });

  const first = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: PHONE, items: [TEA] },
  });
  assert.equal(first.json.points_earned, 30);
  assert.equal(tg.sent.filter((m) => String(m.text || '').includes('حد المكافأة')).length, 0);

  // 60 نقطة ≥ 50 → تنبيه واحد
  const second = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: PHONE, items: [TEA] },
  });
  assert.equal(second.json.points_earned, 30);
  const alerts = tg.sent.filter((m) => String(m.text || '').includes('حد المكافأة'));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].text, /حد المكافأة 50 نقطة/);

  // تعطيل التنبيه بالصفر
  const off = await api(base, '/api/shop/settings', { token: owner, method: 'PUT', body: { loyalty: { enabled: true, reward_threshold: 0 } } });
  assert.equal(off.status, 200);
  assert.equal(off.json.loyalty.reward_threshold, 0);
});

test('كود خصم مخصص لرقم واحد: يشتغل مع صاحبه فقط', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await enableLoyalty(base, owner);

  const created = await api(base, '/api/shop/discounts', {
    token: owner,
    method: 'POST',
    body: { code: 'LOYAL9999', type: 'fixed', value: 10, max_uses: 1, customer_phone: PHONE },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.customer_phone, '+201150000099');

  const listed = await api(base, '/api/shop/discounts', { token: owner });
  assert.equal(listed.json[0].customer_phone, '+201150000099');

  // رقم تاني → مرفوض برسالة واضحة
  const wrong = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: OTHER_PHONE, discount_code: 'LOYAL9999', items: [TEA] },
  });
  assert.equal(wrong.status, 400, JSON.stringify(wrong.json));
  assert.match(JSON.stringify(wrong.json), /مخصص لرقم آخر/);

  // نفس الرقم → يشتغل
  const right = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: PHONE, discount_code: 'LOYAL9999', items: [TEA] },
  });
  assert.equal(right.status, 201, JSON.stringify(right.json));
  assert.equal(right.json.discount_amount, 10);
  assert.equal(right.json.total, 20);

  // بلا رقم خالص → مرفوض كذلك
  const anon = await api(base, '/api/public/shops/nile-cafe/orders', {
    method: 'POST',
    body: { service: 'takeaway', discount_code: 'LOYAL9999', items: [TEA] },
  });
  assert.equal(anon.status, 400);
  assert.equal((await db.query('discounts', [{ field: 'shop_id', value: 'shop_nile' }])).length, 1);
});

test('الكاشير يربط محادثته بنفسه: رمز من لوحته ثم /start للبوت', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({
    env: { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_WEBHOOK_SECRET: 'sekret' },
    fetchImpl: tg.fetchImpl,
  });
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  const status = await api(base, '/api/shop/telegram/staff-status', { token: staff });
  assert.equal(status.status, 200);
  assert.equal(status.json.linked, false);

  const issued = await api(base, '/api/shop/telegram/staff-link-code', { token: staff, method: 'POST' });
  assert.equal(issued.status, 200, JSON.stringify(issued.json));
  assert.ok(issued.json.code.length >= 20);

  // البوت يستقبل /start <code> من محادثة الكاشير
  const hook = await api(base, '/api/public/notify/telegram', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'sekret' },
    body: { message: { chat: { id: 424242, type: 'private' }, from: { id: 424242 }, text: `/start ${issued.json.code}` } },
  });
  assert.equal(hook.status, 200, JSON.stringify(hook.json));

  const member = await db.get('memberships', 'mem_shop_nile_user_staff_nile');
  assert.equal(member.telegram_verified, true);
  assert.equal(member.telegram_chat_id, '424242');
  assert.equal(member.telegram_link_hash, null);
  assert.ok(tg.sent.some((m) => String(m.text || '').includes('إشعارات نقاط الولاء')));
});
