# فهرس وثائق المشروع — Z-QR-Code

| الوثيقة | المحتوى |
| :--- | :--- |
| [`../README.md`](../README.md) | الواجهة الرئيسية للمستودع، عينات الشاشات، المعمارية، ونسختا الـ APK |
| [`../START_HERE_AR.md`](../START_HERE_AR.md) | دليل البدء السريع والنشر السحابي على Vercel وFirebase |
| [`../mobile/README.md`](../mobile/README.md) | دليل تطبيقَي Flutter (نسخة المشتركين `com.zqrmenu.app` ونسخة السوبر أدمن `com.zqrmenu.admin`) |
| [`PRODUCT_SPEC.md`](./PRODUCT_SPEC.md) | مواصفة المنتج الأصلية والمرجع الوظيفي للمتطلبات |
| [`GRILLME_DECISIONS.md`](./GRILLME_DECISIONS.md) | القرارات المعمارية وسجل تنفيذ الدفعات الهندسية |
| [`SECURITY.md`](./SECURITY.md) | نموذج الأمان، التشفير (`scrypt`, `JWT`, `TOTP`, `MFA_PEPPER`)، المعاملات الذرية، وعزل المستأجرين |
| [`MOBILE_TRUST_AND_SIGNING.md`](./MOBILE_TRUST_AND_SIGNING.md) | دليل توقيع تطبيقات Android/iOS الرسمي وتوثيق `assetlinks.json` وPlay Protect |
| [`OPS_RUNBOOK.md`](./OPS_RUNBOOK.md) | التشغيل السحابي، متغيرات البيئة، إشعارات تيليجرام وWeb Push وFCM، والدومينات |
| [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) | نظام التصميم: Apple HIG + Liquid Glass + فيزياء UI Moments + GSAP |
| [`UI_AUDIT.md`](./UI_AUDIT.md) | سجل تدقيق الشاشات وتجربة المستخدم |

## الملخص المعماري المحدّث
- **قاعدة البيانات والمعاملات**: **Cloud Firestore** مع معاملات ذرية (`db.runTransaction`) للطلبات والكوبونات ونقاط الولاء، ومحوّل `memory` مطابق للاختبارات والتطوير السريع.
- **إنشاء الحسابات والدخول**: يدعم إنشاء المحلات من لوحة السوبر أدمن مباشرة أو عبر **طلبات التسجيل الذاتي (`POST /api/public/signup-requests`)** من الصفحة الترحيبية وتطبيق المشتركين، مع قبول **البريد الإلكتروني أو رقم الهاتف** كاسم مستخدم.
- **الإشعارات**: إشعارات لحظية عبر **Telegram Bot** + **FCM Android/iOS Notification Channel (`zqr_admin_alerts`)** + **Web Push VAPID** + **SSE & Web Audio**.
- **تطبيقات الجوال**: نسختان مستقلتان من كود Flutter موحّد: `Z-QR Menu` للمشتركين والزبائن، و`Z-QR Admin` حصريًا للسوبر أدمن.
