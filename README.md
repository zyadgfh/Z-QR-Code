<div align="center">

<img src="./docs/assets/hero-banner.svg" alt="Z-QR-Code SaaS Platform" width="100%" />

<br />

[![Live Web Platform](https://img.shields.io/badge/Live_Platform-z--qr--menu.vercel.app-2563EB?style=for-the-badge)](https://z-qr-menu.vercel.app)
[![Android Releases](https://img.shields.io/badge/Android_Releases-GitHub-0F766E?style=for-the-badge)](https://github.com/zyadgfh/Z-QR-Code/releases)
[![Node tests](https://img.shields.io/badge/Node_tests-435_cases-16A34A?style=for-the-badge)](./tests)
[![Stack](https://img.shields.io/badge/React_%7C_Express_%7C_Firestore_%7C_Flutter-0F172A?style=for-the-badge)](#المعمارية)

<p align="center">
  <a href="#ما-هو-z-qr-code">ما هو المشروع؟</a> ·
  <a href="#المزايا">المزايا</a> ·
  <a href="#تطبيقات-الجوال">تطبيقات الجوال</a> ·
  <a href="#المعمارية">المعمارية</a> ·
  <a href="#التشغيل-المحلي">التشغيل المحلي</a> ·
  <a href="#الاختبارات-والتحقق">الاختبارات</a> ·
  <a href="#النشر-والإعدادات">النشر والإعدادات</a>
</p>

</div>

---

## ما هو Z-QR-Code؟

Z-QR-Code منصة ويب متعددة المستأجرين لإدارة منيو الكافيه والمطعم والطلبات داخل المكان. يفتح الزبون منيو المحل من رابط QR، ويستطيع صاحب المحل إدارة الطلبات والمنيو والطاولات والموظفين والمالية من لوحة واحدة.

يحتوي المستودع على تطبيق ويب React، وخادم Node.js/Express، ومحوّل Firestore للإنتاج مع محوّل ذاكرة للتطوير والاختبارات، وقاعدة كود Flutter لها مدخلان: تطبيق المشتركين والكافيهات، وتطبيق مستقل لمدير المنصة. مسار البناء الموثق في GitHub Actions يبني Android APK؛ وجود مكتبات Flutter وحده لا يعني أن إصدار iOS منشور من هذا المستودع.

## المزايا

### تجربة الزبون

- منيو عام لكل محل عبر `slug`، مع دعم رابط الطاولة `/:slug/t/:table`.
- عرض الفئات والأصناف والصور والأسعار وخيارات الإضافات.
- سلة، إنشاء طلب، وربط الطلب بجلسة الطاولة.
- فتح جلسة الطاولة وإدارتها، مع إغلاقها أو إنهائها من لوحة المحل عند اكتمال الخدمة.
- متابعة حالة الطلب وتقييمه بعد الإتمام.
- دعم العربية والإنجليزية مع تبديل اتجاه RTL/LTR في مسارات العميل.
- نداء الويتر ومحادثة الطاولة مع استقبال الردود من لوحة المحل.
- أكواد خصم وبرنامج ولاء مع تحقق TOTP أو Telegram قبل العمليات الحساسة.
- عروض القرب عند تفعيل إعدادات الميزة وصلاحية الموقع.

### تشغيل المحل

- استقبال طلبات الزبائن وتغيير مراحلها: `pending` و`preparing` و`ready` و`done` و`cancelled`.
- تحديد وقت التجهيز وإصدار نداء الاستلام.
- شاشة مطبخ وشاشة عرض للعميل.
- نقطة بيع للطلبات الخارجية والكاونتر والتيك أواي، مع ربط اختياري بالوردية.
- إدارة الطاولات، إنشاء روابطها وQR الخاص بها، وربطها بجلسات الطلبات.
- تنبيهات تشغيلية من الباريستا إلى المدير والكاشير، مثل نقص المواد أو ضغط الطلبات.
- تحديث الطلبات عبر آليات الواجهة الحالية، ومنها ETag وإشارات الخادم عند تفعيلها.
- تنبيهات صوتية في الواجهة عندما تسمح سياسة المتصفح بذلك.

### المنيو والمحتوى

- إدارة المحل والفئات والأصناف والأسعار وخيارات الإضافات.
- رفع صور الأصناف.
- استيراد CSV مع قالب، ومعاينة، ووضع dry-run قبل الحفظ.
- ترجمة بيانات المنيو.
- استخراج مسودة منيو من صورة عبر مسار AI اختياري.
- توليد صور أصناف عبر مزودات صور اختيارية عند ضبط إعداداتها.

### المالية والفروع

- ورديات وصندوق ومصروفات وتسجيل تحصيل واسترداد.
- تقارير مالية وتحليلات للطلبات والإيرادات ومتوسط الفاتورة.
- تصدير بيانات الطلبات وبعض التقارير إلى CSV.
- إدارة الفروع وخطط الفروع.
- إعدادات المحل وطرق الدفع.
- ربط QR بدومين مخصص بعد التحقق من إعدادات الدومين.
- طلبات الدفع وتسجيل طرق الدفع المتاحة، وفق إعدادات المحل.
- نسخ احتياطي واستعادة بيانات الكتالوج والمحل عبر Google Drive بعد ربط حساب المالك.
- تشغيل النسخ الاحتياطي المجدول وإعدادات الاحتفاظ بالبيانات عند تفعيلها من الخادم.

### الحسابات والإدارة

- إرسال طلب فتح حساب جديد بالبريد الإلكتروني أو رقم الهاتف.
- تسجيل دخول المالك والموظفين واستعادة كلمة المرور.
- أدوار العضوية الحالية: `owner` و`cashier` و`barista` و`waiter`.
- صلاحيات تفصيلية للطلبات والمنيو والأسعار والمدفوعات والمالية والإعدادات.
- تحقق ثنائي للمالك أو مدير المنصة عندما يفرضه الخادم.
- لوحة `platform_admin` لإدارة المحلات والموظفين والخطط، وقفل أو أرشفة المحلات، وإعادة تعيين كلمة مرور المالك، ومراجعة طلبات التسجيل والدفع، وإشعارات المنصة.

## تطبيقات الجوال

يحتوي مجلد `mobile/` على قاعدة Flutter مشتركة بمدخلين. يثبت مسار CI إصدارَي Android منفصلين بمعرّفي حزمة مختلفين، ويمكن تحديث وظائف كل مدخل بصورة مستقلة.

| التطبيق | نقطة الإقلاع | Package ID | الاستخدام |
| :--- | :--- | :--- | :--- |
| Z-QR Menu | `mobile/lib/main.dart` | `com.zqrmenu.app` | مسح QR، منيو الزبون، السلة، الطلب، حالة الطلب، وبوابة التاجر |
| Z-QR Admin | `mobile/lib/main_admin.dart` | `com.zqrmenu.admin` | مدير المنصة وحساب `platform_admin` وإشعارات الإدارة |

تستخدم قاعدة الكود حزم مسح QR والروابط العميقة والتخزين الآمن وFirebase Messaging والحركة. يثبت GitHub Actions تحليل Flutter، الاختبارات، بناء APK بنكهتي `subscriber` و`superadmin`، ثم اختبار الإقلاع والاستئناف والمصادقة على Android Emulator في الوضعين الفاتح والداكن.

إصدارات Android المنشورة توجد في [GitHub Releases](https://github.com/zyadgfh/Z-QR-Code/releases). لا توثق هذه الصفحة إصدار iOS منشورًا، ولا تعتبر إشعارات FCM مختبرة على جهاز حقيقي؛ مسار CI يختبر البناء وتدفق التطبيق والمحاكي.

## المسارات الرئيسية

### مسارات الويب

| الفئة | المسارات |
| :--- | :--- |
| عامة | `/`، `/:slug`، `/:slug/t/:table`، `/:slug/cart`، `/:slug/o/:orderId`، `/privacy`، `/terms` |
| دخول ولوحة المحل | `/dash/login`، `/dash`، `/dash/orders`، `/dash/sessions`، `/dash/finance`، `/dash/pos`، `/dash/menu`، `/dash/tables`، `/dash/settings`، `/dash/staff`، `/dash/analytics`، `/dash/discounts` |
| تشغيل إضافي | `/dash/kds`، `/dash/display` |
| مدير المنصة | `/admin` |

### مجموعات API

يعرّف الخادم مجموعات تحت `/api/auth` و`/api/public` و`/api/shop` و`/api/admin` و`/api/backup`. كما توجد مسارات للصحة وSEO وApp Links/Universal Links بحسب إعداد النشر. مسارات الإدارة مقيدة بدور `platform_admin` في الخادم.

## المعمارية

```text
Z-QR-Code/
├── api/index.js                  # مدخل Vercel serverless
├── server/
│   ├── app.js                    # تهيئة Express والترويسات والمسارات العامة
│   ├── index.js                  # تشغيل الخادم المحلي
│   ├── db/                       # Firestore للإنتاج وMemory للتطوير والاختبارات
│   ├── lib/                      # الجلسات، المصادقة، TOTP، ETag، تحديد المعدل
│   ├── routes/                   # auth، public، shop، admin، backup
│   └── services/                 # الطلبات، المنيو، الولاء، المالية، الفروع وغيرها
├── client/
│   ├── src/components/           # المكونات المشتركة ونظام الواجهة
│   ├── src/pages/customer/       # منيو الزبون والسلة وحالة الطلب
│   ├── src/pages/dash/           # لوحة المحل وKDS وPOS والمالية
│   └── src/pages/admin/          # لوحة مدير المنصة
├── mobile/                       # قاعدة Flutter ومدخلا التطبيق
├── tests/                        # اختبارات Node والتكامل والأمان وSEO
├── docs/                         # الأمن وأدلة التقوية والأصول البصرية
├── scripts/                      # SEO وحارس حجم الحزمة
├── firestore.rules               # قواعد Firestore الفعلية
├── storage.rules                 # قواعد التخزين الفعلية
├── vercel.json                   # إعداد نشر Vercel
└── .github/workflows/            # CI، Flutter CI، واختبارات staging
```

### طبقات التخزين والأمان

يستخدم الإنتاج Firestore، بينما يستخدم التطوير والاختبارات محوّل الذاكرة عند ضبطه لذلك. تُهش كلمات المرور خادميًا باستخدام `scrypt`، ولا ينبغي وصفها في الوثائق بأنها «مشفرة». يدعم الخادم JWT والجلسات الحديثة وTOTP وأكواد الاسترداد وتحديد المعدل، وتفرض قواعد Firestore وStorage حدود الوصول المنشورة في ملفات القواعد نفسها.

تتكامل الإشعارات الاختيارية مع Web Push وFCM وTelegram وفق الأسرار وإعدادات البيئة. يعتمد توفر كل قناة على ضبط مزودها، ولا تُفعّل تلقائيًا لمجرد تثبيت الحزم.

## التثبيت والتشغيل

يتطلب المشروع Node.js بإصدار `>=18.17` وnpm. يتطلب تشغيل تطبيق Flutter أو بناء APK تثبيت Flutter وAndroid SDK أيضًا. يستخدم CI إصدارات Node إضافية للتحقق.

```bash
# جلب المشروع
git clone https://github.com/zyadgfh/Z-QR-Code.git
cd Z-QR-Code

# تثبيت اعتماديات الجذر وworkspaces
npm ci

# إنشاء ملف البيئة المحلي
cp .env.example .env
```

عدّل `.env` بما يناسب البيئة. يكفي محوّل الذاكرة للتطوير والاختبارات، بينما تحتاج Firestore والتخزين وGemini وTelegram وFCM إلى إعداداتها الخاصة.

```bash
# تشغيل الخادم المحلي على الإعداد الافتراضي
npm run dev

# تشغيل واجهة Vite مع HMR
npm run dev:client

# بناء واجهة الإنتاج وتشغيل خطوات SEO وحارس حجم الحزمة
npm run build

# تشغيل اختبارات Node
npm test

# تشغيل حارس حجم الحزمة وحده
npm run check:bundle

# زرع بيانات التطوير عند الحاجة
npm run seed

# تشغيل نسخة الإنتاج محليًا بعد تنفيذ npm run build
npm start
```

يقرأ الخادم إعداداته من متغيرات البيئة. لا تضع مفاتيح حقيقية أو ملف `.env` في المستودع.

## بناء Flutter وAndroid

يتطلب البناء المحلي Flutter وAndroid SDK ومفتاح توقيع صالحًا. يوفر المستودع سكربتات مساعدة، بينما يبقى GitHub Actions المسار الكامل المعتمد لبناء APK الموقّع واختبار المحاكي.

```bash
cd mobile
flutter pub get
flutter analyze
flutter test

# من جذر المستودع
bash mobile/scripts/build-apks.sh
```

توجد سكربتات إضافية لتوليد مفتاح التوقيع وتشغيل مجموعة اختبارات المحاكي في `mobile/scripts/`. لا تشغّل سكربت التوقيع المحلي قبل فهم مكان تخزين المفتاح ومتطلبات الأمان.

## الاختبارات والتحقق

يشغّل `npm test` اختبارات Node الموجودة في `tests/*.test.mjs`. تشمل المجموعة التكامل، المصادقة، عزل المستأجرين، الطلبات، المالية، الولاء، الأمان، SEO، التخزين، والإشعارات. يثبت المستودع حاليًا 435 حالة اختبار موزعة على ملفات الاختبار؛ عدد الحالات ليس وعدًا بنتيجة ناجحة لكل تشغيل.

تشمل workflows الرئيسية:

- [`ci.yml`](./.github/workflows/ci.yml): تثبيت Node، الاختبارات، بناء الويب، فحص الحزمة، وتدقيق الاعتماديات.
- [`flutter-ci.yml`](./.github/workflows/flutter-ci.yml): `flutter analyze`، اختبارات Flutter، بناء APK، التوقيع، واختبارات Android Emulator.
- [`staging-acceptance.yml`](./.github/workflows/staging-acceptance.yml): رحلات قبول HTTP ضد بيئة staging عند تشغيل workflow وشروطه.

## النشر والإعدادات

المشروع مهيأ للنشر على Vercel عبر [`vercel.json`](./vercel.json). يستخدم Vercel `api/index.js` كمدخل للخادم ويخدم مخرجات `client/dist` بعد البناء.

### نشر الويب على Vercel

1. اربط مستودع GitHub بمشروع Vercel.
2. اترك أوامر Vercel المعرّفة في `vercel.json`: `npm ci` للتثبيت، و`npm run build` للبناء، و`client/dist` كمجلد إخراج.
3. أضف متغيرات البيئة الخاصة ببيئة الإنتاج من جدول الإعدادات أدناه.
4. نفّذ النشر ثم تحقّق من الصفحة العامة ومسارات الصحة وSEO.

يعرّف `vercel.json` أيضًا مهام Cron للاحتفاظ بالبيانات والنسخ الاحتياطي. لا تعمل مهمة النسخ الاحتياطي إلا عند تفعيلها وإعداد Google Drive وصلاحيات المالك.

### بناء Android عبر GitHub Actions

يوفر workflow [`flutter-ci.yml`](./.github/workflows/flutter-ci.yml) مدخل `workflow_dispatch` لبناء نسختي Android. يتطلب البناء الموقّع أسرار التوقيع المعرّفة في إعدادات GitHub، ثم يرفع workflow ملفات APK كـArtifacts ويحدّث إصدار Android المخصص عند تشغيل شروط الإصدار.

توجد أوامر البناء المحلي واختبارات Flutter في قسم [بناء Flutter وAndroid](#بناء-flutter-وandroid) أعلاه. استخدم سكربتات `mobile/scripts/` لاختبارات المحاكي وبناء التوقيع وفق إعدادات البيئة. لا تضع مفاتيح التوقيع أو أسرار Firebase داخل المستودع.

المتغيرات الأساسية تختلف حسب البيئة، لكن إعداد الإنتاج يحتاج على الأقل قاعدة بيانات واتصال جلسات آمنين. المتغيرات الشائعة تشمل:

| المتغير | الاستخدام |
| :--- | :--- |
| `DB_ADAPTER` | `firestore` للإنتاج و`memory` للتطوير والاختبارات |
| `JWT_SECRET` | توقيع الجلسات والرموز |
| `MFA_PEPPER` | حماية أكواد استرداد 2FA |
| `FIREBASE_SERVICE_ACCOUNT_B64` | حساب خدمة Firebase للخادم |
| `FIREBASE_STORAGE_BUCKET` | تخزين صور الأصناف والملفات الخاصة |
| `GEMINI_API_KEY` | مسار استخراج المنيو والمزايا المدعومة بالذكاء الاصطناعي |
| `TELEGRAM_BOT_TOKEN` و`TELEGRAM_WEBHOOK_SECRET` | إشعارات Telegram والتحقق من Webhook |
| `ADMIN_TELEGRAM_CHAT_ID` | وجهة إشعارات مدير المنصة |
| `VAPID_PUBLIC_KEY` و`VAPID_PRIVATE_KEY` | Web Push |
| `UPSTASH_REDIS_REST_URL` و`UPSTASH_REDIS_REST_TOKEN` | مشاركة حدود المعدل والجلسات عند الحاجة |
| `FIREBASE_*` الخاصة بـ FCM | إشعارات تطبيقات الجوال عند إعداد Firebase Messaging |
| `GOOGLE_OAUTH_CLIENT_ID` و`GOOGLE_OAUTH_CLIENT_SECRET` | ربط Google Drive للنسخ الاحتياطي عند تفعيل OAuth |
| `GOOGLE_OAUTH_REDIRECT_URL` أو `PUBLIC_BASE_URL` | عنوان callback لربط Google Drive |
| `BACKUP_ENABLED` و`BACKUP_CRON_LIMIT` | تفعيل النسخ المجدول وحدّه التشغيلي |
| `BACKUP_TOKEN_KEY` | مفتاح تشفير رموز النسخ الاحتياطي؛ يُشتق من `JWT_SECRET` عند غيابه |

راجع `.env.example` وملفات الخادم قبل إضافة متغير جديد. بعض الميزات اختيارية أو مشروطة بدور المستخدم أو إعدادات المزود.

## التوثيق المرتبط

- [النموذج الأمني](./docs/SECURITY.md)
- [أدلة التقوية](./docs/agent-hardening/)
- [اختبارات Node](./tests/)
- [اختبارات Flutter](./mobile/test/)
- [اختبارات التكامل](./mobile/integration_test/)
- [قواعد Firestore](./firestore.rules) و[قواعد Storage](./storage.rules)
- [حارس حجم الحزمة](./scripts/check-bundle.cjs)
- [Flutter CI](./.github/workflows/flutter-ci.yml)
- [إصدارات Android](https://github.com/zyadgfh/Z-QR-Code/releases)
