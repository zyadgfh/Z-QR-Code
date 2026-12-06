// الدفعة 3: BUG-04+PROP-02 (تسعير مسبق)، INC-02 (مراحل الطلب)، BUG-06+PERF-04 (إعادة الوصل والاستطلاع الواعي)،
// CODE-03 (VITE_API_BASE)، BUG-02 موبايل (تغيير كلمة المرور الإجباري).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('BUG-04/PROP-02: التسعير المسبق يطابق إجمالي الطلب الفعلي (ضريبة + توصيل + إكرامية) ولا ينشئ طلبًا', async () => {
  const { base, db } = await startServer();
  await db.update('shops', 'shop_nile', { delivery_fee: 25, tax_percent: 14 });
  const body = { service: 'delivery', items: [TEA], customer_phone: '01150000123', tip: 5 };
  const before = (await db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }])).length;

  const q = await api(base, '/api/public/shops/nile-cafe/orders/quote', { method: 'POST', body });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.subtotal, 15);
  assert.equal(q.json.tax_total, 2.1);
  assert.equal(q.json.delivery_fee, 25);
  assert.equal(q.json.tip, 5);
  assert.equal(q.json.total, 47.1);
  assert.equal((await db.query('orders', [{ field: 'shop_id', value: 'shop_nile' }])).length, before, 'quote must not create an order');

  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body });
  assert.equal(o.status, 201);
  assert.equal(o.json.total, q.json.total);
});

test('BUG-04: التسعير المسبق يرفض كود خصم غير صالح برسالة، ولا يستهلك حد الخطة المجانية', async () => {
  const { base } = await startServer();
  const bad = await api(base, '/api/public/shops/nile-cafe/orders/quote', { method: 'POST', body: { table: 1, items: [TEA], discount_code: 'NOPE' } });
  assert.equal(bad.status, 400);
  const ok = await api(base, '/api/public/shops/nile-cafe/orders/quote', { method: 'POST', body: { table: 1, items: [TEA] } });
  assert.equal(ok.json.total, 15);
  assert.equal(ok.json.quote, true);
});

test('INC-02: حالة الطلب للزبون تعرض المرحلة التفصيلية مع بقاء state للتوافق', async () => {
  const { base } = await startServer();
  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA] } });
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const st = async () => (await api(base, `/api/public/orders/${o.json.id}`)).json;
  assert.deepEqual([(await st()).state, (await st()).stage], ['waiting', 'waiting']);
  await api(base, `/api/shop/orders/${o.json.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 5 } });
  assert.deepEqual([(await st()).state, (await st()).stage], ['accepted', 'preparing']);
  await api(base, `/api/shop/orders/${o.json.id}/stage`, { token: t, method: 'POST', body: { stage: 'ready' } });
  assert.equal((await st()).stage, 'ready');
  await api(base, `/api/shop/orders/${o.json.id}/stage`, { token: t, method: 'POST', body: { stage: 'done' } });
  assert.deepEqual([(await st()).state, (await st()).stage], ['accepted', 'done']);
  const page = read('client/src/pages/customer/OrderStatus.tsx');
  assert.match(page, /ready: 2, done: 3/);
  assert.match(page, /طلبك جاهز!/);
});

test('BUG-06/PERF-04: الإشارة اللحظية بدل البث، والاستطلاع احتياطي ويتوقف في التبويب المخفي والإشارة شغالة', () => {
  const hook = read('client/src/hooks/useOrdersLive.ts');
  assert.ok(!/orders\/stream|text\/event-stream/.test(hook), 'SSE اتشال');
  assert.match(hook, /useShopSignal\('orders'/);
  assert.match(hook, /pollMs\(liveRef\.current, POLL_MS\)/);
  assert.match(hook, /liveRef\.current \? null : HIDDEN_FALLBACK_MS/);
  const helper = read('client/src/lib/visiblePoll.ts');
  assert.match(helper, /visibilitychange/);
  for (const f of ['components/ChatSessions.tsx', 'components/ChatWidget.tsx', 'components/StaffAlerts.tsx', 'components/WaiterCalls.tsx', 'components/WaiterCall.tsx', 'pages/admin/AdminPanel.tsx', 'pages/customer/OrderStatus.tsx']) {
    const src = read(`client/src/${f}`);
    assert.match(src, /visibleInterval\(/, f);
    assert.ok(!/setInterval\((load|poll)\b/.test(src), `${f} still polls with setInterval`);
  }
  // كل شاشة لحظية بتسمع لإشارة وتبطّأ استطلاعها لـ 30 ثانية لما تكون شغالة
  for (const f of ['components/ChatSessions.tsx', 'components/ChatWidget.tsx', 'components/StaffAlerts.tsx', 'components/WaiterCalls.tsx', 'components/WaiterCall.tsx', 'pages/customer/OrderStatus.tsx']) {
    const src = read(`client/src/${f}`);
    assert.match(src, /use(Shop)?Signal\(/, f);
    assert.match(src, /pollMs\(liveRef\.current/, f);
  }
});

test('CODE-03: لا استدعاء fetch مباشر لـ /api يتجاوز VITE_API_BASE', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const root = new URL('../client/src', import.meta.url).pathname;
  const offenders = walk(root)
    .filter((f) => /\.(tsx?|jsx?)$/.test(f))
    .filter((f) => /fetch\(\s*['"`]\/api/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, []);
});

test('BUG-02 موبايل: شاشة تغيير كلمة المرور الإجباري مربوطة بالدخول والجلسات المستعادة', () => {
  const screen = read('mobile/lib/features/merchant/force_change_password_screen.dart');
  assert.match(screen, /PopScope\(\s*canPop: false/);
  assert.match(screen, /fetchMustChangePassword/);
  const client = read('mobile/lib/core/api/api_client.dart');
  assert.match(client, /api\/auth\/password/);
  assert.match(client, /'current_password': currentPassword/);
  assert.match(client, /must_change_password/);
  assert.match(read('mobile/lib/features/merchant/merchant_login_screen.dart'), /ForceChangePasswordScreen\.guard/);
  assert.match(read('mobile/lib/features/home/home_hub_screen.dart'), /ForceChangePasswordScreen\.guard/);
  assert.match(read('mobile/lib/app.dart'), /ForceChangePasswordScreen\.guard/);
});
