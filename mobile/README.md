# Z-QR-Code Mobile — تطبيق الجوال الأصلي (Flutter · نسختا APK مستقلتان)

تطبيق الجوال الرسمي لمنصة **Z-QR-Code** مبني بإطار **Flutter 3.27+ (Impeller Engine · 120Hz ProMotion)** وموحّد مع واجهة الويب في التصميم والحركة والأمان، ويُبنى في **نسختين مستقلتين تمامًا** بحزمتي أندرويد منفصلتين:

| النسخة | اسم التطبيق | معرّف الحزمة | نقطة الإقلاع | الوظيفة |
| :--- | :--- | :--- | :--- | :--- |
| **نسخة المشتركين والزبائن** | `Z-QR Menu` | `com.zqrmenu.app` | `lib/main.dart` (`--flavor subscriber`) | مسح رمز QR الطاولة للزبائن + بوابة الكافيهات المشتركة (المالك، الكاشير، الباريستا، الويتر) + طلب تسجيل حساب كافيه جديد (بريد أو هاتف) — **دون كشف لوحة السوبر أدمن** |
| **نسخة السوبر أدمن الحصرية** | `Z-QR Admin` | `com.zqrmenu.admin` | `lib/main_admin.dart` (`--flavor superadmin`) | مخصصة **حصريًا** لمدير المنصة (`platform_admin`) + التحقق بخطوتين الإلزامي + شريط الإشعارات الفوري وإشعارات الهاتف (`FCM zqr_admin_alerts`) + اعتماد طلبات الحسابات الجديدة وطلبات الدفع وإدارة المتاجر |

---

## الأسس الهندسية والتصميمية

1. **نظام تصميم Apple HIG & Liquid Glass**:
   - توكنات لونية وحركية متطابقة مع الويب (`lib/core/theme/apple_tokens.dart`) مع دعم الوضع الفاتح والداكن والتلقائي واتجاهَي العربية `RTL` والإنجليزية `LTR`.
2. **محرك الفيزياء اللمسي `UI Moments`**:
   - حل تحليلي مغلق لمعادلة الزنبرك التوافقي المخمّد `MomentSpring` في `ui_moments_physics.dart` ومكونات تفاعلية: `StretchSwitch`, `OdometerStepper`, `SwipeConfirmTrack`, `MorphActionPill`, `LiquidSegmented`, `PebbleRating`, `RollingNumberText`.
3. **إشعارات السوبر أدمن الفورية (`PlatformPushService`)**:
   - قناة إشعارات أندرويد عالية الأولوية (`zqr_admin_alerts`) مسجّلة في `MainActivity.kt` مع ربط تلقائي لتوكن **FCM** لعرض طلبات تسجيل الكافيهات الجديدة وطلبات الدفع في شريط إشعارات الهاتف فور وصولها.

---

## التشغيل السريع محليًا

```bash
cd mobile
flutter pub get
flutter analyze
flutter test

# تشغيل نسخة المشتركين والزبائن:
flutter run --flavor subscriber -t lib/main.dart --dart-define=API_BASE_URL=https://z-qr-menu.vercel.app

# تشغيل نسخة السوبر أدمن الحصرية:
flutter run --flavor superadmin -t lib/main_admin.dart --dart-define=API_BASE_URL=https://z-qr-menu.vercel.app
```

---

## بناء نسختي الـ APK الموقّعتين للإنتاج

راجع دليل إعداد مفتاح التوقيع الرسمي في [`../docs/MOBILE_TRUST_AND_SIGNING.md`](../docs/MOBILE_TRUST_AND_SIGNING.md)، ثم نفّذ سكربت البناء الموحّد:

```bash
# توليد مفتاح التوقيع الرسمي (مرّة واحدة فقط — مستبعد من Git)
./scripts/generate-signing-key.sh

# بناء نسختي APK الموقّعتين معًا (RSA-4096 · v2 + v3 + v4):
./scripts/build-apks.sh
```

الملفات الناتجة:
- `build/app/outputs/flutter-apk/Z-QR-Menu-Subscribers-v1.2.0-release.apk` (`com.zqrmenu.app`)
- `build/app/outputs/flutter-apk/Z-QR-SuperAdmin-v1.2.0-release.apk` (`com.zqrmenu.admin`)

---

## تهيئة Firebase لإشعارات شريط النظام (`--dart-define`)

يهيئ التطبيق Firebase عند الإقلاع عبر متغيرات `--dart-define` دون الحاجة لإيداع `google-services.json` في المستودع:

```bash
flutter build apk --release --flavor superadmin -t lib/main_admin.dart \
  --dart-define=API_BASE_URL=https://z-qr-menu.vercel.app \
  --dart-define=FIREBASE_API_KEY=<API key> \
  --dart-define=FIREBASE_APP_ID=<Android app ID> \
  --dart-define=FIREBASE_PROJECT_ID=<project id> \
  --dart-define=FIREBASE_MESSAGING_SENDER_ID=<sender id> \
  --dart-define=FIREBASE_STORAGE_BUCKET=<bucket>
```

## بصمة مفتاح التوقيع الرسمي (`assetlinks.json`)

يولّد الخادم ملف `/.well-known/assetlinks.json` تلقائيًا لكلتا الحزمتين (`com.zqrmenu.app` و`com.zqrmenu.admin`) باستخدام بصمة الشهادة الرسمية:

```text
B5:68:52:87:AA:AF:F7:0F:5B:E5:67:FC:58:64:6C:DD:4D:ED:DE:04:AD:15:79:16:49:1C:BA:C6:A0:D3:2A:1A
```
