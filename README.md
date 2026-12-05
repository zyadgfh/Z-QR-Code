> **للتشغيل والنشر بالخطوات: [START_HERE_AR.md](START_HERE_AR.md) · التشغيل والعمليات: [docs/OPS_RUNBOOK.md](docs/OPS_RUNBOOK.md) · فهرس الوثائق: [docs/README.md](docs/README.md)**

# Z QR Menu — منيو QR وطلبات الترابيزة للمحلات

منصة SaaS متعددة المحلات (multi-tenant). كل محل له منيو رقمي يفتحه الزبون بمسح QR على الترابيزة، يبني طلبه ويرسله، والمحل يستقبله في لوحة تحكم. الواجهة عربية أولًا (RTL) مع إنجليزية (LTR).

هذا الملف مكتوب من الكود الفعلي (نسخة `d57b046`). أرقام الاختبارات والإعدادات الافتراضية أدناه مأخوذة من تشغيل `npm test` ومن الملفات المذكورة.

## الحزمة التقنية

- **الخادم:** Node.js (>=18.17) + Express 5، في `server/`. كل منطق البيانات والصلاحيات هنا.
- **الواجهة:** React 18 + Vite + TypeScript + Tailwind v4 + GSAP، في `client/`.
- **قاعدة البيانات:** محوّلان بنفس الواجهة: `memory` (تجربة، بيانات تضيع) و`firestore` (إنتاج، Firebase Admin من الخادم فقط).
- **النشر:** `vercel.json` (ملفات ثابتة من `client/dist` + كل `/api/*` عبر `api/index.js`). `server/index.js` يشغّل نفس التطبيق كخدمة واحدة (مثل Render).
- **تطبيق الجوال:** Flutter (Android وiOS) في `mobile/`، له README خاص.
- **فيديو ترويجي:** مشروع منفصل في `video/` و`video-planning/`.

## الميزات الموجودة في الكود

**للزبون**
- منيو الزبون على `/:slug` و`/:slug/t/:table`، سلة، ومتابعة الطلب `/:slug/o/:orderId` (تحديث كل 5 ثوانٍ).
- زر «ابعت الطلب على واتساب المحل»: رابط واتساب يدوي برسالة جاهزة، بلا WhatsApp API.
- نداء الويتر (`waiter-calls`): الزبون يطلب، الكاشير يضغط «قادم إليك»، ثم «تمت الخدمة» يحذف النداء.
- محادثة نصية مع الكاشير لكل ترابيزة (`chats`)، تُحذف عند إغلاقها.
- تقييم الطلب، إيصال للطباعة أو PDF، وإدخال رقم الهاتف للولاء.

**للمحل** (`/dash`)
- طلبات حية: بث لحظي عبر fetch streaming (`/api/shop/orders/stream`) مع استقصاء كل 4 ثوانٍ كاحتياطي، تنبيه صوتي، قبول بوقت متوقع، ومراحل تحضير لا يراها الزبون.
- POS للكاشير (`/dash/pos`)، شاشة المطبخ (`/dash/kds`)، شاشة الكاونتر للزبائن (`/dash/display`).
- إدارة المنيو، استيراد CSV (مع قالب)، واستيراد من صورة بالذكاء الاصطناعي (Gemini) مع مراجعة يدوية قبل النشر.
- الترابيزات وطباعة QR، الموظفون وصلاحياتهم، الفروع، الخصومات، نسبة الضريبة، نقاط الولاء (`points_per_unit` الافتراضي 0.5 وسقف استرداد 50%، والولاء معطّل افتراضيًا).
- روابط التواصل الاجتماعي وخرائط جوجل، نطاق مخصص (`domain`)، عملات العرض: EGP وSAR وAED وKWD وQAR وBHD وOMR وJOD وUSD وEUR (الافتراضي EGP).
- تحليلات، سجل تدقيق (`audit`)، تصدير الطلبات، ونسخة احتياطية (`/api/shop/export`).
- إشعارات: Web Push وTelegram (ربط المحل برمز).
- تحقق بخطوتين (TOTP) للمالك وأدمن المنصة، مفروض افتراضيًا (`MFA_ENFORCED=1`)، وخروج تلقائي بعد خمول.

