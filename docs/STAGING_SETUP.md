# دليل إعداد staging المنفصلة — Z-QR-Code

هذا الدليل ينفّذ البوابة 2 في `docs/REMAINING_BEFORE_RELEASE.md`: بيئة staging منفصلة بالكامل عن الإنتاج، قبل تنفيذ قائمة القبول في `docs/STAGING_ACCEPTANCE.md`.

المبدأ الأساسي: **لا بيانات عملاء، لا مشروع Firebase إنتاجي، لا أرقام دفع حقيقية، لا حسابات إنتاج، ولا أي إشعار أو رسالة WhatsApp تصل لعميل حقيقي.**

---

## 1) البيئة الحالية (قاعدة القرار)

| العنصر | الإنتاج | ملاحظة |
|---|---|---|
| ويب + API | `https://z-qr-menu.vercel.app` (مشروع Vercel `z-qr-menu`) | بناء `client/dist` + دالة `api/index.js` عبر `vercel.json` |
| قاعدة البيانات | متغير `DB_ADAPTER` على Vercel (مشفر، غير مقروء هنا) | `firestore` أو `memory` — يُتحقق منه في لوحة Vercel |
| Firebase | متغيرات `FIREBASE_SERVICE_ACCOUNT_B64` و`FIREBASE_STORAGE_BUCKET` على Vercel | مشروع الإنتاج |
| أسماء متغيرات الإنتاج المؤكدة على مشروع Vercel | `DB_ADAPTER`, `JWT_SECRET`, `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_B64`, `FIREBASE_STORAGE_BUCKET`, `TELEGRAM_BOT_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `MAIL_FROM`, `RESEND_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | القيم مشفرة ولا تُنسخ إلى Git |

خطة Vercel الحالية هي Hobby، والفصل الآمن يعني **مشروع Vercel مستقل** لـstaging (وليس بيئة preview في نفس المشروع) حتى تتباين متغيرات البيئة والنطاق تمامًا.

## 2) مشروع Firebase مخصص لـstaging

1. أنشئ مشروعًا جديدًا في Firebase Console باسم مثل `z-qr-menu-staging` (لا تستخدم نفس مشروع الإنتاج ولا namespace مشتركًا).
2. أضف تطبيق Android بمعرّف `com.zqrmenu.app` (نفس الـapplicationId الحالي، وبنفس مفتاح توقيع الإصدار)؛ سجّل بصمة SHA-256 لمفتاح التوقيع.
3. فعّل Cloud Messaging لهذا المشروع واحتفظ بـ:
   - `google-services.json` الخاص بـstaging (لا يُرفع إلى Git — مستبعد بالفعل عبر `.gitignore`؟ لا: أضفه تحت مسار غير متتبَّع أو مرّره كسر بناء، انظر §4).
   - Service Account JSON لمشروع الـstaging (لـ`FIREBASE_SERVICE_ACCOUNT_B64` على Vercel staging) — يُولّد من إعدادات Service Accounts في مشروع staging.
   - Bucket خاص: مثلًا `z-qr-menu-staging.firebasestorage.app` لـ`FIREBASE_STORAGE_BUCKET`.
4. أعد إنشاء قواعد Firestore وStorage نفسها (`firestore.rules`, `storage.rules`) على مشروع staging، وتأكد أن الإثباتات تُقرأ عبر مسار الخادم المصرح فقط.
5. أنشئ **حسابي اختبار** داخل مشروع staging فقط: حساب `platform_admin` وحساب `owner` لمحل تجريبي، بكلمات مرور اختبارية غير مستخدمة في الإنتاج.

### تكوين Firebase داخل تطبيق Android — **منفّذ الآن في هذا الفرع**

الكود السابق كان يستدعي `Firebase.initializeApp()` دون خيارات، والمستودع **لا يحتوي** على `google-services.json` ولا الإضافة `com.google.gms.google-services` في `mobile/android/` ولا `firebase_options.dart` المولّد — لذا كان تسجيل FCM سيفشل وقت التشغيل.

تم تنفيذ المسار الموصى به في `mobile/lib/main.dart`: تهيئة Firebase بخيارات Dart عبر `--dart-define` عند توفرها، مع بقاء المسار الافتراضي عند غيابها. القيم الخمس (من إعدادات مشروع Firebase staging → Project settings → General → تطبيق Android → SDK setup):

