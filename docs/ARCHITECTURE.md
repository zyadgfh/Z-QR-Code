# معمارية Z-QR-Code كما هي في الكود

> كُتب بقراءة الكود على `main` في 18 ديسمبر 2026 (بعد `b1fd398`). يوصف الموجود،
> لا المأمول. أي رقم أو اسم ملف هنا قابل للتحقق منه في المستودع.

## 1. الشكل العام

```
متصفح (React + Vite)  ──HTTP──>  Vercel Edge (rewrites + headers)
                                        │
                                        v
                          api/index.js  (دالة serverless واحدة)
                                        │
                                 server/app.js (Express 5)
                                        │
                    ┌───────────────────┼───────────────────┐
                    v                   v                   v
             server/routes/*      server/services/*    server/lib/*
                    │                   │
                    └─────────┬─────────┘
                              v
                   server/db (واجهة موحدة)
                     ├─ MemoryDB   (تطوير/اختبار)
                     └─ FirestoreDB (إنتاج)

خارجيًا: Google Drive (نسخ المحلات) · Telegram Bot API · Web Push (VAPID) · FCM
          · مزوّدو الذكاء الاصطناعي (Groq / Gemini / Cloudflare) · Sentry (اختياري)
```

- **دالة واحدة**: كل `/api/*` تتحول إلى `api/index.js` عبر `rewrites` في
  `vercel.json`. لا خدمات منفصلة ولا طابور.
- **الواجهة الثابتة**: `client/dist` تُخدَم من Vercel قبل الدالة، وكل مسار غير
  `/api` يعود إلى `index.html` (SPA).
- **صفحات الزواحف**: `server/routes/seo.js` بيولّد HTML للبوتات على نفس الدالة
  (`/robots.txt`, `/sitemap.xml`, وروابط المحلات) عبر `scripts/seo-html.mjs`.

## 2. مسار الطلب داخل الخادم

1. `api/index.js`: `assertEnv(process.env)` (بوابة إعدادات تفشل مبكرًا برسالة
   عربية)، ثم `createApp()`.
2. `server/app.js` بالترتيب: حماية الإنتاج (سر جلسات قوي + محوّل غير الذاكرة)،
   إنشاء `ctx` (db, env, notifier, payments, fetchImpl)،
   `planCatalog.ensure`، `trust proxy`، حدود حجم الجسم، ترويسات الأمان،
   `readStats.middleware` و`opsCounters.middleware`، ثم الراوترات، ثم معالج
   الأخطاء الموحد (شكل `{error:{code,message,details?}}` + `request_id`).
3. الراوتر يفوّض لخدمة (`services/`)، والخدمة تقرا وتكتب عبر `db` فقط. لا SQL،
   ولا استعلام مباشر من الراوتر.

## 3. طبقة البيانات

- `server/db/index.js`: `createDB(env)` تختار `MemoryDB` أو `FirestoreDB` حسب
  `DB_ADAPTER` (الافتراضي `memory`).
- `server/db/moneyStore.js`: غلاف حول المحوّل يحوّل كل حقل مالي إلى **قروش
  صحيحة** عند الكتابة ويقرأها قروشًا. الخدمات تتعامل مع قروش دائمًا.
- الواجهة الموحدة: `get`, `query`, `queryOrdered`, `queryPaged`, `count`, `set`,
  `update`, `delete`, `runTransaction`, `ping`, `getRev`, `saveImage/getImage`،
  `realtimeConfig`. نفس التوقيع في المحوّلين، فمنطق العمل يُكتب مرة واحدة.
- **الإشارات اللحظية**: `server/lib/signals.js` بيكتب مستند إشارة معرّفه HMAC،
  والمتصفح يقرا مستندًا واحدًا بعينه من Firestore عبر قواعد `firestore.rules`
  (قراءة مستند واحد فقط، لا استعراض مجموعة، لا كتابة).

## 4. المصادقة والجلسات

- كلمات السر: scrypt + ملح لكل مستخدم (`server/lib/auth.js`).
- التوكن: JWT HS256 موقّع بـ`JWT_SECRET`، يحمل `sub`, `exp`, `jti`, `tv`
  (token_version), و`kind` (`access` / `mfa`).
- الإبطال: `tv` يبطل كل التوكنات عند أي تغيير أمني، و`jti` + مجموعة
  `user_sessions` تبطل جهازًا واحدًا. الكاش الإيجابي 60 ثانية
  (`server/lib/session.js`).
- MFA إجباري لأدوار `owner` و`platform_admin` عندما `MFA_ENFORCED != 0`، مع منع
  إعادة استخدام توكن التحدي عبر `used_mfa_tokens`.
- الأدوار: `platform_admin` (المنصة)، `owner` (المحل)، `staff` (بصلاحيات في
  وثيقة العضوية). كل فحص دور في الخادم، لا في الواجهة.

## 5. الكاشات (قرار حصة Firestore)

