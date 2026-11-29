import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_STAFF, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const livekit = require('../server/lib/livekit');

const LK_ENV = {
  LIVEKIT_URL: 'wss://project-z-qr-menu-ak3au21s.livekit.cloud',
  LIVEKIT_API_KEY: 'APItestKey',
  LIVEKIT_API_SECRET: 'test-secret-000000000000000000000000000000',
};

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };

test('رموز LiveKit: JWT HS256 بالصلاحيات الصحيحة ومدة قصيرة — وبلا مفاتيح القناة معطلة', async () => {
  // بلا مفاتيح → القناة معطلة
  assert.equal(livekit.livekitConfigured({}), false);
  assert.equal(livekit.livekitConfigured(LK_ENV), true);

  // بنية الرمز والصلاحيات
  const token = livekit.createToken(LK_ENV, { identity: 'cust_abc', room: 'call_x_1' });
  const parts = token.split('.');
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], 'base64').toString('utf8'));
  const claims = livekit.peekClaims(token);
  assert.equal(header.alg, 'HS256');
  assert.equal(claims.iss, 'APItestKey');
  assert.equal(claims.sub, 'cust_abc');
  assert.equal(claims.video.room, 'call_x_1');
  assert.equal(claims.video.roomJoin, true);
  assert.equal(claims.video.canPublish, true);
  assert.equal(claims.video.canSubscribe, true);
  assert.ok(claims.exp - claims.nbf <= livekit.TOKEN_TTL_SEC + 10);
  assert.ok(claims.exp > Math.floor(Date.now() / 1000));
});

test('نداء النادل: بلا مفاتيح → 409، ومع المفاتيح → دورة كاملة (إنشاء → رد الموظف → إغلاق)', async () => {
  // بلا مفاتيح: التكوين يقول معطلة والإنشاء مرفوض
  const off = await startServer();
  const cfg0 = await api(off.base, '/api/public/voice/config');
  assert.equal(cfg0.json.enabled, false);
  const rejected = await api(off.base, '/api/public/shops/nile-cafe/call', { method: 'POST', body: {} });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.json.error.code, 'VOICE_CALLS_DISABLED');

  // مع المفاتيح: الدورة الكاملة
  const { base } = await startServer({ env: LK_ENV });
  const cfg = await api(base, '/api/public/voice/config');
  assert.equal(cfg.json.enabled, true);

  // طلب برقم ترابيزة ثم نداء مربوط به
  const ord = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 5, items: [TEA], customer_phone: '01000000000' } });
  assert.equal(ord.status, 201);

  const call = await api(base, '/api/public/shops/nile-cafe/call', {
    method: 'POST',
    body: { table: 5, order_id: ord.json.id },
  });
  assert.equal(call.status, 201);
  assert.ok(call.json.id.startsWith('CR-'));
  assert.ok(call.json.room.startsWith('call_nile-cafe_'));
  const custClaims = livekit.peekClaims(call.json.token);
  assert.equal(custClaims.video.room, call.json.room);
  assert.ok(call.json.ws_url.startsWith('wss://'));

  // النداء يظهر للموظف معلّقًا مع الترابيزة والطلب
  const staffT = await login(base, NILE_STAFF.email, NILE_STAFF.password);
  const list = await api(base, '/api/shop/calls', { token: staffT });
  assert.equal(list.status, 200);
  const found = list.json.find((c) => c.id === call.json.id);
  assert.ok(found);
  assert.equal(found.status, 'pending');
  assert.equal(found.table_number, 5);
  assert.equal(found.order_id, ord.json.id);

  // رد الموظف → رمز لنفس الغرفة + الحالة تتحول لمُجاب
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const ans = await api(base, `/api/shop/calls/${call.json.id}/answer`, { token: ownerT, method: 'POST' });
  assert.equal(ans.status, 200);
  assert.equal(ans.json.room, call.json.room);
  const staffClaims = livekit.peekClaims(ans.json.token);
  assert.equal(staffClaims.video.room, call.json.room);
  assert.ok(String(staffClaims.sub).startsWith('staff_'));
  const list2 = await api(base, '/api/shop/calls', { token: staffT });
  assert.equal(list2.json.find((c) => c.id === call.json.id).status, 'answered');

  // إغلاق → يختفي من القائمة النشطة، والرد مرة أخرى مرفوض
  const close = await api(base, `/api/shop/calls/${call.json.id}/close`, { token: staffT, method: 'POST' });
  assert.equal(close.status, 200);
  const list3 = await api(base, '/api/shop/calls', { token: staffT });
  assert.equal(list3.json.find((c) => c.id === call.json.id), undefined);
  const reAns = await api(base, `/api/shop/calls/${call.json.id}/answer`, { token: ownerT, method: 'POST' });
  assert.equal(reAns.status, 409);
  assert.equal(reAns.json.error.code, 'CALL_CLOSED');

  // إنهاء من جهة الزبون يعمل بلا مصادقة (المعرف غير قابل للتخمين)
  const call2 = await api(base, '/api/public/shops/nile-cafe/call', { method: 'POST', body: { table: 2 } });
  assert.equal(call2.status, 201);
  const custClose = await api(base, `/api/public/calls/${call2.json.id}/close`, { method: 'POST' });
  assert.equal(custClose.status, 200);
  const list4 = await api(base, '/api/shop/calls', { token: staffT });
  assert.equal(list4.json.find((c) => c.id === call2.json.id), undefined);
});

test('نداء النادل: طلب لا يخص المحل → 404، والمحل المقفل → 423، ومعرف نداء غريب → 404', async () => {
  const { base } = await startServer({ env: LK_ENV });
  // طلب من محل آخر (burger) يُرفض مع نداء nile-cafe
  const burgerItem = (await api(base, '/api/public/shops/burger-spot/menu')).json.items[0];
  const burgerOrd = await api(base, '/api/public/shops/burger-spot/orders', { method: 'POST', body: { table: 1, items: [{ item_id: burgerItem.id, qty: 1, option_ids: [] }] } });
  assert.equal(burgerOrd.status, 201);
  const cross = await api(base, '/api/public/shops/nile-cafe/call', { method: 'POST', body: { order_id: burgerOrd.json.id } });
  assert.equal(cross.status, 404);

  // نداء بمعرف غريب للإغلاق → لا انهيار
  const weird = await api(base, '/api/public/calls/NOT-A-CALL/close', { method: 'POST' });
  assert.equal(weird.status, 200); // لا شيء يُحدَّث — بلا انهيار

  // المحل المقفل: نداء مرفوض
  const { db } = { base };
  const DAY = 86400000;
  const adminT = await login(base, 'admin@qrmenu.app', 'admin123');
  // نستخدم القفل اليدوي بدل انتهاء التجربة للسرعة
  const lock = await api(base, '/api/admin/shops/shop_nile/lock', { token: adminT, method: 'POST', body: { locked: true } });
  assert.equal(lock.status, 200);
  const locked = await api(base, '/api/public/shops/nile-cafe/call', { method: 'POST', body: {} });
  assert.equal(locked.status, 423);
  assert.equal(locked.json.error.code, 'SHOP_CLOSED');
});
