import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, api, login, NILE_OWNER, startLoyaltyServer, verifyPhoneOwnership, loyaltyPoints } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp');
const { createApp } = require('../server/app');
const { MemoryDB } = require('../server/db/memory');

test('1) MFA_PEPPER: تدوير JWT_SECRET لا يبطل أكواد الاسترداد الثنائية المحمية بـ MFA_PEPPER', async () => {
  const sharedPepper = 'fixed-mfa-pepper-matching-original-jwt-secret-32chars';
  const srv1 = await startServer({
    env: {
      JWT_SECRET: sharedPepper,
      MFA_PEPPER: sharedPepper,
      MFA_ENFORCED: '1',
    },
  });

  const login1 = await api(srv1.base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  assert.equal(login1.status, 200);
  const setup = await api(srv1.base, '/api/auth/2fa/setup', { token: login1.json.token, method: 'POST' });
  assert.equal(setup.status, 200);
  const confirm = await api(srv1.base, '/api/auth/2fa/verify', {
    token: login1.json.token,
    method: 'POST',
    body: { code: totp.generate(setup.json.secret) },
  });
  assert.equal(confirm.status, 200);
  const recoveryCode = confirm.json.recovery_codes[0];

  // محاكاة تدوير JWT_SECRET على نفس قاعدة البيانات مع بقاء MFA_PEPPER ثابتًا
  const { app: app2 } = createApp({
    db: srv1.db,
    seed: false,
    env: {
      DB_ADAPTER: 'memory',
      JWT_SECRET: 'rotated-brand-new-jwt-secret-for-sessions-only-99999',
      MFA_PEPPER: sharedPepper,
      MFA_ENFORCED: '1',
    },
  });
  const srv2Http = await new Promise((resolve) => {
    const s = app2.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base2 = `http://127.0.0.1:${srv2Http.address().port}`;
  try {
    // التوكن القديم مرفوض بعد تدوير JWT_SECRET
    const oldTokCheck = await api(base2, '/api/auth/me', { token: confirm.json.token });
    assert.equal(oldTokCheck.status, 401);

    // الدخول مجددًا واستخدام كود الاسترداد القديم يعمل بنجاح تام بفضل MFA_PEPPER
    const step1 = await api(base2, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
    assert.equal(step1.status, 200);
    assert.equal(step1.json.mfa_required, true);

    const step2 = await api(base2, '/api/auth/2fa/challenge', {
      token: step1.json.mfa_token,
      method: 'POST',
      body: { code: recoveryCode },
    });
    assert.equal(step2.status, 200);
    assert.equal(step2.json.used_recovery, true);
    assert.ok(step2.json.token);
  } finally {
    await new Promise((r) => srv2Http.close(r));
  }
});

test('2) ولاء العملاء (Telegram Bot + Google Authenticator): منع سرقة النقاط وتوثيق الملكية بالطريقتين', async () => {
  const sentTelegram = [];
  const db = new MemoryDB();
  const { app } = createApp({
    db,
    seed: true,
    env: {
      DB_ADAPTER: 'memory',
      JWT_SECRET: 'test-secret-loyalty',
      MFA_ENFORCED: '0',
      TELEGRAM_BOT_TOKEN: 'bot-test-token',
      TELEGRAM_BOT_USERNAME: 'ZQrLoyaltyBot',
      TELEGRAM_WEBHOOK_SECRET: 'tg-hook-secret-123',
    },
    fetchImpl: async (url, init) => {
      if (String(url).includes('api.telegram.org')) {
        sentTelegram.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      return { ok: false, status: 500 };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  if (db.ready) await db.ready;
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const ownerTok = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    await api(base, '/api/shop/settings', {
      token: ownerTok,
      method: 'PUT',
      body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 50 } },
    });

    // الزبون أ يجمع 60 نقطة على هاتفه 01099998888
    await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: { service: 'takeaway', customer_phone: '01099998888', items: [{ item_id: 'nit_tea', qty: 4, option_ids: [] }] },
    });

    // محاولة شخص آخر استرداد نقاط 01099998888 بمجرد معرفة الرقم -> 401
    const hijack = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: {
        service: 'takeaway',
        customer_phone: '01099998888',
        redeem_points: 10,
        items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
      },
    });
    assert.equal(hijack.status, 401);
    assert.equal(hijack.json.error.code, 'LOYALTY_AUTH_REQUIRED');

    // أ) التوثيق عبر Telegram Bot: ربط الرقم ومشاركة جهة الاتصال واستلام الكود
    const linkStart = await api(base, '/api/public/shops/nile-cafe/loyalty/telegram/start-link', {
      method: 'POST',
      body: { phone: '01099998888' },
    });
    assert.equal(linkStart.status, 200);
    assert.ok(linkStart.json.deep_link.includes('t.me/ZQrLoyaltyBot?start=loy_'));
    const startParam = new URL(linkStart.json.deep_link).searchParams.get('start');

    const wh1 = await api(base, '/api/public/notify/telegram', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-hook-secret-123' },
      body: {
        message: { chat: { id: 777001, type: 'private' }, from: { id: 777001 }, text: `/start ${startParam}` },
      },
    });
    assert.equal(wh1.status, 200);
    assert.equal(sentTelegram.at(-1).reply_markup.keyboard[0][0].request_contact, true);

    // محاولة مشاركة رقم هاتف مختلف عن الرقم المطلوب -> رفض أمني وعدم إرسال OTP
    await api(base, '/api/public/notify/telegram', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-hook-secret-123' },
      body: {
        message: {
          chat: { id: 777001, type: 'private' },
          from: { id: 777001 },
          contact: { user_id: 777001, phone_number: '+201011112222' },
        },
      },
    });
    assert.ok(!/\b\d{6}\b/.test(sentTelegram.at(-1).text));

    // إعادة بدء الربط ومشاركة الرقم الصحيح المطابق (+201099998888)
    const linkStart2 = await api(base, '/api/public/shops/nile-cafe/loyalty/telegram/start-link', {
      method: 'POST',
      body: { phone: '01099998888' },
    });
    const startParam2 = new URL(linkStart2.json.deep_link).searchParams.get('start');
    await api(base, '/api/public/notify/telegram', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-hook-secret-123' },
      body: {
        message: { chat: { id: 777001, type: 'private' }, from: { id: 777001 }, text: `/start ${startParam2}` },
      },
    });
    await api(base, '/api/public/notify/telegram', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-hook-secret-123' },
      body: {
        message: {
          chat: { id: 777001, type: 'private' },
          from: { id: 777001 },
          contact: { user_id: 777001, phone_number: '+201099998888' },
        },
      },
    });
    const otpMatch = sentTelegram.at(-1).text.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, 'وصل كود التحقق المكون من 6 أرقام عبر تيليجرام');

    const tgVerified = await api(base, '/api/public/shops/nile-cafe/loyalty/verify', {
      method: 'POST',
      body: { phone: '01099998888', method: 'telegram', code: otpMatch[1] },
    });
    assert.equal(tgVerified.status, 200);
    const tgToken = tgVerified.json.loyalty_token;

    // توكن الرقم أ لا يصلح لاسترداد نقاط رقم آخر ب
    await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: { service: 'takeaway', customer_phone: '01055554444', items: [{ item_id: 'nit_tea', qty: 4, option_ids: [] }] },
    });
    const crossPhone = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: {
        service: 'takeaway',
        customer_phone: '01055554444',
        redeem_points: 5,
        loyalty_token: tgToken,
        items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
      },
    });
    assert.equal(crossPhone.status, 401);

    // استرداد ناجح بتوكن تيليجرام للرقم الصحيح
    const redeemViaTg = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: {
        service: 'takeaway',
        customer_phone: '01099998888',
        redeem_points: 10,
        loyalty_token: tgToken,
        items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
      },
    });
    assert.equal(redeemViaTg.status, 201);
    assert.equal(redeemViaTg.json.loyalty_discount, 10);

    // ب) نفس العميل يفعّل أيضًا Google Authenticator ويمنع إعادة الإعداد بدون جلسة موثقة
    const totpSetup = await api(base, '/api/public/shops/nile-cafe/loyalty/totp/setup', {
      method: 'POST',
      body: { phone: '01099998888', loyalty_token: tgToken },
    });
    assert.equal(totpSetup.status, 200);
    assert.ok(totpSetup.json.setup_token, 'توكن إعداد قصير العمر لازم يرجع مع السر');
    // SEC-09: الكود الصح بدون توكن الإعداد مرفوض
    const noSetupToken = await api(base, '/api/public/shops/nile-cafe/loyalty/verify', {
      method: 'POST',
      body: { phone: '01099998888', method: 'totp', code: totp.generate(totpSetup.json.secret) },
    });
    assert.equal(noSetupToken.status, 401);
    assert.equal(noSetupToken.json.error.code, 'LOYALTY_SETUP_TOKEN_REQUIRED');
    const totpVer = await api(base, '/api/public/shops/nile-cafe/loyalty/verify', {
      method: 'POST',
      body: { phone: '01099998888', method: 'totp', code: totp.generate(totpSetup.json.secret), setup_token: totpSetup.json.setup_token },
    });
    assert.equal(totpVer.status, 200);

    // مهاجم يحاول إعادة توليد TOTP لسرقة الحساب بعد تفعيله بدون جلسة موثقة -> 401 LOYALTY_AUTH_REQUIRED
    const hijackTotp = await api(base, '/api/public/shops/nile-cafe/loyalty/totp/setup', {
      method: 'POST',
      body: { phone: '01099998888' },
    });
    assert.equal(hijackTotp.status, 401);
    assert.equal(hijackTotp.json.error.code, 'LOYALTY_AUTH_REQUIRED');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('3) الذرية الكاملة للطلبات المتزامنة: لا تجاوز لحد كود الخصم ولا سحب مزدوج لنقاط الولاء', async () => {
  const srv = await startLoyaltyServer();
  const ownerTok = await login(srv.base, NILE_OWNER.email, NILE_OWNER.password);
  await api(srv.base, '/api/shop/settings', {
    token: ownerTok,
    method: 'PUT',
    body: { loyalty: { enabled: true, points_per_unit: 1, redeem_value: 1, max_percent: 100 } },
  });

  // كود خصم بحد أقصى استخدامين فقط (max_uses = 2)
  const createdCode = await api(srv.base, '/api/shop/discounts', {
    token: ownerTok,
    method: 'POST',
    body: { code: 'ATOMIC2', type: 'fixed', value: 5, max_uses: 2 },
  });
  assert.equal(createdCode.status, 201);

  // 7 طلبات في نفس اللحظة تمامًا تستخدم نفس الكود -> ينجح 2 فقط ويرفض 5 بـ CODE_EXHAUSTED
  const discountRace = await Promise.all(
    Array.from({ length: 7 }, (_, idx) =>
      api(srv.base, '/api/public/shops/nile-cafe/orders', {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.10.1.${idx + 1}` },
        body: {
          service: 'takeaway',
          discount_code: 'ATOMIC2',
          items: [{ item_id: 'nit_tea', qty: 2, option_ids: [] }],
        },
      })
    )
  );
  const okDiscounts = discountRace.filter((r) => r.status === 201);
  const exhausted = discountRace.filter((r) => r.status === 400 && r.json?.error?.code === 'BAD_DISCOUNT');
  assert.equal(okDiscounts.length, 2);
  assert.equal(exhausted.length, 5);

  const discountsAfter = await api(srv.base, '/api/shop/discounts', { token: ownerTok });
  assert.equal(discountsAfter.json.find((d) => d.code === 'ATOMIC2').used_count, 2);

  // 6 طلبات متزامنة تكسب نقاطًا لنفس الرقم -> لا تضيع أي نقطة بسبب التزاحم
  const earnRace = await Promise.all(
    Array.from({ length: 6 }, (_, idx) =>
      api(srv.base, '/api/public/shops/nile-cafe/orders', {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.10.2.${idx + 1}` },
        body: {
          service: 'takeaway',
          customer_phone: '01077776666',
          items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }], // 15 جنيه = 15 نقطة لكل طلب
        },
      })
    )
  );
  assert.ok(earnRace.every((r) => r.status === 201));
  const balAfterEarn = (await api(srv.base, '/api/public/shops/nile-cafe/loyalty?phone=01077776666')).json;
  assert.equal(balAfterEarn.points, null, 'الرصيد مخفي بدون توثيق (SEC-09)');
  assert.equal(await loyaltyPoints(srv.db, 'shop_nile', '01077776666'), 90); // 6 × 15 = 90 بالضبط

  // توثيق الرقم ثم إطلاق 5 طلبات متزامنة يحاول كل منها استرداد 60 نقطة من أصل 90 -> ينجح طلب واحد فقط!
  // SEC-09: إثبات ملكية الرقم (تيليجرام) ثم جلسة موثقة للاسترداد المتزامن
  const loyaltyToken = await verifyPhoneOwnership(srv.base, { phone: '01077776666', sent: srv.sent });

  const redeemRace = await Promise.all(
    Array.from({ length: 5 }, (_, idx) =>
      api(srv.base, '/api/public/shops/nile-cafe/orders', {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.10.3.${idx + 1}` },
        body: {
          service: 'takeaway',
          customer_phone: '01077776666',
          redeem_points: 60,
          loyalty_token: loyaltyToken,
          items: [{ item_id: 'nit_tea', qty: 4, option_ids: [] }], // 60 جنيه
        },
      })
    )
  );
  const okRedeem = redeemRace.filter((r) => r.status === 201);
  const failedRedeem = redeemRace.filter((r) => r.status === 400 && r.json?.error?.code === 'NO_POINTS');
  assert.equal(okRedeem.length, 1);
  assert.equal(failedRedeem.length, 4);

  const finalBal = (await api(srv.base, '/api/public/shops/nile-cafe/loyalty?phone=01077776666')).json;
  assert.equal(finalBal.points, null);
  assert.equal(await loyaltyPoints(srv.db, 'shop_nile', '01077776666'), 30); // 90 − 60 + 0 = 30 (لا سحب مزدوج ولا رصيد سالب)
});

test('4) تنبيهات الباريستا المخصصة للمدير والكاشير + جرس الاستلام اللحظي وعزل الصلاحيات', async () => {
  const srv = await startServer();
  const ownerTok = await login(srv.base, NILE_OWNER.email, NILE_OWNER.password);
  const staffDefs = [
    ['cashier_ops@nile.app', 'cashier', 'cashierPass1'],
    ['barista_ops@nile.app', 'barista', 'baristaPass1'],
    ['waiter_ops@nile.app', 'waiter', 'waiterPass1'],
  ];
  const tok = { owner: ownerTok };
  for (const [email, role, password] of staffDefs) {
    const r = await api(srv.base, '/api/shop/staff', {
      token: ownerTok,
      method: 'POST',
      body: { email, role, password, display_name: role.toUpperCase() },
    });
    assert.equal(r.status, 201);
    tok[role] = await login(srv.base, email, password);
  }

  // الباريستا يرسل تنبيهًا للمدير فقط حول عطل أو نقص خامات
  const noteOwnerOnly = await api(srv.base, '/api/shop/staff-alerts', {
    token: tok.barista,
    method: 'POST',
    body: { target: 'owner', message: 'ماكينة الإسبريسو الثانية تحتاج صيانة ضغط البخار' },
  });
  assert.equal(noteOwnerOnly.status, 201);

  // الباريستا يرسل تنبيهًا للكاشير فقط حول إيقاف صنف
  const noteCashierOnly = await api(srv.base, '/api/shop/staff-alerts', {
    token: tok.barista,
    method: 'POST',
    body: { target: 'cashier', message: 'نفد حليب اللوز — يرجى إبلاغ الزبائن بالبديل' },
  });
  assert.equal(noteCashierOnly.status, 201);

  // المدير يرى تنبيهه، والكاشير يرى تنبيهه فقط، والويتر لا يرى تنبيهات الإدارة/الكاشير الخاصة
  const ownerList = (await api(srv.base, '/api/shop/staff-alerts', { token: tok.owner })).json;
  const cashierList = (await api(srv.base, '/api/shop/staff-alerts', { token: tok.cashier })).json;
  const waiterList = (await api(srv.base, '/api/shop/staff-alerts', { token: tok.waiter })).json;

  assert.ok(ownerList.some((a) => a.id === noteOwnerOnly.json.id));
  assert.ok(!cashierList.some((a) => a.id === noteOwnerOnly.json.id));
  assert.ok(cashierList.some((a) => a.id === noteCashierOnly.json.id));
  assert.equal(waiterList.length, 0);

  // الكاشير يعتمد التنبيه فيختفي
  const ack = await api(srv.base, `/api/shop/staff-alerts/${noteCashierOnly.json.id}/resolve`, {
    token: tok.cashier,
    method: 'POST',
  });
  assert.equal(ack.status, 200);
  const cashierAfter = (await api(srv.base, '/api/shop/staff-alerts', { token: tok.cashier })).json;
  assert.ok(!cashierAfter.some((a) => a.id === noteCashierOnly.json.id));
});

test('5) تدقيق الصوت وإزالة المخزون في الواجهة: تفعيل الصوت افتراضيًا وخلو الكود من حقول المخزون', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const soundTs = fs.readFileSync(path.join(root, 'client/src/lib/sound.ts'), 'utf8');
  assert.ok(soundTs.includes("localStorage.getItem(SOUND_KEY) !== '0'"), 'الصوت مفعل افتراضيًا');
  assert.ok(soundTs.includes('qm-push-sound'), 'دعم تشغيل صوت التنبيه عند وصول Web Push');

  const dashMenu = fs.readFileSync(path.join(root, 'client/src/pages/dash/DashMenu.tsx'), 'utf8');
  assert.ok(!dashMenu.includes('stock_qty'), 'تمت إزالة stock_qty من شاشة المنيو');
  assert.ok(!dashMenu.includes('low_stock_threshold'), 'تمت إزالة low_stock_threshold من شاشة المنيو');

  const kds = fs.readFileSync(path.join(root, 'client/src/pages/dash/KitchenDisplay.tsx'), 'utf8');
  assert.ok(kds.includes('/call-pickup'), 'شاشة الباريستا تستخدم جرس نداء الاستلام');
  assert.ok(kds.includes('BaristaReportButton'), 'شاشة الباريستا تتضمن زر إرسال تنبيه للمدير أو الكاشير');
});
