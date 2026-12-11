// SEC-09: منع الاستيلاء على حساب ولاء برقم هاتف غير محمي.
// الثغرة الأصلية: أي شخص يعرف رقم عميل يستطيع إعداد Google Authenticator له ويسترد نقاطه
// بطلبين غير موثقين، وكان GET /loyalty يعرض رصيد أي رقم بدون توثيق.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { api, login, NILE_OWNER, startLoyaltyServer, verifyPhoneOwnership, loyaltyPoints, telegramHook } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp');

const SLUG = 'nile-cafe';
const SHOP = 'shop_nile';
const VICTIM = '01190000001';
const VICTIM_CHAT = 880001;

const setupUrl = `/api/public/shops/${SLUG}/loyalty/totp/setup`;
const verifyUrl = `/api/public/shops/${SLUG}/loyalty/verify`;
const balanceUrl = `/api/public/shops/${SLUG}/loyalty`;

function identityDocId(phone) {
  const e164 = '+20' + String(phone).replace(/\D/g, '').replace(/^0/, '');
  return `lid_${crypto.createHash('sha256').update(e164).digest('hex').slice(0, 24)}`;
}

async function enableLoyalty(base) {
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const on = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } },
  });
  assert.equal(on.status, 200);
  return token;
}

/** الضحية كسبت نقاطًا بطلب عادي — الرقم معروف لأي شخص في المحل */
async function earnPoints(base, phone, qty = 4) {
  const r = await api(base, `/api/public/shops/${SLUG}/orders`, {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: phone, items: [{ item_id: 'nit_tea', qty, option_ids: [] }] },
  });
  assert.equal(r.status, 201);
  return r;
}

test('SEC-09: GET /loyalty لا يكشف رصيد رقم لأي طالب غير موثق، ويعرضه فقط بجلسة موثقة', async () => {
  const { base, db, sent } = await startLoyaltyServer();
  await enableLoyalty(base);
  await earnPoints(base, VICTIM); // 4 شاي = 60 جنيه = 60 نقطة

  const anon = await api(base, `${balanceUrl}?phone=${VICTIM}`);
  assert.equal(anon.status, 200);
  assert.equal(anon.json.points, null, 'الرصيد ممنوع يظهر بدون توثيق');
  assert.equal(anon.json.points_visible, false);
  assert.equal(anon.json.verified, false);
  // القواعد العامة (كسب/استبدال) ليست سرًّا — تظل معروضة للعميل
  assert.equal(anon.json.enabled, true);
  assert.equal(anon.json.points_per_unit, 1);

  const token = await verifyPhoneOwnership(base, { phone: VICTIM, sent, chatId: VICTIM_CHAT });
  const withToken = await api(base, balanceUrl, {
    headers: { 'x-loyalty-phone': VICTIM, 'x-loyalty-token': token },
  });
  assert.equal(withToken.status, 200);
  assert.equal(withToken.json.verified, true);
  assert.equal(withToken.json.points, 60);
  assert.equal(withToken.json.points_visible, true);
  assert.equal(await loyaltyPoints(db, SHOP, VICTIM), 60);
});

test('SEC-09: إعادة إنتاج الهجوم القديم مرفوضة — الرقم وحده لا يكفي لإعداد Authenticator ولا للاسترداد', async () => {
  const { base, db } = await startLoyaltyServer();
  await enableLoyalty(base);
  await earnPoints(base, VICTIM);

  // 1) المهاجم يطلب الإعداد لرقم الضحية غير المحمي → مرفوض ولا يعود أي سرّ
  const setup = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(setup.status, 401);
  assert.equal(setup.json.error.code, 'LOYALTY_AUTH_REQUIRED');
  assert.equal(setup.json.secret, undefined);
  assert.equal(setup.json.otpauth_url, undefined);
  assert.equal(setup.json.setup_token, undefined);

  // 2) لا سرّ ولا توكن إعداد مخزّن للرقم بعد المحاولة
  const identity = await db.get('loyalty_identities', identityDocId(VICTIM));
  assert.ok(!identity, 'ممنوع يتخزن أي سرّ أو توكن إعداد لرقم غير مثبت');

  // 3) محاولة استرداد بمجرد معرفة الرقم → مرفوضة
  const redeem = await api(base, `/api/public/shops/${SLUG}/orders`, {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: VICTIM, redeem_points: 10, items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(redeem.status, 401);
  assert.equal(redeem.json.error.code, 'LOYALTY_AUTH_REQUIRED');

  // 4) رصيد الضحية كما هو، والرقم ما زال قابلًا للتفعيل من صاحبه لاحقًا
  assert.equal(await loyaltyPoints(db, SHOP, VICTIM), 60);
  const ownSetup = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(ownSetup.status, 401, 'حتى صاحب الرقم لا يفعّل قبل إثبات الملكية');
});

test('SEC-09: توكن الإعداد قصير العمر ولمرة واحدة، ولا يكمل التفعيل بدون جلسة موثقة', async () => {
  const { base, db, sent } = await startLoyaltyServer();
  await enableLoyalty(base);
  await earnPoints(base, VICTIM);
  const session = await verifyPhoneOwnership(base, { phone: VICTIM, sent, chatId: VICTIM_CHAT });

  // توكن الإعداد مطلوب: الكود الصح بدون التوكن مرفوض
  const setup = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM, loyalty_token: session } });
  assert.equal(setup.status, 200);
  assert.ok(setup.json.setup_token);
  const ttl = setup.json.setup_expires_at - Date.now();
  assert.ok(ttl > 0 && ttl <= 5 * 60 * 1000, 'توكن الإعداد لازم يكون قصير العمر (٥ دقائق)');

  const noToken = await api(base, verifyUrl, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(setup.json.secret) },
  });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.json.error.code, 'LOYALTY_SETUP_TOKEN_REQUIRED');

  // توكن من إعداد سابق لا يكمل إعدادًا جديدًا (مربوط بالإعداد الحالي)
  const setup2 = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM, loyalty_token: session } });
  assert.equal(setup2.status, 200);
  const stale = await api(base, verifyUrl, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(setup2.json.secret), setup_token: setup.json.setup_token },
  });
  assert.equal(stale.status, 401);
  assert.equal(stale.json.error.code, 'LOYALTY_SETUP_TOKEN_REQUIRED');

  // التوكن المنتهي مرفوض
  const id = identityDocId(VICTIM);
  const doc = await db.get('loyalty_identities', id);
  await db.update('loyalty_identities', id, { totp_setup_expires_at: Date.now() - 1, totp_setup_hash: doc.totp_setup_hash });
  const expired = await api(base, verifyUrl, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(setup2.json.secret), setup_token: setup2.json.setup_token },
  });
  assert.equal(expired.status, 400);
  assert.equal(expired.json.error.code, 'LOYALTY_SETUP_TOKEN_EXPIRED');

  // إعداد جديد سليم يكمل التفعيل مرة واحدة، والتوكن يُستهلك
  const setup3 = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM, loyalty_token: session } });
  const code = totp.generate(setup3.json.secret);
  const ok = await api(base, verifyUrl, { method: 'POST', body: { phone: VICTIM, method: 'totp', code, setup_token: setup3.json.setup_token } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const after = await db.get('loyalty_identities', id);
  assert.equal(after.totp_enabled, true);
  assert.equal(after.totp_setup_hash, null, 'التوكن يُمسح بعد الاستعمال');
  assert.equal(after.totp_pending_secret, null);

  // بعد التفعيل: كود TOTP العادي يكفي (بلا توكن إعداد) لأن الملكية مثبتة بالمفتاح نفسه
  const nextStep = Math.floor(Date.now() / 30000) + 1;
  const nextCode = totp.totpCodeAtStep(totp.base32Decode(setup3.json.secret), nextStep);
  const later = await api(base, verifyUrl, { method: 'POST', body: { phone: VICTIM, method: 'totp', code: nextCode } });
  assert.equal(later.status, 200, JSON.stringify(later.json));
  assert.ok(later.json.loyalty_token);
  // مهاجم بلا جلسة لا يستطيع إعادة الإعداد
  const hijack = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(hijack.status, 401);
});

