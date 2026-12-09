import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startServer, api, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const require = createRequire(import.meta.url);
const signals = require('../server/lib/signals.js');
const { FirestoreDB } = require('../server/db/firestore.js');

const ORDER_BODY = { table: 7, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] };

async function loginOwner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  assert.equal(r.status, 200);
  return r.json.token;
}

function rawGet(base, path, token, etag) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + path);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, ...(etag ? { 'if-none-match': etag } : {}) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('ETag: قائمة الطلبات تعيد 304 مع If-None-Match، وتتغير عند طلب جديد', async () => {
  const { base } = await startServer();
  const token = await loginOwner(base);

  const r1 = await rawGet(base, '/api/shop/orders', token);
  assert.equal(r1.status, 200);
  const etag = r1.headers.etag;
  assert.ok(etag, 'ETag موجود');

  const r2 = await rawGet(base, '/api/shop/orders', token, etag);
  assert.equal(r2.status, 304);

  await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: ORDER_BODY });
  const r3 = await rawGet(base, '/api/shop/orders', token, etag);
  assert.equal(r3.status, 200); // تغير المحتوى → ETag جديد
  assert.notEqual(r3.headers.etag, etag);
});

test('الإشارات: البث SSE اتشال، واللوحة بتاخد معرّف إشارة لكل نوع (HMAC مش قابل للتخمين)', async () => {
  const { base } = await startServer();
  const token = await loginOwner(base);
  assert.equal((await rawGet(base, '/api/shop/orders/stream', token)).status, 404);
  const r = await api(base, '/api/shop/realtime', { token });
  assert.equal(r.status, 200);
  const { signalId, shopKey } = signals;
  for (const kind of ['orders', 'alerts', 'waiter', 'chat']) {
    assert.match(r.json.signals[kind], /^[A-Za-z0-9_-]{32}$/, kind);
    assert.equal(r.json.signals[kind], signalId(shopKey('shop_nile', kind)));
    assert.ok(!r.json.signals[kind].includes('shop_nile'), 'المعرّف مايكشفش الكافيه');
  }
  assert.equal((await api(base, '/api/shop/realtime')).status, 401);
  // إعداد المتصفح: الذاكرة مالهاش Firestore فالإشارة متعطلة والواجهة بتفضل على الاستطلاع
  const cfg = await api(base, '/api/public/realtime-config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.enabled, false);
});

test('الإشارات: كل تغيير بيغيّر إشارة نوعه بس، والزبون بياخد إشارة طلبه وترابيزته', async () => {
  const { base, db } = await startServer();
  const token = await loginOwner(base);
  const rev = (k) => db.getRev(k);
  const before = { orders: await rev('orders:shop_nile'), waiter: await rev('waiter:shop_nile'), chat: await rev('chat:shop_nile'), table: await rev('table:shop_nile:7') };

  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: ORDER_BODY });
  assert.equal(o.status, 201);
  assert.notEqual(await rev('orders:shop_nile'), before.orders);
  assert.ok(await rev(`order:${o.json.id}`), 'إشارة الطلب نفسه');
  assert.equal(await rev('waiter:shop_nile'), before.waiter, 'طلب جديد مايحرّكش إشارة الويتر');

  // الزبون: حالة الطلب فيها معرّف إشارة الطلب
  const st = await api(base, `/api/public/orders/${o.json.id}`);
  assert.equal(st.json.signal, signals.signalId(signals.orderKey(o.json.id)));
  const orderRev = await rev(`order:${o.json.id}`);
  await api(base, `/api/shop/orders/${o.json.id}/accept`, { token, method: 'POST', body: { eta_minutes: 10 } });
  assert.notEqual(await rev(`order:${o.json.id}`), orderRev, 'القبول بيوصل للزبون فورًا');

  // نداء الويتر: إشارة الويتر للوحة وإشارة الترابيزة للزبون
  const ordersRev = await rev('orders:shop_nile');
  const call = await api(base, '/api/public/shops/nile-cafe/waiter-call', { method: 'POST', body: { table: 7 } });
  assert.equal(call.status, 201);
  assert.notEqual(await rev('waiter:shop_nile'), before.waiter);
  const tableRev = await rev('table:shop_nile:7');
  assert.notEqual(tableRev, before.table);
  assert.equal(await rev('orders:shop_nile'), ordersRev, 'نداء الويتر مايعيدش تحميل الطلبات');
  const wc = await api(base, '/api/public/shops/nile-cafe/waiter-call?table=7');
  assert.equal(wc.json.signal, signals.signalId(signals.tableKey('shop_nile', 7)));
  await api(base, `/api/shop/waiter-calls/${call.json.call.id}/acknowledge`, { token, method: 'POST', body: {} });
  assert.notEqual(await rev('table:shop_nile:7'), tableRev, '"الويتر جاي" بتوصل للزبون فورًا');

  // الشات: رسالة الزبون بتحرّك إشارة الشات، والـ seen بتاع الموظف مابيحرّكهاش (من غيرها حلقة مالهاش آخر)
  const msg = await api(base, '/api/public/shops/nile-cafe/chat/messages', { method: 'POST', body: { table: 7, body: 'ممكن مية؟' } });
  assert.equal(msg.status, 201);
  const chatRev = await rev('chat:shop_nile');
  assert.notEqual(chatRev, before.chat);
  const chats = await api(base, '/api/shop/chats', { token });
  await api(base, `/api/shop/chats/${chats.json[0].id}/seen`, { token, method: 'POST' });
  assert.equal(await rev('chat:shop_nile'), chatRev, 'seen هادي');
  const chatView = await api(base, '/api/public/shops/nile-cafe/chat?table=7', { clientToken: msg.json.client_token });
  assert.equal(chatView.json.signal, signals.signalId(signals.tableKey('shop_nile', 7)));
});

