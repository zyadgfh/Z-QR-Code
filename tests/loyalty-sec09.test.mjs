// SEC-09: الاستيلاء على حساب ولاء برقم غير محمي.
// القاعدة: سرّ Google Authenticator لا يصدر إلا لمن أثبت ملكية الرقم بجلسة موثقة (كود تيليجرام)،
// لأن معرفة الرقم وحدها كانت تكفي لإعداد TOTP ثم استرداد نقاط الضحية.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { startServer, api, login, loyaltySession, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp');

const SHOP = '/api/public/shops/nile-cafe';
const VICTIM = '01099990001';
const VICTIM_E164 = '+201099990001';
const ATTACKER = '01099990002';
const HOOK_HEADERS = { 'x-telegram-bot-api-secret-token': 'tg-hook-secret-123' };
const TG_ENV = {
  TELEGRAM_BOT_TOKEN: 'bot-test-token',
  TELEGRAM_BOT_USERNAME: 'ZQrLoyaltyBot',
  TELEGRAM_WEBHOOK_SECRET: 'tg-hook-secret-123',
};

function identityIdFor(e164) {
  return `lid_${crypto.createHash('sha256').update(String(e164)).digest('hex').slice(0, 24)}`;
}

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

async function enableLoyalty(base) {
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const res = await api(base, '/api/shop/settings', {
    token,
    method: 'PUT',
    body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
}

async function earnPoints(base, phone) {
  const order = await api(base, `${SHOP}/orders`, {
    method: 'POST',
    body: { service: 'takeaway', customer_phone: phone, items: [{ item_id: 'nit_tea', qty: 4, option_ids: [] }] },
  });
  assert.equal(order.status, 201, JSON.stringify(order.json));
}

test('SEC-09: معرفة الرقم وحدها لا تصدر سرّ TOTP ولا تفتح استرداد نقاط الضحية', async () => {
  const { base } = await startServer();
  await enableLoyalty(base);
  await earnPoints(base, VICTIM);
  const before = (await api(base, `${SHOP}/loyalty?phone=${VICTIM}`)).json;
  assert.equal(before.points, 60);

  // المهاجم يعرف الرقم فقط: الإعداد مرفوض ولا يعود أي سرّ في الرد
  const setup = await api(base, `${SHOP}/loyalty/totp/setup`, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(setup.status, 401);
  assert.equal(setup.json.error.code, 'LOYALTY_AUTH_REQUIRED');
  assert.equal(setup.json.secret, undefined);
  assert.equal(setup.json.otpauth_url, undefined);

  // لا سرّ معلّق في القاعدة: التحقق بكود مولَّد من سرّ يملكه المهاجم لا يصدر جلسة
  const forged = totp.generate(totp.generateSecret());
  const verify = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: forged },
  });
  assert.equal(verify.status, 400);
  assert.equal(verify.json.error.code, 'LOYALTY_AUTH_NOT_SETUP');
  assert.equal(verify.json.loyalty_token, undefined);

  // ولا استرداد بلا جلسة موثقة
  const redeem = await api(base, `${SHOP}/orders`, {
    method: 'POST',
    body: {
      service: 'takeaway',
      customer_phone: VICTIM,
      redeem_points: 30,
      items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
    },
  });
  assert.equal(redeem.status, 401);
  assert.equal(redeem.json.error.code, 'LOYALTY_AUTH_REQUIRED');

  const after = (await api(base, `${SHOP}/loyalty?phone=${VICTIM}`)).json;
  assert.equal(after.points, 60);
  assert.equal(after.auth.totp_enabled, false);
});

