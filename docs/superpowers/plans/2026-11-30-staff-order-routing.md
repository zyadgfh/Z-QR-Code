# Staff Order Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** إضافة أدوار `owner/cashier/barista/waiter` ومسار طلبات داخلي وإشعارات حسب الدور وحسابات موظفين وحماية شاشة Flutter، مع الحفاظ على توافق API الحالي.

**Architecture:** يظل `memberships` مصدر عضوية المستخدم في المحل، وتضاف إليه هوية الدور والبيانات التشغيلية دون حذف `perms`. يبقى نموذج حالات الطلب الحالي، وتضاف حواجز خادمية وتسجيل منفذ الانتقال وتوجيه Web Push حسب الدور مع fallback. Flutter يختار البوابة حسب الدور، بينما Android/iOS يطبقان حماية الشاشة على المسارات التشغيلية.

**Tech Stack:** Node.js/Express، Firestore وMemoryDB، JWT/scrypt، Web Push، Flutter، Kotlin، Swift.

**Spec:** `docs/superpowers/specs/2026-11-30-staff-order-routing-design.md`

## Global Constraints

- لا تُرسل كلمات المرور أو hashes إلى أي عميل.
- لا تعتمد الحماية على إخفاء واجهة Flutter؛ كل انتقال طلب محمي خادميًا.
- تبقى حالات الطلب العامة `pending/preparing/ready/done` وتبقى حمولة العميل بلا تفاصيل داخلية.
- WhatsApp وTelegram لا يغيران حالة الطلب، وفشل الإشعار لا يفشل انتقال الحالة.
- لا نشر Vercel أو رفع APK قبل نجاح الاختبارات وبناء GitHub Actions.

## Review Focus

- موظف قديم بدور `staff` وصلاحيات `orders` يجب أن يستمر في دورة الطلب الحالية؛ اختبار توافق في `tests/staff-routing.test.mjs`.
- موظف بدور غير مناسب يحاول تنفيذ انتقال صحيح شكليًا؛ اختبار 403 مع بقاء الحالة.
- لا يوجد موظف فعال للدور التالي؛ اختبار fallback للمالك/الكاشير دون فشل الطلب.
- إعادة تعيين كلمة المرور يجب أن تبطل الجلسة القديمة؛ اختبار الجلسة القديمة والجديدة.
- التقاط الشاشة أثناء تشغيل Flutter؛ اختبار/فحص آلي لوجود `FLAG_SECURE` ومعالجة `isCaptured`.

---

### Task 1: نموذج الأدوار وحسابات الموظفين وحراس الخادم

**Files:**
- Modify: `server/services/shops.js`
- Modify: `server/routes/shop.js`
- Modify: `server/routes/auth.js`
- Modify: `server/seed.js`
- Create: `tests/staff-routing.test.mjs`

**Interfaces:**
- Produces `normalizeStaffRole(role, perms)`, `listStaff(db, shopId)`, `createStaff(db, shopId, payload)`, `updateStaff(db, shopId, userId, patch)`, `resetStaffPassword(db, shopId, userId, password)`, and `requireOperationalRole(req, allowedRoles)`.

- [ ] اكتب اختبارات فاشلة لإنشاء موظف بدور `cashier`، تعديل الهاتف والدور، إعادة تعيين كلمة المرور، منع تعطيل آخر مالك، ومنع انتقال الدور غير المسموح.
- [ ] شغّل `node --test tests/staff-routing.test.mjs` وتحقق من الفشل قبل التنفيذ.
- [ ] نفذ التطبيع المتوافق: `staff + orders` يعامل كـ `cashier` عند القراءة، والأدوار الجديدة تحفظ صراحة.
- [ ] أضف مسارات المالك لإدارة الموظفين وإعادة تعيين كلمة المرور ومسار تغيير كلمة المرور الإجباري.
- [ ] أضف حراس الدور إلى قبول/جاهز/تم مع تسجيل هوية المنفذ.
- [ ] شغّل الاختبار المستهدف ثم `npm test`.
- [ ] Commit: `feat: add operational staff roles and account management` مع trailer `Co-authored-by: Manus <dev-agent@manus.ai>`.

### Task 2: مسار الطلب والتوجيه والتسجيل

**Files:**
- Modify: `server/services/orders.js`
- Modify: `server/routes/shop.js`
- Modify: `server/services/audit.js`
- Modify: `tests/orders.test.mjs`
- Modify: `tests/staff-routing.test.mjs`

**Interfaces:**
- Produces `claimOrder(db, shopId, orderId, actor)` and enriched order fields `accepted_by/prepared_by/ready_by/delivered_by`.