**لأدمن المنصة** (`/admin`)
- إنشاء المحلات (التسجيل الذاتي غير مفعّل)، إدارة الموظفين، عرض الطلبات، السعر، وتعليمات الدفع.
- مراجعة طلبات الدفع اليدوي مع إثبات التحويل، وصندوق إشعارات.

## الاشتراك والدفع

- تجربة مجانية **7 أيام** لكل محل (`TRIAL_DAYS = 7` في `server/services/shops.js`)، ثم قفل حتى الدفع.
- السعر الافتراضي المعروض في صفحة الهبوط **399 جنيه/شهر** (`VITE_MONTHLY_PRICE`)، والسعر الفعلي يضبطه أدمن المنصة.
- باقات الفروع: الاشتراك الأساسي لفرع واحد، فرعين **599**، و3 فروع **799** جنيه/شهر (`VITE_PRICE_2_BRANCHES` / `VITE_PRICE_3_BRANCHES` في صفحة الهبوط، والأسعار الفعلية من إعدادات الأدمن). أكتر من 3 فروع بسعر يحدده الأدمن بعد التواصل مع الدعم. السيرفر يرفض إضافة فرع فوق حد الباقة برسالة «يرجى ترقية الخطة لإضافة فروع جديدة» (402 `BRANCH_LIMIT`).
- الدفع يدوي: المالك يحوّل على محفظة أو InstaPay حسب «تعليمات الدفع»، ويرفع إثباتًا (صورة أو PDF حتى 10MB، يتحقق الخادم من النوع والمحتوى، والتخزين خاص). الأدمن يقبل أو يرفض. الرفض نهائي ويمكن إنشاء طلب جديد.
- لا يوجد دفع إلكتروني (لا Paymob ولا غيره). `server/lib/payments.js` فيه نقطة الربط فقط.
- طلبات الزبائن تُدفع في المحل ويسجلها الكاشير (نقدي، بطاقة، InstaPay، محفظة، آجل).

## قنوات معطّلة بقرار

- البريد وSMTP: معطّلان. لا فواتير ولا استعادة كلمة مرور بالبريد. الأدمن يعيد تعيين كلمة المرور يدويًا.
- SMS وWhatsApp Cloud API: معطّلان خادميًا حتى لو وُجدت مفاتيح قديمة (عليها اختبارات).

## الأمان

- أسعار الطلب تُحسب من قاعدة البيانات على الخادم، وأي سعر من العميل يُهمل.
- عزل المحلات مفروض في الخادم، وقواعد Firestore وStorage تمنع المتصفح تمامًا.
- مصادقة خاصة (JWT + scrypt)، حدود معدل (Redis اختياري عبر Upstash)، ترويسات أمان. التفاصيل في [`docs/SECURITY.md`](docs/SECURITY.md).
- **حماية الإنتاج:** مع `NODE_ENV=production` الخادم يرفض الإقلاع لو `JWT_SECRET` أقصر من 24 حرفًا أو افتراضي، أو لو `DB_ADAPTER=memory` (إلا مع `ALLOW_DEMO_IN_PRODUCTION=1`).

## بنية المشروع

```
├── server/        # Express API
│   ├── app.js, index.js
│   ├── routes/    #   auth / public / shop / admin
│   ├── services/  #   shops, menu, orders, loyalty, discounts, branches, waiter, chat,
│   │              #   paymentRequests, analytics, audit, ai, domains, telegramLink ...
│   ├── lib/       #   auth, session, totp, ratelimit, redis, notifier, payments, sms (معطّل) ...
│   └── db/        #   memory.js و firestore.js
├── client/        # React + Vite (pages/customer, pages/dash, pages/admin)
├── api/index.js   # نقطة دخول Vercel
├── mobile/        # تطبيق Flutter
├── tests/         # اختبارات node:test (48 ملفًا)
├── docs/          # المواصفة والأمان والتشغيل وخطة الإطلاق
├── firestore.rules, firestore.indexes.json, storage.rules
└── vercel.json
```

## التشغيل المحلي

```bash
npm install
npm run build     # يبني client/dist ثم يفحص حجم الحزمة
npm start         # http://localhost:8080 بوضع الذاكرة وبيانات ديمو
npm test          # 174 اختبارًا (آخر تشغيل: 174 نجح، 0 فشل)
```