test('الإشارات: محوّل Firestore بيكتب signals/<hmac> بالبادئة، وإعداد المتصفح فيه قيم عامة بس', () => {
  const ref = FirestoreDB.prototype._revRef.call({ _col: (n) => ({ doc: (id) => ({ n, id }) }) }, 'orders:shop_nile');
  assert.deepEqual(ref, { n: 'signals', id: signals.signalId('orders:shop_nile') });
  const cfg = FirestoreDB.prototype.realtimeConfig.call({ _projectId: 'proj', _databaseId: '(default)', _prefix: 'stg_' });
  assert.deepEqual(cfg, { project_id: 'proj', database_id: '(default)', collection: 'stg_signals' });
  assert.equal(FirestoreDB.prototype.realtimeConfig.call({ _projectId: null }), null);
  // سر مختلف = معرّفات مختلفة
  const a = signals.signalId('orders:x');
  signals.configure('another-secret');
  assert.notEqual(signals.signalId('orders:x'), a);
  signals.configure('test-secret');
});

test('الإشارات: قواعد Firestore بتسمح بـ get لمستندات الإشارة بس، ومفيش list ولا كتابة', () => {
  const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(rules, /allow get: if col\.matches\('\^\[A-Za-z0-9_\]\*signals\$'\);/);
  assert.match(rules, /allow list, write: if false;/);
  const re = /^[A-Za-z0-9_]*signals$/;
  assert.ok(re.test('signals') && re.test('stg_signals'));
  for (const c of ['orders', 'users', 'signals_x', 'revs']) assert.ok(!re.test(c), c);
});

test('Notifier: طلب جديد يرسل تيليجرام عند توفر التوكن والربط، ولا يرسل بغيابه', async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), body: opts && opts.body ? String(opts.body) : '' });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const { base, db } = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'TELE1' } });

    // قبل الربط: لا رسائل تيليجرام
    await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: ORDER_BODY });
    assert.ok(!calls.some((c) => c.url.includes('api.telegram.org')), 'بلا chat_id لا إرسال');

    // الروابط القديمة غير الموثقة لا تستقبل تنبيهات حتى إعادة ربطها.
    await db.update('shops', 'shop_nile', { notify_telegram_chat_id: '777' });
    await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: ORDER_BODY });
    assert.ok(!calls.some((c) => c.url.includes('api.telegram.org')), 'الربط القديم غير موثق');

    // ربط موثق ثم طلب جديد → رسالة فيها رقم الطاولة والمجموع
    await db.update('shops', 'shop_nile', { notify_telegram_verified: true });
    await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: ORDER_BODY });
    const tg = calls.find((c) => c.url.includes('api.telegram.org'));
    assert.ok(tg, 'رسالة تيليجرام أُرسلت');
    assert.ok(tg.body.includes('777'), 'chat_id الصحيح');
    assert.ok(tg.body.includes('طاولة') || tg.body.includes('\\u0637\\u0627\\u0648\\u0644\\u0629'), 'ذكر الطاولة');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Web Push: المفتاح متاح بمفاتيح مشتقة، وتسجيل/إلغاء اشتراك يعملان', async () => {
  const { base, db } = await startServer();
  const token = await loginOwner(base);

  // مفاتيح VAPID بقت بتتشتق من JWT_SECRET لو مش في env — فالإشعارات شغالة بدون إعداد استضافة
  const k = await api(base, '/api/shop/push/key', { token });
  assert.equal(k.status, 200);
  assert.equal(k.json.enabled, true);
  assert.ok(typeof k.json.key === 'string' && k.json.key.length > 40);

  const sub = { endpoint: 'https://fcm.googleapis.com/qm-test-sub', keys: { p256dh: 'p256dh-key', auth: 'auth-key' } };
  const s = await api(base, '/api/shop/push/subscribe', { method: 'POST', token, body: { subscription: sub } });
  assert.equal(s.status, 200);
  const subs1 = await db.query('push_subscriptions', [{ field: 'shop_id', value: 'shop_nile' }]);
  assert.equal(subs1.length, 1);
  assert.equal(subs1[0].endpoint, sub.endpoint);

  const bad = await api(base, '/api/shop/push/subscribe', { method: 'POST', token, body: { subscription: { endpoint: 'x' } } });
  assert.equal(bad.status, 400);

  const u = await api(base, '/api/shop/push/unsubscribe', { method: 'POST', token, body: { endpoint: sub.endpoint } });
  assert.equal(u.status, 200);
  const subs2 = await db.query('push_subscriptions', []);
  assert.equal(subs2.length, 0);
});

