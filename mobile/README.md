# Z QR Code — Native Mobile App (Flutter · Android & iOS)

تطبيق الجوال الأصلي لمنصة **Z QR Code** مبني بإطار **Flutter 3.27+ (Impeller Engine · 120Hz ProMotion)** وموحّد بالكامل مع المنصة الويب على الأسس التصميمية والحركية والأمنية الثلاثة:

1. **Apple Design System (`appledesign1` / HIG)**:
   - توكنات مطابقة للويب (`AppleTokens` في `lib/core/theme/apple_tokens.dart`) مع وضع فاتح وداكن وتلقائي كامل.
   - طبقات **Liquid Glass** الحقيقية (`BackdropFilter` + حد زجاجي علوي مضيء + تظليل متعدد الطبقات) في العناوين العائمة وأشرطة التنقل فقط (بدون تكديس زجاج فوق زجاج).
   - احترام كامل لاتجاه الواجهة العربي `RTL` والإنجليزي `LTR` وأهداف لمس لا تقل عن `44×44 pt`.
2. **UI Moments Tactile Physics (`ui_moments_physics.dart` + `ui_moments_widgets.dart`)**:
   - حل تحليلي مغلق لمعادلة الزنبرك التوافقي المخمّد من الدرجة الثانية `MomentSpring(omega, zeta)` بدون انحراف عددي وبسكون `0fps` عند الاستقرار.
   - حفظ الحجم ثنائي الأبعاد `squashVolume(s) = (exp(s), exp(-s))` ومقاومة السحب غير الخطية `rubberBand`.
   - 7 مكونات لمسية فيزيائية: `StretchSwitch`, `OdometerStepper`, `SwipeConfirmTrack`, `MorphActionPill`, `LiquidSegmented`, `PebbleRating`, `RollingNumberText`, و`StepTrackWidget`.
3. **GSAP Choreography Parity (`gsap_timeline.dart`)**:
   - سقف تتابع صارم (`<= 350ms` إجمالاً للقوائم الطويلة عبر `gsapCapStagger`) وحركات مقتصرة على خصائص الـ Compositor (`Transform` + `Opacity`) مع احترام `MediaQuery.disableAnimationsOf(context)`.

---

## التشغيل السريع محليًا

```bash
cd mobile
flutter pub get
flutter analyze
flutter test

# تشغيل التطبيق متصلاً بالخادم المحلي أو السحابي:
flutter run --dart-define=ZQR_API_BASE_URL=https://z-qr-menu.vercel.app
```

---

## بناء نسخة إنتاج موثّقة (خالية 100% من تحذيرات Play Protect و Gatekeeper)

راجع الدليل الكامل خطوة بخطوة في [`../docs/MOBILE_TRUST_AND_SIGNING.md`](../docs/MOBILE_TRUST_AND_SIGNING.md):

```bash
# 1) توليد مفتاح التوقيع الرسمي (مرّة واحدة فقط — مستبعد من Git)
./scripts/generate-signing-key.sh

# 2) بناء حزمة Google Play الرسمية (AAB) أو ملف APK الموقّع بـ v2/v3/v4
flutter build appbundle --release --dart-define=ZQR_API_BASE_URL=https://z-qr-menu.vercel.app
flutter build apk --release --dart-define=ZQR_API_BASE_URL=https://z-qr-menu.vercel.app

# 3) بناء أرشيف iOS الرسمي لـ App Store Connect / TestFlight على macOS
flutter build ipa --release --export-options-plist=ios/ExportOptions.plist
```

## تهيئة Firebase عبر `--dart-define` (بلا google-services.json في المستودع)

التطبيق يهيئ Firebase عند الإقلاع من قيم `--dart-define` إن وُجدت، وإلا يسقط على المسار الافتراضي (`google-services.json` أو لا شيء في المعاينة/الاختبارات). بهذا يُبنى كل من staging والإنتاج على مشروع Firebase منفصل دون إيداع أي ملف Firebase في Git:

```bash
flutter build apk --release \
  --dart-define=API_BASE_URL=https://<env-domain> \
  --dart-define=FIREBASE_API_KEY=<API key> \
  --dart-define=FIREBASE_APP_ID=<Android app ID> \
  --dart-define=FIREBASE_PROJECT_ID=<project id> \
  --dart-define=FIREBASE_MESSAGING_SENDER_ID=<sender id> \
  --dart-define=FIREBASE_STORAGE_BUCKET=<bucket>
```

- القيم الأربع الأولى إلزامية معًا؛ غياب أي منها يعني تجاهل المسار بالكامل (لا تهيئة جزئية).
- مصدر القيم: Firebase Console → Project settings → General → تطبيق Android → SDK setup.
- تسجيل FCM (`PlatformPushService`) يعمل فقط لدور `platform_admin` ويفشل بهدوء عند غياب الإعداد، فلا يُعطّل التطبيق.

## بوابة التوقيع ورحلات قبول staging الآلية

- بناء release الموقّع يفشل إجباريًا عند غياب الأسرار الأربعة في GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) — لا keystore احتياطي.
- رحلات قبول staging الآلية (41 بندًا: الدفع، الخصوصية، المراجعة، الرفض الأمني) تُنفَّذ على نشر staging بواسطة workflow «Staging Acceptance Journeys» وتنشر جدول PASS/FAIL في ملخص التشغيل.

## بصمة مفتاح التوقيع الرسمي

بصمة SHA-256 لشهادة مفتاح الرفع المستخدم في بناءات release الموقّعة (نفس المادة المخزنة في أسرار GitHub الأربعة) — وهي القيمة المرجعية لضبط `ANDROID_SHA256_CERT_FINGERPRINTS` على Vercel لتوليد `/.well-known/assetlinks.json`:

```
B5:68:52:87:AA:AF:F7:0F:5B:E5:67:FC:58:64:6C:DD:4D:ED:DE:04:AD:15:79:16:49:1C:BA:C6:A0:D3:2A:1A
```
