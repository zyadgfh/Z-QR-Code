// شاشة الترحيب عند مسح QR: الرقم أولًا ← تسجيل تلقائي في الولاء + Google Authenticator + ربط Telegram.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startServer, api, login, loyaltySession, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp.js');
const PHONE = '01150000088';
const REG = '/api/public/shops/nile-cafe/loyalty/register';

async function enableLoyalty(base) {
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await api(base, '/api/shop/settings', { token: t, method: 'PUT', body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } } });
  return t;
}

test('التسجيل من شاشة الترحيب ينشئ حساب ولاء صفريًا يظهر للمالك، ولا يمس نقاطًا موجودة', async () => {
  const { base, db } = await startServer();
  const t = await enableLoyalty(base);

  const r = await api(base, REG, { method: 'POST', body: { phone: PHONE } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.registered, true);
  assert.equal(r.json.created, true);
  assert.equal(r.json.points, 0);
  assert.equal(r.json.enabled, true);
  assert.equal(r.json.auth.totp_enabled, false);
  assert.equal(r.json.auth.telegram_linked, false);

  const accounts = await db.query('loyalty_accounts', [{ field: 'shop_id', value: 'shop_nile' }]);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].source, 'welcome');

  // كسب نقاط بطلب ثم إعادة التسجيل: لا تصفير ولا تكرار
  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }], customer_phone: PHONE } });
  await api(base, `/api/shop/orders/${o.json.id}/accept`, { token: t, method: 'POST', body: { eta_minutes: 5 } });
  await api(base, `/api/shop/orders/${o.json.id}/stage`, { token: t, method: 'POST', body: { stage: 'ready' } });
  await api(base, `/api/shop/orders/${o.json.id}/stage`, { token: t, method: 'POST', body: { stage: 'done' } });
  const before = (await api(base, `/api/public/shops/nile-cafe/loyalty?phone=${PHONE}`)).json.points;
  assert.ok(before > 0, 'points earned from the delivered order');
  const again = await api(base, REG, { method: 'POST', body: { phone: PHONE } });
  assert.equal(again.json.created, false);
  assert.equal(again.json.points, before);
  assert.equal((await db.query('loyalty_accounts', [{ field: 'shop_id', value: 'shop_nile' }])).length, 1);
});

test('التسجيل يرفض الرقم غير الصحيح والمحل غير الموجود، ومحدود المعدل', async () => {
  const { base } = await startServer();
  const bad = await api(base, REG, { method: 'POST', body: { phone: 'abc' } });
  assert.equal(bad.status, 400);
  assert.match(JSON.stringify(bad.json), /PHONE_INVALID/);
  assert.equal((await api(base, '/api/public/shops/nope/loyalty/register', { method: 'POST', body: { phone: PHONE } })).status, 404);
  let limited = false;
  for (let i = 0; i < 10; i++) {
    const r = await api(base, REG, { method: 'POST', body: { phone: `0115000010${i}` } });
    if (r.status === 429) limited = true;
  }
  assert.ok(limited, 'expected 429 after 8 registrations/min from one IP');
});

test('مسار الشاشة الكامل: تسجيل ← إعداد Google Authenticator ← تحقق ← الرقم محمي ولا يُعاد إعداده بلا جلسة', async () => {
  const { base, db } = await startServer();
  await enableLoyalty(base);
  await api(base, REG, { method: 'POST', body: { phone: PHONE } });
  // SEC-09: السرّ لا يصدر إلا لجلسة أثبتت ملكية الرقم (كود تيليجرام في الإنتاج)
  const proven = await loyaltySession(db, PHONE);
  const setup = await api(base, '/api/public/shops/nile-cafe/loyalty/totp/setup', {
    method: 'POST',
    body: { phone: PHONE, loyalty_token: proven },
  });
  assert.equal(setup.status, 200);
  const code = totp.generate(setup.json.secret);
  const v = await api(base, '/api/public/shops/nile-cafe/loyalty/verify', { method: 'POST', body: { phone: PHONE, method: 'totp', code } });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.ok(v.json.loyalty_token);

  const reg = await api(base, REG, { method: 'POST', body: { phone: PHONE, loyalty_token: v.json.loyalty_token } });
  assert.equal(reg.json.auth.totp_enabled, true);
  assert.equal(reg.json.verified, true);
  // مهاجم يعرف الرقم فقط لا يستطيع استبدال المفتاح
  const hijack = await api(base, '/api/public/shops/nile-cafe/loyalty/totp/setup', { method: 'POST', body: { phone: PHONE } });
  assert.equal(hijack.status, 401);
  assert.match(JSON.stringify(hijack.json), /LOYALTY_AUTH_REQUIRED/);
});

test('العميل: شاشة الترحيب تسبق المنيو، تشرح النقاط والرسائل وGoogle Authenticator، وتملأ رقم السلة', () => {
  const gate = fs.readFileSync(new URL('../client/src/components/WelcomeGate.tsx', import.meta.url), 'utf8');
  const menu = fs.readFileSync(new URL('../client/src/pages/customer/CustomerMenu.tsx', import.meta.url), 'utf8');
  const cart = fs.readFileSync(new URL('../client/src/pages/customer/CartPage.tsx', import.meta.url), 'utf8');
  const store = fs.readFileSync(new URL('../client/src/lib/customerPhone.ts', import.meta.url), 'utf8');
  assert.match(gate, /loyalty\/register/);
  assert.match(gate, /totp\/setup/);
  assert.match(gate, /telegram\/start-link/);
  assert.match(gate, /Google Authenticator/);
  assert.match(gate, /نقاط/);
  assert.match(gate, /رسائل تلقائية/);
  assert.match(gate, /disabled=\{!totpOn\}/, 'start button requires 2FA; "later" is an explicit warned opt-out');
  assert.match(menu, /if \(welcomeOpen\)/);
  assert.match(menu, /<WelcomeGate/);
  assert.match(cart, /useState\(\(\) => readCustomerPhone\(\)\)/);
  assert.match(store, /qm-cust-phone/);
});

test('نسخ شاشة الترحيب: تأكيد الرقم عبر Telegram أولًا ثم Google Authenticator، وبلا ادعاء ربط سابق', () => {
  const gate = fs.readFileSync(new URL('../client/src/components/WelcomeGate.tsx', import.meta.url), 'utf8');
  // الرسالة القديمة كانت تقول إن الرقم مربوط بالفعل، وهي غير صحيحة لرقم جديد لم يُربط قط
  assert.doesNotMatch(gate, /already linked to Telegram/);
  assert.doesNotMatch(gate, /مربوط بـ Telegram بالفعل/);
  assert.match(gate, /أول خطوة: أثبت أن الرقم رقمك عبر بوت Telegram/);
  assert.match(gate, /الترتيب: تأكيد ملكية الرقم عبر بوت Telegram أولًا/);
  // رقم جديد لم يُربط بعد: زر إرسال الكود يوجّه لمسار الربط الموجود بدل خطأ مسدود
  assert.match(gate, /TELEGRAM_NOT_LINKED/);
  assert.match(gate, /await startTelegram\(\)/);
});
