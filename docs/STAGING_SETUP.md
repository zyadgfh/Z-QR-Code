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

### تكوين Firebase داخل تطبيق Android (ثغرة يجب إغلاقها في staging)

الكود الحالي يستدعي `Firebase.initializeApp()` دون خيارات، والمستودع **لا يحتوي** على `google-services.json` ولا الإضافة `com.google.gms.google-services` في `mobile/android/` ولا `firebase_options.dart` المولّد. هذا يعني أن تسجيل FCM سيفشل وقت التشغيل حتى إتمام أحد المسارين التاليين — وهو شرط مسبق لرحلة Android في `docs/STAGING_ACCEPTANCE.md`:

- **المسار الموصى به (متوافق مع الفصل):** تهيئة Firebase بخيارات Dart عبر `--dart-define` (قيم مشروع staging فقط: `FIREBASE_STAGING_API_KEY`, `FIREBASE_STAGING_PROJECT_ID`, `FIREBASE_STAGING_MESSAGING_SENDER_ID`, `FIREBASE_STAGING_APP_ID`) وتمريرها إلى `Firebase.initializeApp(options: …)` في `mobile/lib/main.dart`، مع إبقاء قيم الإنتاج خارج Git.
- أو إضافة الإضافة `com.google.gms.google-services` ووضع `google-services.json` الخاص بالبيئة المبنية في `mobile/android/app/` قبل البناء (الملف مستبعد من Git؛ في CI يُكتب من سر مثل `GOOGLE_SERVICES_JSON_STAGING_B64`).

> ملاحظة: أي من المسارين يُنفَّذ مرة واحدة ويُراجع في PR، لأنه يلمس `mobile/lib/main.dart` أو إعدادات Gradle، وسيمر حتمًا على workflow الـFlutter.

## 3) مشروع Vercel مستقل للـstaging

1. أنشئ مشروعًا جديدًا باسم `z-qr-menu-staging` متصلًا بنفس مستودع GitHub (يمكن إنشاؤه مباشرة من موصل Vercel في هذه الجلسة بعد التأكيد).
2. اربطه بفرع إطلاق مستقر أو استخدم نشرًا يدويًا حتى الدمج في `main`.
3. اضبط متغيرات البيئة وفق الجدول التالي — **قيم staging فقط**:

| المتغير | قيمة staging | لماذا |
|---|---|---|
| `DB_ADAPTER` | `memory` للتجربة السريعة، أو `firestore` مع Service Account مشروع staging | فصل كامل عن بيانات الإنتاج |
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
  --dart-define=ZQR_API_BASE_URL=https://z-qr-menu-staging.vercel.app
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
