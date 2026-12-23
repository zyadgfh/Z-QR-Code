'use strict';

const express = require('express');
const { h, HttpError } = require('../lib/errors');
const { rateLimit } = require('../lib/ratelimit');
const { asStr, isEmail } = require('../lib/validate');
const { authenticate } = require('../lib/session');
const authCache = require('../lib/authCache');
const { sendWithEtag } = require('../lib/etag');
const menuService = require('../services/menu');
const menuProposals = require('../services/menuProposals');
const ordersService = require('../services/orders');
const shopsService = require('../services/shops');
const adminService = require('../services/admin');
const aiService = require('../services/ai');
const aiImageProviders = require('../services/aiImageProviders');
const aiQuota = require('../services/aiQuota');
const { parseDataUrl } = require('../services/ai');
const discountsService = require('../services/discounts');
const branchesService = require('../services/branches');
const reservationsService = require('../services/reservations');
const inventoryService = require('../services/inventory');
const suppliersService = require('../services/suppliers');
const purchasingService = require('../services/purchasing');
const branchPlans = require('../lib/branchPlans');
const loyaltyService = require('../services/loyalty');
const analyticsService = require('../services/analytics');
const menuViews = require('../services/menuViews');
const visitsService = require('../services/visits');
const pmMethods = require('../services/paymentMethods');
const financeService = require('../services/finance');
const attendanceService = require('../services/attendance');
const reportsService = require('../services/reports');
const tzLib = require('../lib/tz');
const auditService = require('../services/audit');
const customerNotify = require('../services/customerNotify');
const sessionsService = require('../services/sessions');
const splitBillsService = require('../services/splitBills');
const floorPlanService = require('../services/floorPlan');
const { sameBranch } = require('../lib/floorScope');
const money = require('../lib/money');
const domainsService = require('../services/domains');
const chatService = require('../services/chat');
const signals = require('../lib/signals');
const shopStatus = require('../lib/shopStatus');
const waiterService = require('../services/waiter');
const staffAlertsService = require('../services/staffAlerts');
const telegramLink = require('../services/telegramLink');
const paymentRequestsService = require('../services/paymentRequests');
const stationsLib = require('../lib/stations');
const schedulingService = require('../services/scheduling');
const kitchenTickets = require('../services/kitchenTickets');
const throttle = require('../lib/throttle');
const { runInBackground } = require('../lib/background');
const shopContext = require('../lib/shopContext');
const { streamOrdersCsv } = require('../lib/csvStream');
const { decodeCursor } = require('../lib/cursor');
const moneyView = require('../lib/moneyView');
const billingService = require('../services/billing');
const plansLib = require('../lib/plans');
const supportService = require('../services/support');
const impersonation = require('../services/impersonation');
const webhooksService = require('../services/webhooks');

