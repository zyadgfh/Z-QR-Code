'use strict';

const express = require('express');
const { h, HttpError } = require('../lib/errors');
const { rateLimit, customerLimit } = require('../lib/ratelimit');
const { sendWithEtag } = require('../lib/etag');
const menuService = require('../services/menu');
const ordersService = require('../services/orders');
const webhooksService = require('../services/webhooks');
const aiService = require('../services/ai');
const aiQuota = require('../services/aiQuota');
const ingredientGuard = require('../lib/ingredientGuard');
const domainsService = require('../services/domains');
const adminService = require('../services/admin');
const shopsService = require('../services/shops');
const chatService = require('../services/chat');
const signals = require('../lib/signals');
const waiterService = require('../services/waiter');
const telegramLink = require('../services/telegramLink');
const loyaltyService = require('../services/loyalty');
const signupRequestsService = require('../services/signupRequests');
const sessionsService = require('../services/sessions');
const branchesService = require('../services/branches');
const menuViews = require('../services/menuViews');
const visitsService = require('../services/visits');
const { publicShop, menuManifest } = require('../lib/publicShop');
const { runInBackground } = require('../lib/background');

// ردود البوت عند فتح المحادثة: تيليجرام يمنع البوت من بدء محادثة، فالربط لازم يبدأ من رابط في اللوحة
const NO_LINK_TEXT = 'لربط محادثتك: افتح لوحة التحكم ← الإعدادات ← إشعارات تيليجرام ← «إنشاء رمز الربط»، وبعدين افتح رابط تيليجرام اللي هيظهرلك واضغط Start من نفس الجهاز.\n\nTo connect: open your dashboard → Settings → Telegram notifications → Create link code, then open the Telegram link it shows and press Start on this device.';
const DEAD_LINK_TEXT = 'رابط الربط منتهي أو مستخدم قبل كده — اعمل رمز ربط جديد من لوحة التحكم وافتحه من جديد.\n\nThis link expired or was already used — create a new link code in your dashboard and open it again.';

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
      // تعديل المالك يظهر للزباين خلال ≤60 ث (الداشبورد فوري)، والخادم يرفض أي صنف نفد عند إنشاء الطلب.
      res.set('cache-control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=30');
      sendWithEtag(req, res, menu);
    })
  );

  // فتحة منيو (عدّاد التحليلات). منفصلة عن مسار المنيو لأن ده بيتخدم من كاش الحافة،
  // فمعظم الفتحات مابتوصلش الخادم أصلًا. صفر قراءات لكل فتحة: services/menuViews.js
  r.post(
    '/shops/:slug/menu-views',
    ...customerLimit({ prefix: 'view', max: 30, netMax: 600, withSlug: true }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const known = await menuViews.record(db, req.params.slug, { scan: req.body?.scan === true });
      if (!known) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.status(204).end();
    })
  );

  // سجل الزيارات: فتحة منيو على ترابيزة عليها جلسة مفتوحة. الرد مابيقولش مين على الترابيزة
  r.post(
    '/shops/:slug/visits',
    ...customerLimit({ prefix: 'visit', max: 20, netMax: 240, withTable: true, withSlug: true }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const body = req.body || {};
      const table = Math.floor(Number(body.table));
      if (!Number.isFinite(table) || table < 1 || table > 1000)
        throw new HttpError(400, 'INVALID_TABLE', 'رقم الترابيزة غير صحيح');
      const id = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v) ? v : null);
      const shop = await publicShop(db, req.params.slug);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const visit = await visitsService.record(db, shop.id, { table, branchId: id(body.branch_id), sessionId: id(body.session_id) });
      res.json({ recorded: Boolean(visit) });
    })
  );

  // بيان تطبيق الويب: تثبيت منيو المحل ده على الشاشة الرئيسية باسمه ولونه
  r.get(
    '/shops/:slug/manifest.webmanifest',
    rateLimit({ windowMs: 60000, max: 300, keyFn: (req) => `manifest:${req.ip || 'x'}:${req.params.slug}` }),
    h(async (req, res) => {
      const shop = await publicShop(db, req.params.slug);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'public, max-age=300, s-maxage=3600');
      res.type('application/manifest+json').send(JSON.stringify(menuManifest(shop)));
    })
  );

  // مناطق التوصيل للزبون (صفحة السلة): أسماء ورسوم بس، كاش قصير زي المنيو
  r.get(
    '/shops/:slug/delivery',
    rateLimit({ windowMs: 60000, max: 300, keyFn: (req) => `deliv:${req.ip || 'x'}:${req.params.slug}` }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=30');
      res.json({
        currency: shop.currency || 'EGP',
        ...require('../services/deliveryZones').publicProjection(shop),
      });
    })
  );

  // إرسال طلب — مع تحديد معدل ضد السبام
  r.post(
    '/shops/:slug/orders',
    // مقهى كامل ورا IP واحد: الحد على الزبون نفسه (جهاز أو ترابيزة) + سقف IP كشبكة أمان
    ...customerLimit({ prefix: 'order', max: 40, netMax: 240, withTable: true, withSlug: true }),
    h(async (req, res) => {
      const result = await ordersService.createPublicOrder(db, req.params.slug, req.body || {}, {
        env,
        notifier,
        idempotencyKey: req.get('idempotency-key') || (req.body && req.body.idempotency_key),
      });
      // إشعار المالك عبر القنوات المتاحة (NOTIF-01/02/04) — fire and forget
      try {
        const shops = await db.query('shops', [{ field: 'slug', value: req.params.slug }]);
        // الطلب المجدول ما بيرنّش على المطبخ دلوقتي: التنبيه بيطلع وقت تفعيله (services/scheduling)
        if (shops[0] && !result.scheduled_for) {
          notifier.orderCreated(shops[0], result).catch(() => {});
          // ويب هوك المستأجر: حدث order.created موقّع، ومحدود المحاولات (fire and forget)
          webhooksService
            .emit(db, env, {
              shop: shops[0],
              event: 'order.created',
              payload: {
                order_id: result.id,
                number: result.number || null,
                status: result.status || null,
                table: result.table_number != null ? result.table_number : null,
                total: result.total != null ? result.total : null,
                currency: shops[0].currency || 'EGP',
                items_count: Array.isArray(result.items) ? result.items.length : null,
              },
              fetchImpl: ctx.fetchImpl || null,
            })
            .catch(() => {});
          // إشعار موبايل التاجر (المالك/الكاشير) عبر FCM: ما بيأخّرش الرد، وwaitUntil بيضمن
          // إن النسخة ما تتجمّدش قبل ما الإرسال يخلص
          runInBackground(ctx.merchantNotifications.orderCreated(shops[0], result), 'merchant push');
        }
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

  // صور الأصناف المحفوظة في Firestore (بديل Storage لما الـbucket مش موجود).
  // الرابط ثابت لكل صورة، فالرد يتخزن على الـCDN سنة كاملة.
  r.get(
    '/images/:key',
    rateLimit({ windowMs: 60000, max: 600, keyFn: (req) => `img:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const img = typeof db.getPublicImage === 'function' ? await db.getPublicImage(req.params.key) : null;
      if (!img) throw new HttpError(404, 'NOT_FOUND', 'الصورة غير موجودة');
      res.set('content-type', img.mime || 'image/jpeg');
      res.set('cache-control', 'public, max-age=31536000, immutable');
      res.set('x-content-type-options', 'nosniff');
      res.send(img.buffer);
    })
  );

  // متابعة حالة الطلب برقم غير قابل للتخمين
  r.get(
    '/orders/:id',
    ...customerLimit({ prefix: 'status', max: 120, netMax: 1200 }),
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

  // ---------- كود الجلسة للزبون (طلب المالك 2026-12-07) ----------
  // كل زبون بيفتح المنيو بياخد جلسة وكود خاصين بيه، وكل جلسة فاتورتها لوحدها.
  // الكود بيفتح نفس الجلسة على أي جهاز للزبون نفسه، ومابيدمجش جلسة زبون مع زبون تاني.
  const shopBySlug = async (slug) => {
    const rows = await db.query('shops', [{ field: 'slug', value: String(slug || '') }]);
    if (!rows[0]) throw new HttpError(404, 'SHOP_NOT_FOUND', 'المحل غير موجود');
    return rows[0];
  };

  const sessionOrders = async (session) => {
    const ids = sessionsService.ownOrders(session);
    const out = [];
    for (const id of ids) {
      try {
        const st = await ordersService.publicStatus(db, id);
        if (st) out.push(st);
      } catch { /* طلب محذوف أو غير متاح لا يسقط الجلسة */ }
    }
    return out;
  };

  // جلسة جديدة لجهاز جديد — الكود يظهر للزبون مرة واحدة
  r.post(
    '/shops/:slug/sessions',
    ...customerLimit({ prefix: 'sess', max: 20, netMax: 120, withTable: true, withSlug: true }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const shop = await shopBySlug(req.params.slug);
      // نفس تحقق الترابيزة المستخدم في المنيو والشات: جلسة لترابيزة غير موجودة
      // كانت تُنشأ وتفضل يتيمة (بلا منيو ولا شات يقبلها).
      const maxTables = shop.table_count || 1;
      const rawTable = req.body?.table;
      const table = rawTable === null || rawTable === undefined || rawTable === ''
        ? null
        : Math.floor(Number(rawTable));
      if (table !== null && (!Number.isFinite(table) || table < 1 || table > maxTables))
        throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة لازم يكون من 1 لـ ${maxTables}`);
      const branchId = typeof req.body?.branch_id === 'string' && req.body.branch_id ? req.body.branch_id : null;
      if (branchId) {
        const branch = await branchesService.byId(db, shop.id, branchId);
        if (branch.active === false) throw new HttpError(400, 'BRANCH_INACTIVE', 'هذا الفرع غير متاح حاليًا');
      }
      const { session, created } = await sessionsService.openTable(db, shop.id, {
        name: req.body?.name, phone: req.body?.phone, table, branchId,
      });
      if (!created) return res.status(200).json({ requires_code: true, table_number: session.table_number || null });
      res.status(201).json(sessionsService.publicShape(session));
    })
  );

  // الرجوع بالكود من أي جهاز — نفس الجلسة ونفس الفاتورة
  r.post(
    '/shops/:slug/sessions/open',
    ...customerLimit({ prefix: 'sessopen', max: 15, netMax: 90, withSlug: true }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const shop = await shopBySlug(req.params.slug);
      const fingerprint = `${req.ip || 'x'}|${req.get('x-client-session') || ''}`;
      const session = await sessionsService.openByCode(db, shop.id, req.body?.code, fingerprint);
      res.json({ ...sessionsService.publicShape(session), orders: await sessionOrders(session) });
    })
  );

  // استرجاع الجلسة بتوكن الجهاز (بدون كود)
  r.get(
    '/sessions/:id',
    ...customerLimit({ prefix: 'sessget', max: 120, netMax: 600 }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const shop = await shopBySlug(req.query.slug);
      const session = await sessionsService.getSession(db, shop.id, req.params.id);
      if (!session) throw new HttpError(404, 'SESSION_NOT_FOUND', 'الجلسة غير موجودة');
      if (session.status !== 'open') return res.json({ ...sessionsService.publicShape(session), orders: [], closed: true });
      await sessionsService.touch(db, session.id);
      res.json({ ...sessionsService.publicShape(session), orders: await sessionOrders(session) });
    })
  );

  // ربط طلب جديد بجلسة الزبون — طلب واحد لا ينتقل بين جلستين أبدًا
  r.post(
    '/sessions/:id/orders',
    ...customerLimit({ prefix: 'sessord', max: 40, netMax: 240 }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const shop = await shopBySlug(req.query.slug);
      const orderId = typeof req.body?.order_id === 'string' ? req.body.order_id.trim() : '';
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(orderId)) throw new HttpError(400, 'INVALID_ORDER', 'رقم الطلب مطلوب');
      const updated = await sessionsService.attachOrder(db, shop.id, req.params.id, orderId);
      res.json({ ...sessionsService.publicShape(updated), orders: await sessionOrders(updated) });
    })
  );

  // إغلاق الجلسة: بعد المحاسبة ومغادرة الزبون — الكود يموت نهائيًا
  r.post(
    '/sessions/:id/close',
    ...customerLimit({ prefix: 'sessclose', max: 20, netMax: 120 }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const shop = await shopBySlug(req.query.slug);
      const closed = await sessionsService.closeSession(db, shop.id, req.params.id, { reason: 'guest', guest: true });
      res.json(sessionsService.publicShape(closed));
    })
  );

  // ---------- محادثة الترابيزة (نداء الويتر نصيًا) — للزبون ----------
  // جلسة لكل ترابيزة تعيش الزيارة كاملة (طلبات متعددة) وتُحذف بعد المحاسبة من اللوحة.
  r.get(
    '/shops/:slug/chat',
    // customers poll this every few seconds and a whole cafe can share one
    // Wi-Fi IP, so the limit is per IP and cafe, and generous
    ...customerLimit({ prefix: 'chatread', max: 600, netMax: 1800, withSlug: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (require('../lib/subscriptionState').isBlocked(shopsService.statusOf(shop))) throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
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
      if (require('../lib/subscriptionState').isBlocked(shopsService.statusOf(shop))) throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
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
      if (require('../lib/subscriptionState').isBlocked(shopsService.statusOf(shop))) throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
      const out = await waiterService.createOrGet(db, shop, Math.floor(Number((req.body || {}).table)) || 0, req.get('x-client-session'));
      if (!out.existed && notifier && typeof notifier.waiterCalled === 'function') {
        notifier.waiterCalled(shop, out.call).catch(() => {});
      }
      res.status(201).json(out);
    })
  );

  r.get(
    '/shops/:slug/waiter-call',
    ...customerLimit({ prefix: 'waiterread', max: 600, netMax: 1800, withSlug: true }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (require('../lib/subscriptionState').isBlocked(shopsService.statusOf(shop))) throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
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
    ...customerLimit({ prefix: 'ask', max: 10, netMax: 60, withSlug: true }),
    h(async (req, res) => {
      const menu = await menuService.publicMenu(db, req.params.slug);
      const catName = new Map((menu.categories || []).map((c) => [c.id, c.name]));
      const lines = (menu.items || [])
        .filter((i) => i.available !== false)
        .slice(0, 150)
        .map((i) => {
          let line = `- ${i.name}${i.name_en ? ` (${i.name_en})` : ''} | ${catName.get(i.category_id) || ''} | price ${i.price}`;
          // الوصف وقائمة الحساسية مابيروحوش للنموذج: مصدر المكونات اللي ممنوع يتكلم فيها
          if (i.sold_out) line += ' | SOLD OUT today';
          return line;
        })
        .join('\n');
      const menuNames = [...(menu.categories || []), ...(menu.items || [])].flatMap((x) => [x.name, x.name_en]).filter(Boolean);
      const question = String((req.body && req.body.question) || '').trim();
      if (aiService.isConfigured(env) && !question) throw new HttpError(400, 'QUESTION_REQUIRED', 'اكتب سؤالك أولًا');
      // الزبون بيتعرّف بجلسة المتصفح، ولو مفيش فبالـ IP
      const customer = String(req.get('x-client-session') || '').slice(0, 200) || 'ip:' + (req.ip || 'x');
      const out = await aiQuota.withQuota(db, aiQuota.scopesFor.ask(env, menu.shop.slug, customer), () =>
        aiService.askMenu({
          question,
          menuContext: lines,
          menuNames,
          ...aiService.providersFromEnv(env),
        }),
        // سؤال المكونات رده ثابت من غير نداء، فمايستهلكش الحصة ومايتقفلش لما تخلص
        { skip: !aiService.isConfigured(env) || ingredientGuard.asksAboutIngredients(question.slice(0, 300), menuNames) }
      );
      res.json(out);
    })
  );

  // هوية المنصة العامة (D7) — حقول آمنة فقط للصفحات القانونية والتذييل
  r.get(
    '/platform',
    h(async (req, res) => {
      const s = require('../lib/moneyView').settings(await adminService.getSettings(db));
      // الأسعار بتُقرأ وقت التشغيل: تعديل السوبر أدمن بيظهر على صفحة الهبوط فورًا بدون نشر.
      // أرقام التحويل مش بتتعرّض هنا — دي للمالك المسجّل بس.
      const paymentMethods = require('../services/paymentMethods');
      res.json({
        name: s.platform_name,
        description: s.platform_description,
        support_email: s.support_email || null,
        support_whatsapp: s.support_whatsapp || null,
        default_language: s.default_language,
        shop_creation_enabled: s.shop_creation_enabled !== false,
        plans: Array.isArray(s.plans) ? s.plans : [],
        methods: paymentMethods.platformEnabledMethods(s).map((m) => ({ id: m.id, label_ar: m.label_ar, label_en: m.label_en, kind: m.kind })),
        settings_rev: Number(s.settings_rev) || 0,
      });
    })
  );

  // ---------- طلب تسجيل حساب كافيه جديد من الزوار (يُرسل للسوبر أدمن عبر تيليجرام والتطبيق وشريط الإشعارات) ----------
  r.post(
    '/signup-requests',
    rateLimit({ windowMs: 10 * 60 * 1000, max: 8, keyFn: (req) => 'signupreq:' + (req.ip || 'x') }),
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
      // SEC-10: الرقم من ترويسة أو query (توافق)، أما توكن الولاء فمن الترويسة فقط — لا يعود في أي رابط
      const phone = String(req.get('x-loyalty-phone') || (typeof req.query.phone === 'string' ? req.query.phone : '')).trim();
      if (!phone) throw new HttpError(400, 'PHONE_REQUIRED', 'رقم الهاتف مطلوب');
      const loyaltyToken = req.get('x-loyalty-token') || null;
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
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'loytotp:' + (req.ip || 'x') + ':' + req.params.slug }),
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
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'loytglink:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.startTelegramLink(db, env, (req.body || {}).phone));
    })
  );

  r.post(
    '/shops/:slug/loyalty/telegram/send-code',
    rateLimit({ windowMs: 60000, max: 6, keyFn: (req) => 'loytgotp:' + (req.ip || 'x') + ':' + req.params.slug }),
    h(async (req, res) => {
      const shop = await shopsService.findBySlug(db, req.params.slug);
      if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json(await loyaltyService.sendTelegramOtp(db, env, notifier, (req.body || {}).phone));
    })
  );

  r.post(
    '/shops/:slug/loyalty/verify',
    rateLimit({ windowMs: 60000, max: 15, keyFn: (req) => 'loyverify:' + (req.ip || 'x') + ':' + req.params.slug }),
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
          await notifier.sendTelegram(String(chat.id), ok
            ? 'تم ربط هذه المحادثة بحساب السوبر أدمن بنجاح — ستصلك طلبات تسجيل الكافيهات الجديدة وطلبات الدفع هنا فورًا.'
            : DEAD_LINK_TEXT);
        } else {
          const match = text.match(/^\/start\s+([A-Za-z0-9_-]{32})\s*$/);
          if (chat && chat.type === 'private' && Number.isSafeInteger(chat.id) && match) {
            const shop = await telegramLink.consume(db, match[1], String(chat.id));
            await notifier.sendTelegram(
              String(chat.id),
              shop
                ? (shop.staff_link
                  ? `تم ربط تيليجرام بحسابك في «${shop.name}» — ستصلك هنا إشعارات نقاط الولاء وأكواد الخصم.`
                  : `تم ربط هذه المحادثة بمحل «${shop.name}» بنجاح — ستصلك إشعارات الطلبات الجديدة هنا.`)
                : DEAD_LINK_TEXT
            );
          } else if (chat && chat.type === 'private' && Number.isSafeInteger(chat.id) && /^\/start\b/.test(text)) {
            // فتح البوت بلا رابط ربط: البوت لا يقدر يبدأ محادثة بنفسه، فبنقول له من فين يجيب الرابط
            await notifier.sendTelegram(String(chat.id), NO_LINK_TEXT);
          }
        }
      }
      res.json({ ok: true });
    })
  );

  return r;
};
