// Subscription lifecycle (phase 3, item 2): trial → active → grace → suspended.
// Grace is a real state with a deadline: the shop keeps working, the dashboard
// shows a countdown, then the shop goes read-only. Every transition is recorded
// and notified once through Telegram + FCM (both already exist, both free).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, ADMIN, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const shopStatus = require('../server/lib/shopStatus');

const DAY = 86400000;
const proof = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, n)]).toString('base64');

/** خادم بيصور نداءات تيليجرام بدل ما يبعتها */
async function serverWithTelegram() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('sendMessage')) sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const out = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'telegram-token' }, fetchImpl });
  await out.db.update('shops', 'shop_nile', { notify_telegram_verified: true, notify_telegram_chat_id: '424242' });
  shopStatus.invalidate('shop_nile');
  return { ...out, sent };
}

test('the grace window keeps the shop fully working after the paid period ends', async () => {
  const { base, db } = await startServer();
  const paidUntil = Date.now() - 2 * DAY;
  await db.update('shops', 'shop_nile', { paid_until: paidUntil, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.status, 'grace');
  assert.equal(sub.json.read_only, false);
  assert.equal(sub.json.paid, false);
  assert.equal(sub.json.grace_days, 3);
  assert.equal(sub.json.grace_until, paidUntil + 3 * DAY);
  assert.equal(sub.json.grace_days_left, 1);
  assert.equal(sub.json.days_left, 1, 'العدّ بيحسب لنهاية السماح مش لنهاية الفترة المدفوعة');

  // الكتابة شغالة، والمنيو العام مفتوح، والطلبات بتتقبل
  assert.equal((await api(base, '/api/shop/categories', { token: owner, method: 'POST', body: { name: 'قسم السماح' } })).status, 201);
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.open, true);
  const order = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } });
  assert.equal(order.status, 201);
});

test('after the grace deadline the shop is suspended to read-only, with the data intact', async () => {
  const { base, db } = await startServer();
  await db.update('shops', 'shop_nile', { paid_until: Date.now() - 5 * DAY, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const itemsBefore = (await api(base, '/api/shop/menu', { token: owner })).json.items.length;

  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.json.status, 'suspended');
  assert.equal(sub.json.read_only, true);
  assert.equal(sub.json.days_left, 0);

  const write = await api(base, '/api/shop/categories', { token: owner, method: 'POST', body: { name: 'قسم بعد السماح' } });
  assert.equal(write.status, 402);
  assert.equal(write.json.error.code, 'SUBSCRIPTION_INACTIVE');
  assert.equal(write.json.error.details.status, 'suspended');

  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.open, false);
  assert.equal(menu.json.reason, 'locked');
  assert.equal((await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] } })).status, 423);
  assert.equal((await api(base, '/api/shop/menu', { token: owner })).json.items.length, itemsBefore);
});

test('grace days are a platform setting, not a number in the code', async () => {
  const { base, db } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const paidUntil = Date.now() - 5 * DAY;
  await db.update('shops', 'shop_nile', { paid_until: paidUntil, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.status, 'suspended');

  const saved = await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { grace_days: 7 } });
  assert.equal(saved.json.grace_days, 7);
  shopStatus.invalidate('shop_nile'); // بوابة القراءة فقط عندها كاش قصير (60 ثانية)
  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.json.status, 'grace');
  assert.equal(sub.json.grace_until, paidUntil + 7 * DAY);
  assert.equal((await api(base, '/api/shop/categories', { token: owner, method: 'POST', body: { name: 'قسم' } })).status, 201);

  // وسماح صفر معناه القفل فورًا بعد آخر يوم مدفوع
  await api(base, '/api/admin/plan-catalog', { token: admin, method: 'PUT', body: { grace_days: 0 } });
  shopStatus.invalidate('shop_nile');
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.status, 'suspended');
});

