'use strict';

const express = require('express');
const { createDB } = require('./db');
const { withMoneyStore } = require('./db/moneyStore');
const { seedDemo } = require('./seed');
const { HttpError, h, safeDetails } = require('./lib/errors');
const { createRateStore } = require('./lib/rateStore');
const { contentSecurityPolicy } = require('./lib/csp');
const { createNotifier } = require('./lib/notifier');
const { createPaymentProvider } = require('./lib/payments');
const { createPlatformNotifications } = require('./services/platformNotifications');
const { createMerchantNotifications } = require('./services/merchantNotifications');

const authRoutes = require('./routes/auth');
const publicRoutes = require('./routes/public');
const shopRoutes = require('./routes/shop');
const adminRoutes = require('./routes/admin');
const backupRoutes = require('./routes/backup');
const telemetryRoutes = require('./routes/telemetry');
const { resolveTrustProxy } = require('./lib/trustProxy');

function createApp(opts = {}) {
  const env = opts.env || process.env;
  // حماية الإنتاج: ممنوع التشغيل بسر جلسات افتراضي أو ببيانات ديمو مكشوفة
  if (env.NODE_ENV === 'production' && !opts.allowInsecure) {
    const sec = env.JWT_SECRET || '';
    if (sec.length < 24 || /change-me|dev-secret/i.test(sec)) {
      throw new Error('JWT_SECRET ضعيف أو غير مضبوط. ولّد واحد: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
    }
    if ((env.DB_ADAPTER || 'memory') === 'memory' && env.ALLOW_DEMO_IN_PRODUCTION !== '1') {
      throw new Error('DB_ADAPTER=memory فيه حسابات ديمو معروفة وبيانات بتضيع. استخدم DB_ADAPTER=firestore (أو ALLOW_DEMO_IN_PRODUCTION=1 لعرض تجريبي فقط).');
    }
  }
  // كل المال في القاعدة بيتخزن قروشًا صحيحة ويُقرا قروشًا (server/db/moneyStore.js)
  const db = withMoneyStore(opts.db || createDB(env));

  // إنشاء الفهارس المركبة تلقائيًا عند الإقلاع (staging فقط عبر العلم) —
  // المتاحات المسبقة لا ترث فهارس المجموعات الأصلية وqueryPaged يحتاجها
  if (db.kind === 'firestore' && env.FIRESTORE_INDEX_BOOTSTRAP === '1') {
    const { ensureFirestoreIndexes } = require('./lib/indexBootstrap');
    db.indexReady = ensureFirestoreIndexes({ env }).then(
      (out) => {
        db.indexesReady = Boolean(out.ready);
        db.indexError = out.failedCount ? JSON.stringify(out.failed).slice(0, 300) : null;
        return out;
      },
      (err) => { db.indexError = String(err && err.message).slice(0, 300); throw err; }
    );
  }

  // وضع الذاكرة يبدأ دائمًا ببيانات الديمو.
  // أي محوّل آخر (Firestore) يزرع الديمو عند SEED_DEMO_ON_BOOT=1 — لعزل بيئات
  // الاختبار (staging على stg_*): البيانات بمفاتيح ثابتة وupsert فالتكرار آمن.
  // عمليات محوّل الذاكرة متزامنة داخليًا فتكتمل قبل استقبال أي طلب شبكة؛
  // نحفظ الوعد في db.ready لمن يحتاج التأكد (الاختبارات) وبوابة الطلبات أدناه.
  const wantSeed = db.kind === 'memory' ? opts.seed !== false && !db.seeded : env.SEED_DEMO_ON_BOOT === '1';
  if (wantSeed && !db.seeded) {
    db.seeded = true;
    db.ready = seedDemo(db).catch((err) => {
      db.seedError = String(err && err.stack ? err.stack : err).slice(0, 300);
      throw err;
    });
  }

  // ويب هوك بوت تيليجرام: يُسجَّل تلقائيًا في الإنتاج (مرة لكل توكن/سر/نطاق).
  // الإقلاع ينتظر حتى 10 ثوانٍ فقط؛ النتيجة المتأخرة تُسجَّل عند وصولها، والفشل يُعاد تلقائيًا من /api/health (مرة/دقيقة).
  const telegramState = { status: 'pending', at: Date.now(), attempts: 0 };
  let telegramInflight = null;
  let telegramStartedAt = 0;
  let telegramSeq = 0;
  // نداء سايب على الشبكة مايقفلش إعادة المحاولة للأبد: بعد المهلة دي بنعتبره ميت ونبدأ محاولة جديدة
  const telegramInflightMaxMs = Math.max(1, Number(env.TELEGRAM_INFLIGHT_MAX_MS) || 45_000);
  const runTelegramWebhook = () => {
    if (telegramInflight && Date.now() - telegramStartedAt < telegramInflightMaxMs) return telegramInflight;
    const { ensureTelegramWebhook } = require('./lib/telegramWebhook');
    const seq = ++telegramSeq;
    telegramState.at = Date.now();
    telegramStartedAt = Date.now();
    telegramState.attempts = (Number(telegramState.attempts) || 0) + 1;
    const run = ensureTelegramWebhook({ db, env, fetchImpl: opts.fetchImpl })
      .catch((e) => ({ status: 'error', error: String((e && e.message) || e).slice(0, 160) }))
      .then((out) => {
        if (seq !== telegramSeq) return out; // محاولة قديمة انتهت بعد استبدالها: حالتها مش أحدث
        delete telegramState.error;
        delete telegramState.url;
        delete telegramState.delivery_error;
        delete telegramState.pending;
        delete telegramState.stale;
        Object.assign(telegramState, out);
        // العمر يُحسب من آخر فحص مكتمل، مش من بدايته
        telegramState.at = Date.now();
        // نجاح ← نرجع لجدول إعادة التحقق الدوري بدل التأخير المتزايد
        if (out && (out.status === 'set' || out.status === 'unchanged')) telegramState.attempts = 0;
        return out;
      });
    telegramInflight = run;
    // محاولة قديمة انتهت بعد ما اتبدلت: ماتكتبش حالتها فوق الحالة الأحدث
    const clear = () => { if (telegramInflight === run) telegramInflight = null; };
    run.then(clear, clear);
    return run;
  };
  const raceTelegram = (ms) => Promise.race([
    runTelegramWebhook(),
    new Promise((resolve) => setTimeout(() => resolve(null), ms).unref?.()),
  ]);
  const telegramBootWait = Math.max(1, Number(env.TELEGRAM_BOOT_WAIT_MS) || 10_000);
  const telegramReady = (async () => {
    if (db.ready) await db.ready.catch(() => {});
    return raceTelegram(telegramBootWait);
  })().catch(() => null);

  const app = express();
  // سر معرّفات الإشارات اللحظية (signals/<hmac>): بدونه محدش يقدر يخمن مستند كافيه تاني
  require('./lib/signals').configure(env.SIGNAL_SECRET || env.JWT_SECRET);
  // كاش المنيو العام في ذاكرة النسخة (توفير قراءات Firestore): مدة قصيرة قابلة للضبط
  require('./lib/menuCache').configure({ ttlMs: env.PUBLIC_MENU_CACHE_MS });
  // عدّاد فتحات المنيو: كتابة واحدة كحد أقصى لكل محل في المدة دي (الافتراضي دقيقة)
  require('./services/menuViews').configure({ flushMs: env.MENU_VIEWS_FLUSH_MS });
  // معرّف لكل طلب يظهر في الاستجابة وفي سجل الأخطاء (ARCH-14)
  app.use(require('./lib/monitor').requestId());
  // عدّاد قرايات Firestore لكل مسار (بيتعرض للأدمن على /api/admin/read-stats)
  app.use(require('./lib/readStats').middleware());
  // عدّادات HTTP (طلبات / 5xx / 4xx) لسطر اليوم في opsMetrics — ذاكرة النسخة، وليست بديلًا عن Sentry
  app.use(require('./lib/opsCounters').middleware());
  // بوابة جاهزية: أول الطلبات تنتظر اكتمال البذر والفهارس قبل المتابعة
  // تيليجرام خارج بوابة الجاهزية عمدًا: لا يؤخر أول طلب في الإقلاع البارد؛ النتيجة محفوظة والفشل يُعاد من /api/health
  void telegramReady;
  const readiness = [db.ready, db.indexReady].filter(Boolean);
  if (readiness.length) {
    app.use((req, res, next) => {
      let released = false;
      const release = () => { if (!released) { released = true; next(); } };
      const timer = setTimeout(release, 45_000);
      Promise.allSettled(readiness).then(() => { clearTimeout(timer); release(); });
    });
  }
  app.disable('x-powered-by');
  // SEC-05: مش ثابت 1 — مضبوط من TRUST_PROXY مع افتراضي آمن (منصات البروكسي المعروفة فقط)
  app.set('trust proxy', resolveTrustProxy(env));
  app.set('qm_app_id', require('crypto').randomUUID()); // هوية النسخة لعزل عدّادات تحديد المعدل
  // الجسم الخام محفوظ على الطلب (كان للتحقق من توقيع بوابات الدفع — أُلغي بالتحويلات اليدوية)
  // إثبات الدفع محفوظ جوه Firestore بحد 700KB (حوالي 950KB بعد base64)، والمتصفح بيصغّر الصور قبل الرفع.
  app.use('/api/shop/payment-requests', express.json({ limit: '2mb' }));
  // تلِمتري المتصفح جسمه صغير بطبيعته: حد 32KB قبل المحلّل العام (حماية لحصة Sentry)
  app.use('/api/telemetry', express.json({ limit: '32kb' }));
  app.use(express.json({ limit: '4mb' }));

  // ترويسات أمان أساسية على كل الردود
  const csp = contentSecurityPolicy({ frameAncestors: "'self'" });
  app.use((req, res, next) => {
    res.set('x-content-type-options', 'nosniff');
    // SEC-12: نفس سياسة صفحات Vercel (vercel.json)، والفرق الوحيد frame-ancestors للمعاينة المحلية
    res.set('content-security-policy', csp);
    if (env.ALLOW_PREVIEW_EMBED !== '1') {
      res.set('x-frame-options', 'SAMEORIGIN');
    }
    res.set('referrer-policy', 'strict-origin-when-cross-origin');
    // geolocation=(self): عرض «قريب منك» محتاج موقع الزبون بإذنه من نفس أصل الموقع.
    // الكاميرا والميكروفون لسه مقفولين، ومفيش أي أصل خارجي بياخد الموقع.
    res.set('permissions-policy', 'camera=(), microphone=(), geolocation=(self)');
    if (req.headers['x-forwarded-proto'] === 'https' || req.secure) {
      res.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // CORS بسيط (يفيد فقط عند فصل الفرونت عن الباك على نطاقين)
  const corsOrigins = (env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.set('qm_cors_origins', corsOrigins);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && corsOrigins.includes(origin)) {
      res.set('access-control-allow-origin', origin);
      res.set('access-control-allow-credentials', 'true');
      res.set('access-control-allow-headers', 'content-type, authorization, x-client-session, x-shop-id, x-session-mode, if-none-match');
      res.set('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  const ctx = { db, env, notifier: createNotifier(env, db, null, opts.fetchImpl), payments: createPaymentProvider(env, db), fetchImpl: opts.fetchImpl || null };
  ctx.platformNotifications = createPlatformNotifications({ db, env, notifier: ctx.notifier });
  ctx.merchantNotifications = createMerchantNotifications({ db, env, getMessaging: opts.getMessaging || null });
  // عدّادات المعدل المشتركة بين النسخ: في القاعدة نفسها، بلا Redis
  app.set('qm_rate_store', createRateStore({ db, env }));

  // كتالوج الباقات وأعلام الميزات: قراءة واحدة كل نافذة كاش لكل نسخة، مش لكل طلب.
  // أي فشل بيرجع آخر كتالوج صالح (أو الافتراضي) فالطلب بيكمل عادي.
  app.use('/api', (req, res, next) => {
    require('./lib/planCatalog')
      .ensure(db, env)
      .then(() => next())
      .catch(() => next());
  });

  app.get(
    '/api/health',
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      const ping = await db.ping();
      const body = { ok: ping.ok, adapter: db.kind };
      const sha = String(env.VERCEL_GIT_COMMIT_SHA || '').trim();
      if (sha) body.build = sha.slice(0, 7);
      // SEC-12: أعلام فقط بلا نصوص أخطاء داخلية (كانت بتسرّب تفاصيل القاعدة/الفهارس لأي زائر)
      if (db.seedError) body.seed_error = true;
      if (db.indexError) body.index_error = true;
      if (db.indexReady) body.indexes_ready = db.indexesReady === true;
      if (!ping.ok) body.error = 'DB_UNAVAILABLE';
      // حالة بوت تيليجرام بلا أسرار: configured + webhook (set|unchanged|skipped|error|pending)
      // فشل سابق (مثل مهلة إقلاع بارد) ← إعادة محاولة واحدة على الأكثر كل دقيقة لكل نسخة
      // ونجاح سابق ← إعادة تحقق من تيليجرام كل 10 دقائق (يصلح الويب هوك تلقائيًا إن مسحته جهة أخرى تملك التوكن)
      const tgAge = Date.now() - telegramState.at;
      // pending/error/stale تُعاد بتباعد متزايد (SEC/FLOW: الحالة كانت تعلق pending للأبد)،
      // وset/unchanged تُعاد التحقق منها كل 10 دقائق
      const { recheckDelay } = require('./lib/telegramWebhook');
      const baseDueMs = recheckDelay(telegramState, {
        retryMs: Number(env.TELEGRAM_WEBHOOK_RETRY_MS) || 60_000,
        recheckMs: Number(env.TELEGRAM_WEBHOOK_RECHECK_MS) || 600_000,
      });
      // pending = فحص الإقلاع ماخلصش (نسخة serverless قصيرة العمر). نعيده من /api/health كل 15 ثانية
      // على الأكثر بدل ما يستنى الـ backoff الكامل (دقيقتين) اللي عمر النسخة مابيوصله.
      const dueMs =
        telegramState.status === 'pending' && baseDueMs !== null ? Math.min(baseDueMs, 15_000) : baseDueMs;
      if (dueMs !== null && tgAge > dueMs) {
        // إعادة الفحص بتشتغل في الخلفية: /api/health مسار طلب ومابيستناش تيليجرام.
        // قبل كده كان بيستنى لحد 8 ثواني، ودي كانت بتعمل ذيل 5–9 ثواني في اختبار الحمل.
        // النتيجة بتتحفظ في telegramState وتظهر في الرد اللي بعده.
        runTelegramWebhook().catch(() => {});
      }
      body.telegram = {
        configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET),
        bot: String(env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '') || null,
        webhook: telegramState.status,
        ...(telegramState.error ? { error: 'WEBHOOK_ERROR' } : {}),
        ...(telegramState.stale ? { stale: true } : {}),
        ...(telegramState.delivery_error ? { delivery_error: telegramState.delivery_error } : {}),
      };
      res.status(ping.ok ? 200 : 503).json(body);
    })
  );

  // توثيق ملكية النطاق لتطبيقات الجوال (Android App Links + Play Protect & iOS Universal Links):
  // يمنع ظهور تحذيرات «الروابط غير الموثقة / التطبيق غير معروف» عند فتح روابط QR مباشرة في التطبيق.
  app.get('/.well-known/assetlinks.json', (req, res) => {
    const pkg = String(env.ANDROID_PACKAGE_NAME || env.ANDROID_APP_PACKAGE || 'com.zqrmenu.app').trim();
    const fingerprints = String(
      env.ANDROID_SHA256_CERT_FINGERPRINTS || env.ANDROID_SHA256_FINGERPRINTS || '',
    )
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
    res.set('content-type', 'application/json; charset=utf-8');
    res.set('cache-control', 'public, max-age=3600');
    if (!fingerprints.length || !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) {
      return res.status(200).json([]);
    }
    const adminPkg = String(env.ANDROID_ADMIN_PACKAGE_NAME || 'com.zqrmenu.admin').trim();
    const entries = [
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: pkg,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ];
    if (adminPkg && adminPkg !== pkg && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(adminPkg)) {
      entries.push({
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: adminPkg,
          sha256_cert_fingerprints: fingerprints,
        },
      });
    }
    return res.status(200).json(entries);
  });

  app.get('/.well-known/apple-app-site-association', (req, res) => {
    const teamId = String(env.APPLE_TEAM_ID || '').trim().toUpperCase();
    const bundleId = String(env.IOS_BUNDLE_ID || 'com.zqrmenu.app').trim();
    res.set('content-type', 'application/json; charset=utf-8');
    res.set('cache-control', 'public, max-age=3600');
    const validTeam = /^[A-Z0-9]{10}$/.test(teamId);
    const validBundle = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(bundleId);
    if (!validTeam || !validBundle) {
      return res.status(200).json({ applinks: { apps: [], details: [] } });
    }
    const appId = `${teamId}.${bundleId}`;
    return res.status(200).json({
      applinks: {
        apps: [],
        details: [
          {
            appIDs: [appId],
            components: [
              { '/': '/*/t/*', comment: 'فتح طاولة المحل مباشرة داخل التطبيق الموثق' },
              { '/': '/*/o/*', comment: 'متابعة حالة الطلب مباشرة داخل التطبيق الموثق' },
              { '/': '/api/*', exclude: true },
            ],
          },
        ],
      },
      webcredentials: { apps: [appId] },
    });
  });

  // تقديم الصور المرفوعة في وضع الذاكرة (في Firestore تُقدَّم من Firebase Storage مباشرة)
  app.get('/api/files/:id', (req, res) => {
    if (db.kind !== 'memory') return res.status(404).end();
    const file = db.getImage(req.params.id);
    if (!file) return res.status(404).end();
    res.set('content-type', file.mime || 'image/jpeg');
    res.set('cache-control', 'public, max-age=31536000');
    res.send(file.buffer);
  });

  // مهمة الاحتفاظ اليومية (INC-05) — يستدعيها Vercel Cron (vercel.json) بترويسة CRON_SECRET
  app.get('/api/cron/retention', async (req, res) => {
    const retention = require('./services/retention');
    if (!String(env.CRON_SECRET || '')) return res.status(503).json({ error: { code: 'CRON_DISABLED', message: 'CRON_SECRET غير مضبوط' } });
    if (!retention.cronAuthorized(req, env)) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'غير مصرح' } });
    try {
      res.set('cache-control', 'no-store');
      const results = await retention.runRetention(db, { env });
      // نفس الكرون اليومي بيشغّل دورة حياة الاشتراك كمان: Vercel Hobby بيسمح
      // باثنين كرون فقط، فبنستخدم الموجود بدل ما نضيف ثالثًا ونكسر النشر.
      const lifecycle = require('./services/subscriptionLifecycle');
      const subscriptions = await lifecycle.sweep(ctx, { notify: true }).catch((e) => {
        require('./lib/monitor').logServerError('cron:subscription-sweep', e, req);
        return { error: 'SWEEP_FAILED' };
      });
      // مقاييس التشغيل وسطر اليوم: على نفس الكرون (مفيش كرون ثالث). فشلها لا يُسقط الاحتفاظ.
      const ops = await require('./services/opsMetrics')
        .runDaily({ db, env, platformNotifications: ctx.platformNotifications })
        .catch((e) => {
          require('./lib/monitor').logServerError('cron:ops-metrics', e, req);
          return { error: 'OPS_METRICS_FAILED' };
        });
      res.json({ ok: true, results, subscriptions, ops });
    } catch (err) {
      // SEC-18: تفاصيل الخطأ في السجل على السيرفر فقط — الرد رمز عام بلا نص مزوّد أو مسار ملف
      await require('./lib/monitor').reportError(err, req, env, opts.fetchImpl || globalThis.fetch).sent;
      if (res.headersSent) return;
      res.status(500).json({
        error: { code: 'RETENTION_FAILED', message: 'فشل تنفيذ مهام الاحتفاظ — راجع سجلات الخادم', request_id: req.id || null },
      });
    }
  });

  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/public', publicRoutes(ctx));
  app.use('/api/shop', shopRoutes(ctx));
  app.use('/api/admin', adminRoutes(ctx));
  // النسخ الاحتياطي على درايف: /api/backup/drive/callback عام، والباقي تحت جلسة المالك، والكرون مقفول بـBACKUP_ENABLED
  app.use('/api/backup', backupRoutes(ctx));
  // تلِمتري المتصفح (P1): أخطاء الواجهة → Sentry بلا DSN في العميل
  app.use('/api/telemetry', telemetryRoutes(ctx));
  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'الصفحة غير موجودة' } });
  });

  // robots.txt / sitemap.xml / رؤوس صفحات المحلات للزواحف (PROP-11..15 + ARCH-08)
  app.use(require('./routes/seo')({ ...ctx, fetchImpl: opts.fetchImpl }));

  // eslint-disable-next-line no-unused-vars
  app.use(async (err, req, res, next) => {
    if (err instanceof HttpError) {
      // details بيوصل مع MISSING_INDEX (شكل الفهرس المطلوب) وباقي الأخطاء اللي عندها تفاصيل.
      // SEC-18: في الإنتاج يُنقّى من نص المزوّد الخام/التتبّع (safeDetails) — والتفاصيل للسجل.
      const body = { code: err.code, message: err.message };
      if (err.details) body.details = safeDetails(err.details, { production: env.NODE_ENV === 'production' });
      return res.status(err.status).json({ error: body });
    }
    if (err && (err.type === 'entity.too.large' || err.statusCode === 413)) {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'الملف أكبر من المسموح. الصور لحد 3MB، وصورة التحويل لحد 700KB' } });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'صيغة البيانات غير صحيحة' } });
    }
    // سجل JSON منظم + Sentry اختياري عبر SENTRY_DSN (MISS-07)
    // على Vercel تتجمد الدالة بعد الرد، فننتظر الإرسال (حد 3 ثوانٍ داخل sendToSentry) قبل الرد
    await require('./lib/monitor').reportError(err, req, env, opts.fetchImpl || globalThis.fetch).sent;
    if (res.headersSent) return;
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'حدث خطأ غير متوقع، حاول مرة أخرى', request_id: req.id || null } });
  });

  return { app, db };
}

module.exports = { createApp };
