'use strict';

const express = require('express');
const { h, HttpError } = require('../lib/errors');
const { authenticate } = require('../lib/session');
const adminService = require('../services/admin');
const auditService = require('../services/audit');
const shopsService = require('../services/shops');
const ordersService = require('../services/orders');
const { streamOrdersCsv } = require('../lib/csvStream');
const { decodeCursor } = require('../lib/cursor');
const paymentRequestsService = require('../services/paymentRequests');
const analyticsService = require('../services/analytics');
const financeService = require('../services/finance');
const signupRequestsService = require('../services/signupRequests');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const billingService = require('../services/billing');
const supportService = require('../services/support');
const impersonation = require('../services/impersonation');
const tenantHealth = require('../services/tenantHealth');

module.exports = function adminRoutes(ctx) {
  const { db, env } = ctx;
  const r = express.Router();

  // ---------- حماية: أدمن المنصة فقط (+ جلسات وMFA عبر lib/session) ----------
  r.use(
    h(async (req, res, next) => {
      const { user } = await authenticate(ctx, req, { enforceMfa: true });
      if (user.role !== 'platform_admin')
        throw new HttpError(403, 'FORBIDDEN', 'هذه الصفحة لأدمن المنصة فقط');
      req.user = user;
      next();
    })
  );

  // قرايات Firestore لكل مسار على النسخة دي (من آخر cold start): بتحدد أنهي شاشة بتاكل الحصة
  r.get(
    '/read-stats',
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      res.json(require('../lib/readStats').snapshot());
    })
  );

  // ---------- مقاييس التشغيل (المرحلة 6، البند 4) ----------
  // كل الأرقام من المتخزَّن: طلبات النافذة، أحداث الاشتراك، حالة النسخ، الدفعات المعلّقة،
  // وعدّادات HTTP في الذاكرة. لا خدمة مراقبة مدفوعة ولا كرون إضافي.
  r.get('/ops/live', h(async (req, res) => {
    const opsMetrics = require('../services/opsMetrics');
    res.set('cache-control', 'no-store');
    const metrics = await opsMetrics.collect(db, {
      opsCounters: require('../lib/opsCounters'),
      windowMs: Math.min(Math.max(Number(req.query.hours) || 24, 1), 168) * 3600_000,
    });
    res.json({ metrics, alerts: opsMetrics.alertsOf(metrics) });
  }));

  r.get('/ops/daily', h(async (req, res) => {
    const opsMetrics = require('../services/opsMetrics');
    res.set('cache-control', 'no-store');
    res.json({ items: await opsMetrics.recent(db, { limit: Math.min(Number(req.query.days) || 14, 60) }) });
  }));

  // تشغيل يدوي (إثبات أن السطر والتنبيهات بيوصلوا فعلًا) — مسجَّل في التدقيق
  r.post('/ops/run', h(async (req, res) => {
    const opsMetrics = require('../services/opsMetrics');
    const out = await opsMetrics.runDaily({
      db,
      env,
      platformNotifications: ctx.platformNotifications,
      notify: !req.body || req.body.notify !== false,
    });
    await auditService.log(
      db,
      { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
      'platform.ops_run',
      `orders ${out.metrics.orders.created}, alerts ${out.alerts.length}, sent ${out.sent}`
    );
    res.json(out);
  }));

  r.get(
    '/overview',
    h(async (req, res) => {
      res.json(await adminService.overview(db));
    })
  );

  r.get(
    '/shops',
    h(async (req, res) => {
      res.json(await adminService.listShops(db, { q: req.query.q, archived: req.query.archived }));
    })
  );

  r.get('/shops/:id', h(async (req, res) => {
    res.json(await adminService.getShopDetails(db, req.params.id));
  }));

  r.patch('/shops/:id', h(async (req, res) => {
    const out = await adminService.updateShopDetails(db, req.params.id, req.body || {});
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'shop.details.update', Object.keys(req.body || {}).join(', '));
    res.json(out);
  }));

  r.get('/shops/:id/staff', h(async (req, res) => {
    res.json(await adminService.listStaff(db, req.params.id));
  }));

  r.post('/shops/:id/staff', h(async (req, res) => {
    const out = await adminService.addStaff(db, req.params.id, req.body || {});
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'staff.create', out.email);
    res.status(201).json(out);
  }));

  r.patch('/shops/:id/staff/:userId/perms', h(async (req, res) => {
    const out = await adminService.setStaffPerms(db, req.params.id, req.params.userId, req.body || {});
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'staff.perms', JSON.stringify(req.body || {}));
    res.json(out);
  }));

  r.delete('/shops/:id/staff/:userId', h(async (req, res) => {
    await adminService.removeStaff(db, req.params.id, req.params.userId);
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'staff.delete', req.params.userId);
    res.status(204).end();
  }));

  r.get('/shops/:id/finance/report', h(async (req, res) => {
    res.json(await financeService.report(db, req.params.id, null, req.query.days));
  }));

  r.get('/shops/:id/orders', h(async (req, res) => {
    res.json(await adminService.listOrders(db, req.params.id, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      limit: req.query.limit,
      offset: req.query.offset,
      cursor: decodeCursor(req.query.cursor),
    }));
  }));

  r.get('/shops/:id/orders/export', h(async (req, res) => {
    // نفس مسار المحل: سقف صريح + كتابة على دفعات بدل قراءة كل طلبات المحل مرة واحدة
    const from = Number(req.query.from) || 0;
    const to = Number(req.query.to) || Infinity;
    await streamOrdersCsv({ db, env, res, shopId: req.params.id, from, to, branchId: null });
  }));

  r.get('/shops/:id/orders/:orderId', h(async (req, res) => {
    res.json(await adminService.getOrder(db, req.params.id, req.params.orderId));
  }));

  r.post('/shops/:id/orders/:orderId/accept', h(async (req, res) => {
    const out = await ordersService.accept(db, req.params.id, req.params.orderId, req.body && req.body.eta_minutes, { role: 'platform_admin', user: req.user });
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'order.accept', req.params.orderId);
    res.json(out);
  }));

  r.post('/shops/:id/orders/:orderId/stage', h(async (req, res) => {
    const out = await ordersService.setStage(db, req.params.id, req.params.orderId, req.body && req.body.stage, { role: 'platform_admin', user: req.user });
    await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'order.stage', `${req.params.orderId}:${req.body && req.body.stage}`);
    res.json(out);
  }));

  r.post(
    '/shops',
    h(async (req, res) => {
      const b = req.body || {};
      const settings = await adminService.getSettings(db);
      if (settings.shop_creation_enabled === false) throw new HttpError(423, 'SHOP_CREATION_DISABLED', 'إنشاء المتاجر معطل مؤقتًا من إعدادات المنصة');
      const shop = await shopsService.createShop(db, {
        name: b.name,
        slug: b.slug,
        phone: b.phone,
        menu_language: b.menu_language,
        table_count: b.table_count,
        owner_email: b.owner_email,
        owner_password: b.owner_password,
        currency: b.currency,
      });
      res.status(201).json(shop);
    })
  );

  r.post(
    '/shops/:id/mark-paid',
    h(async (req, res) => {
      const months = Math.max(1, Math.min(12, Number(req.body && req.body.months) || 1));
      const settings = await adminService.getSettings(db);
      const shopDoc = await db.get('shops', req.params.id);
      const monthly = require('../lib/branchPlans').shopMonthlyPrice(shopDoc, settings);
      if (!monthly) throw new HttpError(400, 'PRICE_NOT_SET', 'الباقة ملهاش سعر محدد — اضبط أسعار الباقات أو سعر مخصص للمحل الأول');
      // سعر الباقة جاي من إعدادات المنصة بالقروش بالفعل
      const monthlyMinor = money.assertMinor(monthly, 'monthly price');
      const invoice = await ctx.payments.createInvoice({
        tenant_id: req.params.id,
        amount_minor: monthlyMinor * months,
        months,
        description: `اشتراك ${months} شهر`,
      });
      const out = await adminService.markPaid(db, req.params.id, { months, invoice });
      require('../services/subscriptionLifecycle').paymentRecorded(ctx, req.params.id, { paidUntil: out.paid_until, months }).catch(() => {});
      auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'shop.mark_paid', `${months} شهر — فاتورة ${invoice.invoice_no || ''}`).catch(() => {});
      res.json({ ...out, invoice: moneyView.of('invoices', out.invoice) });
    })
  );

  // branch package: { branch_limit, custom_price? }
  r.post(
    '/shops/:id/branch-plan',
    h(async (req, res) => {
      const out = await adminService.setBranchPlan(db, req.params.id, req.body || {});
      auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'shop.branch_plan', JSON.stringify(req.body || {})).catch(() => {});
      res.json(moneyView.of('shops', out));
    })
  );

  r.post(
    '/shops/:id/plan',
    h(async (req, res) => {
      const out = await adminService.setPlan(db, req.params.id, req.body && req.body.plan);
      await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'shop.plan', String(req.body && req.body.plan));
      res.json(moneyView.of('shops', out));
    })
  );

  // ---------- الاشتراك: الخطة والحدود والدفعات اليدوية ----------
  r.get('/shops/:id/subscription', h(async (req, res) => {
    const shop = await shopsService.byId(db, req.params.id);
    if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
    const settings = await adminService.getSettings(db);
    res.set('cache-control', 'no-store');
    res.json(billingService.present(await billingService.subscriptionSummary(db, shop, settings)));
  }));

  // تسجيل دفعة وصلت فعلًا (InstaPay/فودافون كاش/كاش/تحويل بنكي) وتمديد الفترة منها.
  // مفيش بوابة ولا خصم تلقائي: مبلغ + طريقة + مرجع + الفترة اللي بتغطيها + مين سجّلها.
  r.post('/shops/:id/payments', h(async (req, res) => {
    const out = await billingService.recordPayment(db, req.params.id, req.body || {}, req.user, ctx);
    await auditService.log(
      db,
      { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
      'shop.payment',
      `${out.id}:${out.method}:${out.amount}:${out.months}`
    );
    res.status(201).json(billingService.presentPayment(out));
  }));

  r.get('/shops/:id/payments', h(async (req, res) => {
    const rows = await billingService.listPayments(db, req.params.id, { limit: req.query.limit });
    res.set('cache-control', 'no-store');
    res.json({ items: rows.map(billingService.presentPayment) });
  }));

  // تمديد بلا فلوس (تسوية/هدية) — بيتسجل كتمديد بمبلغ صفر وسبب مكتوب
  r.post('/shops/:id/extend', h(async (req, res) => {
    const out = await billingService.extendPeriod(db, req.params.id, req.body || {}, req.user, ctx);
    await auditService.log(
      db,
      { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
      'shop.extend',
      `${out.id}:${out.months}:${out.note || ''}`
    );
    res.status(201).json(billingService.presentPayment(out));
  }));

  r.post(
    '/shops/:id/lock',
    h(async (req, res) => {
      const lk = await adminService.setLocked(db, req.params.id, Boolean(req.body && req.body.locked));
      auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, lk.locked ? 'shop.lock' : 'shop.unlock', '').catch(() => {});
      res.json(lk);
    })
  );

  r.post(
    '/shops/:id/archive',
    h(async (req, res) => {
      const ar = await adminService.setArchived(db, req.params.id, Boolean(req.body && req.body.archived));
      auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, ar.archived ? 'shop.archive' : 'shop.restore', '').catch(() => {});
      res.json(ar);
    })
  );

  r.post(
    '/shops/:id/reset-owner-password',
    h(async (req, res) => {
      const out = await adminService.resetOwnerPassword(db, req.params.id, req.body && req.body.password);
      // إجراء حساس من المنصة: يُسجَّل بلا كلمة المرور نفسها (SEC-08)
      await auditService.log(db, { shop_id: req.params.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' }, 'admin.reset_owner_password', `${out.email}${out.generated ? ' (generated)' : ''}`);
      res.json(out);
    })
  );

  r.get(
    '/settings',
    h(async (req, res) => {
      res.json(moneyView.settings(await adminService.getSettings(db)));
    })
  );

  r.put(
    '/settings',
    h(async (req, res) => {
      // بنقرأ «قبل» بنفسنا عشان سجل التدقيق يحمل الفرق الحقيقي مش مفتاح الطلب
      const before = await adminService.getSettings(db);
      const out = await adminService.updateSettings(db, req.body || {}, env);
      const { _changed, ...after } = out;
      const changed = _changed || [];
      const pick = (obj) => Object.fromEntries(changed.map((k) => [k, obj[k]]));
      // إعدادات المنصة ليست لمحل بعينه (shop_id=null) — تظهر في سجل التدقيق العام
      await auditService.log(
        db,
        { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
        'platform.settings',
        changed.join(', ') || 'no-op',
        { entity: 'platform_settings', before: pick(before), after: pick(after) }
      );
      res.json(moneyView.settings(after));
    })
  );

  // ---------- كتالوج الباقات والميزات: بيانات في القاعدة، تُعدَّل من هنا بلا نشر ----------
  r.get(
    '/plan-catalog',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      await planCatalog.ensure(db, env);
      const settings = await adminService.getSettings(db);
      res.set('cache-control', 'no-store');
      res.json({
        ...planCatalog.describe(settings),
        cache: planCatalog.statsFor(db),
        cache_ttl_ms: planCatalog.ttlOf(env),
      });
    })
  );

  r.put(
    '/plan-catalog',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      const out = await planCatalog.save(db, req.body || {}, { env });
      // تعديل الباقات إجراء منصة: بيتسجل بالفرق كامل (قبل/بعد) في سجل التدقيق
      await auditService.log(
        db,
        { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
        'platform.plan_catalog',
        out.changed.join(', '),
        { entity: 'plan_catalog', before: out.before, after: out.after }
      );
      const settings = await adminService.getSettings(db);
      res.json({ ...planCatalog.describe(settings), changed: out.changed, cache: planCatalog.statsFor(db) });
    })
  );

  r.delete(
    '/plan-catalog',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      const out = await planCatalog.reset(db, { env });
      await auditService.log(
        db,
        { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
        'platform.plan_catalog.reset',
        'reset to built-in defaults',
        { entity: 'plan_catalog', before: out.before, after: out.after }
      );
      const settings = await adminService.getSettings(db);
      res.json({ ...planCatalog.describe(settings), changed: ['reset'] });
    })
  );

  // أعلام الميزات: مفتاح عام لكل وحدة + استثناءات محلّات
  r.get(
    '/feature-flags',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      await planCatalog.ensure(db, env);
      res.set('cache-control', 'no-store');
      res.json({ modules: planCatalog.MODULE_LABELS, flags: planCatalog.flags() });
    })
  );

  r.put(
    '/feature-flags/:key',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      const out = await planCatalog.saveFlag(db, req.params.key, req.body || {}, { env });
      await auditService.log(
        db,
        { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
        'platform.feature_flag',
        req.params.key,
        { entity: 'feature_flag', entity_id: req.params.key, before: out.before, after: out.after }
      );
      res.json({ flag: out.after, flags: planCatalog.flags() });
    })
  );

  r.get(
    '/shops/:id/feature-flags',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      await planCatalog.ensure(db, env);
      const shop = await shopsService.byId(db, req.params.id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json({ shop_id: shop.id, plan: planCatalog.normalizePlanId(shop.plan), modules: planCatalog.shopModules(shop) });
    })
  );

  r.put(
    '/shops/:id/feature-flags',
    h(async (req, res) => {
      const planCatalog = require('../lib/planCatalog');
      const shop = await shopsService.byId(db, req.params.id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      const body = req.body || {};
      const patch = body.modules && typeof body.modules === 'object' ? body.modules : body;
      const changed = [];
      for (const [key, raw] of Object.entries(patch)) {
        if (!planCatalog.MODULES.includes(key)) throw new HttpError(400, 'INVALID_FLAG', `مفتاح ميزة غير معروف: ${key}`);
        const mode = raw === true || raw === 'on' ? true : raw === false || raw === 'off' ? false : null;
        const out = await planCatalog.setShopFlag(db, shop.id, key, mode, { env });
        changed.push(key);
        await auditService.log(
          db,
          { shop_id: shop.id, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
          'shop.feature_flag',
          `${key}:${mode === null ? 'inherit' : mode ? 'on' : 'off'}`,
          { entity: 'feature_flag', entity_id: key, before: out.before, after: out.after }
        );
      }
      if (!changed.length) throw new HttpError(400, 'NOTHING_TO_SAVE', 'مفيش أي ميزة في الطلب');
      const fresh = await shopsService.byId(db, shop.id);
      res.json({ shop_id: shop.id, changed, modules: planCatalog.shopModules(fresh) });
    })
  );

  // سجل انتقالات الاشتراك (trial → active → grace → suspended) للمحل
  r.get(
    '/shops/:id/subscription-events',
    h(async (req, res) => {
      const lifecycle = require('../services/subscriptionLifecycle');
      const shop = await shopsService.byId(db, req.params.id);
      if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
      res.set('cache-control', 'no-store');
      res.json({ items: await lifecycle.listEvents(db, shop.id, req.query.limit) });
    })
  );

  // تشغيل دورة الحياة يدويًا (الكرون اليومي بيعملها كمان) — بلا أي اختبار حمل
  r.post(
    '/subscriptions/sweep',
    h(async (req, res) => {
      const lifecycle = require('../services/subscriptionLifecycle');
      const out = await lifecycle.sweep(ctx, { notify: req.body && req.body.notify !== false });
      await auditService.log(
        db,
        { shop_id: null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
        'platform.subscription_sweep',
        `scanned ${out.scanned}, transitions ${out.transitions.length}, reminders ${out.reminders}`
      );
      res.json(out);
    })
  );

  r.get('/payment-requests', h(async (req, res) => {
    res.json(await paymentRequestsService.listPaymentRequests(db, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      shop_id: typeof req.query.shop_id === 'string' ? req.query.shop_id : undefined,
    }, { limit: req.query.limit, offset: req.query.offset }));
  }));

  r.get('/payment-requests/stale', h(async (req, res) => {
    res.json(await ctx.platformNotifications.listStalePaymentRequests({ limit: req.query.limit, offset: req.query.offset }));
  }));

  // ---------- تحليلات المنصة للوح الأدمن (لوحات القيادة) — كل الأرقام خادمية ----------
  r.get('/analytics/summary', h(async (req, res) => {
    res.json(await analyticsService.platformAnalytics(db, req.query.days));
  }));

  r.post('/notifications/fcm-token', h(async (req, res) => {
    const token = await ctx.platformNotifications.registerFcmToken(req.user.id, req.body?.token, req.body?.platform || 'android');
    res.status(201).json(token);
  }));

  r.get('/notifications', h(async (req, res) => {
    res.json(await ctx.platformNotifications.list(req.user.id, { limit: req.query.limit, offset: req.query.offset }));
  }));

  r.post('/notifications/read-all', h(async (req, res) => {
    res.json(await ctx.platformNotifications.markAllRead(req.user.id));
  }));

  r.post('/notifications/:id/read', h(async (req, res) => {
    res.json(await ctx.platformNotifications.markRead(req.user.id, req.params.id));
  }));

  // ---------- طلبات تسجيل الحسابات الجديدة من الزوار ----------
  r.get('/signup-requests', h(async (req, res) => {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const items = await signupRequestsService.listRequests(db, { status });
    res.json({ items });
  }));

  r.post('/signup-requests/:id/review', h(async (req, res) => {
    const b = req.body || {};
    const out = await signupRequestsService.reviewRequest(db, req.params.id, {
      decision: b.decision,
      reviewerId: req.user.id,
      slug: b.slug,
      name: b.name,
      table_count: b.table_count,
      phone: b.phone,
      reason: b.reason,
      env,
      platformNotifications: ctx.platformNotifications,
    });
    auditService.log(
      db,
      { shop_id: out.shop ? out.shop.id : null, user_id: req.user.id, email: req.user.email, role: 'platform_admin' },
      `signup.${b.decision}`,
      out.request ? out.request.username_normalized : req.params.id
    ).catch(() => {});
    res.json(out);
  }));

  // ---------- ربط تيليجرام وإشعارات المتصفح للسوبر أدمن ----------
  r.post('/telegram/link', h(async (req, res) => {
    res.json(await adminService.issueAdminTelegramLink(db, env));
  }));

  r.get('/push/vapid-key', (req, res) => {
    res.json({ public_key: require('../lib/pushKeys').resolve(env)?.publicKey || null });
  });

  r.post('/push/subscribe', h(async (req, res) => {
    const sub = req.body || {};
    if (!sub.endpoint || typeof sub.endpoint !== 'string' || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      throw new HttpError(400, 'INVALID_SUBSCRIPTION', 'بيانات اشتراك الإشعارات غير صالحة');
    }
    const crypto = require('crypto');
    const id = 'psub_adm_' + crypto.createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 24);
    await db.set('push_subscriptions', id, {
      id,
      shop_id: '__platform_admin__',
      user_id: req.user.id,
      role: 'platform_admin',
      endpoint: sub.endpoint,
      keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
      created_at: Date.now(),
    });
    res.status(201).json({ ok: true });
  }));

  r.get('/payment-requests/:id/escalation-whatsapp', h(async (req, res) => {
    const request = await db.get('payment_requests', req.params.id);
    if (!request) throw new HttpError(404, 'NOT_FOUND', 'طلب الدفع غير موجود');
    res.json({ url: ctx.platformNotifications.whatsappEscalationUrl(request) });
  }));

  r.post('/payment-requests/:id/review', h(async (req, res) => {
    const decision = req.body?.decision;
    const out = await paymentRequestsService.reviewPaymentRequest(db, req.params.id, decision, req.user.id, req.body?.reason);
    if (decision === 'approved') {
      const tier = Number(out.branch_limit) || 0;
      const paidMinor = money.parse(out.amount);
      if (paidMinor === null) throw new HttpError(409, 'PRICE_NOT_SET', 'سعر الباقة غير صحيح');
      const invoice = await ctx.payments.createInvoice({
        tenant_id: out.shop_id,
        amount_minor: paidMinor,
        months: 1,
        description: tier > 1 ? `اشتراك شهر — باقة ${tier} فروع` : 'اشتراك شهر',
      });
      await adminService.markPaid(db, out.shop_id, { months: 1, invoice });
      require('../services/subscriptionLifecycle').paymentRecorded(ctx, out.shop_id, { paidUntil: undefined, months: 1 }).catch(() => {});
      // paying for a different package switches the cafe to it
      if (tier >= 1) {
        const shopDoc = await db.get('shops', out.shop_id);
        if (shopDoc && require('../lib/branchPlans').branchLimit(shopDoc) !== tier)
          await adminService.setBranchPlan(db, out.shop_id, { branch_limit: tier, custom_price: tier <= 3 ? null : undefined });
      }
    }
    ctx.platformNotifications.notifyAdmins('payment_reviewed', out).catch(() => {});
    res.json({ ...out, invoice: out.invoice ? moneyView.of('invoices', out.invoice) : undefined });
  }));

  r.get('/payment-requests/:id/proof', h(async (req, res) => {
    const request = await db.get('payment_requests', req.params.id);
    if (!request) throw new HttpError(404, 'NOT_FOUND', 'طلب الدفع غير موجود');
    const proof = await db.readPrivateProof(request.proof_storage_key);
    if (!proof) throw new HttpError(404, 'NOT_FOUND', 'إثبات الدفع غير موجود');
    res.set('content-type', proof.mime || request.proof_mime);
    res.set('content-disposition', `inline; filename="${String(proof.filename || request.proof_filename).replace(/"/g, '')}"`);
    res.set('cache-control', 'no-store');
    res.send(proof.buffer);
  }));

  // ---------- صفحة صحة المستأجر (المرحلة 3) ----------
  // كل حاجة من البيانات المتخزنة: آخر طلب، آخر نسخة ناجحة، تيليجرام، البوش، الاشتراك.
  // مفيش فحص شبكة ولا كرون — الصفحة بتتفتح عند الطلب وبس.
  r.get('/shops/:id/health', h(async (req, res) => {
    const health = await tenantHealth.forShop(db, req.params.id);
    if (!health) throw new HttpError(404, 'SHOP_NOT_FOUND', 'المحل غير موجود');
    res.set('cache-control', 'no-store');
    res.json(health);
  }));

  r.get('/health', h(async (req, res) => {
    res.set('cache-control', 'no-store');
    res.json(await tenantHealth.overview(db, { limit: Number(req.query.limit) || 50 }));
  }));

  // ---------- تذاكر الدعم (المرحلة 3) ----------
  // كل إجراء للمنصة على تذكرة بيتسجل في audit_log **على المحل**، فصاحب الكافيه
  // بيشوفه في سجله. الملاحظة الداخلية بتتسجل كحدث تدقيق أيضًا.
  const adminActor = (req) => ({ user_id: req.user.id, email: req.user.email || null, role: 'platform_admin' });

  r.get('/support/summary', h(async (req, res) => {
    res.json(await supportService.countsForPlatform(db));
  }));

  r.get('/support/tickets', h(async (req, res) => {
    const tickets = await supportService.listTickets(db, {
      shopId: typeof req.query.shop_id === 'string' && req.query.shop_id ? req.query.shop_id : undefined,
      status: req.query.status,
      awaiting: req.query.awaiting,
      limit: req.query.limit,
    });
    res.json(tickets);
  }));

  r.get('/support/tickets/:id', h(async (req, res) => {
    res.json(await supportService.getForPlatform(db, req.params.id));
  }));

  r.post('/support/tickets/:id/messages', h(async (req, res) => {
    const internal = req.body && req.body.internal === true;
    const out = await supportService.replyAsPlatform(db, {
      ticketId: req.params.id,
      admin: req.user,
      body: req.body && req.body.body,
      internal,
    });
    await auditService.log(
      db,
      { shop_id: out.ticket.shop_id, ...adminActor(req) },
      internal ? 'support.ticket.note' : 'support.ticket.reply',
      out.ticket.subject,
      { entity: 'support_ticket', entity_id: out.ticket.id }
    );
    res.status(201).json(out);
  }));

  r.post('/support/tickets/:id/close', h(async (req, res) => {
    const ticket = await supportService.closeTicket(db, { ticketId: req.params.id, admin: req.user });
    await auditService.log(
      db,
      { shop_id: ticket.shop_id, ...adminActor(req) },
      'support.ticket.close',
      ticket.subject,
      { entity: 'support_ticket', entity_id: ticket.id }
    );
    res.json(ticket);
  }));

  r.post('/support/tickets/:id/reopen', h(async (req, res) => {
    const ticket = await supportService.reopenTicket(db, { ticketId: req.params.id });
    await auditService.log(
      db,
      { shop_id: ticket.shop_id, ...adminActor(req) },
      'support.ticket.reopen',
      ticket.subject,
      { entity: 'support_ticket', entity_id: ticket.id }
    );
    res.json(ticket);
  }));

  // ---------- انتحال دعم مسجَّل (المرحلة 3) ----------
  // بيرجع توكن قصير العمر للقراءة فقط على المحل ده؛ البداية والنهاية بيتسجلوا
  // في سجل تدقيق المحل نفسه، فالمالك يشوف مين دخل وامتى وكام دقيقة.
  r.post('/shops/:id/impersonate', h(async (req, res) => {
    const shop = await db.get('shops', req.params.id);
    if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'المحل غير موجود');
    const active = await impersonation.activeCountForShop(db, shop.id);
    if (active >= 5)
      throw new HttpError(409, 'TOO_MANY_SESSIONS', 'فيه 5 جلسات دعم مفتوحة على المحل ده — اقفل واحدة الأول');
    const out = await impersonation.start(ctx, {
      shop,
      admin: req.user,
      minutes: req.body && req.body.minutes,
      reason: req.body && req.body.reason,
    });
    res.status(201).json(out);
  }));

  r.get('/impersonation', h(async (req, res) => {
    const sessions = await impersonation.listRecent(db, {
      shopId: typeof req.query.shop_id === 'string' && req.query.shop_id ? req.query.shop_id : undefined,
      limit: req.query.limit,
    });
    res.json(sessions);
  }));

  r.post('/impersonation/:id/end', h(async (req, res) => {
    res.json(await impersonation.end(ctx, { id: req.params.id, admin: req.user }));
  }));

  return r;
};