test('the sweep records the transition once and notifies the owner on Telegram', async () => {
  const { base, db, sent } = await serverWithTelegram();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await db.update('shops', 'shop_nile', { paid_until: Date.now() - 1 * DAY, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');

  const run = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.equal(run.status, 200);
  const mine = run.json.transitions.filter((t) => t.shop_id === 'shop_nile');
  assert.equal(mine.length, 1);
  assert.deepEqual({ from: mine[0].from, to: mine[0].to }, { from: null, to: 'grace' });
  const nileMsgs = sent.filter((m) => String(m.text).includes('كافيه النيل'));
  assert.equal(nileMsgs.length, 1);
  assert.match(nileMsgs[0].text, /سماح/);
  assert.equal(nileMsgs[0].chat_id, '424242');

  // الحدث متسجل على المحل، والتشغيل التاني ما بيكتبش حدثًا جديدًا ولا يبعت تاني
  const events = await api(base, '/api/admin/shops/shop_nile/subscription-events', { token: admin });
  assert.equal(events.json.items.length, 1);
  assert.equal(events.json.items[0].to, 'grace');
  assert.equal((await db.get('shops', 'shop_nile')).subscription_state, 'grace');

  const before = sent.length;
  const again = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.equal(again.json.transitions.filter((t) => t.shop_id === 'shop_nile').length, 0);
  assert.equal(sent.length, before, 'مفيش إشعار مكرر');
});

test('the sweep moves a grace shop to suspended and says why', async () => {
  const { base, db, sent } = await serverWithTelegram();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await db.update('shops', 'shop_nile', { paid_until: Date.now() - 4 * DAY, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  const nileMsgs = sent.filter((m) => String(m.text).includes('كافيه النيل'));
  assert.equal(nileMsgs.length, 1);
  assert.match(nileMsgs[0].text, /للقراءة فقط/);
  const events = await api(base, '/api/admin/shops/shop_nile/subscription-events', { token: admin });
  assert.equal(events.json.items[0].to, 'suspended');
});

test('an expired trial is suspended and a reminder goes out once, not every run', async () => {
  const { base, db, sent } = await serverWithTelegram();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  // تجربة بتخلص بعد يومين → تذكير، والحالة لسه trial
  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() + 2 * DAY, paid_until: null });
  shopStatus.invalidate('shop_nile');
  const run = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  const mine = run.json.transitions.filter((t) => t.shop_id === 'shop_nile');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].to, 'trial');
  // التشغيل اللي بيسجل الانتقال ما بيبعتش تذكير في نفس المرة
  assert.equal(run.json.reminders, 0);
  // التشغيل اللي بعده بيبعت تذكير النهاية مرة واحدة
  const remind = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.ok(remind.json.reminders >= 1, JSON.stringify(remind.json));
  const nileMsgs = sent.filter((m) => String(m.text).includes('كافيه النيل'));
  assert.equal(nileMsgs.length, 2, 'انتقال + تذكير');
  assert.match(nileMsgs[1].text, /التجربة/);

  const again = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.equal(again.json.reminders, 0, 'تذكير واحد في اليوم');
  assert.equal(sent.filter((m) => String(m.text).includes('كافيه النيل')).length, 2);

  // التجربة خلصت → موقوف
  await db.update('shops', 'shop_nile', { trial_ends_at: Date.now() - DAY });
  shopStatus.invalidate('shop_nile');
  const ended = await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.equal(ended.json.transitions.find((t) => t.shop_id === 'shop_nile').to, 'suspended');
});

test('a payment inside grace puts the shop back to active and notifies', async () => {
  const { base, db, sent } = await serverWithTelegram();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { paid_until: Date.now() - 2 * DAY, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  assert.equal((await api(base, '/api/shop/subscription', { token: owner })).json.status, 'grace');

  const paid = await api(base, '/api/admin/shops/shop_nile/payments', {
    token: admin,
    method: 'POST',
    body: { amount: 399, method: 'instapay', reference: 'GRACE-1', months: 1 },
  });
  assert.equal(paid.status, 201);
  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.json.status, 'active');
  assert.equal(sub.json.read_only, false);
  assert.equal(sub.json.grace_days_left, 0);
  assert.equal((await api(base, '/api/shop/categories', { token: owner, method: 'POST', body: { name: 'بعد الدفع' } })).status, 201);

  // إشعار التفعيل اتبعت (الدفعة نفسها بترجع قبل الإشعار، فبنستنى لحظة)
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(sent.some((m) => /تفعيل|اتفعّل/.test(m.text)), JSON.stringify(sent));
  const events = await api(base, '/api/admin/shops/shop_nile/subscription-events', { token: admin });
  assert.equal(events.json.items[0].to, 'active');
  assert.equal(events.json.items[0].note, 'payment');
});

test('a manual admin lock reads as suspended, and the sweep does not invent a grace for it', async () => {
  const { base, db } = await serverWithTelegram();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await db.update('shops', 'shop_nile', { paid_until: Date.now() + 10 * DAY, locked: true });
  shopStatus.invalidate('shop_nile');
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.json.status, 'suspended');
  assert.equal(sub.json.locked_by_admin, true);
  assert.equal(sub.json.grace_days_left, 0);
  await api(base, '/api/admin/subscriptions/sweep', { token: admin, method: 'POST', body: {} });
  assert.equal((await db.get('shops', 'shop_nile')).subscription_state, 'suspended');
});

test('an owner cannot run the sweep or read the lifecycle log of another shop', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/admin/subscriptions/sweep', { token: owner, method: 'POST', body: {} })).status, 403);
  assert.equal((await api(base, '/api/admin/shops/shop_nile/subscription-events', { token: owner })).status, 403);
});

test('the grace countdown is on the dashboard payload the banner reads', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const paidUntil = Date.now() - 2 * DAY;
  await db.update('shops', 'shop_nile', { paid_until: paidUntil, trial_ends_at: null });
  shopStatus.invalidate('shop_nile');
  const summary = await api(base, '/api/shop/summary', { token: owner });
  assert.equal(summary.json.shop.status, 'grace');
  const sub = await api(base, '/api/shop/subscription', { token: owner });
  assert.equal(sub.json.grace_until, paidUntil + 3 * DAY);
  assert.equal(sub.json.grace_days_left, 1);
  assert.equal(sub.json.module_access.reports.in_plan, true);
});