- [ ] اكتب اختبارات انتقالات الكاشير ثم الباريستا ثم النادل، ومحاولات القفز بين الحالات.
- [ ] شغّل الاختبارات وتحقق من RED.
- [ ] نفذ تحديثات ذرية قدر الإمكان عبر واجهة DB الحالية، مع تحقق الحالة قبل الكتابة.
- [ ] أضف fallback تشغيليًا إذا لم يوجد دور مستلم، دون تغيير حالة الطلب إلى حالة غير صحيحة.
- [ ] شغّل اختبارات الطلبات كاملة.
- [ ] Commit: `feat: enforce routed order transitions` مع trailer.

### Task 3: إشعارات Web Push حسب الدور والإعدادات

**Files:**
- Modify: `server/lib/notifier.js`
- Modify: `server/routes/shop.js`
- Modify: `server/services/shops.js`
- Create: `tests/staff-notifications.test.mjs`

**Interfaces:**
- Produces `notifyRole(shopId, role, payload, options)` and shop `order_routing` settings with safe defaults.

- [ ] اكتب اختبارات اختيار الاشتراكات حسب الدور وfallback وعدم كشف بيانات حساسة.
- [ ] شغّلها وتحقق من RED.
- [ ] نفذ إعدادات التوجيه وقنوات Push/Telegram/WhatsApp الاختيارية دون جعلها مصدر حقيقة.
- [ ] اربط أحداث الطلب بإشعارات الكاشير والباريستا والنادل.
- [ ] شغّل اختبارات الإشعارات والاختبار الكامل.
- [ ] Commit: `feat: route order notifications by staff role` مع trailer.

### Task 4: Flutter: الدخول الأول والبوابات حسب الدور

**Files:**
- Modify: `mobile/lib/core/api/api_client.dart`
- Modify: `mobile/lib/features/merchant/merchant_login_screen.dart`
- Modify: `mobile/lib/features/merchant/merchant_shell_screen.dart`
- Modify: `mobile/lib/core/models/models.dart`
- Modify: `mobile/lib/core/i18n/strings.dart`
- Create: `mobile/lib/features/merchant/first_password_screen.dart`
- Modify: `mobile/test/widgets_smoke_test.dart`

**Interfaces:**
- Consumes login response `role`, `must_change_password`, and membership metadata.
- Produces role-gated shell tabs and first-password flow.

- [ ] أضف اختبار widget لفشل الدور غير المعروف ولعرض شاشة تغيير كلمة المرور.
- [ ] شغّل `flutter test` عبر GitHub Actions أو SDK المتاح وتحقق من RED إن أمكن.
- [ ] اربط الجلسة بالدور والعضوية، وامنع فتح shell قبل تغيير كلمة المرور المؤقتة.
- [ ] اجعل tabs/orders/KDS/POS/settings متاحة حسب الدور.
- [ ] شغّل تحليل Flutter والاختبارات.
- [ ] Commit: `feat: add role-based merchant Flutter flows` مع trailer.

### Task 5: حماية الشاشة Android/iOS

**Files:**
- Modify: `mobile/android/app/src/main/kotlin/com/zqrmenu/app/MainActivity.kt`
- Modify: `mobile/ios/Runner/AppDelegate.swift`
- Modify: `mobile/ios/Runner/Info.plist`
- Modify: `tests/mobile-trust.test.mjs`

- [ ] أضف فحصًا آليًا يثبت وجود `FLAG_SECURE` ومعالجة capture في iOS.
- [ ] نفذ الحماية عند إنشاء Activity وإخفاء محتوى التطبيق عند `UIScreen.isCaptured`.
- [ ] تحقق من عدم إضافة أذونات حساسة أو تعطيل ATS.
- [ ] شغّل فحص الثقة الحالي.
- [ ] Commit: `feat: protect operational screens from capture` مع trailer.

### Task 6: بوابة الجودة والتوثيق وAPK

**Files:**
- Modify: `docs/GRILLME_DECISIONS.md`
- Modify: `docs/MOBILE_TRUST_AND_SIGNING.md`
- Modify: `.github/workflows/flutter-ci.yml`

- [ ] شغّل `npm test` و`tsc` وبناء الويب.
- [ ] شغّل Flutter analyze/test/build عبر GitHub Actions.
- [ ] راجع diff بحثًا عن secrets، بيانات كلمات مرور، أو bypass للصلاحيات.
- [ ] حدّث الوثائق بنتائج التنفيذ وحالة screenshots.
- [ ] Commit: `docs: document staff routing and screen protection` مع trailer.

## Final verification

- تشغيل مجموعة الاختبارات الكاملة.
- فحص `git diff --check`.
- مراجعة artifact APK: package ID، وجود `z-qr-menu.vercel.app`، وSHA-256.
- عدم النشر أو الدمج إلى `main` إلا بإجراء صريح منفصل.