- `FIREBASE_API_KEY`
- `FIREBASE_APP_ID`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_MESSAGING_SENDER_ID`
- `FIREBASE_STORAGE_BUCKET` (اختياري)

بنفس الأسماء تُستخدم لاحقًا لبناء الإنتاج بقيم مشروع الإنتاج — لا خلط بين البيئتين ولا ملفات Firebase في Git.

> متبقٍ هنا فقط: إنشاء مشروع Firebase staging فعليًا وتوليد القيم الخمس من لوحته (خطوات §2 أعلاه).

## 3) مشروع Vercel مستقل للـstaging — **منشأ بالفعل (2026-12-02)**

تم إنشاء المشروع عبر موصل Vercel:

- **الاسم:** `z-qr-menu-staging` — **Project ID:** `prj_qycilgelunHnRPfctjrBjd9nqUSQ` — Team: `zyadgams-projects`
- **مربوط بـ** `zyadgfh/Z-QR-Code` (فرع الإنتاج `main`؛ النشر التلقائي عند الدفع **معطّل** في هذا المشروع — النشر يدوي من لوحة Vercel أو عبر الموصل)
- البناء مطابق للإنتاج: `npm run build` → `client/dist` + `api/index.js` عبر `vercel.json`
- **المتغيرات غير الحساسة المضبوطة** (production+preview): `DB_ADAPTER=memory`، `MFA_ENFORCED=0`، `VITE_MONTHLY_PRICE=399`، `VITE_SALES_WHATSAPP=+201000000000` (رقم اختباري)، `VITE_BRAND=Z-QR Staging` (علامة بصرية تفصل staging عن الإنتاج)

### ما تم إعداده بالفعل (2026-12-02، عبر موصل Vercel)

- `JWT_SECRET` جديد عشوائي (96 حرفًا) مضبوط على Production + Preview — نسخة منه في `releases/staging-handoff/VERCEL_STAGING_JWT_SECRET.txt` (مستبعد من Git)؛ يدويًا يمكن توليد بديل بـ:
  ```bash
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  ```
- `ALLOW_DEMO_IN_PRODUCTION=1` — يسمح بإقلاع الخادم في وضع الذاكرة على Vercel (`NODE_ENV=production`)؛ احذفه عند الانتقال إلى `firestore`.
- أول نشر staging من الفرع الحالي: `dpl_DGAtyoVFfP2itXnEPv75fZVBg21w` من commit `3d4e49c` — الدومين: `https://z-qr-menu-staging-zyadgams-projects.vercel.app`.

### حسابات الاختبار على staging (وضع الذاكرة)

وضع الذاكرة يبدأ ببيانات ديمو من `server/seed.js` — هذه هي حسابات staging المعتمدة لقائمة القبول (لا تُنشأ أبدًا في الإنتاج):

| الحساب | كلمة المرور | الدور | الغرض |
|---|---|---|---|
| `admin@qrmenu.app` | `admin123` | `platform_admin` | مراجعة الدفع، FCM، صندوق الإشعارات |
| `owner@nile.app` | `owner123` | `owner` | رحلة المالك: اشتراك، رفع إثبات، طلب جديد بعد رفض |
| `staff@nile.app` | `staff123` | `staff` | اختبار حجب أدمن عن غير `platform_admin` |
| `owner@burger.app` | `owner123` | `owner` | اختبار العزل بين المحلات (لا قراءة إثبات محل آخر) |

### ما يبقى على المالك قبل بدء رحلات القبول

1. **Deployment Protection:** المشروع الجديد مفعّل عليه SSO Protection لكل النشرات ما عدا الدومينات المخصصة؛ تطبيق Android والمتصفح بلا تسجيل Vercel سيُحجبان. عطّله من: Project → Settings → Deployment Protection.
2. عند الانتقال من اختبار الذاكرة السريع إلى قبول كامل: أنشئ مشروع Firebase staging (§2) وأضف `FIREBASE_SERVICE_ACCOUNT_B64` و`FIREBASE_STORAGE_BUCKET` الخاصين به، وغيّر `DB_ADAPTER` إلى `firestore` واحذف `ALLOW_DEMO_IN_PRODUCTION` — بيانات الذاكرة ديمو معروفة وتضيع عند إعادة التشغيل، وغير صالحة لاختبار التأخير 24 ساعة وتاريخ الطلبات.
3. `GEMINI_API_KEY` إذا احتجت اختبار استيراد المنيو: مفتاح منفصل أو فارغ (الميزة تُختبَر اختياريًا).