module.exports = function shopRoutes(ctx) {
  const { db, env } = ctx;
  const r = express.Router();

  // حالة المحل (مؤرشف/مقفول) — كاش قصير بدل قراءة Firestore في كل طلب (SEC-02)
  // الكاش في lib/shopStatus حتى يُبطَل من مسارات الإدارة لحظة القفل/الأرشفة/الدفع
  const shopStatusTtl = () => shopStatus.ttlOf(env, 60000);
  // مسارات مسموحة والاشتراك منتهٍ: طلب الدفع (وإلا المالك مايقدرش يجدّد أبدًا)
  // الدعم مستثنى عمدًا: كافيه متوقف بسبب الدفع هو أكتر واحد محتاج يفتح تذكرة
  const READ_ONLY_ALLOWED = [/^\/payment-requests\/?$/, /^\/support\/tickets\/?$/, /^\/support\/tickets\/[^/]+\/messages\/?$/];
  const shopBlocked = (shopId) => shopStatus.blockedReason(db, shopId, shopStatusTtl());

  // ---------- الحماية: مستخدم مسجّل + عضوية نشطة + محل غير مؤرشف/مقفول (+ جلسات وMFA عبر lib/session) ----------
  r.use(
    h(async (req, res, next) => {
      // جلسة دعم منتحلة (المرحلة 3): للقراءة فقط، ومربوطة بمحل واحد من التوكن نفسه.
      // `x-shop-id` بيتجاهل هنا تمامًا — مفيش أي طريقة تنقل الجلسة لمحل تاني.
      const imp = await impersonation.fromRequest(ctx, req);
      if (imp) {
        const verb = String(req.method || 'GET').toUpperCase();
        if (verb !== 'GET' && verb !== 'HEAD')
          throw new HttpError(403, 'IMPERSONATION_READ_ONLY', 'جلسة الدعم للقراءة فقط — التعديل من حساب صاحب الكافيه');
        req.user = imp.user;
        req.member = imp.member;
        req.impersonation = imp.session;
        res.set('x-impersonation', 'read-only');
        return next();
      }
      const { user } = await authenticate(ctx, req, { enforceMfa: true });
      // SEC-02 + عزل المستأجرين: المحل من العضوية النشطة في x-shop-id، أو الوحيدة لو عنده محل واحد.
      // صاحب أكتر من محل لازم يختار (SHOP_REQUIRED) — مفيش رجوع صامت لأول عضوية.
      const member = await shopContext.resolveMember(db, req, user);
      const blocked = await shopBlocked(member.shop_id);
      if (blocked) throw new HttpError(403, 'SHOP_UNAVAILABLE', 'المحل غير متاح حاليًا');
      req.user = user;
      req.member = member;
      // اشتراك منتهٍ = **قراءة فقط**: القراءة كلها شغالة والبيانات باقية، والكتابة
      // بترجع 402 بكود مفهوم. الاستثناء الوحيد: طلب الدفع نفسه عشان المالك يقدر يجدّد.
      const verb = String(req.method || 'GET').toUpperCase();
      if (verb !== 'GET' && verb !== 'HEAD') {
        const sub = await shopStatus.subscription(db, member.shop_id, shopStatusTtl());
        if (sub && sub.read_only && !READ_ONLY_ALLOWED.some((rx) => rx.test(req.path))) {
          throw new HttpError(
            402,
            'SUBSCRIPTION_INACTIVE',
            'الاشتراك خلص — اللوحة للقراءة فقط. حوّل قيمة الاشتراك وارفع الإثبات عشان الكتابة ترجع تفتح.',
            {
              upgrade: true,
              status: sub.status,
              plan: sub.plan,
              trial_ends_at: sub.trial_ends_at,
              paid_until: sub.paid_until,
              read_only: true,
            }
          );
        }
      }
      next();
    })
  );

  // الأدوار: الموظف يستقبل الطلبات فقط — كل ما عداها للمالك
  function ownerOnly(req) {
    if (req.member.role !== 'owner') {
      throw new HttpError(403, 'FORBIDDEN', 'هذه الصفحة لمالك المحل فقط');
    }
  }

  r.get('/payment-requests', h(async (req, res) => {
    ownerOnly(req);
    res.json(await paymentRequestsService.listPaymentRequests(db, { shop_id: req.member.shop_id }, { limit: 20, offset: 0 }));
  }));

  r.post('/payment-requests', h(async (req, res) => {
    ownerOnly(req);
    const p = req.body?.proof || {};
    let buffer;
    try { buffer = Buffer.from(String(p.base64 || ''), 'base64'); } catch { buffer = Buffer.alloc(0); }
    const out = await paymentRequestsService.createPaymentRequest(db, req.member.shop_id, {
      proof: { filename: p.filename, mime: p.mime, buffer },
      branch_limit: req.body?.branch_limit,
      method_id: req.body?.method_id,
      amount: req.body?.amount,
    });
    ctx.platformNotifications.notifyAdmins('payment_created', out).catch(() => {});
    res.status(201).json(out);
  }));

  // ---------- الاشتراك: الخطة والحدود والاستهلاك والإيصالات (مالك فقط) ----------
  r.get('/subscription', h(async (req, res) => {
    ownerOnly(req);
    const shop = await shopsService.byId(db, req.member.shop_id);
    if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
    const settings = await adminService.getSettings(db);
    res.set('cache-control', 'no-store');
    res.json(billingService.present(await billingService.subscriptionSummary(db, shop, settings)));
  }));

  // إيصالات الدفع اللي سجّلها أدمن المنصة لهذا المحل — الكافيه بيشوفها ويطبعها
  r.get('/payments', h(async (req, res) => {
    ownerOnly(req);
    const rows = await billingService.listPayments(db, req.member.shop_id, { limit: req.query.limit });
    res.set('cache-control', 'no-store');
    res.json({ items: rows.map(billingService.presentPayment) });
  }));

  r.get('/payments/:id', h(async (req, res) => {
    ownerOnly(req);
    res.set('cache-control', 'no-store');
    res.json(billingService.presentPayment(await billingService.getPayment(db, req.member.shop_id, req.params.id)));
  }));

  // مصفوفة الصلاحيات (F-12): المالك يمرر دائمًا؛ الموظف بحسب مصفوفته — الفرض خادمي لا واجهي
  function hasPerm(req, key) {
    if (req.member.role === 'owner') return true;
    const perms = req.member.perms || { orders: true, menu: false, settings: false, prices: false, payments: false };
    return perms[key] === true;
  }
  function requirePerm(req, key, msg) {
    if (!hasPerm(req, key)) throw new HttpError(403, 'PERM_REQUIRED', msg || `هذا الإجراء يحتاج صلاحية: ${key}`);
  }
  // يحتاج صلاحية الأسعار إن لمس الحقل المرسل الأسعار
  function requirePermDeep(req, key, keys, body) {
    const touchesPrice = keys.some((k) => body && body[k] !== undefined);
    requirePerm(req, touchesPrice ? 'prices' : key);
  }

  const financeActor = (req) => ({ user_id: req.user.id, user_name: req.member.display_name || req.user.email, branch_id: req.member.branch_id || null });
  function financeRead(req) {
    if (!hasPerm(req, 'finance_read') && !hasPerm(req, 'finance_manage')) requirePerm(req, 'finance_read');
  }
  function financeLog(req, action, detail) {
    return auditService.log(db, req.member, action, detail).catch(() => {});
  }
  r.get('/finance/shift', h(async (req, res) => {
    requirePerm(req, 'orders');
    const shift = await financeService.activeShift(db, req.member.shop_id, financeActor(req));
    res.json(shift ? moneyView.of('finance_shifts', shift) : shift);
  }));
  r.post('/finance/shift/open', h(async (req, res) => {
    requirePerm(req, 'orders');
    const out = await financeService.openShift(db, req.member.shop_id, financeActor(req), req.body || {});
    await financeLog(req, 'finance.shift_open', out.id);
    res.status(201).json(out);
  }));
  r.post('/finance/shift/close', h(async (req, res) => {
    requirePerm(req, 'orders');
    const out = await financeService.closeShift(db, req.member.shop_id, financeActor(req), req.body || {});
    await financeLog(req, 'finance.shift_close', out.id);
    await staffAlertsService.createNote(db, req.member.shop_id, { target: 'owner', message: `إغلاق وردية ${out.user_name}: المتوقع ${out.expected_cash}، الفعلي ${out.counted_cash}، الفرق ${out.difference}` }, { role: req.member.role, user: req.user, display_name: req.member.display_name, branch_id: out.branch_id }).catch(() => {});
    res.json(out);
  }));
  r.post('/finance/petty-expenses', h(async (req, res) => {
    requirePerm(req, 'orders');
    const out = await financeService.expense(db, req.member.shop_id, financeActor(req), req.body || {}, true);
    await financeLog(req, 'finance.petty_expense', out.id);
    res.status(201).json(out);
  }));
  r.post('/finance/expenses', h(async (req, res) => {
    requirePerm(req, 'finance_manage');
    const out = await financeService.expense(db, req.member.shop_id, financeActor(req), req.body || {});
    await financeLog(req, 'finance.expense', out.id);
    res.status(201).json(out);
  }));
  r.get('/finance/report', h(async (req, res) => {
    financeRead(req);
    res.json(await financeService.report(db, req.member.shop_id, req.member.branch_id || null, req.query.days));
  }));

  // ---------- الورديات: السجل والتفاصيل ----------
  r.get('/finance/shifts', h(async (req, res) => {
    financeRead(req);
    res.json(await financeService.shiftHistory(db, req.member.shop_id, {
      branchId: req.member.branch_id || null,
      limit: req.query.limit,
      before: req.query.before ? Number(req.query.before) : null,
    }));
  }));
  r.get('/finance/shifts/:id', h(async (req, res) => {
    financeRead(req);
    res.json(await financeService.shiftDetail(db, req.member.shop_id, req.params.id, { branchId: req.member.branch_id || null }));
  }));

  // ---------- الحضور بالكود: بطاقات الموظفين + المسح + مين موجود + الساعات ----------
  const scanLimit = rateLimit({ windowMs: 60000, max: 60, keyFn: (req) => 'att:' + (req.user ? req.user.id : req.ip || 'x') });
  r.get('/attendance/staff', h(async (req, res) => {
    ownerOnly(req);
    res.json(await attendanceService.listStaff(db, req.member.shop_id));
  }));
  r.post('/attendance/staff/:userId/code', h(async (req, res) => {
    ownerOnly(req);
    const out = await attendanceService.regenerateCode(db, req.member.shop_id, req.params.userId, financeActor(req));
    await auditService.log(db, req.member, 'attendance.code', req.params.userId).catch(() => {});
    res.json(out);
  }));
  r.post('/attendance/scan', scanLimit, h(async (req, res) => {
    requirePerm(req, 'orders');
    const out = await attendanceService.scan(db, req.member.shop_id, financeActor(req), req.body || {});
    await auditService.log(db, req.member, `attendance.${out.kind}`, `${out.staff.user_id}:${out.shift_id}`).catch(() => {});
    res.status(201).json(out);
  }));
  r.get('/attendance/now', h(async (req, res) => {
    requirePerm(req, 'orders');
    const rows = await attendanceService.onNow(db, req.member.shop_id);
    res.json({ on_now: rows, count: rows.length });
  }));
  r.get('/attendance/summary', h(async (req, res) => {
    financeRead(req);
    const shop = await shopsService.byId(db, req.member.shop_id);
    res.json(await attendanceService.summary(db, req.member.shop_id, {
      from: req.query.from,
      to: req.query.to,
      tz: tzLib.shopTz(shop),
    }));
  }));

  // ---------- تقرير الفترة: مبيعات + مخزون + ربحية أطباق (على اللقطات اليومية) ----------
  r.get('/reports', h(async (req, res) => {
    financeRead(req);
    res.json(await reportsService.periodReport(db, req.member.shop_id, {
      from: req.query.from,
      to: req.query.to,
      branchId: req.member.branch_id || null,
    }));
  }));
  r.post('/finance/orders/:id/pay', h(async (req, res) => {
    requirePerm(req, 'orders');
    const out = await financeService.payOrder(db, req.member.shop_id, financeActor(req), req.params.id, req.body?.method, req.get('idempotency-key') || req.body?.idempotency_key);
    await financeLog(req, 'finance.payment', req.params.id);
    res.json(out);
  }));
  r.post('/finance/orders/:id/refund', h(async (req, res) => {
    requirePerm(req, 'finance_manage');
    const out = await financeService.refundOrder(db, req.member.shop_id, financeActor(req), req.params.id, req.body || {}, env);
    await financeLog(req, 'finance.refund', req.params.id);
    res.json(out);
  }));

  // ---------- ملخص المحل (الكل: مالك + موظف) ----------
  r.get(
    '/summary',
    h(async (req, res) => {
      const shop = await shopsService.byId(db, req.member.shop_id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const status = shopsService.statusOf(shop);
      const out = {
        shop: {
          id: shop.id,
          slug: shop.slug,
          name: shop.name,
          phone: shop.phone,
          menu_language: shop.menu_language,
          table_count: shop.table_count,
          logo_url: shop.logo_url,
          currency: shop.currency || 'EGP',
          social: shop.social || null,
          proximity: shop.proximity || null,
          delivery_fee: moneyView.amount(shop.delivery_fee || 0),
          delivery_zones: moneyView.list('delivery_zones', shop.delivery_zones || []),
          trial_ends_at: shop.trial_ends_at,
          paid_until: shop.paid_until,
          status,
          days_left: shopsService.daysLeft(shop),
        },
        my_role: req.member.role,
      };
      if (req.member.role === 'owner') {
        const settings = await adminService.getSettings(db);
        const used = (await db.query('branches', [{ field: 'shop_id', value: shop.id }])).length;
        const plan = branchPlans.planInfo(shop, settings, used);
        // monthly_price here is what this cafe pays for its branch package
        const settingsWire = moneyView.settings(settings);
        out.subscription = {
          ...settingsWire,
          monthly_price: moneyView.optional(plan.monthly_price),
          base_price: moneyView.optional(branchPlans.priceForBranches(settings, 1)),
        };
        out.branch_plan = {
          ...plan,
          monthly_price: moneyView.optional(plan.monthly_price),
          prices: Object.fromEntries(Object.entries(plan.prices || {}).map(([k, v]) => [k, moneyView.optional(v)])),
        };
      }
      res.json(out);
    })
  );

  // معرّف إشارة الكافيه اللحظية: المتصفح يسمع له من Firestore مباشرة بدل البث والاستطلاع السريع
  r.get(
    '/realtime',
    h(async (req, res) => {
      res.json({ signals: signals.shopSignals(req.member.shop_id) });
    })
  );

  // ---------- الطلبات (مالك + موظف) ----------
  r.get(
    '/orders',
    h(async (req, res) => {
      // صلاحية الطلبات، أو إدارة المالية (صفحة الصندوق تحتاج القائمة لتحصيل الطلبات)
      if (!hasPerm(req, 'orders') && !hasPerm(req, 'finance_manage'))
        requirePerm(req, 'orders', 'لا تملك صلاحية عرض الطلبات');
      // Cheap polling: a per-shop change marker answers 304 with one read,
      // the order list is only read when something actually changed.
      const branch = req.member.branch_id || null;
      // ترقيم بالمؤشر لا بـoffset: الصفحة التانية بتقرا صفحتها بس بدل ما تقرا كل اللي قبلها
      const limit = ordersService.orderPageSize(req.query.limit);
      const cursor = decodeCursor(req.query.cursor);
      // الطلبات المجدولة: تفعيل اللي جاء وقته قبل قراءة القائمة.
      // الفحص نفسه مقفول بمؤقت داخلي (٣٠ ثانية للمحل) وببوابة على وثيقة المحل،
      // فالاستطلاع السريع ما بيضربش حصة قراءات.
      if (throttle.shouldRun(db, `scheduled:${req.member.shop_id}`, 30000)) {
        await schedulingService
          .sweep(db, req.member.shop_id, { env, notifier: ctx.notifier, merchantNotifications: ctx.merchantNotifications, log: (e) => console.error('[scheduled] sweep:', e && e.message) })
          .catch(() => {});
      }
      const rev = typeof db.getRev === 'function' ? await db.getRev(`orders:${req.member.shop_id}`) : null;
      const tag = rev ? `W/"o-${rev}-${branch || 'all'}-${limit}-${req.query.cursor || ''}"` : null;
      if (tag && req.headers['if-none-match'] === tag) {
        res.set('etag', tag);
        return res.status(304).end();
      }
      const page = await ordersService.listForShopPage(db, req.member.shop_id, branch, { limit, cursor });
      // الشكل زي ما هو (مصفوفة) — الويب والموبايل بيقروا مصفوفة، والمؤشر في ترويسة
      const list = page.items;
      if (page.next_cursor) res.set('x-next-cursor', page.next_cursor);
      if (!tag) return sendWithEtag(req, res, list);
      res.set('etag', tag);
      res.set('cache-control', 'private, no-cache');
      res.json(list);
    })
  );

  const floorLimit = rateLimit({ windowMs: 60000, max: 90, keyFn: (req) => `floor:${req.user.id}` });
  async function floorLocation(req) {
    const { shop_id: shopId, branch_id: assigned } = req.member;
    const wanted = req.query.branch_id;
    if (wanted !== undefined && (typeof wanted !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(wanted)))
      throw new HttpError(400, 'INVALID_BRANCH', 'اختار فرع صحيح');
    if (assigned && wanted && wanted !== assigned)
      throw new HttpError(403, 'BRANCH_SCOPE', 'لا تملك صلاحية هذا الفرع');
    const branchId = assigned || wanted || null;
    if (branchId) await branchesService.byId(db, shopId, branchId);
    const shop = await shopsService.byId(db, shopId);
    if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
    return { shop, branchId };
  }

  r.get('/floor', floorLimit, h(async (req, res) => {
    requirePerm(req, 'orders');
    const { shop, branchId } = await floorLocation(req);
    res.set('cache-control', 'no-store');
    res.json({
      ...await floorPlanService.liveFloor(db, shop, branchId),
      locations: req.member.branch_id ? [] : (await branchesService.listForShop(db, shop.id)).map(({ id, name }) => ({ id, name })),
      branch_id: branchId,
      can_merge: ['owner', 'cashier'].includes(req.member.role),
    });
  }));
  r.put('/floor', floorLimit, h(async (req, res) => {
    ownerOnly(req);
    const { shop, branchId } = await floorLocation(req);
    const out = await floorPlanService.saveLayout(db, shop, branchId, req.body);
    auditService.log(db, req.member, 'floor.layout', branchId || 'main').catch(() => {});
    res.json(out);
  }));
  for (const [action, mutator] of Object.entries({ merge: floorPlanService.merge, unmerge: floorPlanService.unmerge, open: floorPlanService.openTable })) {
    r.post(`/floor/${action}`, floorLimit, h(async (req, res) => {
      requirePerm(req, 'orders');
      const { shop, branchId } = await floorLocation(req);
      const out = await mutator(db, shop, branchId, req.body, req.member);
      auditService.log(db, req.member, `floor.${action}`, (out.tables || [req.body?.number]).join(',')).catch(() => {});
      res.json(out);
    }));
  }

  // ---------- جلسات الزباين (طلب المالك 2026-12-07): كود ٦ أرقام وإجمالي حساب واحد ----------
  r.get(
    '/sessions',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية عرض الجلسات');
      const branchId = req.member.branch_id || null;
      const open = (await sessionsService.openForShop(db, req.member.shop_id))
        .filter((s) => (!branchId || sameBranch(s, branchId)) && (!s.floor_root_id || s.floor_root_id === s.id));
      const list = await Promise.all(
        open.map(async (s) => {
          const summary = await splitBillsService.floorSummary(db, req.member.shop_id, s);
          return {
            id: s.id,
            code: s.code,
            table_number: s.table_number || null,
            guest_name: s.guest_name || null,
            created_at: s.created_at || null,
            last_seen_at: s.last_seen_at || s.created_at || null,
            orders_count: summary.orderCount,
            open_orders: summary.openOrderCount,
            total: money.toMajor(summary.total),
            merged: Boolean(s.floor_member_ids),
            // التقسيم الحالي (لو فيه) بملخصه: مدفوع ومتبقي — للعرض في القائمة
            split: summary.split,
          };
        })
      );
      list.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
      res.set('cache-control', 'no-store');
      res.json(list);
    })
  );

  // إقفال جلسة من الكاشير بعد المحاسبة — الكود يموت نهائيًا
  r.post(
    '/sessions/:id/close',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إقفال الجلسات');
      const closed = await sessionsService.closeSession(db, req.member.shop_id, req.params.id, {
        reason: 'cashier', branchId: req.member.branch_id || null, expectedGroup: req.body?.group_id,
        canCloseGroup: ['owner', 'cashier'].includes(req.member.role),
      });
      auditService.log(db, req.member, 'session.close', req.params.id).catch(() => {});
      res.json(sessionsService.publicShape(closed));
    })
  );

  // ---------- تقسيم الفاتورة والدفع الجزئي (طلب المالك 2026-12-17) ----------
  // الكاشير بيشوف الفاتورة الحية وتقسيمها ومدفوعها ومتبقيها، وياخد الدفعة
  // الجديدة. المنطق كله في services/splitBills.js، والمسار بيوصّل الصلاحية بس.
  const billActor = (req) => ({
    ...financeActor(req),
    role: req.member.role,
    display_name: req.member.display_name || null,
    user: req.user,
  });
  const billLimit = rateLimit({
    windowMs: 60000,
    max: 120,
    keyFn: (req) => `split:${(req.user && req.user.id) || req.ip || 'x'}`,
  });

  r.get(
    '/sessions/:id/bill',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية عرض فاتورة الجلسة');
      res.set('cache-control', 'no-store');
      res.json(await splitBillsService.view(db, req.member.shop_id, req.params.id, billActor(req)));
    })
  );

  r.post(
    '/sessions/:id/split',
    billLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'تقسيم الفاتورة يحتاج صلاحية الطلبات');
      const out = await splitBillsService.createSplit(db, req.member.shop_id, req.params.id, req.body || {}, billActor(req));
      await financeLog(req, 'split.create', `${req.params.id}:${out.split ? out.split.id : ''}`);
      res.status(201).json(out);
    })
  );

  r.post(
    '/sessions/:id/split/cancel',
    billLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'إلغاء التقسيم يحتاج صلاحية الطلبات');
      const out = await splitBillsService.cancelSplit(db, req.member.shop_id, req.params.id, billActor(req));
      await financeLog(req, 'split.cancel', req.params.id);
      res.json(out);
    })
  );

  r.post(
    '/sessions/:id/split/payments',
    billLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'تحصيل دفعة يحتاج صلاحية الطلبات');
      const body = { ...(req.body || {}), idempotency_key: req.get('idempotency-key') || (req.body && req.body.idempotency_key) };
      const out = await splitBillsService.pay(db, req.member.shop_id, req.params.id, body, billActor(req));
      await financeLog(req, 'split.payment', `${req.params.id}:${out.payment_id || ''}`);
      res.json(out);
    })
  );

  r.post(
    '/sessions/:id/split/payments/:paymentId/refund',
    billLimit,
    h(async (req, res) => {
      requirePerm(req, 'finance_manage', 'استرداد دفعة يحتاج صلاحية المالية');
      const out = await splitBillsService.refundPayment(
        db,
        req.member.shop_id,
        req.params.id,
        req.params.paymentId,
        req.body || {},
        billActor(req)
      );
      await financeLog(req, 'split.refund', `${req.params.id}:${req.params.paymentId}`);
      res.json(out);
    })
  );

  // ---------- نقطة البيع الداخلية (مستوحاة من Foodscan POS) ----------
  // الموظف يحتاج قراءة المنيو لإنشاء طلب، دون منحه صلاحية تعديلها.
  // ---------- تقييمات الزباين ----------
  r.get(
    '/ratings',
    h(async (req, res) => {
      if (!hasPerm(req, 'orders') && !hasPerm(req, 'finance_read')) requirePerm(req, 'orders', 'لا تملك صلاحية عرض التقييمات');
      res.set('cache-control', 'no-store');
      res.json(await ordersService.listRatings(db, req.member.shop_id, { limit: 100 }));
    })
  );

  // ---------- حجوزات الترابيزات (Restaurant) ----------
  r.get(
    '/reservations',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const date = String(req.query.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'INVALID_DATE', 'التاريخ يجب أن يكون بصيغة YYYY-MM-DD');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const rows = await reservationsService.listDay(db, req.member.shop_id, date, req.member.branch_id || null);
      res.set('cache-control', 'no-store');
      res.json({
        date,
        reservations: rows,
        summary: reservationsService.summary(rows),
        table_count: Math.max(0, Number(shop && shop.table_count) || 0),
      });
    })
  );
  r.post(
    '/reservations',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const branchId = req.member.branch_id || req.body?.branch_id || null;
      if (branchId) {
        if (typeof branchId !== 'string') throw new HttpError(400, 'INVALID_BRANCH', 'اختار فرع صحيح');
        await branchesService.byId(db, req.member.shop_id, branchId);
      }
      const row = await reservationsService.create(db, shop, { ...(req.body || {}), branch_id: branchId }, financeActor(req));
      auditService.log(db, req.member, 'reservation.create', `${row.id}:${row.date} ${row.time}`).catch(() => {});
      res.status(201).json(row);
    })
  );
  r.put(
    '/reservations/:id',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await reservationsService.update(db, shop, req.params.id, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'reservation.update', row.id).catch(() => {});
      res.json(row);
    })
  );
  r.patch(
    '/reservations/:id',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await reservationsService.setStatus(db, shop, req.params.id, (req.body || {}).status, financeActor(req));
      auditService.log(db, req.member, 'reservation.status', `${row.id}:${row.status}`).catch(() => {});
      res.json(row);
    })
  );

  // ---------- المخزون والوصفات ----------
  // القراءة متاحة لكل من بيعمل طلبات (الكاشير محتاج يشوف الرصيد)، والتعديل يحتاج صلاحية المنيو.
  // التكلفة مش بتظهر لحد مالوش صلاحية المنيو.
  const canSeeCost = (req) => hasPerm(req, 'menu') || hasPerm(req, 'prices');
  r.get(
    '/inventory',
    h(async (req, res) => {
      if (!hasPerm(req, 'orders') && !hasPerm(req, 'menu')) requirePerm(req, 'orders', 'لا تملك صلاحية عرض المخزون');
      const rows = await inventoryService.list(db, req.member.shop_id, { includeCost: canSeeCost(req) });
      res.set('cache-control', 'no-store');
      const money = (v) => moneyView.optional(v);
      res.json({
        items: rows.map((r) => ({ ...r, unit_cost: money(r.unit_cost), last_unit_cost: money(r.last_unit_cost), value: money(r.value) })),
        units: inventoryService.UNITS.map((u) => ({ value: u, label: inventoryService.UNIT_LABEL[u] || u })),
        summary: canSeeCost(req)
          ? { ...inventoryService.summary(rows), value: money(inventoryService.summary(rows).value) }
          : { items: rows.length, low: rows.filter((r) => r.low).length, out: rows.filter((r) => r.stock <= 0).length },
      });
    })
  );
  r.get(
    '/inventory/moves',
    h(async (req, res) => {
      if (!hasPerm(req, 'orders') && !hasPerm(req, 'menu')) requirePerm(req, 'orders', 'لا تملك صلاحية عرض حركة المخزون');
      res.set('cache-control', 'no-store');
      res.json({ moves: await inventoryService.moves(db, req.member.shop_id, { limit: req.query.limit }) });
    })
  );
  r.post(
    '/inventory',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل المخزون يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const created = await inventoryService.create(db, shop, req.body || {}, financeActor(req));
      const row = { ...created, unit_cost: moneyView.optional(created.unit_cost), last_unit_cost: moneyView.optional(created.last_unit_cost), value: moneyView.optional(created.value) };
      auditService.log(db, req.member, 'inventory.create', `${row.id}:${row.name}`).catch(() => {});
      res.status(201).json(row);
    })
  );
  r.put(
    '/inventory/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل المخزون يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const updated = await inventoryService.update(db, shop, req.params.id, req.body || {}, financeActor(req));
      const row = { ...updated, unit_cost: moneyView.optional(updated.unit_cost), last_unit_cost: moneyView.optional(updated.last_unit_cost), value: moneyView.optional(updated.value) };
      auditService.log(db, req.member, 'inventory.update', row.id).catch(() => {});
      res.json(row);
    })
  );
  r.post(
    '/inventory/:id/stock',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل الرصيد يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const stocked = await inventoryService.setStock(db, shop, req.params.id, req.body || {}, financeActor(req));
      const row = { ...stocked, unit_cost: moneyView.optional(stocked.unit_cost), last_unit_cost: moneyView.optional(stocked.last_unit_cost), value: moneyView.optional(stocked.value) };
      auditService.log(db, req.member, 'inventory.stock', `${row.id}:${row.stock}`).catch(() => {});
      res.json(row);
    })
  );
  r.delete(
    '/inventory/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'حذف مادة من المخزون يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const out = await inventoryService.remove(db, shop, req.params.id);
      auditService.log(db, req.member, 'inventory.delete', out.id).catch(() => {});
      res.json(out);
    })
  );
  r.get(
    '/recipes',
    h(async (req, res) => {
      if (!hasPerm(req, 'orders') && !hasPerm(req, 'menu')) requirePerm(req, 'orders', 'لا تملك صلاحية عرض الوصفات');
      res.set('cache-control', 'no-store');
      const [recipes, menu] = await Promise.all([
        inventoryService.listRecipes(db, req.member.shop_id),
        menuService.listFull(db, req.member.shop_id),
      ]);
      // listFull بيقدّم السعر بالجنيه على الحدود؛ الحساب هنا بالقروش
      const priceById = new Map(
        (menu.items || []).map((i) => [i.id, money.parse(i.price) ?? 0])
      );
      res.json({
        recipes: recipes.map((r) => {
          // هامش الطبق بيتحسب من تكلفة الوصفة (اللي بتتحرك مع سعر الشراء الفعلي)
          // وسعر البيع — بقروش صحيحة، والنسبة بنقاط أساس عشان تفضل عددًا صحيحًا
          const price = priceById.has(r.item_id) ? priceById.get(r.item_id) : null;
          const margin_bp = price && price > 0 ? Math.round(((price - r.cost) * 10000) / price) : null;
          return {
            ...r,
            price: price === null ? null : moneyView.optional(price),
            margin_bp,
            cost: moneyView.optional(r.cost),
            lines: (r.lines || []).map((l) => ({ ...l, unit_cost: moneyView.optional(l.unit_cost), line_cost: moneyView.optional(l.line_cost) })),
          };
        }),
      });
    })
  );
  r.put(
    '/recipes/:itemId',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل الوصفات يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const savedRecipe = await inventoryService.setRecipe(db, shop, req.params.itemId, req.body || {}, financeActor(req));
      const row = {
        ...savedRecipe,
        cost: moneyView.optional(savedRecipe.cost),
        lines: (savedRecipe.lines || []).map((l) => ({ ...l, unit_cost: moneyView.optional(l.unit_cost), line_cost: moneyView.optional(l.line_cost) })),
      };
      auditService.log(db, req.member, 'recipe.set', `${row.item_id}:${(row.lines || []).length}`).catch(() => {});
      res.json(row);
    })
  );
  r.delete(
    '/recipes/:itemId',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل الوصفات يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const out = await inventoryService.removeRecipe(db, shop, req.params.itemId);
      auditService.log(db, req.member, 'recipe.delete', out.item_id).catch(() => {});
      res.json(out);
    })
  );

  // ---------- المورّدون وأوامر الشراء ----------
  // القراءة لمن بيعمل طلبات أو بيدير المنيو، والكتابة تحتاج صلاحية المنيو.
  // الأسعار بتظهر لصاحب صلاحية المنيو/الأسعار فقط، زي المخزون بالظبط.
  const canSeePurchaseCost = (req) => hasPerm(req, 'menu') || hasPerm(req, 'prices');
  const purchaseRead = (req) => {
    if (!hasPerm(req, 'orders') && !hasPerm(req, 'menu')) requirePerm(req, 'orders', 'لا تملك صلاحية عرض المشتريات');
  };
  // أمر الشراء كله بالقروش جوّه؛ العرض بالجنيه على الحدود زي باقي الواجهة
  const withPurchaseMoney = (row) => ({
    ...row,
    total: moneyView.optional(row.total),
    received_value: moneyView.optional(row.received_value),
    lines: (row.lines || []).map((l) => ({
      ...l,
      unit_cost: moneyView.optional(l.unit_cost),
      line_total: moneyView.optional(l.line_total),
      value_received: moneyView.optional(l.value_received),
    })),
    receipts: (row.receipts || []).map((r) => ({
      ...r,
      lines: (r.lines || []).map((l) => ({ ...l, unit_cost: moneyView.optional(l.unit_cost), value: moneyView.optional(l.value) })),
    })),
  });
  // موظف بلا صلاحية منيو/أسعار بيشوف الكميات والحالة، مش الأسعار
  const withoutPurchaseMoney = (row) => ({
    ...row,
    total: null,
    received_value: null,
    receipts: [],
    lines: (row.lines || []).map((l) => ({ ...l, unit_cost: null, line_total: null, value_received: null })),
  });

  r.get(
    '/suppliers',
    h(async (req, res) => {
      purchaseRead(req);
      res.set('cache-control', 'no-store');
      res.json({ suppliers: await suppliersService.list(db, req.member.shop_id) });
    })
  );
  r.post(
    '/suppliers',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل المورّدين يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await suppliersService.create(db, shop, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'supplier.create', `${row.id}:${row.name}`).catch(() => {});
      res.status(201).json(row);
    })
  );
  r.put(
    '/suppliers/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل المورّدين يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await suppliersService.update(db, shop, req.params.id, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'supplier.update', row.id).catch(() => {});
      res.json(row);
    })
  );
  r.delete(
    '/suppliers/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'حذف مورّد يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const out = await suppliersService.remove(db, shop, req.params.id);
      auditService.log(db, req.member, 'supplier.delete', out.id).catch(() => {});
      res.json(out);
    })
  );

  r.get(
    '/purchase-orders',
    h(async (req, res) => {
      purchaseRead(req);
      res.set('cache-control', 'no-store');
      const rows = await purchasingService.list(db, req.member.shop_id, { status: req.query.status, limit: req.query.limit });
      const showCost = canSeePurchaseCost(req);
      const summary = purchasingService.summary(rows);
      // نفس قاعدة الصفحة: القروش جوّه، والجنيه على الحدود — الملخص كمان
      const summaryOut = showCost
        ? {
            ...summary,
            ordered_value: moneyView.optional(summary.ordered_value),
            received_value: moneyView.optional(summary.received_value),
          }
        : { open: summary.open, draft: summary.draft, partial: summary.partial };
      res.json({
        orders: rows.map((row) => (showCost ? withPurchaseMoney(row) : withoutPurchaseMoney(row))),
        statuses: purchasingService.STATUSES.map((v) => ({ value: v, label: purchasingService.STATUS_LABEL[v] })),
        summary: summaryOut,
      });
    })
  );
  r.post(
    '/purchase-orders',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'إنشاء أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await purchasingService.create(db, shop, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'purchase.create', `${row.id}:${row.number}`).catch(() => {});
      res.status(201).json(withPurchaseMoney(row));
    })
  );
  r.get(
    '/purchase-orders/:id',
    h(async (req, res) => {
      purchaseRead(req);
      res.set('cache-control', 'no-store');
      const row = await purchasingService.detail(db, req.member.shop_id, req.params.id);
      res.json(canSeePurchaseCost(req) ? withPurchaseMoney(row) : withoutPurchaseMoney(row));
    })
  );
  r.put(
    '/purchase-orders/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'تعديل أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await purchasingService.update(db, shop, req.params.id, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'purchase.update', row.id).catch(() => {});
      res.json(withPurchaseMoney(row));
    })
  );
  r.post(
    '/purchase-orders/:id/send',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'إرسال أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await purchasingService.send(db, shop, req.params.id, financeActor(req));
      auditService.log(db, req.member, 'purchase.send', `${row.id}:${row.number}`).catch(() => {});
      res.json(withPurchaseMoney(row));
    })
  );
  r.post(
    '/purchase-orders/:id/receive',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'استلام أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await purchasingService.receive(db, shop, req.params.id, req.body || {}, financeActor(req));
      const received = row.receipts[row.receipts.length - 1];
      auditService.log(
        db,
        req.member,
        'purchase.receive',
        `${row.id}:${row.number}:${(received ? received.lines.length : 0)}`
      ).catch(() => {});
      res.json(withPurchaseMoney(row));
    })
  );
  r.post(
    '/purchase-orders/:id/cancel',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'إلغاء أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const row = await purchasingService.cancel(db, shop, req.params.id, req.body || {}, financeActor(req));
      auditService.log(db, req.member, 'purchase.cancel', `${row.id}:${row.number}:${row.stock_reversed ? 'reversed' : 'empty'}`).catch(() => {});
      res.json(withPurchaseMoney(row));
    })
  );
  r.delete(
    '/purchase-orders/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu', 'حذف مسودة أمر شراء يحتاج صلاحية المنيو');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const out = await purchasingService.remove(db, shop, req.params.id);
      auditService.log(db, req.member, 'purchase.delete', out.id).catch(() => {});
      res.json(out);
    })
  );

  // سجل تكلفة مادة: ليه السعر بقى كده، وبكام اشتريت كل مرة
  r.get(
    '/inventory/:id/costs',
    h(async (req, res) => {
      if (!canSeeCost(req)) requirePerm(req, 'menu', 'تكلفة المواد تحتاج صلاحية المنيو');
      const row = await inventoryService.byId(db, req.member.shop_id, req.params.id);
      res.set('cache-control', 'no-store');
      const rows = await inventoryService.listCosts(db, req.member.shop_id, row.id, { limit: req.query.limit });
      res.json({
        ingredient: { id: row.id, name: row.name, unit: row.unit, unit_cost: moneyView.optional(money.orZero(row.unit_cost)), last_unit_cost: moneyView.optional(row.last_unit_cost) },
        costs: rows.map((c) => ({
          ...c,
          unit_cost: moneyView.optional(c.unit_cost),
          value: moneyView.optional(c.value),
          cost_after: moneyView.optional(c.cost_after),
        })),
      });
    })
  );

  r.get('/pos/menu', h(async (req, res) => {
    requirePerm(req, 'orders', 'لا تملك صلاحية إنشاء طلبات');
    res.json(await menuService.listFull(db, req.member.shop_id));
  }));
  r.post('/orders/pos', h(async (req, res) => {
    requirePerm(req, 'orders', 'لا تملك صلاحية إنشاء طلبات');
    const body = { ...(req.body || {}) };
    body.service = body.service === 'takeaway' ? 'takeaway' : 'pos';
    const created = await ordersService.createShopOrder(db, req.member.shop_id, body, req.member.branch_id || null, env, financeActor(req));
    auditService.log(db, req.member, 'order.pos_create', `${created.id}:${created.total}`).catch(() => {});
    res.status(201).json(created);
  }));

  // ---------- Web Push (NOTIF-01): المفتاح العام + تسجيل/إلغاء اشتراك جهاز ----------
  r.get('/push/key', h(async (req, res) => {
    res.json({ enabled: !!ctx.notifier?.pushEnabled, key: ctx.notifier?.publicKey || null });
  }));

  r.post(
    '/push/subscribe',
    // SEC-11: بلا حد معدل كان أي حساب يقدر يغرق التخزين بالاشتراكات
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'pushsub:' + (req.user ? req.user.id : req.ip || 'x') }),
    h(async (req, res) => {
      const sub = req.body && req.body.subscription;
      if (!sub || typeof sub.endpoint !== 'string' || !sub.keys || !sub.keys.p256dh || !sub.keys.auth)
        throw new HttpError(400, 'BAD_SUBSCRIPTION', 'اشتراك غير صالح');
      // سقف لكل مستخدم: نحتفظ بأحدث الاشتراكات ونحذف الأقدم
      const mine = await db.query('push_subscriptions', [{ field: 'user_id', value: req.user.id }]);
      const MAX_PUSH_SUBS = Math.max(1, Number(env.MAX_PUSH_SUBS_PER_USER) || 10);
      if (mine.length >= MAX_PUSH_SUBS) {
        const stale = mine
          .sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0))
          .slice(0, mine.length - MAX_PUSH_SUBS + 1);
        for (const row of stale) await db.delete('push_subscriptions', row.id).catch(() => {});
      }
      const id = require('crypto').createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 32);
      await db.set('push_subscriptions', id, {
        shop_id: req.member.shop_id,
        user_id: req.user.id,
        endpoint: sub.endpoint,
        keys: sub.keys,
        role: shopsService.normalizeStaffRole(req.member.role, req.member.perms),
        branch_id: req.member.branch_id || null,
        active: true,
        created_at: Date.now(),
      });
      res.json({ ok: true });
    })
  );

  r.post('/push/unsubscribe', h(async (req, res) => {
    const endpoint = req.body && req.body.endpoint;
    if (typeof endpoint === 'string' && endpoint) {
      const id = require('crypto').createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
      await db.delete('push_subscriptions', id).catch(() => {});
    }
    res.json({ ok: true });
  }));

  r.post(
    '/orders/:id/accept',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية قبول الطلبات');
      const updated = await ordersService.accept(db, req.member.shop_id, req.params.id, req.body && req.body.eta_minutes, { role: req.member.role, user: req.user, branch_id: req.member.branch_id || null });
      // واجهة إشعار الزبون متوافقة مع SMS؛ القناة الافتراضية ملغاة.
      const shopDoc = await db.get('shops', req.member.shop_id);
      // تذاكر المحطات بتفتح بالقبول: المؤقت بيبدأ من هنا مش من لحظة إنشاء الطلب
      if (shopDoc) {
        await kitchenTickets
          .syncForOrder(db, shopDoc, updated)
          .catch((e) => console.error('[tickets] open failed:', e && e.message));
      }
      if (shopDoc) ctx.notifier.orderAccepted(shopDoc, updated).catch(() => {}); // دفع الفريق فقط
      // الزبون: Telegram Bot تلقائيًا + رسالة واتساب جاهزة (بلا SMS)
      const notice = shopDoc ? await customerNotify.notifyAndStore('accepted', { db, env, notifier: ctx.notifier, shop: shopDoc, order: updated }) : null;
      res.json({ ...updated, customer_notice: notice, notice });
    })
  );

  // جرس الباريستا: نداء فوري بالصوت للويتر والكاشير لاستلام الطلب المجهز
  r.post(
    '/orders/:id/call-pickup',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية نداء الاستلام');
      const actor = {
        role: req.member.role,
        display_name: req.member.display_name || null,
        user: req.user,
        branch_id: req.member.branch_id || null,
      };
      const out = await staffAlertsService.callPickup(db, req.member.shop_id, req.params.id, actor);
      const shopDoc = await db.get('shops', req.member.shop_id);
      if (shopDoc && ctx.notifier && typeof ctx.notifier.baristaPickupCall === 'function') {
        ctx.notifier.baristaPickupCall(shopDoc, out.order).catch(() => {});
      }
      auditService.log(db, req.member, 'order.call_pickup', req.params.id).catch(() => {});
      res.status(201).json(out);
    })
  );

  r.post(
    '/orders/:id/stage',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية تغيير حالة الطلبات');
      const actor = {
        role: req.member.role,
        display_name: req.member.display_name || null,
        user: req.user,
        branch_id: req.member.branch_id || null,
      };
      const updated = await ordersService.setStage(db, req.member.shop_id, req.params.id, req.body && req.body.stage, actor);
      // «طلبك جاهز»: تنبيه استلام تلقائي للويتر + دفع الفريق + إشعار الزبون
      let notice = null;
      if (updated.status === 'ready') {
        await staffAlertsService.createPickupAlert(db, req.member.shop_id, updated, actor).catch(() => {});
        const shopDoc = await db.get('shops', req.member.shop_id);
        if (shopDoc) {
          ctx.notifier.orderReady(shopDoc, updated).catch(() => {}); // دفع الفريق فقط
          notice = await customerNotify.notifyAndStore('ready', { db, env, notifier: ctx.notifier, shop: shopDoc, order: updated });
        }
      }
      if (updated.status === 'done') {
        await staffAlertsService.resolveForOrder(db, req.member.shop_id, req.params.id).catch(() => {});
        // التسليم مش محاسبة: الجلسة تفضل مفتوحة وبتجمّع طلبات الترابيزة على نفس الفاتورة
        // لحد ما الكاشير يقفل الحساب بنفسه (POST /sessions/:id/close).
        const shopDoc = await db.get('shops', req.member.shop_id);
        if (shopDoc) ctx.notifier.orderDone?.(shopDoc, updated).catch(() => {});
      }
      res.json(notice ? { ...updated, customer_notice: notice, notice } : updated);
    })
  );

  // إلغاء/رفض الطلب (MISS-01) — قبل التسليم، والمدفوع يُسترد أولًا
  r.post(
    '/orders/:id/cancel',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إلغاء الطلبات');
      const updated = await ordersService.cancelOrder(db, req.member.shop_id, req.params.id, req.body && req.body.reason, { role: req.member.role, user: req.user, branch_id: req.member.branch_id || null }, env);
      await staffAlertsService.resolveForOrder(db, req.member.shop_id, req.params.id).catch(() => {});
      // تذاكر المحطات بتتقفل مع الإلغاء، فما تفضلش تذكرة مفتوحة على طلب ملغي
      await kitchenTickets.closeForOrder(db, updated).catch((e) => console.error('[tickets] close failed:', e && e.message));
      await auditService.log(db, req.member, 'order.cancel', `${req.params.id}: ${updated.cancel_reason}`);
      // إشعار الزبون: Telegram Bot تلقائيًا إن ربط رقمه + رسالة واتساب جاهزة للكاشير (بلا SMS)
      const shopDoc = await db.get('shops', req.member.shop_id);
      // إشعار موبايل التاجر بالإلغاء (المالك/الكاشير) — بعد الرد، ومحمي بـwaitUntil
      runInBackground(ctx.merchantNotifications.orderCancelled(shopDoc, updated), 'merchant push');
      const notice = await customerNotify.notifyAndStore('cancelled', { db, env, notifier: ctx.notifier, shop: shopDoc, order: updated });
      res.json({ ...updated, customer_notice: notice, notice });
    })
  );

  // ---------- حالة الأصناف داخل الطلب + محطات التحضير (المرحلة ١) ----------
  // الكاشير أو المطبخ بيحرّك سطر واحد، والطلب بيتحرّك مع أسطره (جاهز لما كلها جاهزة،
  // ومقفول لما كلها اتسلّمت أو اتلغت). كل نداء معاملة واحدة على الخادم.
  const lineActor = (req) => ({
    role: req.member.role,
    display_name: req.member.display_name || null,
    user: req.user,
    branch_id: req.member.branch_id || null,
  });
  // حد معدل: شاشة المطبخ بتدوس كتير، لكن مسار كتابة ما يفضلش بلا سقف
  const lineLimit = rateLimit({ windowMs: 60000, max: 240, keyFn: (req) => 'line:' + (req.user ? req.user.id : req.ip || 'x') });

  /**
   * مزامنة تذاكر المحطات بعد أي تغيير على الطلب: تذكرة لكل محطة، بأسطرها وحالتها.
   * الفشل هنا ما بيسقطش العملية الأصلية — التذكرة تنفع تتزامن في النداء اللي بعده.
   */
  const syncTickets = async (order) => {
    try {
      const shopDoc = await db.get('shops', order.shop_id);
      if (!shopDoc) return;
      await kitchenTickets.syncForOrder(db, shopDoc, order);
    } catch (e) {
      console.error('[tickets] sync failed:', e && e.message);
    }
  };

  /** إشعارات بعد تغيير سطر: نداء الويتر عند جاهزية الطلب كله، وإغلاق التنبيهات عند إقفاله */
  const afterLineChange = async (req, before, updated) => {
    const out = {};
    const wasStatus = before ? before.status : null;
    if (updated.status === 'ready' && wasStatus !== 'ready') {
      await staffAlertsService.createPickupAlert(db, req.member.shop_id, updated, lineActor(req)).catch(() => {});
      const shopDoc = await db.get('shops', req.member.shop_id);
      if (shopDoc) {
        if (ctx.notifier) ctx.notifier.orderReady(shopDoc, updated).catch(() => {}); // دفع الفريق فقط
        const notice = await customerNotify.notifyAndStore('ready', { db, env, notifier: ctx.notifier, shop: shopDoc, order: updated });
        out.customer_notice = notice;
        out.notice = notice;
      }
    }
    if (updated.status === 'done' && wasStatus !== 'done') {
      await staffAlertsService.resolveForOrder(db, req.member.shop_id, req.params.id).catch(() => {});
      const shopDoc = await db.get('shops', req.member.shop_id);
      if (shopDoc && ctx.notifier) ctx.notifier.orderDone?.(shopDoc, updated).catch(() => {});
    }
    await syncTickets(updated);
    return out;
  };

  r.post(
    '/orders/:id/lines/:index/status',
    lineLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية تغيير حالة الأصناف');
      const before = await db.get('orders', req.params.id);
      const body = req.body || {};
      const updated = await ordersService.setLineStatus(
        db,
        req.member.shop_id,
        req.params.id,
        req.params.index,
        body.status,
        lineActor(req),
        body.reason
      );
      const extra = await afterLineChange(req, before, updated);
      auditService.log(db, req.member, 'order.line_status', `${req.params.id}#${req.params.index}: ${body.status}`).catch(() => {});
      res.json({ ...updated, ...extra });
    })
  );

  // تذاكر المحطات: شاشة التحضير بتقرا تذاكر محطتها بمؤقتها
  r.get(
    '/kitchen/tickets',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية عرض تذاكر المحطة');
      const station = typeof req.query.station === 'string' && req.query.station ? req.query.station : null;
      if (station && !stationsLib.has(await db.get('shops', req.member.shop_id), station))
        throw new HttpError(400, 'INVALID_STATION', 'المحطة غير صحيحة — اختر من محطات المحل');
      const status = ['open', 'ready', 'done', 'all'].includes(String(req.query.status)) ? String(req.query.status) : 'open';
      const tickets = await kitchenTickets.list(db, req.member.shop_id, {
        station,
        status,
        branchId: req.member.branch_id || null,
        limit: Math.max(1, Math.min(200, Number(req.query.limit) || 50)),
      });
      res.json({ station, status, count: tickets.length, tickets });
    })
  );

  // إلغاء صنف بسبب مكتوب: السطر بيتسجل ملغي (مين ولية) ومش بيتشال من الطلب
  r.post(
    '/orders/:id/lines/:index/void',
    lineLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إلغاء الأصناف');
      const before = await db.get('orders', req.params.id);
      const why = req.body && req.body.reason;
      const updated = await ordersService.voidLine(db, req.member.shop_id, req.params.id, req.params.index, why, lineActor(req));
      const extra = await afterLineChange(req, before, updated);
      await auditService.log(db, req.member, 'order.line_void', `${req.params.id}#${req.params.index}: ${String(why || '').slice(0, 120)}`);
      res.json({ ...updated, ...extra });
    })
  );

  // إقفال الطلب: يرفض ما دام فيه سطر مش مسلَّم ولا ملغي
  r.post(
    '/orders/:id/close',
    lineLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إقفال الطلبات');
      const before = await db.get('orders', req.params.id);
      const updated = await ordersService.closeOrder(db, req.member.shop_id, req.params.id, lineActor(req));
      const extra = await afterLineChange(req, before, updated);
      auditService.log(db, req.member, 'order.close', req.params.id).catch(() => {});
      res.json({ ...updated, ...extra });
    })
  );

  // تعديل الطلب بعد الإرسال: كميات، إلغاء سطر، أو إضافة صنف.
  // الفلوس بتتحسب من جديد على الخادم، وكل تعديل بيتسجل على الطلب وفي audit_log.
  r.post(
    '/orders/:id/edit',
    lineLimit,
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية تعديل الطلبات');
      const out = await ordersService.editOrder(db, req.member.shop_id, req.params.id, req.body, lineActor(req), env);
      await auditService.log(
        db,
        req.member,
        'order.edit',
        `${req.params.id}: ${(out.order.edit_count || 1)} edit(s) — total ${out.before.total} -> ${out.after.total}`,
        { entity: 'order', entity_id: req.params.id, before: out.before, after: out.after }
      );
      res.json(out.order);
    })
  );

  // محطات التحضير: القراءة لأي حد بيعمل طلبات (شاشة التحضير محتاجاها)، والتعديل لصاحب صلاحية الإعدادات
  r.get(
    '/stations',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const items = await db.query('items', [{ field: 'shop_id', value: req.member.shop_id }]);
      const counts = new Map();
      for (const it of items) {
        const id = stationsLib.effective(shop, it.station);
        counts.set(id, (counts.get(id) || 0) + 1);
      }
      res.set('cache-control', 'no-store');
      res.json({
        stations: stationsLib.listOf(shop).map((s) => ({ ...s, items: counts.get(s.id) || 0 })),
        default_station: stationsLib.defaultId(shop),
        can_edit: hasPerm(req, 'settings'),
      });
    })
  );

  r.put(
    '/stations',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const list = stationsLib.normalize(req.body && req.body.stations);
      const items = await db.query('items', [{ field: 'shop_id', value: req.member.shop_id }]);
      const kept = new Set(list.map((s) => s.id));
      const blocked = [...new Set(items.map((it) => stationsLib.effective(shop, it.station)))].filter((id) => !kept.has(id));
      if (blocked.length)
        throw new HttpError(409, 'STATION_IN_USE', `فيه أصناف على محطة «${stationsLib.label(shop, blocked[0])}» — انقلها لمحطة تانية الأول`);
      await db.update('shops', req.member.shop_id, { stations: list });
      await auditService.log(db, req.member, 'stations.update', list.map((s) => s.id).join(','));
      const after = { ...shop, stations: list };
      const counts = new Map();
      for (const it of items) {
        const id = stationsLib.effective(after, it.station);
        counts.set(id, (counts.get(id) || 0) + 1);
      }
      res.json({
        stations: stationsLib.listOf(after).map((s) => ({ ...s, items: counts.get(s.id) || 0 })),
        default_station: stationsLib.defaultId(after),
        can_edit: true,
      });
    })
  );

  // ---------- توكن FCM لتطبيق التاجر: المالك والكاشير فقط، ومربوط بالمحل ----------
  // التسجيل عند تسجيل الدخول على الموبايل، والإلغاء عند تسجيل الخروج.
  r.post(
    '/notifications/fcm-token',
    h(async (req, res) => {
      const saved = await ctx.merchantNotifications.registerToken(req.member.shop_id, {
        userId: req.user.id,
        role: req.member.role,
        branchId: req.member.branch_id || null,
        token: req.body && req.body.token,
        platform: (req.body && req.body.platform) || 'android',
      });
      res.status(201).json(saved);
    })
  );

  r.delete(
    '/notifications/fcm-token',
    h(async (req, res) => {
      const token = (req.body && req.body.token) || req.query.token;
      res.json(await ctx.merchantNotifications.unregisterToken(req.member.shop_id, token));
    })
  );

  // ---------- تنبيهات فريق العمل وجرس الباريستا وتنبيهات الملاحظات للمدير/الكاشير ----------
  r.get(
    '/staff-alerts',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية عرض التنبيهات');
      res.json(await staffAlertsService.listActive(db, req.member.shop_id, req.member));
    })
  );

  r.post(
    '/staff-alerts',
    rateLimit({ windowMs: 60000, max: 20, keyFn: (req) => 'staff-alert:' + req.user.id }),
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إرسال التنبيهات');
      const actor = {
        role: req.member.role,
        display_name: req.member.display_name || null,
        user: req.user,
        branch_id: req.member.branch_id || null,
      };
      const alert = await staffAlertsService.createNote(db, req.member.shop_id, req.body || {}, actor);
      const shopDoc = await db.get('shops', req.member.shop_id);
      if (shopDoc && ctx.notifier && typeof ctx.notifier.baristaNote === 'function') {
        ctx.notifier.baristaNote(shopDoc, alert).catch(() => {});
      }
      auditService.log(db, req.member, 'staff_alert.create', `${alert.target}:${alert.message.slice(0, 60)}`).catch(() => {});
      res.status(201).json(alert);
    })
  );

  r.post(
    '/staff-alerts/:id/resolve',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إنهاء التنبيهات');
      const out = await staffAlertsService.resolve(db, req.member.shop_id, req.params.id, req.member);
      auditService.log(db, req.member, 'staff_alert.resolve', req.params.id).catch(() => {});
      res.json(out);
    })
  );

  // ---------- محادثات الترابيزات (نداء الويتر نصيًا) — الموظف بصلاحية الطلبات أو المالك ----------
  r.get(
    '/chats',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال المحادثات');
      res.json(await chatService.listOpen(db, req.member.shop_id));
    })
  );

  r.get(
    '/chats/:id/messages',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال المحادثات');
      const s = await db.get('chat_sessions', req.params.id);
      if (!s || s.shop_id !== req.member.shop_id) throw new HttpError(404, 'NOT_FOUND', 'المحادثة غير موجودة');
      const msgs = await chatService.messagesSince(db, req.params.id, req.query.since);
      res.json({ session: chatService.viewSession(s), messages: msgs });
    })
  );

  r.post(
    '/chats/:id/reply',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية الرد على المحادثات');
      const msg = await chatService.sendStaffMessage(db, req.member.shop_id, req.params.id, req.user, req.body && req.body.body);
      res.status(201).json(msg);
    })
  );

  r.post(
    '/chats/:id/seen',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال المحادثات');
      res.json(await chatService.markSeen(db, req.member.shop_id, req.params.id));
    })
  );

  // إغلاق الجلسة بعد محاسبة الزبون ومغادرته — حذف نهائي للجلسة ورسائلها، والتالية تبدأ جديدة
  r.post(
    '/chats/:id/close',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية إغلاق المحادثات');
      const out = await chatService.closeSession(db, req.member.shop_id, req.params.id);
      auditService.log(db, req.member, 'chat.close', req.params.id).catch(() => {});
      res.json(out);
    })
  );

  // ---------- نداءات الويتر بضغطة واحدة — الموظف بصلاحية الطلبات أو المالك ----------
  r.get(
    '/waiter-calls',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال النداءات');
      res.json(await waiterService.listActive(db, req.member.shop_id));
    })
  );

  // «قادم إليك» — الزبون يرى رسالة الطمأنة فورًا
  r.post(
    '/waiter-calls/:id/acknowledge',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال النداءات');
      const out = await waiterService.acknowledge(db, req.member.shop_id, req.params.id, req.user);
      auditService.log(db, req.member, 'waiter.acknowledge', `طاولة ${out.table_number}`).catch(() => {});
      res.json(out);
    })
  );

  // «تمت الخدمة» — إتمام الخدمة وحذف النداء نهائيًا
  r.post(
    '/waiter-calls/:id/complete',
    h(async (req, res) => {
      requirePerm(req, 'orders', 'لا تملك صلاحية استقبال النداءات');
      const out = await waiterService.complete(db, req.member.shop_id, req.params.id);
      auditService.log(db, req.member, 'waiter.complete', req.params.id).catch(() => {});
      res.json(out);
    })
  );

  // ---------- المنيو (مالك فقط) ----------
  r.get(
    '/menu',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      res.json(await menuService.listFull(db, req.member.shop_id));
    })
  );

  r.post(
    '/categories',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      res.status(201).json(await menuService.createCategory(db, req.member.shop_id, req.body || {}));
    })
  );
  r.put(
    '/categories/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      res.json(await menuService.updateCategory(db, req.member.shop_id, req.params.id, req.body || {}));
    })
  );
  r.delete(
    '/categories/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      await menuService.deleteCategory(db, req.member.shop_id, req.params.id);
      res.json({ ok: true });
    })
  );

  r.post(
    '/items',
    h(async (req, res) => {
      requirePerm(req, 'prices', 'إنشاء أصناف بأسعار يحتاج صلاحية الأسعار');
            const created = await menuService.createItem(db, req.member.shop_id, req.body || {});
      auditService.log(db, req.member, 'item.create', (req.body && req.body.name) || '').catch(() => {});
      res.status(201).json(created);
    })
  );
  r.put(
    '/items/:id',
    h(async (req, res) => {
      // تحديث بلا لمس السعر = صلاحية منيو؛ لمس السعر يحتاج صلاحية أسعار (قبول F-12)
      const body = req.body || {};
      requirePermDeep(req, 'menu', ['price'], body);
      const upd = await menuService.updateItem(db, req.member.shop_id, req.params.id, body);
      auditService.log(db, req.member, 'item.update', (body && body.name) || req.params.id).catch(() => {});
      res.json(upd);
    })
  );
  r.delete(
    '/items/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu');
            await menuService.deleteItem(db, req.member.shop_id, req.params.id);
      auditService.log(db, req.member, 'item.delete', req.params.id).catch(() => {});
      res.json({ ok: true });
    })
  );

  r.post(
    '/items/:id/groups',
    h(async (req, res) => {
      const body = req.body || {};
      if ((body.options || []).some((o) => Number(o && o.price_delta) !== 0)) requirePerm(req, 'prices', 'خيارات بفروق أسعار تحتاج صلاحية الأسعار');
      else requirePerm(req, 'menu');
      res.status(201).json(await menuService.saveGroup(db, req.member.shop_id, req.params.id, null, body));
    })
  );
  r.put(
    '/groups/:id',
    h(async (req, res) => {
      const body = req.body || {};
      if ((body.options || []).some((o) => Number(o && o.price_delta) !== 0)) requirePerm(req, 'prices', 'خيارات بفروق أسعار تحتاج صلاحية الأسعار');
      else requirePerm(req, 'menu');
      const group = await menuService.mustOwn(db, 'option_groups', req.params.id, req.member.shop_id);
      res.json(await menuService.saveGroup(db, req.member.shop_id, group.item_id, req.params.id, body));
    })
  );
  r.delete(
    '/groups/:id',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      await menuService.deleteGroup(db, req.member.shop_id, req.params.id);
      res.json({ ok: true });
    })
  );

  r.post(
    '/telegram/link-code',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => 'telegram-link:' + req.member.shop_id }),
    h(async (req, res) => {
      ownerOnly(req);
      res.set('cache-control', 'no-store');
      res.json(await telegramLink.issue(db, env, req.member.shop_id));
    })
  );

  // ربط محادثة عضو الفريق بحسابه — الكاشير يستقبل إشعارات نقاط الولاء على تيليجرام
  r.post(
    '/telegram/staff-link-code',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => 'telegram-staff-link:' + req.member.shop_id + ':' + req.user.id }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      res.json(await telegramLink.issueForMember(db, env, req.member.shop_id, req.user.id));
    })
  );

  r.get(
    '/telegram/staff-status',
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      res.json({ linked: req.member.telegram_verified === true && Boolean(req.member.telegram_chat_id) });
    })
  );

  // ---------- الإعدادات + رفع الصور (مالك فقط) ----------
  r.get(
    '/settings',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await shopsService.byId(db, req.member.shop_id);
      res.json(moneyView.of('shops', shop));
    })
  );
  // ---------- الدومين المخصص (MKT-02) — مالك بصلاحية settings ----------
  r.get(
    '/domain',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await shopsService.byId(db, req.member.shop_id);
      res.json({ custom_domain: shop.custom_domain ?? null, domain_status: shop.domain_status ?? null, domain_token: shop.domain_token ?? null });
    })
  );
  r.put(
    '/domain',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      // update يعيد الوثيقة بعد الكتابة — لا قراءة إضافية (DEAD-07)
      const shop = await domainsService.setDomain(db, req.member.shop_id, (req.body || {}).domain);
      auditService.log(db, req.member, 'domain.set', shop.custom_domain || 'cleared').catch(() => {});
      res.json({ custom_domain: shop.custom_domain, domain_status: shop.domain_status, domain_token: shop.domain_token });
    })
  );
  r.post(
    '/domain/verify',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => 'dverify:' + req.member.shop_id }),
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await domainsService.verifyDomain(db, req.member.shop_id);
      const attached = await domainsService.attachToVercel(env, shop.custom_domain);
      auditService.log(db, req.member, 'domain.verify', shop.custom_domain).catch(() => {});
      res.json({ custom_domain: shop.custom_domain, domain_status: shop.domain_status, vercel_attached: attached });
    })
  );

  r.put(
    '/settings',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const saved = await shopsService.updateSettings(db, req.member.shop_id, req.body || {});
      auditService.log(db, req.member, 'settings.update', Object.keys(req.body || {}).join(', ')).catch(() => {});
      res.json(moneyView.of('shops', saved));
    })
  );

  // ---------- إعداد المقهى في خطوات (البند 3): هوية ← ساعات ← منيو CSV ← نشر ----------
  r.get(
    '/onboarding',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await shopsService.byId(db, req.member.shop_id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const items = await db.query('items', [{ field: 'shop_id', value: shop.id }]);
      const menuCount = items.filter((i) => i.available !== false).length;
      const identity = shop.tax_percent !== undefined && shop.tax_percent !== null;
      const hours = shop.hours !== undefined;
      const menu = menuCount > 0;
      res.json({
        published: shop.published === true,
        url: shop.published === true ? `/${shop.slug}` : null,
        shop: {
          name: shop.name,
          slug: shop.slug,
          currency: shop.currency || 'EGP',
          tax_percent: shop.tax_percent ?? null,
          hours: shop.hours ?? null,
          table_count: shop.table_count ?? null,
        },
        steps: { identity, hours, menu },
        menu_items: menuCount,
        missing: [!identity && 'tax_percent', !hours && 'hours', !menu && 'menu'].filter(Boolean),
      });
    })
  );

  r.post(
    '/onboarding/publish',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const shop = await shopsService.byId(db, req.member.shop_id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      if (shop.published === true) {
        res.json({ published: true, url: `/${shop.slug}` });
        return;
      }
      const items = await db.query('items', [{ field: 'shop_id', value: shop.id }]);
      const missing = [];
      if (shop.tax_percent === undefined || shop.tax_percent === null) missing.push('tax_percent');
      if (shop.hours === undefined) missing.push('hours');
      if (!items.some((i) => i.available !== false)) missing.push('menu');
      if (missing.length) {
        throw new HttpError(409, 'ONBOARDING_INCOMPLETE', 'أنجز باقي الخطوات قبل نشر المنيو', { missing });
      }
      await db.update('shops', shop.id, { published: true, published_at: Date.now() });
      menuService.invalidateCache(db, shop.id);
      auditService.log(db, req.member, 'shop.publish', shop.slug).catch(() => {});
      res.json({ published: true, url: `/${shop.slug}` });
    })
  );

  // ---------- طرق الدفع عند الكاشير (مستوى المحل) ----------
  // القراءة لأي موظف عنده orders (شاشة البيع محتاجة القائمة)، والتعديل لصاحب صلاحية payments.
  // المالك بيمر دائمًا. كل تعديل بيتسجل في الأوديت قبل/بعد.
  r.get(
    '/payment-methods',
    h(async (req, res) => {
      requirePerm(req, 'orders');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const methods = pmMethods.shopList(shop).sort((a, b) => a.sort - b.sort);
      res.json({ methods, can_edit: hasPerm(req, 'payments'), is_default: !(Array.isArray(shop.payment_methods) && shop.payment_methods.length) });
    })
  );
  r.put(
    '/payment-methods',
    h(async (req, res) => {
      requirePerm(req, 'payments');
      const shop = await shopsService.byId(db, req.member.shop_id);
      const before = pmMethods.shopList(shop).sort((a, b) => a.sort - b.sort);
      const methods = pmMethods.normalizeList((req.body || {}).methods, { requireCash: true });
      const saved = await shopsService.setPaymentMethods(db, req.member.shop_id, methods);
      await auditService
        .log(db, req.member, 'shop.payment_methods', `methods=${saved.length}`, {
          entity: 'shop',
          entity_id: req.member.shop_id,
          before: before.map((m) => ({ id: m.id, kind: m.kind, enabled: m.enabled, sort: m.sort })),
          after: saved.map((m) => ({ id: m.id, kind: m.kind, enabled: m.enabled, sort: m.sort })),
        })
        .catch(() => {});
      res.json({ methods: saved });
    })
  );

  r.post(
    '/uploads',
    rateLimit({ windowMs: 60000, max: 30, keyFn: (req) => 'upload:' + req.member.shop_id }),
    h(async (req, res) => {
      // item photos come from the menu editor (menu perm), the logo from settings
      if (!hasPerm(req, 'menu') && !hasPerm(req, 'settings')) requirePerm(req, 'menu');
      const parsed = parseDataUrl(req.body && req.body.dataUrl);
      if (!parsed) throw new HttpError(400, 'INVALID_IMAGE', 'الصورة لازم تكون JPG أو PNG أو WebP وحجمها لحد 3MB');
      const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${parsed.mime.split('/')[1]}`;
      const url = await db.saveImage(req.member.shop_id, filename, parsed.data ? Buffer.from(parsed.data, 'base64') : parsed.buffer, parsed.mime);
      res.status(201).json({ url });
    })
  );

  // ---------- توليد صورة صنف بالذكاء الاصطناعي من الاسم (D7) — صلاحية menu + حصة يومية ----------
  r.post(
    '/items/:id/generate-image',
    rateLimit({ windowMs: 60000, max: 12, keyFn: (req) => 'imgen:' + ((req.member && req.member.shop_id) || req.ip || 'x') }),
    h(async (req, res) => {
      requirePerm(req, 'menu');
      const item = await db.get('items', req.params.id);
      // 404 واحد للحالتين: الصنف مش موجود، أو مش بتاع المحل — بلا كشف وجود
      if (!item || item.shop_id !== req.member.shop_id) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود');
      const cat = item.category_id ? await db.get('categories', item.category_id) : null;
      // نصيب الكافيه النهارده = ميزانية المنصة اليومية ÷ عدد الكافيهات المشتركة
      const perShop = (await aiQuota.imageLimits(db, env)).perShop;
      const img = await aiQuota.withQuota(
        db,
        aiQuota.scopesFor.image(env, req.member.shop_id, perShop),
        () =>
          aiImageProviders.generateItemImage({
            prompt: aiService.itemImagePrompt({
              name: item.name,
              name_en: item.name_en,
              description: item.description,
              category: cat ? cat.name : null,
            }),
            env,
            geminiFallback: env.GEMINI_API_KEY
              ? () =>
                  aiService.generateItemImage({
                    name: item.name,
                    name_en: item.name_en,
                    description: item.description,
                    category: cat ? cat.name : null,
                    apiKey: env.GEMINI_API_KEY,
                    model: env.GEMINI_IMAGE_MODEL || aiService.DEFAULT_IMAGE_MODEL,
                  })
              : null,
          }),
        { skip: !aiImageProviders.activeProviders(env).length && !env.GEMINI_API_KEY }
      );
      const buffer = Buffer.from(img.data, 'base64');
      if (!buffer.length) throw new HttpError(502, 'AI_BAD_IMAGE', 'صورة غير صالحة من الخدمة');
      const ext = (img.mime.split('/')[1] || 'png').replace(/[^\w]/g, '') || 'png';
      const filename = `ai-${item.id}-${Date.now()}.${ext}`;
      const url = await db.saveImage(req.member.shop_id, filename, buffer, img.mime);
      await db.update('items', item.id, { photo_url: url });
      auditService.log(db, req.member, 'item.image_ai', item.name).catch(() => {});
      res.json({ photo_url: url });
    })
  );

  // ---------- ترجمة المنيو AI (A-01): اقتراح للمراجعة — بلا كتابة في القاعدة ----------
  r.post(
    '/menu/translate',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => 'translate:' + req.member.shop_id }),
    h(async (req, res) => {
      requirePerm(req, 'menu');
      const full = await menuService.listFull(db, req.member.shop_id);
      const proposal = await aiQuota.withQuota(db, aiQuota.scopesFor.translate(env, req.member.shop_id), () =>
        aiService.translateMenu({
          items: full.items,
          categories: full.categories,
          ...aiService.providersFromEnv(env),
        }),
        { skip: !aiService.isConfigured(env) }
      );
      res.json(proposal);
    })
  );

  // ---------- التحليلات (D6) — مالك فقط (بيانات مالية وتشغيلية) ----------
  r.get('/analytics', h(async (req, res) => {
    financeRead(req);
    const [data, shop] = await Promise.all([
      analyticsService.shopAnalytics(db, req.member.shop_id, req.query.days, req.member.branch_id || null),
      shopsService.byId(db, req.member.shop_id),
    ]);
    res.json({ ...data, currency: (shop && shop.currency) || 'EGP' });
  }));

  // فتحات المنيو ومسحات الـQR جنب الطلبات. العدّ على مستوى المحل كله، فالمدير
  // المقيّد بفرع مابياخدش رقم فروع غيره (null واللوحة بتخفي القسم).
  r.get('/analytics/views', h(async (req, res) => {
    financeRead(req);
    res.set('cache-control', 'no-store');
    if (req.member.branch_id) return res.json({ views: null });
    const shop = await shopsService.byId(db, req.member.shop_id);
    res.json({ views: await menuViews.summary(db, req.member.shop_id, { days: req.query.days, tz: tzLib.shopTz(shop) }) });
  }));

  // ---------- سجل زيارات الزباين — مالك فقط ----------
  const visitsLimit = (prefix, max) =>
    rateLimit({ windowMs: 60000, max, keyFn: (req) => `${prefix}:${(req.member && req.member.shop_id) || req.ip}` });
  r.get('/visits', visitsLimit('visits', 60), h(async (req, res) => {
    ownerOnly(req);
    res.set('cache-control', 'no-store');
    const shop = await shopsService.byId(db, req.member.shop_id);
    const { from, to, limit, cursor } = req.query;
    res.json(await visitsService.list(db, shop, { from, to, limit, cursor: decodeCursor(cursor) }));
  }));
  r.get('/visits/export', visitsLimit('visits-export', 10), h(async (req, res) => {
    ownerOnly(req);
    const shop = await shopsService.byId(db, req.member.shop_id);
    await visitsService.streamCsv(db, env, res, shop, req.query);
  }));

  // ---------- نسخة احتياطية JSON (D6) — مالك فقط ----------
  // ---------- سجل التدقيق (D8) — مالك فقط ----------
  r.get('/audit', h(async (req, res) => {
    ownerOnly(req);
    res.json(await auditService.listForShop(db, req.member.shop_id, 100));
  }));

  // ---------- الدعم: تذاكر صاحب الكافيه (المرحلة 3) ----------
  // الملاحظات الداخلية بتتشال في الخادم (services/support.js) قبل ما توصل هنا.
  const supportKey = (prefix) => (req) => `${prefix}:${(req.member && req.member.shop_id) || req.ip}`;

  r.get('/support/tickets', h(async (req, res) => {
    ownerOnly(req);
    const [tickets, counts] = await Promise.all([
      supportService.listTickets(db, { shopId: req.member.shop_id, status: req.query.status, limit: req.query.limit }),
      supportService.countsForShop(db, req.member.shop_id),
    ]);
    res.json({ tickets, counts });
  }));

  r.post(
    '/support/tickets',
    rateLimit({ windowMs: 60 * 60 * 1000, max: 10, keyFn: supportKey('support-new') }),
    h(async (req, res) => {
      ownerOnly(req);
      const shop = await db.get('shops', req.member.shop_id);
      if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'المحل غير موجود');
      const ticket = await supportService.createTicket(db, {
        shop,
        user: req.user,
        subject: req.body && req.body.subject,
        body: req.body && req.body.body,
      });
      await auditService.log(db, req.member, 'support.ticket.create', ticket.subject).catch(() => {});
      res.status(201).json(ticket);
    })
  );

  r.get('/support/tickets/:id', h(async (req, res) => {
    ownerOnly(req);
    res.json(await supportService.getForShop(db, req.member.shop_id, req.params.id));
  }));

  r.post(
    '/support/tickets/:id/messages',
    rateLimit({ windowMs: 60 * 60 * 1000, max: 60, keyFn: supportKey('support-reply') }),
    h(async (req, res) => {
      ownerOnly(req);
      const out = await supportService.replyAsOwner(db, {
        shopId: req.member.shop_id,
        ticketId: req.params.id,
        user: req.user,
        body: req.body && req.body.body,
      });
      await auditService.log(db, req.member, 'support.ticket.reply', out.ticket.subject).catch(() => {});
      res.status(201).json(out);
    })
  );

  // ---------- ويب هوكس المستأجر (المرحلة 3): حدث order.created موقّع ----------
  r.get('/webhooks', h(async (req, res) => {
    ownerOnly(req);
    res.json(await webhooksService.viewForShop(db, req.member.shop_id));
  }));

  r.put('/webhooks', h(async (req, res) => {
    ownerOnly(req);
    const out = await webhooksService.saveEndpoint(db, req.member.shop_id, {
      url: req.body && req.body.url,
      active: !req.body || req.body.active !== false,
    }, { env });
    await auditService.log(db, req.member, 'webhook.save', out.url).catch(() => {});
    res.json(await webhooksService.viewForShop(db, req.member.shop_id));
  }));

  r.delete('/webhooks', h(async (req, res) => {
    ownerOnly(req);
    const out = await webhooksService.removeEndpoint(db, req.member.shop_id);
    if (out.removed) await auditService.log(db, req.member, 'webhook.delete', 'removed').catch(() => {});
    res.json(await webhooksService.viewForShop(db, req.member.shop_id));
  }));

  r.post('/webhooks/rotate', h(async (req, res) => {
    ownerOnly(req);
    await webhooksService.rotateSecret(db, req.member.shop_id);
    await auditService.log(db, req.member, 'webhook.rotate', 'secret').catch(() => {});
    res.json(await webhooksService.viewForShop(db, req.member.shop_id));
  }));

  r.post('/webhooks/test', h(async (req, res) => {
    ownerOnly(req);
    const shop = await db.get('shops', req.member.shop_id);
    const doc = await webhooksService.sendTest(db, env, { shop, fetchImpl: ctx.fetchImpl || null });
    res.json(doc);
  }));

  // سجل جلسات دعم المنصة على المحل: مين دخل، إمتى، وكام دقيقة
  r.get('/support/access', h(async (req, res) => {
    ownerOnly(req);
    res.json(await impersonation.listForShop(db, req.member.shop_id, req.query.limit));
  }));

  r.get('/export', h(async (req, res) => {
    ownerOnly(req);
    const data = await shopsService.exportShop(db, req.member.shop_id);
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    res.set('content-disposition', `attachment; filename="shop-${data.shop.slug || 'export'}-${stamp}.json"`);
    res.json(data);
  }));

  // Discounts are shop-wide: branch-scoped staff cannot change them.
  function discountManage(req) {
    requirePerm(req, 'finance_manage');
    if (req.member.role !== 'owner' && req.member.branch_id) throw new HttpError(403, 'BRANCH_SCOPE', 'أكواد الخصم تخص جميع الفروع');
  }
  // ---------- أكواد الخصم (F-06) ----------
  r.get('/discounts', h(async (req, res) => {
    discountManage(req);
    res.json(await discountsService.listForShop(db, req.member.shop_id));
  }));

  r.post('/discounts', h(async (req, res) => {
    discountManage(req);
    const d = await discountsService.create(db, req.member.shop_id, req.body || {});
    auditService.log(db, req.member, 'discount.create', (req.body && req.body.code) || '').catch(() => {});
    res.status(201).json(d);
  }));

  r.delete('/discounts/:id', h(async (req, res) => {
    discountManage(req);
    await discountsService.remove(db, req.member.shop_id, req.params.id);
    res.json({ ok: true });
  }));

  // ---------- استهلاك الخطة (BIZ-02) للعرض في اللوحة ----------
  r.get('/usage', h(async (req, res) => {
    ownerOnly(req);
    const shop = await shopsService.byId(db, req.member.shop_id);
    const settings = await adminService.getSettings(db);
    const items = await db.query('items', [{ field: 'shop_id', value: req.member.shop_id }]);
    const ordersThisMonth = await ordersService.monthOrderCount(db, shop || req.member.shop_id);
    const limits = plansLib.limits(shop, settings);
    res.json({
      plan: (shop && shop.plan) || 'free',
      plan_id: limits.plan,
      plan_name: { ar: limits.plan_name_ar, en: limits.plan_name_en },
      items_used: items.filter((i) => i.available !== false).length,
      item_limit: limits.items,
      orders_this_month: ordersThisMonth,
      order_limit: limits.orders_per_month,
      staff_limit: limits.staff,
      modules: limits.modules,
      unlimited: limits.unlimited,
      delivery_fee: (shop && shop.delivery_fee) || 0,
      monthly_price: branchPlans.shopMonthlyPrice(shop, settings),
      branch_limit: branchPlans.branchLimit(shop),
      branches_used: (await db.query('branches', [{ field: 'shop_id', value: req.member.shop_id }])).length,
    });
  }));

  // ---------- تصدير الطلبات CSV (ECO-02) — مالك فقط ----------
  r.get('/orders/export', h(async (req, res) => {
    financeRead(req);
    // the export used to reuse the live list and silently stopped at the latest 100 orders
    const from = Number(req.query.from) || 0;
    const to = Number(req.query.to) || Infinity;
    const branchId = req.member.branch_id || null;
    await streamOrdersCsv({ db, env, res, shopId: req.member.shop_id, from, to, branchId });
  }));

  // ---------- الموظفين (مالك فقط) ----------
  r.get(
    '/staff',
    h(async (req, res) => {
      ownerOnly(req);
      res.json(await shopsService.listStaff(db, req.member.shop_id));
    })
  );
  r.post(
    '/staff',
    h(async (req, res) => {
      ownerOnly(req);
      const body = req.body || {};
      res.status(201).json(await shopsService.addStaff(db, req.member.shop_id, {
        email: body.email,
        password: body.password,
        phone: body.phone,
        display_name: body.display_name,
        role: body.role,
        branch_id: body.branch_id,
      }));
      auditService.log(db, req.member, 'staff.create', (req.body && req.body.email) || '').catch(() => {});
    })
  );
  r.put(
    '/staff/:userId',
    h(async (req, res) => {
      ownerOnly(req);
      const out = await shopsService.updateStaff(db, req.member.shop_id, req.params.userId, req.body || {});
      auditService.log(db, req.member, 'staff.update', req.params.userId).catch(() => {});
      res.json(out);
    })
  );
  r.post(
    '/staff/:userId/reset-password',
    h(async (req, res) => {
      ownerOnly(req);
      const out = await shopsService.resetStaffPassword(db, req.member.shop_id, req.params.userId, req.body && req.body.password);
      auditService.log(db, req.member, 'staff.password_reset', req.params.userId).catch(() => {});
      res.json(out);
    })
  );
  r.delete(
    '/staff/:userId',
    h(async (req, res) => {
      ownerOnly(req);
      await shopsService.removeStaff(db, req.member.shop_id, req.params.userId);
      auditService.log(db, req.member, 'staff.delete', req.params.userId).catch(() => {});
      res.json({ ok: true });
    })
  );

  // ---------- مصفوفة صلاحيات الموظفين (F-12) — المالك فقط ----------
  r.put(
    '/staff/:userId/perms',
    h(async (req, res) => {
      ownerOnly(req);
            const out = await shopsService.setStaffPerms(db, req.member.shop_id, req.params.userId, req.body || {});
      auditService.log(db, req.member, 'staff.perms', JSON.stringify(req.body || {})).catch(() => {});
      res.json(out);
    })
  );

  // ---------- الفروع (F-04) — صلاحية الإعدادات ----------
  r.get(
    '/branch-plan',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const [shop, settings, rows] = await Promise.all([
        shopsService.byId(db, req.member.shop_id),
        adminService.getSettings(db),
        db.query('branches', [{ field: 'shop_id', value: req.member.shop_id }]),
      ]);
      const plan = branchPlans.planInfo(shop, settings, rows.length);
      res.json({
        ...plan,
        monthly_price: moneyView.optional(plan.monthly_price),
        prices: Object.fromEntries(Object.entries(plan.prices || {}).map(([k, v]) => [k, moneyView.optional(v)])),
      });
    })
  );
  r.get(
    '/branches',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      res.json(await branchesService.listForShop(db, req.member.shop_id));
    })
  );
  r.post(
    '/branches',
    h(async (req, res) => {
      requirePerm(req, 'settings');
            const br = await branchesService.create(db, req.member.shop_id, req.body || {});
      auditService.log(db, req.member, 'branch.create', (req.body && req.body.name) || '').catch(() => {});
      res.status(201).json(br);
    })
  );
  r.put(
    '/branches/:id',
    h(async (req, res) => {
      requirePerm(req, 'settings');
            const brp = await branchesService.patchBranch(db, req.member.shop_id, req.params.id, req.body || {});
      auditService.log(db, req.member, 'branch.update', req.params.id).catch(() => {});
      res.json(brp);
    })
  );
  r.delete(
    '/branches/:id',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const brd = await branchesService.remove(db, req.member.shop_id, req.params.id);
      auditService.log(db, req.member, 'branch.delete', req.params.id).catch(() => {});
      res.json(brd);
    })
  );

  // ---------- استيراد منيو CSV (F-13) — قالب + رفع بمعاينة؛ الإنشاء بأسعار يحتاج صلاحية الأسعار ----------
  r.get(
    '/menu/import-template',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      res.set('content-type', 'text/csv; charset=utf-8');
      res.set('content-disposition', 'attachment; filename="menu-template.csv"');
      res.send('\uFEFFname,name_en,price,category,description,calories,weight_g,allergens,sold_out\nشاي بالنعناع,Mint Tea,15,مشروبات,شاي أخضر طازج,10,250,لا يوجد,no\n');
    })
  );
  r.post(
    '/menu/import',
    h(async (req, res) => {
      requirePerm(req, 'prices', 'الاستيراد ينشئ أصنافًا بأسعار — يحتاج صلاحية الأسعار');
      res.json(await menuService.importMenu(db, req.member.shop_id, req.body && req.body.csv, { dry_run: (req.body && req.body.dry_run) === true }));
    })
  );

  // ---------- حسابات الولاء (F-17) — صلاحية الإعدادات ----------
  // آخر تنبيهات حد المكافأة (تيليجرام) — للمالك للتحقق من وصولها
  r.get(
    '/loyalty/reward-alerts',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      const rows = await db.query('loyalty_reward_alerts', [{ field: 'shop_id', value: req.member.shop_id }]);
      res.set('cache-control', 'no-store');
      res.json(rows.sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 20));
    })
  );

  r.get(
    '/loyalty/accounts',
    h(async (req, res) => {
      requirePerm(req, 'settings');
      res.json(await loyaltyService.listAccounts(db, req.member.shop_id, 50));
    })
  );

  // ---------- استيراد المنيو بالـ AI (مالك فقط) ----------
  r.post(
    '/ai/extract-menu',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => 'extract:' + req.member.shop_id }),
    h(async (req, res) => {
      ownerOnly(req);
      const images = (req.body && req.body.images) || [];
      // صورة مش صالحة ماتستهلكش من الحصة
      if (aiService.isConfigured(env, { vision: true }) && !(Array.isArray(images) ? images : []).some((i) => aiService.parseDataUrl(i)))
        throw new HttpError(400, 'INVALID_IMAGE', 'ابعت صورة JPG أو PNG أو WebP، وأقصى حجم 3MB');
      const draft = await aiQuota.withQuota(db, aiQuota.scopesFor.extract(env, req.member.shop_id), () =>
        aiService.extractMenu({ images, ...aiService.providersFromEnv(env) }),
        { skip: !aiService.isConfigured(env, { vision: true }) }
      );
      res.json(draft);
    })
  );

  // ---------- تعديلات المنيو بالذكاء الاصطناعي: مقترحات بانتظار موافقة بشرية ----------
  // أي اقتراح بيتكتب في menu_proposals بحالة pending ومش بيلمس المنيو؛ التغيير الحقيقي
  // بيحصل في لحظة الموافقة بس، ومعاه صف في approval_log (مين، إمتى، قبل وبعد).
  const proposalActor = (req) => ({ user_id: req.user.id, user_name: req.member.display_name || req.user.email });

  r.get(
    '/ai/proposals',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : 'pending';
      res.json({ items: await menuProposals.list(db, req.member.shop_id, { status }) });
    })
  );

  // سجل الموافقات والرفض — قراءة فقط، مالوش حذف من الواجهة
  r.get(
    '/ai/approvals',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      res.json({ items: await menuProposals.approvals(db, req.member.shop_id) });
    })
  );

  // اقتراح من الذكاء الاصطناعي: بيتحول لمقترح معلّق، ما بيكتبش في المنيو
  r.post(
    '/ai/suggest',
    rateLimit({ windowMs: 60000, max: 20, keyFn: (req) => 'suggest:' + req.member.shop_id }),
    h(async (req, res) => {
      const body = req.body || {};
      requirePerm(req, 'menu');
      if (body.kind === 'price') requirePerm(req, 'prices');
      const itemId = typeof body.item_id === 'string' ? body.item_id : '';
      const item = itemId ? await db.get('items', itemId) : null;
      if (!item || item.shop_id !== req.member.shop_id) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود');
      const category = item.category_id ? await db.get('categories', item.category_id) : null;
      const shop = await db.get('shops', req.member.shop_id);
      const suggestion = await aiQuota.withQuota(
        db,
        aiQuota.scopesFor.translate(env, req.member.shop_id),
        () =>
          aiService.suggestMenuEdit({
            item,
            kind: body.kind,
            category: category ? category.name : null,
            currency: (shop && shop.currency) || 'EGP',
            ...aiService.providersFromEnv(env),
          }),
        { skip: !aiService.isConfigured(env) }
      );
      const proposal = await menuProposals.propose(
        db,
        req.member.shop_id,
        { item_id: item.id, kind: body.kind, after: suggestion.value },
        { actor: proposalActor(req), source: 'ai', note: suggestion.reason }
      );
      auditService.log(db, req.member, 'menu.proposal.suggest', `${proposal.kind}:${proposal.item_id}`).catch(() => {});
      res.status(201).json(proposal);
    })
  );

  // اقتراح يدوي (من المالك أو وكيل) — نفس بوابة الموافقة، مفيش طريق مختصر للمنيو
  r.post(
    '/ai/proposals',
    rateLimit({ windowMs: 60000, max: 60, keyFn: (req) => 'propose:' + req.member.shop_id }),
    h(async (req, res) => {
      const body = req.body || {};
      requirePerm(req, 'menu');
      if (body.kind === 'price') requirePerm(req, 'prices');
      const proposal = await menuProposals.propose(db, req.member.shop_id, body, {
        actor: proposalActor(req),
        source: 'manual',
      });
      auditService.log(db, req.member, 'menu.proposal.create', `${proposal.kind}:${proposal.item_id}`).catch(() => {});
      res.status(201).json(proposal);
    })
  );

  r.post(
    '/ai/proposals/:id/approve',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      const proposal = await db.get(menuProposals.PROPOSALS, req.params.id);
      if (!proposal || proposal.shop_id !== req.member.shop_id) throw new HttpError(404, 'NOT_FOUND', 'الاقتراح غير موجود');
      if (proposal.kind === 'price') requirePerm(req, 'prices');
      const out = await menuProposals.decide(db, req.member.shop_id, req.params.id, 'approve', proposalActor(req), {
        note: (req.body || {}).note,
      });
      auditService.log(db, req.member, 'menu.proposal.approve', `${proposal.kind}:${proposal.item_id}`).catch(() => {});
      res.json(out);
    })
  );

  r.post(
    '/ai/proposals/:id/reject',
    h(async (req, res) => {
      requirePerm(req, 'menu');
      const proposal = await db.get(menuProposals.PROPOSALS, req.params.id);
      if (!proposal || proposal.shop_id !== req.member.shop_id) throw new HttpError(404, 'NOT_FOUND', 'الاقتراح غير موجود');
      const out = await menuProposals.decide(db, req.member.shop_id, req.params.id, 'reject', proposalActor(req), {
        note: (req.body || {}).note,
      });
      auditService.log(db, req.member, 'menu.proposal.reject', `${proposal.kind}:${proposal.item_id}`).catch(() => {});
      res.json(out);
    })
  );

  // المتبقي من حصص الذكاء الاصطناعي النهارده (المالك يشوفه قبل ما يستخدم)
  r.get(
    '/ai/quota',
    h(async (req, res) => {
      res.json(await aiQuota.remainingFor(db, env, req.member.shop_id));
    })
  );

  return r;
};