للتطوير: `node server/index.js` في طرفية و`npm run dev:client` في أخرى (Vite على 5173 مع proxy لـ `/api`).

### حسابات الديمو (وضع الذاكرة فقط)

| الدور | البريد | كلمة المرور |
|---|---|---|
| أدمن المنصة | `admin@qrmenu.app` | `admin123` |
| مالك كافيه النيل | `owner@nile.app` | `owner123` |
| موظف كافيه النيل | `staff@nile.app` | `staff123` |
| مالك Burger Spot | `owner@burger.app` | `owner123` |

مسارات مفيدة: `/nile-cafe/t/3` منيو ترابيزة 3، `/dash` لوحة المحل، `/admin` لوحة المنصة. المالك والأدمن يخضعان للتحقق بخطوتين افتراضيًا. لتجربة محلية بدونه ضع `MFA_ENFORCED=0`.

## متغيرات البيئة

القائمة الكاملة في [`.env.example`](.env.example).

| المتغير | الوصف |
|---|---|
| `DB_ADAPTER` | `memory` (افتراضي) أو `firestore` |
| `JWT_SECRET` | إلزامي في الإنتاج |
| `PORT` | افتراضي 8080 |
| `FIREBASE_SERVICE_ACCOUNT_B64`, `FIREBASE_STORAGE_BUCKET` | مع `firestore` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | الاستيراد بالذكاء الاصطناعي (الافتراضي في الكود `gemini-3.5-flash-lite`) |
| `CORS_ORIGIN` | عند فصل الواجهة عن الـ API |
| `MFA_ENFORCED` | `1` افتراضيًا، `0` للتشخيص فقط |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | اختياري: حدود معدل مشتركة وإبطال جلسات |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | اختياري: إشعارات Telegram |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | اختياري: Web Push |
| `ANDROID_PACKAGE_NAME`, `ANDROID_SHA256_CERT_FINGERPRINTS`, `IOS_BUNDLE_ID`, `APPLE_TEAM_ID` | ربط تطبيقات الجوال بالنطاق |
| `ALLOW_DEMO_IN_PRODUCTION` | `1` لعرض تجريبي فقط |
| `FIRESTORE_INDEX_BOOTSTRAP` | `1` ينشئ فهارس Firestore عند الإقلاع (staging) |
| `VITE_API_BASE`, `VITE_SALES_WHATSAPP`, `VITE_MONTHLY_PRICE`, `VITE_PRICE_2_BRANCHES`, `VITE_PRICE_3_BRANCHES`, `VITE_BRAND`, `VITE_DEMO_SLUG` | متغيرات بناء الواجهة وصفحة الهبوط |
| متغيرات SMS وMSG91 القديمة | غير مستخدمة |

## إعداد Firebase والنشر

1. أنشئ مشروع Firebase، فعّل Firestore (Native) وStorage، وانشر `firestore.rules` و`storage.rules`.
2. أنشئ service account، وحوّله: `base64 -w0 serviceAccount.json` وضعه في `FIREBASE_SERVICE_ACCOUNT_B64`.
3. على Vercel اربط المستودع (يقرأ `vercel.json`) وأضف المتغيرات. أو على Render: Build `npm install && npm run build`، Start `npm start`، Health Check `/api/health`.
4. بعد النشر افتح `/api/health`، والنجاح يعني `{"ok":true,"adapter":"firestore"}`.
5. أنشئ أول أدمن من `/admin` (بوابة الإعداد تُغلق بعد أول استخدام)، ثم أنشئ المحلات من لوحة الأدمن.

الخطوات التفصيلية في [START_HERE_AR.md](START_HERE_AR.md) و[docs/OPS_RUNBOOK.md](docs/OPS_RUNBOOK.md).

## ما لم يُتحقق منه

- لم تُجرَّب هنا اتصالات Firestore وStorage الحقيقية ولا النشر الفعلي ولا إشعارات Telegram وPush على أجهزة حقيقية.
- حالة الإطلاق المدفوع والبوابات المتبقية في [docs/REMAINING_BEFORE_RELEASE.md](docs/REMAINING_BEFORE_RELEASE.md).
