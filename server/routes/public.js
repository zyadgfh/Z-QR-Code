'use strict';

const express = require('express');
const { h, HttpError } = require('../lib/errors');
const { rateLimit } = require('../lib/ratelimit');
const { sendWithEtag } = require('../lib/etag');
const menuService = require('../services/menu');
const ordersService = require('../services/orders');
const aiService = require('../services/ai');
const aiQuota = require('../services/aiQuota');
const domainsService = require('../services/domains');
const adminService = require('../services/admin');
const shopsService = require('../services/shops');
const chatService = require('../services/chat');
const signals = require('../lib/signals');
const waiterService = require('../services/waiter');
const telegramLink = require('../services/telegramLink');
const loyaltyService = require('../services/loyalty');
const signupRequestsService = require('../services/signupRequests');

module.exports = function publicRoutes(ctx) {
  const { db, env, notifier } = ctx;
  const r = express.Router();
  // حسم المحل من الدومين المخصص (MKT-02): الزبون يمسح QR على cafe.example.com
  r.get(
    '/resolve',
    rateLimit({ windowMs: 60000, max: 60, keyFn: (req) => 'resolve:' + (req.ip || 'x') }),
    h(async (req, res) => {
      const shop = await domainsService.findByHost(db, req.headers.host);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'لا يوجد محل مرتبط بهذا الدومين');
      res.json({ slug: shop.slug, name: shop.name, menu_language: shop.menu_language || 'ar' });
    })
  );

  // قائمة المنيو العامة حسب المحل
  r.get(
    '/shops/:slug/menu',
    // حد سخي: مقهى مزدحم يضع عشرات الهواتف خلف IP واحد
    rateLimit({ windowMs: 60000, max: 300, keyFn: (req) => `menu:${req.ip || 'x'}:${req.params.slug}` }),
    h(async (req, res) => {
      const menu = await menuService.publicMenu(db, req.params.slug);
      // كاش حافة قصير (PERF-07): كل مسح QR لم يعد يصل للدالة وFirestore؛
      // تعديل المالك يظهر خلال ≤10 ث، والخادم يرفض أي صنف نفد عند إنشاء الطلب.
      res.set('cache-control', 'public, max-age=0, s-maxage=10, stale-while-revalidate=30');
      sendWithEtag(req, res, menu);
    })
  );

  // إرسال طلب — مع تحديد معدل ضد السبام
  r.post(
    '/shops/:slug/orders',
    rateLimit({
      windowMs: 60000,
      // a busy cafe puts many phones behind one Wi-Fi IP: limit per IP and cafe
      max: 40,
      keyFn: (req) => `order:${req.ip || 'x'}:${req.params.slug}`,
    }),
    h(async (req, res) => {
      const result = await ordersService.createPublicOrder(db, req.params.slug, req.body || {}, { env, notifier });
      // إشعار المالك عبر القنوات المتاحة (NOTIF-01/02/04) — fire and forget
      try {
        const shops = await db.query('shops', [{ field: 'slug', value: req.params.slug }]);
        if (shops[0]) notifier.orderCreated(shops[0], result).catch(() => {});
      } catch { /* الإشعار لا يُسقط الطلب */ }
      res.status(201).json(result);
    })
  );

  // تسعير مسبق للسلة (BUG-04/PROP-02): نفس معادلة الخادم (خصم/ولاء/توصيل/ضريبة/إكرامية) بلا إنشاء طلب
  r.post(
    '/shops/:slug/orders/quote',
    rateLimit({ windowMs: 60000, max: 120, keyFn: (req) => `quote:${req.ip || 'x'}:${req.params.slug}` }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      res.json(await ordersService.createPublicOrder(db, req.params.slug, req.body || {}, { env, dryRun: true }));
    })
  );

  // إعدادات الإشارة اللحظية للمتصفح: قيم Firebase العامة بس (مش أسرار). من غيرها الواجهة بتفضل على الاستطلاع
  r.get(
    '/realtime-config',
    h(async (req, res) => {
      const cfg = typeof db.realtimeConfig === 'function' ? db.realtimeConfig() : null;
      res.set('cache-control', 'public, max-age=300');
      if (!cfg || env.REALTIME_SIGNALS === '0') return res.json({ enabled: false });
      res.json({ enabled: true, ...cfg, api_key: env.FIREBASE_WEB_API_KEY || null });
    })
  );

  // متابعة حالة الطلب برقم غير قابل للتخمين
  r.get(
    '/orders/:id',
    rateLimit({ windowMs: 60000, max: 600, keyFn: (req) => 'status:' + (req.ip || 'x') }),
    h(async (req, res) => {
      const status = await ordersService.publicStatus(db, req.params.id);
      sendWithEtag(req, res, { ...status, signal: signals.signalId(signals.orderKey(req.params.id)) });
    })
  );

  // تسجيل هاتف الزبون على طلب ترابيزة (F-17) — مقيّد بالمعدل
  r.put(
    '/orders/:id/phone',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'ophone:' + (req.ip || 'x') }),
    h(async (req, res) => {
      res.json(await ordersService.setPhone(db, req.params.id, req.body?.phone, req.get('x-client-session'), env, notifier));
    })
  );

  // تقييم الطلب (D6) — نجوم 1..5 وتعليق، مرة واحدة لكل طلب
  r.post(
    '/orders/:id/rating',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'rate:' + (req.ip || 'x') }),
    h(async (req, res) => {
      res.json(await ordersService.rateOrder(db, req.params.id, req.body || {}, req.get('x-client-session')));
    })
  );

  // ---------- محادثة الترابيزة (نداء الويتر نصيًا) — للزبون ----------
  // جلسة لكل ترابيزة تعيش الزيارة كاملة (طلبات متعددة) وتُحذف بعد المحاسبة من اللوحة.
  r.get(
    '/shops/:slug/chat',
    // customers poll this every few seconds and a whole cafe can share one
    // Wi-Fi IP, so the limit is per IP and cafe, and generous
    rateLimit({ windowMs: 60000, max: 600, keyFn: (req) => 'chatread:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (shopsService.statusOf(shop) === 'locked') throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
      const table = Math.floor(Number(req.query.table)) || 0;
      if (table < 1 || table > (shop.table_count || 1))
        throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة لازم يكون من 1 لـ ${shop.table_count || 1}`);
      // read only: no session is created just by opening the menu
      const session = await chatService.findClientSession(db, shop, table, req.get('x-client-session'));
      const msgs = session ? await chatService.messagesSince(db, session.id, req.query.since) : [];
      res.json({ session: session ? chatService.viewSession(session) : null, messages: msgs, signal: signals.signalId(signals.tableKey(shop.id, table)) });
    })
  );

  r.post(
    '/shops/:slug/chat/messages',
    rateLimit({ windowMs: 60000, max: 60, keyFn: (req) => 'chat:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (shopsService.statusOf(shop) === 'locked') throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
      const b = req.body || {};
      const msg = await chatService.sendCustomerMessage(db, shop, {
        tableNumber: Math.floor(Number(b.table)) || 0,
        body: b.body,
        orderId: typeof b.order_id === 'string' && b.order_id.length >= 8 ? b.order_id : null,
        clientToken: req.get('x-client-session'),
      });
      res.status(201).json(msg);
    })
  );

  // ---------- نداء الويتر بضغطة واحدة — للزبون ----------
  // إنشاء النداء (أو إعادة النشط إن وُجد) + حالة النداء للترابيزة + الإلغاء قبل قدوم الويتر
  r.post(
    '/shops/:slug/waiter-call',
    rateLimit({ windowMs: 60000, max: 30, keyFn: (req) => 'waiter:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (shopsService.statusOf(shop) === 'locked') throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
      const out = await waiterService.createOrGet(db, shop, Math.floor(Number((req.body || {}).table)) || 0, req.get('x-client-session'));
      if (!out.existed && notifier && typeof notifier.waiterCalled === 'function') {
        notifier.waiterCalled(shop, out.call).catch(() => {});
      }
      res.status(201).json(out);
    })
  );

  r.get(
    '/shops/:slug/waiter-call',
    rateLimit({ windowMs: 60000, max: 600, keyFn: (req) => 'waiterread:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (shopsService.statusOf(shop) === 'locked') throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
      const table = Math.floor(Number(req.query.table)) || 0;
      const call = await waiterService.statusFor(db, shop, table);
      res.json({ call, signal: signals.signalId(signals.tableKey(shop.id, table)) });
    })
  );

  r.post(
    '/shops/:slug/waiter-call/:id/cancel',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'waitercancel:' + (req.ip || 'x') }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.json(await waiterService.cancelByCustomer(db, shop, req.params.id, req.get('x-client-session')));
    })
  );

  // «اسأل المنيو» (D6) — Gemini خادمي على بيانات المنيو المتاحة فقط، محدود المعدل
  r.post(
    '/shops/:slug/ask',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'ask:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const menu = await menuService.publicMenu(db, req.params.slug);
      const catName = new Map((menu.categories || []).map((c) => [c.id, c.name]));
      const lines = (menu.items || [])
        .filter((i) => i.available !== false)
        .slice(0, 150)
        .map((i) => {
          let line = `- ${i.name}${i.name_en ? ` (${i.name_en})` : ''} | ${catName.get(i.category_id) || ''} | price ${i.price}`;
          if (i.description) line += ` | desc: ${String(i.description).slice(0, 100)}`;
          if (Array.isArray(i.allergens) && i.allergens.length) line += ` | allergens: ${i.allergens.join(', ')}`;
          if (i.sold_out) line += ' | SOLD OUT today';
          return line;
        })
        .join('\n');
      const question = String((req.body && req.body.question) || '').trim();
      if (aiService.isConfigured(env) && !question) throw new HttpError(400, 'QUESTION_REQUIRED', 'اكتب سؤالك أولًا');
      // الزبون بيتعرّف بجلسة المتصفح، ولو مفيش فبالـ IP
      const customer = String(req.get('x-client-session') || '').slice(0, 200) || 'ip:' + (req.ip || 'x');
      const out = await aiQuota.withQuota(db, aiQuota.scopesFor.ask(env, menu.shop.slug, customer), () =>
        aiService.askMenu({
          question,
          menuContext: lines,
          ...aiService.providersFromEnv(env),
        }),
        { skip: !aiService.isConfigured(env) }
      );
      res.json(out);
    })
  );

  // هوية المنصة العامة (D7) — حقول آمنة فقط للصفحات القانونية والتذييل
  r.get(
    '/platform',
    h(async (req, res) => {
      const s = await adminService.getSettings(db);
      res.json({
        name: s.platform_name,
        description: s.platform_description,
        support_email: s.support_email || null,
        default_language: s.default_language,
        shop_creation_enabled: s.shop_creation_enabled !== false,
      });
    })
  );

  // ---------- طلب تسجيل حساب كافيه جديد من الزوار (يُرسل للسوبر أدمن عبر تيليجرام والتطبيق وشريط الإشعارات) ----------
  r.post(
    '/signup-requests',
    rateLimit({ windowMs: 10 * 60 * 1000, max: 8, keyFn: (req) => 'signupreq:' + (req.ip || 'x'), shared: true }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const out = await signupRequestsService.submitRequest(db, req.body || {}, {
        env,
        platformNotifications: ctx.platformNotifications,
      });
      res.status(201).json(out);
    })
  );

  // ---------- رصيد الولاء والتحقق من ملكية الرقم للزبون (F-17): Telegram Bot أو Google Authenticator ----------
  r.get(
    '/shops/:slug/loyalty',
    rateLimit({ windowMs: 60000, max: 25, keyFn: (req) => 'loyalty:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      if (!phone) throw new HttpError(400, 'PHONE_REQUIRED', 'رقم الهاتف مطلوب');
      const loyaltyToken = req.get('x-loyalty-token') || (typeof req.query.loyalty_token === 'string' ? req.query.loyalty_token : null);
      res.json(await loyaltyService.publicBalance(db, shop, phone, { env, loyaltyToken }));
    })
  );

  // شاشة الترحيب عند مسح QR: الرقم أولًا ← تسجيل تلقائي في ولاء المحل
  r.post(
    '/shops/:slug/loyalty/register',
    rateLimit({ windowMs: 60000, max: 8, keyFn: (req) => 'loyreg:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const body = req.body || {};
      const loyaltyToken = req.get('x-loyalty-token') || body.loyalty_token || null;
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.registerCustomer(db, shop, body.phone, { env, loyaltyToken }));
    })
  );

  r.post(
    '/shops/:slug/loyalty/totp/setup',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'loytotp:' + (req.ip || 'x') + ':' + req.params.slug, shared: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const body = req.body || {};
      const loyaltyToken = req.get('x-loyalty-token') || body.loyalty_token || null;
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.setupTotp(db, env, body.phone, loyaltyToken));
    })
  );

  r.post(
    '/shops/:slug/loyalty/telegram/start-link',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'loytglink:' + (req.ip || 'x') + ':' + req.params.slug, shared: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.startTelegramLink(db, env, (req.body || {}).phone));
    })
  );

  r.post(
    '/shops/:slug/loyalty/telegram/send-code',
    rateLimit({ windowMs: 60000, max: 6, keyFn: (req) => 'loytgotp:' + (req.ip || 'x') + ':' + req.params.slug, shared: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.sendTelegramOtp(db, env, notifier, (req.body || {}).phone));
    })
  );

  r.post(
    '/shops/:slug/loyalty/verify',
    rateLimit({ windowMs: 60000, max: 15, keyFn: (req) => 'loyverify:' + (req.ip || 'x') + ':' + req.params.slug, shared: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const body = req.body || {};
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.verifyCode(db, env, body.phone, body));
    })
  );

  // ---------- ويب هوك تيليجرام: ربط إشعارات المالك + تأكيد أرقام ولاء العملاء ----------
  r.post(
    '/notify/telegram',
    h(async (req, res) => {
      if (!env.TELEGRAM_WEBHOOK_SECRET) return res.status(503).end();
      const got = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] || ''));
      const want = Buffer.from(String(env.TELEGRAM_WEBHOOK_SECRET));
      if (got.length !== want.length || !require('crypto').timingSafeEqual(got, want)) {
        return res.status(401).end();
      }
      const msg = req.body && req.body.message;
      const handledLoyalty = await loyaltyService.handleTelegramWebhook(db, env, notifier, msg);
      if (!handledLoyalty) {
        const chat = msg && msg.chat;
        const text = String((msg && msg.text) || '');
        const adminMatch = text.match(/^\/start\s+(adm_[A-Za-z0-9_-]{20,48})\s*$/);
        const userMatch = text.match(/^\/start\s+(usr_[A-Za-z0-9_-]{32})\s*$/);
        if (chat && chat.type === 'private' && Number.isSafeInteger(chat.id) && userMatch) {
          // ربط حساب لوحة بتيليجرام لاستعادة كلمة المرور
          const linked = await require('../services/passwordRecovery').consumeTelegramLink(db, userMatch[1], String(chat.id));
          await notifier.sendTelegram(String(chat.id), linked
            ? 'تم ربط تيليجرام بحسابك في QR Menu. لو نسيت كلمة المرور، اختر «تيليجرام» في صفحة الاستعادة وهيوصلك الرمز هنا.'
            : 'رابط الربط منتهي أو مستخدم. أنشئ رابطًا جديدًا من الإعدادات في لوحة التحكم.');
        } else if (chat && chat.type === 'private' && Number.isSafeInteger(chat.id) && adminMatch) {
          const ok = await adminService.consumeAdminTelegramLink(db, adminMatch[1], String(chat.id));
          if (ok) {
            await notifier.sendTelegram(String(chat.id), 'تم ربط هذه المحادثة بحساب السوبر أدمن بنجاح — ستصلك طلبات تسجيل الكافيهات الجديدة وطلبات الدفع هنا فورًا.');
          }
        } else {
          const match = text.match(/^\/start\s+([A-Za-z0-9_-]{32})\s*$/);
          if (chat && chat.type === 'private' && Number.isSafeInteger(chat.id) && match) {
            const shop = await telegramLink.consume(db, match[1], String(chat.id));
            if (shop) {
              await notifier.sendTelegram(
                String(chat.id),
                shop.staff_link
                  ? `تم ربط تيليجرام بحسابك في «${shop.name}» — ستصلك هنا إشعارات نقاط الولاء وأكواد الخصم.`
                  : `تم ربط هذه المحادثة بمحل «${shop.name}» بنجاح — ستصلك إشعارات الطلبات الجديدة هنا.`
              );
            }
          }
        }
      }
      res.json({ ok: true });
    })
  );

  return r;
};