> جدول المتغيرات المرجعي الكامل:

| المتغير | قيمة staging | لماذا |
|---|---|---|
| `DB_ADAPTER` | `memory` للتجربة السريعة، أو `firestore` مع Service Account مشروع staging | فصل كامل عن بيانات الإنتاج |
| `FIRESTORE_COLLECTION_PREFIX` | بادئة أسماء الـcollections مثل `stg_` عند مشاركة نفس مشروع Firebase/القاعدة مع الإنتاج — staging يعمل على `stg_*` ولا يلمس بيانات الإنتاج إطلاقًا | عزل بيانات فوري بلا خطة Blaze (البديل الأقوى: قاعدة Firestore مسماة عبر `FIRESTORE_DB_ID` — تتطلب Blaze) |
| `JWT_SECRET` | سر جديد عشوائي طويل ≠ إنتاج | عزل الجلسات |
| `FIREBASE_SERVICE_ACCOUNT_B64` | Service Account لمشروع staging | لا لمس لمشروع الإنتاج |
| `FIREBASE_STORAGE_BUCKET` | bucket مشروع staging | حفظ الإثباتات التجريبية منفصلًا |
| `GEMINI_API_KEY` | مفتاح منفصل أو فارغ | لا استهلاك لحصة الإنتاج |
| `CORS_ORIGIN` | نطاق staging | منع تضارب النطاقات |
| `MFA_ENFORCED` | `0` لتسهيل الاختبار اليدوي فقط | الإنتاج يبقى `1` |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` | فارغة | لا بوت في staging |
| `RESEND_API_KEY` / `MAIL_FROM` / `VAPID_*` | فارغة أو مفاتيح تجريبية | لا بريد/push حقيقي |
| `UPSTASH_REDIS_REST_URL/TOKEN` | فارغة أو Upstash تجريبية | حدود معدل محلية في staging |
| `VITE_MONTHLY_PRICE` / `VITE_SALES_WHATSAPP` / `VITE_BRAND` | قيم تجريبية (رقم دعم اختباري) | رحلة WhatsApp تُختبر على رقم اختباري |

4. تأكد أن أي إشعار داخل التطبيق في staging يبقى داخل حسابات الاختبار، وأن رقم WhatsApp في نصوص الترقية هو رقم دعم **اختباري**، وأن الإرسال يبقى يدويًا بلا WhatsApp Cloud API.

## 4) بناء APK staging

```bash
cd mobile
flutter build apk --release \
  --dart-define=API_BASE_URL=https://z-qr-menu-staging.vercel.app \
  --dart-define=ZQR_API_BASE_URL=https://z-qr-menu-staging.vercel.app \
  --dart-define=FIREBASE_API_KEY=<staging> \
  --dart-define=FIREBASE_APP_ID=<staging> \
  --dart-define=FIREBASE_PROJECT_ID=<staging> \
  --dart-define=FIREBASE_MESSAGING_SENDER_ID=<staging> \
  --dart-define=FIREBASE_STORAGE_BUCKET=<staging-bucket>
```

- يُبنى **بنفس أسرار التوقيع الأربعة** في CI (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) — لا توقيع ثانٍ ولا keystore احتياطي.
- بما أن `applicationId` نفسه (`com.zqrmenu.app`)، فتثبيت staging APK على جهاز الاختبار يستبدل نسخة الإنتاج على ذلك الجهاز فقط — وهذا مقبول على جهاز اختبار مخصص.
- تحقق قبل التسليم أن `https://<staging-domain>/.well-known/assetlinks.json` يعمل بعد ضبط `ANDROID_SHA256_CERT_FINGERPRINTS` و`ANDROID_PACKAGE_NAME` على مشروع Vercel staging.

## 5) بوابات الجاهزية قبل بدء قائمة القبول

- [ ] مشروع Firebase staging جاهز بقواعد مطابقة للإنتاج.
- [ ] تكوين Firebase في التطبيق (أحد المسارين في §2) منفّذ ووصل لـCI.
- [ ] مشروع Vercel staging منشور ومستجيب على `/api/health` أو ما يعادله.
- [ ] حسابا الاختبار (`platform_admin` و`owner`) يعملان على staging فقط.
- [ ] أرقام الدفع وتعليمات InstaPay/المحفظة على staging هي أرقام اختبار.
- [ ] CI أخضر مع APK موقّع (البوابة 1) قبل استخدام الـAPK في رحلات staging.
