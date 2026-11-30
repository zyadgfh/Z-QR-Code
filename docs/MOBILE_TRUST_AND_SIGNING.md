# دليل الثقة والتوقيع الرقمي لتطبيق الجوال — Z QR Code (Android Play Protect & Apple App Store)

يوضّح هذا المستند الهندسة الأمنية المطبّقة في `mobile/` و`server/` لضمان تثبيت وتشغيل تطبيق **Z QR Code** على أجهزة **Android** و**iOS** بسلاسة تامة **دون ظهور تحذير «التطبيق ضار / غير معروف / محظور بواسطة Google Play Protect» أو رفض Apple App Review**.

---

## 1) لماذا يظهر تحذير «التطبيق ضار أو غير معروف» عادةً وكيف عالجناه جذريًا؟

تُطلق أنظمة **Google Play Protect** و**Android Package Verifier** و**Apple App Review** تحذيرات الحظر أو الاشتباه عند وجود واحد أو أكثر من الأسباب التالية — وقد تم إغلاقها جميعًا هندسيًا في المشروع:

| السبب الجذري للتحذير الأمني | الحل الهندسي المطبّق في `Z QR Code` |
|---|---|
| توقيع الإصدار بمفتاح التطوير العام `debug.keystore` | يرفض ملف `mobile/android/app/build.gradle.kts` بناء أي نسخة `release` غير موقّعة بمفتاح إنتاج خاص (`GradleException`)، ويفعّل مخططات التوقيع الحديثة **APK Signature Scheme v2 + v3 + v4**. |
| طلب أذونات حساسة أو خطرة تثير مصنّفات البرمجيات الضارة | ملف `AndroidManifest.xml` يقتصر على (`INTERNET`, `VIBRATE`, `POST_NOTIFICATIONS`, و`CAMERA` اختيارية لمسح الـ QR فقط)، ويحذف قسريًا عبر `tools:node="remove"` أذونات `REQUEST_INSTALL_PACKAGES`, `SYSTEM_ALERT_WINDOW`, `QUERY_ALL_PACKAGES`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `ACCESS_FINE_LOCATION`, `READ_PHONE_STATE`, `RECORD_AUDIO`, و`AD_ID`. |
| اتصالات HTTP غير مشفّرة (Cleartext Traffic) | ضبط `android:usesCleartextTraffic="false"` مع `network_security_config.xml` على أندرويد، و`NSAllowsArbitraryLoads = false` (ATS صارم) على iOS، مع رفض عناوين `http://` غير المحلية داخل `ZQrApiClient`. |
| نسخ احتياطي سحابي غير مشفّر لرموز الجلسة (Tokens) | تخزين رمز التاجر داخل **Android Keystore (`EncryptedSharedPreferences`)** و**iOS Keychain (`first_unlock_this_device`)** عبر `flutter_secure_storage`، مع تعطيل `allowBackup="false"` وقواعد `data_extraction_rules.xml`. |
| غياب التحقق المتبادل بين النطاق والتطبيق | تقديم `GET /.well-known/assetlinks.json` و`GET /.well-known/apple-app-site-association` مباشرة من الخادم وربطهما بـ `android:autoVerify="true"` و`applinks:z-qr-menu.vercel.app`. |
| غياب ملف الخصوصية الإلزامي لآبل (iOS 17+) | تضمين `mobile/ios/Runner/PrivacyInfo.xcprivacy` مصرّحًا بـ `NSPrivacyTracking = false` وأكواد السبب الرسمية `CA92.1` و`C617.1`، مع وصف كاميرا مترجم للعربية والإنجليزية. |
| استهداف SDK قديم أو عدم توافق صفحات الذاكرة 16KB | ضبط `compileSdk = 35` و`targetSdk = 35` (Android 15) وتفعيل محاذاة مكتبات JNI لصفحات 16KB وتقليص الكود عبر R8 (`isMinifyEnabled = true`). |

---

## 2) خطوات التوقيع الرسمي والنشر على Google Play (Android)

1. **توليد مفتاح Upload Keystore الخاص بك (مرّة واحدة فقط، ويُحفظ في خزنة أسرار آمنة خارج Git):**
   ```bash
   cd mobile
   ./scripts/generate-signing-key.sh
   ```
   ينشئ السكربت ملف `mobile/android/upload-keystore.jks` بخوارزمية **RSA 4096-bit** وملف `mobile/android/key.properties` ويعرض بصمة **SHA-256** الجاهزة.

2. **ضبط متغيرات البيئة على الخادم (Vercel / Production) لتفعيل التحقق الفوري من النطاق (`assetlinks.json`):**
   - `ANDROID_PACKAGE_NAME=com.zqrmenu.app`
   - `ANDROID_SHA256_CERT_FINGERPRINTS=<بصمة SHA-256 الناتجة من السكربت أو من Play App Signing>`

3. **بناء حزمة المتجر الرسمية (AAB) ورفعها إلى Google Play Console مع تفعيل Play App Signing:**
   ```bash
   cd mobile
   flutter build appbundle --release --dart-define=ZQR_API_BASE_URL=https://z-qr-menu.vercel.app
   ```
   > **نصيحة مهمّة للتوزيع المباشر خارج المتجر (إن لزم للاختبار الميداني):** استخدم مسار **Google Play Internal App Sharing** أو **Closed Testing** بدلاً من إرسال ملفات APK مجهولة عبر تطبيقات المراسلة؛ فالتحميل من Google Play يمنح الحزمة شهادة فحص Play Protect فورية على جميع أجهزة أندرويد.

---

## 3) خطوات التوقيع الرسمي والنشر على Apple App Store / TestFlight (iOS)

1. سجّل المعرّف `com.zqrmenu.app` في حساب **Apple Developer Program** وفعّل قدرات **Associated Domains**.
2. اضبط متغيرات البيئة على الخادم لتفعيل `/.well-known/apple-app-site-association`:
   - `APPLE_TEAM_ID=<معرّف فريق آبل المكوّن من 10 خانات>`
   - `IOS_BUNDLE_ID=com.zqrmenu.app`
3. حدّث `<YOUR_APPLE_TEAM_ID>` داخل `mobile/ios/ExportOptions.plist` أو عبر إعدادات التوقيع في Xcode.
4. ابنِ أرشيف التوزيع الرسمي وارفع الحزمة إلى **TestFlight / App Store Connect**:
   ```bash
   cd mobile
   flutter build ipa --release \
     --export-options-plist=ios/ExportOptions.plist \
     --dart-define=ZQR_API_BASE_URL=https://z-qr-menu.vercel.app
   ```