test('SEC-09: سجل التدقيق يسجل تفعيل Authenticator وكل استرداد نقاط لصاحب المحل', async () => {
  const { base, sent } = await startLoyaltyServer();
  const ownerToken = await enableLoyalty(base);
  await earnPoints(base, VICTIM);

  const session = await verifyPhoneOwnership(base, { phone: VICTIM, sent, chatId: VICTIM_CHAT });
  const setup = await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM, loyalty_token: session } });
  const verified = await api(base, verifyUrl, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(setup.json.secret), setup_token: setup.json.setup_token },
  });
  assert.equal(verified.status, 200);

  const redeem = await api(base, `/api/public/shops/${SLUG}/orders`, {
    method: 'POST',
    body: {
      service: 'takeaway',
      customer_phone: VICTIM,
      redeem_points: 10,
      loyalty_token: verified.json.loyalty_token,
      items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
    },
  });
  assert.equal(redeem.status, 201);
  assert.equal(redeem.json.loyalty_discount, 10);

  const auditLog = await api(base, '/api/shop/audit', { token: ownerToken });
  assert.equal(auditLog.status, 200);
  const enrolled = auditLog.json.find((e) => e.action === 'loyalty.totp_enrolled');
  assert.ok(enrolled, 'تفعيل Authenticator لازم يتسجل في سجل التدقيق');
  assert.match(String(enrolled.detail), /\+201190000001/);
  const spent = auditLog.json.find((e) => e.action === 'loyalty.points_spent');
  assert.ok(spent, 'كل استرداد نقاط لازم يتسجل');
  assert.match(String(spent.detail), /-10 pts/);
  assert.match(String(spent.detail), new RegExp(redeem.json.id));

  // طلب بلا استرداد لا يُسجل استردادًا
  const before = auditLog.json.filter((e) => e.action === 'loyalty.points_spent').length;
  await earnPoints(base, '01190000002', 1);
  const after = await api(base, '/api/shop/audit', { token: ownerToken });
  assert.equal(after.json.filter((e) => e.action === 'loyalty.points_spent').length, before);
});

test('SEC-09: ربط تيليجرام يظل المسار الوحيد لإثبات الملكية — مشاركة رقم مختلف مرفوضة', async () => {
  const { base, db } = await startLoyaltyServer();
  await enableLoyalty(base);
  await earnPoints(base, VICTIM);

  const link = await api(base, `/api/public/shops/${SLUG}/loyalty/telegram/start-link`, { method: 'POST', body: { phone: VICTIM } });
  const start = new URL(link.json.deep_link).searchParams.get('start');
  const chat = { id: 880009, type: 'private' };
  await telegramHook(base, { message: { chat, from: { id: 880009 }, text: `/start ${start}` } });
  // المهاجم يشارك رقمه هو لا رقم الضحية
  await telegramHook(base, {
    message: { chat, from: { id: 880009 }, contact: { user_id: 880009, phone_number: '+201090000009' } },
  });
  const identity = await db.get('loyalty_identities', identityDocId(VICTIM));
  assert.ok(!identity || identity.telegram_verified !== true, 'مشاركة رقم مختلف ما توثقش رقم الضحية');
  assert.equal((await api(base, setupUrl, { method: 'POST', body: { phone: VICTIM } })).status, 401);
});