| الكاش | الموضع | الغرض |
|---|---|---|
| منيو الزبون | `server/lib/menuCache.js` + `PUBLIC_MENU_CACHE_MS` | يقلّل قرايات المنيو العام لقراية كل نافذة |
| هوية المستخدم | `server/lib/authCache.js` (30 ثانية) | قراية مستخدم واحدة لكل نافذة بدل كل طلب |
| كتالوج الباقات | `server/lib/planCatalog.js` (`PLAN_CACHE_MS`) | باقات وأعلام ميزات بلا قراية لكل طلب |
| حالة المحل | `server/lib/shopStatus.js` (`SHOP_STATUS_CACHE_MS`) | حالة الاشتراك/القفل |
| عدّاد فتحات المنيو | `server/services/menuViews.js` (`MENU_VIEWS_FLUSH_MS`) | صفر قراية لكل فتحة، وكتابة واحدة كحد أقصى في الدقيقة لكل محل لكل نسخة |
| بيانات المحل العامة | `server/lib/publicShop.js` (5 دقايق) | قراية محل واحدة لكل نافذة لمسارات الزبون الكتيرة |
| عدّاد القرايات | `server/lib/readStats.js` | يعرض أي مسار ياكل الحصة (`/api/admin/read-stats`) |

عدّادات تحديد المعدل مشتركة بين النسخ في مجموعة `rate_limits` في القاعدة نفسها
(`server/lib/rateStore.js`)، وفشلها يرجع إلى عدّاد الذاكرة (`server/lib/ratelimit.js`).

## 6. الإشعارات

- `server/lib/notifier.js`: واجهة موحدة (Telegram + Web Push عبر VAPID + FCM).
  غياب أي قناة يعطّلها بلا تعطيل الباقي.
- `services/merchantNotifications.js`: إشعارات فريق المحل حسب الدور
  (كاشير/باريستا/ويتر) من حدث الطلب.
- `services/platformNotifications.js`: إشعار أدمن المنصة (تيليجرام + بوش + FCM +
  شريط إشعارات)، ويقبل الآن نصًا جاهزًا (`override`) لسطر التشغيل اليومي.
- `services/staffAlerts.js` و`customerNotify.js`: تنبيهات الفريق وإشعار الزبون.

## 7. الذكاء الاصطناعي

- `server/ai/` فيه `config.js` و`port.js` و`adapters/`، مع تبديل مزوّد وحدود
  يومية لكل زبون (`services/aiQuota.js`) وحصة موزّعة بين المحلات المشتركة.
- الصور: `services/aiImageProviders.js` (Cloudflare Workers AI أساسًا)، وتُخزَّن
  في القاعدة (`db.saveImage`) لا في Storage، بقرار صفر التكلفة.

## 8. النسخ الاحتياطي

- `services/backup.js`: بناء نسخة لكل محل (كتالوج + طلبات + ولاء + مال + صور)،
  gzip بإصدار `z-qr-code-backup-1`، وحفظها في درايف المالك عبر
  `services/googleDrive.js` (OAuth، `drive.file`).
- كرون Vercel اليومي 03:15 (`/api/backup/cron/run`) بيحفظ نسخة كل محل.
- الاسترجاع: محل جديد كامل، أو الكتالوج فقط بتأكيد اسم المحل. تدريب آلي في
  `scripts/restore-drill.cjs` + `docs/BACKUP_RESTORE.md`.

## 9. المهام المجدولة

| المسار | التوقيت (UTC) | يعمل إيه |
|---|---|---|
| `/api/cron/retention` | 02:30 | حذف البيانات المنتهية + دورة حياة الاشتراك + سطر التشغيل اليومي |
| `/api/backup/cron/run` | 03:15 | نسخة درايف لكل محل مربوط |

لا كرون ثالث: Vercel Hobby يسمح باثنين، وكل ما يُحتاج دوريًا يلتصق بأحدهما.

## 10. الواجهة

- `client/` (Vite + React + Tailwind + zustand): صفحات الزبون (`/:slug`,
  `/:slug/t/:table`)، اللوحة (`/dash/*`)، المنصة (`/admin/*`)، شاشة المطبخ (`/k`).
- الحالة في `client/src/stores/`، والاتصال عبر `client/src/lib/api` بكوكي
  جلسة `HttpOnly`.
- `mobile-expo/`: تطبيق Expo منفصل بقاعدة كود خاصة (خارج نطاق هذه المرحلة).

## 11. الحدود المعروفة

- دالة واحدة بلا طابور: أي عمل طويل (نسخ، تصدير كبير) إما على دفعات أو على الكرون.
- حدود المعدل ترجع لذاكرة النسخة لو Firestore مش متاح، أي أنها لكل نسخة أثناء العطل.
- عدّادات HTTP (`opsCounters`) لكل نسخة وتُصفَّر مع cold start.
- المال كله قروش صحيحة في القاعدة؛ أي تحويل لعرض يحدث في طبقة العرض فقط
  (`server/lib/moneyView.js`, `client`).
