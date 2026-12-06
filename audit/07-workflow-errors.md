# 07 — أخطاء سير العمل (FLOW) — CI/CD والنشر والتشغيل

---

### FLOW-01 — ‏`ci.yml` لا يشغّل typecheck ولا build ولا `check:bundle`، والتدقيق على `critical` فقط
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `.github/workflows/ci.yml:20-21` (`npm ci` + `npm test` فقط)، `:32` `npm audit --audit-level=critical`.
- **الأثر:** خطأ TypeScript أو تضخم الحزمة الأولية يصل `main` وينكسر بناء Vercel؛ ثغرات `high` تمر.
- **الإصلاح:** خطوات `npm run build`, `npx tsc --noEmit -p client`, `npm run check:bundle`، و`--audit-level=high`. الجهد S.

### FLOW-02 — ‏`flutter-ci.yml`: صلاحية `contents: write` على مستوى الملف وتشغيل على `arena/**`
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `.github/workflows/flutter-ci.yml:18-19` (يمنح كل الوظائف حق الكتابة) و`:6-8` (push على `arena/**`).
- **الأثر:** أي خطوة/action مخترقة في وظائف البناء أو الاختبار تستطيع الكتابة على المستودع؛ استهلاك دقائق macOS/emulator لكل دفعة على فروع العمل.
- **الإصلاح:** `contents: read` افتراضيًا و`write` لوظيفة الإصدار فقط؛ تقييد الفروع. الجهد S.

### FLOW-03 — رقم الإصدار `v1.2.0` مكتوب يدويًا في 20+ موضعًا
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** `.github/workflows/flutter-ci.yml:113-209` (أسماء APK، الأصول، `gh release … v1.2.0-apk --clobber` في `:165-171`).
- **الأثر:** كل دفعة على main **تستبدل** أصول الإصدار v1.2.0 نفسه (`--clobber`) — لا يمكن الرجوع لنسخة سابقة ومستخدمو الرابط يحصلون على ملف مختلف بنفس الاسم.
- **الإصلاح:** استخراج الإصدار من `pubspec.yaml` وإنشاء وسم جديد لكل إصدار. الجهد S.

### FLOW-04 — ‏`flutter create` داخل CI
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** `.github/workflows/flutter-ci.yml:44`.
- **الأثر:** ملفات المنصة (Gradle/Xcode) تُولَّد في كل تشغيل — اختلاف بين ما يُختبر محليًا وما يُبنى، وتغيير صامت مع ترقية Flutter.
- **الإصلاح:** تتبّع `android/` و`ios/` كاملة في Git. الجهد M.

### FLOW-05 — خطوة التوقيع تُفشل PRs التي لا تصلها الأسرار
- **الخطورة:** P3 · **الثقة:** متوسطة
- **الدليل:** `.github/workflows/flutter-ci.yml:73-76` تقرأ أسرار keystore دون شرط `if` يتخطاها عند غيابها (Dependabot وPRs من forks لا تصلها الأسرار).
- **الإصلاح:** `if: env.SECRET_KEYSTORE_B64 != ''` أو بناء debug للـ PR. الجهد S.

### FLOW-06 — Vercel يستخدم `npm install` بدل `npm ci`
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `vercel.json` `"installCommand": "npm install"`.
- **الأثر:** الإنتاج قد يبني بإصدارات مختلفة عما اختُبر في CI (الـ CI يستخدم `npm ci`).
- **الإصلاح:** `npm ci`. الجهد S (تعديل إعداد — يحتاج موافقتك).

### FLOW-07 — كل فرع/Dependabot PR يُنشر Preview بأسرار الإنتاج
- **الخطورة:** P2 · **الثقة:** متوسطة (موصل Vercel قراءة فقط)
- **الدليل:** آخر نشرات مشروع `z-qr-menu`: Preview لفروع `dependabot/github_actions/*` و`arena/*`؛ متغيرات مثل `MFA_PEPPER` و`VAPID_PRIVATE_KEY` وغيرها مستهدفة لـ `production` و`preview` معًا. يوجد مشروع منفصل `z-qr-menu-staging` لكن الـ previews تُبنى في مشروع الإنتاج.
- **الإصلاح:** نقل الـ previews لمشروع staging أو فصل الأسرار حسب البيئة؛ تفعيل Deployment Protection. الجهد S. **مرتبط:** SEC-16.

### FLOW-08 — ‏`staging-acceptance.yml` و`security-fingerprint.yml` غير مربوطين كشرط دمج
- **الخطورة:** P3 · **الثقة:** متوسطة
- **الدليل:** `staging-acceptance.yml:3-11` يعمل فقط عند تغيّر `tests/staging/**` أو يدويًا (لا يعمل على PRs تغيّر الخادم)؛ `security-fingerprint.yml` يومي/عند تغيّر `storage.rules` ويفحص الإنتاج بعد النشر لا قبله؛ لا يوجد في المستودع ما يجعل أيًّا منهما شرطًا للدمج.
- **الإصلاح:** حماية فرع main بفحوص مطلوبة (`ci`, `flutter analyze`). الجهد S (إعداد GitHub).

### FLOW-09 — لا توجد مهام مجدولة لصيانة البيانات
- مُغطاة في **INC-05**.

---
**تم التحقق:** Dependabot مفعل لـ npm وgithub-actions أسبوعيًا (`.github/dependabot.yml`) — جيد. لا يوجد مشروع Supabase متعلق بهذا المستودع (المشاريع الموجودة في الحساب: mizan-finance, jobscope-research, gameya, Z-Syst, maya-assistant, careos — كلها INACTIVE)، والتطبيق يعتمد Firestore فقط؛ لا إجراء مطلوب.