test('Telegram linking requires an owner-issued, expiring single-use code and a configured webhook secret', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true }));
  const { base, db } = await startServer({ env: { TELEGRAM_WEBHOOK_SECRET: 'S1', TELEGRAM_BOT_TOKEN: 'T1' } });
  const owner = await loginOwner(base);
  const staffLogin = await api(base, '/api/auth/login', { method: 'POST', body: NILE_STAFF });
  assert.equal((await api(base, '/api/shop/telegram/link-code', { method: 'POST' })).status, 401);
  assert.equal((await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: staffLogin.json.token })).status, 403);

  const oldStyle = { message: { chat: { id: 5, type: 'private' }, text: '/start nile-cafe' } };
  assert.equal((await rawPost(base, '/api/public/notify/telegram', oldStyle, 'WRONG')).status, 401);
  await rawPost(base, '/api/public/notify/telegram', oldStyle, 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, undefined);

  const issued = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner });
  assert.equal(issued.status, 200);
  assert.match(issued.json.code, /^[A-Za-z0-9_-]{32}$/);
  const msg = (id, code, type = 'private') => ({ message: { chat: { id, type }, text: `/start ${code}` } });
  await rawPost(base, '/api/public/notify/telegram', msg(5, issued.json.code, 'group'), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, undefined);
  await rawPost(base, '/api/public/notify/telegram', msg(5, issued.json.code), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '5');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_verified, true);
  await rawPost(base, '/api/public/notify/telegram', msg(6, issued.json.code), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '5');

  const first = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner });
  const second = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner });
  await rawPost(base, '/api/public/notify/telegram', msg(7, first.json.code), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '5');
  await db.update('shops', 'shop_nile', { telegram_link_expires_at: Date.now() - 1 });
  await rawPost(base, '/api/public/notify/telegram', msg(8, second.json.code), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '5');

  const concurrent = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner });
  await Promise.all([
    rawPost(base, '/api/public/notify/telegram', msg(10, concurrent.json.code), 'S1'),
    rawPost(base, '/api/public/notify/telegram', msg(11, concurrent.json.code), 'S1'),
  ]);
  const linked = (await db.get('shops', 'shop_nile')).notify_telegram_chat_id;
  assert.ok(linked === '10' || linked === '11');
  assert.equal((await db.get('shops', 'shop_nile')).telegram_link_hash, null);
  await rawPost(base, '/api/public/notify/telegram', msg(12, concurrent.json.code), 'S1');
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, linked);

  const noSecret = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'T1' } });
  assert.equal((await rawPost(noSecret.base, '/api/public/notify/telegram', oldStyle)).status, 503);
  const noSecretOwner = await loginOwner(noSecret.base);
  assert.equal((await api(noSecret.base, '/api/shop/telegram/link-code', { method: 'POST', token: noSecretOwner })).status, 503);
});

function rawPost(base, path, body, secret) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + path);
    const data = JSON.stringify(body);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      }
    );
    req.on('error', reject);
    req.end(data);
  });
}