test('SEC-09: المسار الشرعي — تيليجرام يثبت الملكية، ثم Authenticator، ثم الاسترداد يعمل', async () => {
  const tg = telegramMock();
  const { base } = await startServer({ env: TG_ENV, fetchImpl: tg.fetchImpl });
  await enableLoyalty(base);
  await earnPoints(base, VICTIM);

  // 1) العميل نفسه يطلب رابط ربط الرقم بالبوت ثم يشارك جهة الاتصال المطابقة
  const link = await api(base, `${SHOP}/loyalty/telegram/start-link`, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(link.status, 200, JSON.stringify(link.json));
  const startParam = new URL(link.json.deep_link).searchParams.get('start');
  await api(base, '/api/public/notify/telegram', {
    method: 'POST',
    headers: HOOK_HEADERS,
    body: { message: { chat: { id: 900111, type: 'private' }, from: { id: 900111 }, text: `/start ${startParam}` } },
  });
  await api(base, '/api/public/notify/telegram', {
    method: 'POST',
    headers: HOOK_HEADERS,
    body: {
      message: {
        chat: { id: 900111, type: 'private' },
        from: { id: 900111 },
        contact: { user_id: 900111, phone_number: VICTIM_E164 },
      },
    },
  });
  const otp = tg.sent.at(-1).text.match(/\b(\d{6})\b/);
  assert.ok(otp, 'وصل كود تحقق من 6 أرقام عبر تيليجرام');

  const tgVerify = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'telegram', code: otp[1] },
  });
  assert.equal(tgVerify.status, 200, JSON.stringify(tgVerify.json));
  const proofToken = tgVerify.json.loyalty_token;

  // 2) بالجلسة المثبتة يصدر سرّ Authenticator
  const setup = await api(base, `${SHOP}/loyalty/totp/setup`, {
    method: 'POST',
    body: { phone: VICTIM, loyalty_token: proofToken },
  });
  assert.equal(setup.status, 200, JSON.stringify(setup.json));
  assert.ok(setup.json.secret);

  const totpVerify = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(setup.json.secret) },
  });
  assert.equal(totpVerify.status, 200, JSON.stringify(totpVerify.json));

  // 3) الاسترداد يعمل بهذا التوكن
  const redeem = await api(base, `${SHOP}/orders`, {
    method: 'POST',
    body: {
      service: 'takeaway',
      customer_phone: VICTIM,
      redeem_points: 10,
      loyalty_token: totpVerify.json.loyalty_token,
      items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
    },
  });
  assert.equal(redeem.status, 201, JSON.stringify(redeem.json));
  assert.equal(redeem.json.loyalty_discount, 10);

  // 4) بعد التفعيل يظهر الرقم محميًا، ومهاجم يعرف الرقم فقط يبقى مرفوضًا
  const bal = (await api(base, `${SHOP}/loyalty?phone=${VICTIM}`)).json;
  assert.equal(bal.auth.totp_enabled, true);
  const hijack = await api(base, `${SHOP}/loyalty/totp/setup`, { method: 'POST', body: { phone: VICTIM } });
  assert.equal(hijack.status, 401);
  assert.equal(hijack.json.error.code, 'LOYALTY_AUTH_REQUIRED');
});

test('SEC-09: جلسة رقم آخر لا تفتح إعداد Authenticator لرقم الضحية', async () => {
  const { base, db } = await startServer();
  await enableLoyalty(base);
  const attackerToken = await loyaltySession(db, ATTACKER);
  const setup = await api(base, `${SHOP}/loyalty/totp/setup`, {
    method: 'POST',
    body: { phone: VICTIM, loyalty_token: attackerToken },
  });
  assert.equal(setup.status, 401);
  assert.equal(setup.json.error.code, 'LOYALTY_AUTH_REQUIRED');
  assert.equal(setup.json.secret, undefined);
});

test('SEC-09: سرّ قديم مزروع بلا إثبات ملكية (قبل الإصلاح) لا يصدر جلسة ولا يُعدّ حماية', async () => {
  const { base, db } = await startServer();
  await enableLoyalty(base);
  const id = identityIdFor(VICTIM_E164);
  const now = Date.now();

  // سرّ معلّق زُرع في الرقم بلا إثبات ملكية ولا صلاحية زمنية (يُعامَل كمنتهٍ)
  const planted = totp.generateSecret();
  await db.set('loyalty_identities', id, {
    phone_e164: VICTIM_E164,
    totp_enabled: false,
    telegram_verified: false,
    failed_attempts: 0,
    totp_pending_secret: planted,
    created_at: now,
    updated_at: now,
  });
  const pending = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(planted) },
  });
  assert.equal(pending.status, 400);
  assert.equal(pending.json.error.code, 'LOYALTY_SETUP_EXPIRED');
  assert.equal(pending.json.loyalty_token, undefined);

  // سرّ مفعّل قبل الإصلاح بلا إثبات ملكية: لا يُقبل ولا يظهر كحماية
  const legacySecret = totp.generateSecret();
  await db.set('loyalty_identities', id, {
    phone_e164: VICTIM_E164,
    totp_enabled: true,
    totp_secret: legacySecret,
    telegram_verified: false,
    failed_attempts: 0,
    created_at: now,
    updated_at: now,
  });
  const enabled = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(legacySecret) },
  });
  assert.equal(enabled.status, 400);
  assert.equal(enabled.json.error.code, 'LOYALTY_AUTH_NOT_SETUP');
  assert.equal(enabled.json.loyalty_token, undefined);

  const bal = (await api(base, `${SHOP}/loyalty?phone=${VICTIM}`)).json;
  assert.equal(bal.auth.totp_enabled, false);
});

test('SEC-09: سرّ TOTP المعلّق ينتهي بعد 15 دقيقة', async () => {
  const { base, db } = await startServer();
  await enableLoyalty(base);
  const id = identityIdFor(VICTIM_E164);
  const now = Date.now();
  const planted = totp.generateSecret();
  await db.set('loyalty_identities', id, {
    phone_e164: VICTIM_E164,
    totp_enabled: false,
    telegram_verified: true,
    telegram_chat_id: '900111',
    failed_attempts: 0,
    totp_pending_secret: planted,
    totp_pending_expires_at: now - 1000,
    created_at: now,
    updated_at: now,
  });
  const res = await api(base, `${SHOP}/loyalty/verify`, {
    method: 'POST',
    body: { phone: VICTIM, method: 'totp', code: totp.generate(planted) },
  });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, 'LOYALTY_SETUP_EXPIRED');
  assert.equal(res.json.loyalty_token, undefined);
});
