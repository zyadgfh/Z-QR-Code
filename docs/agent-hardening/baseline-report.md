# Step 01 — تقرير الـBaseline

> تاريخ القياس: 2026-12-09، 23:20 بتوقيت القاهرة.
> الفرع: `agent/zqrcode-comprehensive-hardening` (متفرّع من `main`).
> الأساس: `main` @ `75c6eb4ee64386b2e4559321ab497e2ef2dda9c3` — شجرة عمل نظيفة عند الاستنساخ، صفر تعديلات غير محفوظة.
> المنهج: استنساخ عام للمستودع + تشغيل فعلي محلي. لا كتابة ولا نشر ولا لمس لأي بيئة إنتاجية.

## 1) نسخة المستودع والحالة

| البند | القيمة |
|---|---|
| المستودع | `zyadgfh/Z-QR-Code` (عام) |
| الفرع الأساسي | `main` @ `75c6eb4` |
| فروع أخرى على origin | `feat/paid-launch-finalization` (غير مدموج) |
| Pull requests مفتوحة | صفر |
| ملفات متتبَّعة | 759 |
| ملفات `.env` متتبَّعة | لا شيء — `.env.example` فقط |
| مسح أنماط أسرار في الملفات المتتبَّعة (`AIza…`, `sk-…`, `ghp_…`, `github_pat_…`, `xox…`, مفاتيح خاصة) | صفر نتائج |

## 2) أدوات البيئة

| الأداة | المتاح | ملاحظة |
|---|---|---|
| Node | v22.23.5 | `package.json` يطلب `>=18.17` |
| npm | 10.9.9 | |
| git | 2.34.1 | |
| tsc | متاح (ضمن `client` devDependencies) | يُشغَّل عبر `npm run build` |
| Flutter / Dart / Android SDK | **غير متاح** | لا يمكن تشغيل `flutter analyze`/`test`/APK هنا |
| أدوات Vercel / Firebase Admin | **غير متاحة** في سطح هذه المهمة | لا قراءة لمتغيرات البيئة الحيّة ولا لحالة النشر |

## 3) الأوامر ونتائجها

### `npm ci`
- النتيجة: نجاح، 379 حزمة، 19 ثانية.
- تحذيرات غير حاجزة: `EBADENGINE` لأن `@firebase/auth@1.13.11` يطلب Node `>=24.12.0` (البيئة 22)؛ `node-domexception` مهجورة.

### `npm test` (`node --test --test-force-exit tests/*.test.mjs`)
- النتيجة: **367 ناجحًا، 0 فاشل، 0 متخطى**.
- التفصيل: شُغِّل على 4 مجموعات (137 + 99 + 64 + 67) لأن التشغيل الواحد الكامل يتجاوز سقف 115 ثانية لكل أمر في هذه البيئة (وصل إلى الاختبار 346 قبل القطع، بلا فشل). لم يُعدَّل أي اختبار ولم يُستثنَ ملف.

### `npm run build` (`tsc --noEmit` + `vite build` + `check:bundle`)
- النتيجة: نجاح. Vite بنى في 2.14 ثانية. `tsc --noEmit` نظيف.
- حجم حزمة الإقلاع: **158.5 KB gzip** من 6 ملفات، السقف 200 KB → `check:bundle: PASS`.

### `npm audit --omit=dev`
- النتيجة: **0 ثغرات** (info 0 / low 0 / moderate 0 / high 0 / critical 0).

### `git status`
- نظيف قبل إنشاء الفرع، وصفر ملفات غير متتبَّعة. لم تُحذف أو تُكتب فوق أي تعديلات موجودة.

## 4) CI الموجود في المستودع

| Workflow | المحتوى | الحالة على `75c6eb4` (مقروءة من GitHub API) |
|---|---|---|
| `ci.yml` | matrix Node 22 و26: `npm ci` ثم `npm test` ثم `npm run build` ثم `check:bundle`؛ ومهمة `npm audit --audit-level=high` | **PASS** — `test (22)` و`test (26)` و`audit` كلها `success` |
| `security-fingerprint.yml` | بوابة `scripts/security-fingerprint.mjs` | **PASS** — `fingerprint: success` (آخر تشغيل مجدول) |
| `staging-acceptance.yml` | رحلات الدفع والخصوصية والمراجعة على staging | **FAIL** — الوظيفة «Payment, Privacy & Review journeys vs staging» فشلت؛ الخطوة الفاشلة: «انتظار نشر staging وجاهزية الفهارس (main) / تحمل قديم على الفروع». التشغيل `48330037971` بتاريخ 2026-12-09 14:56Z |
| `flutter-ci.yml` | بناء/تحليل Flutter وتوقيع APK بأسرار GitHub | لم يُقرأ تشغيله؛ لا Flutter SDK هنا |

**الخلاصة**: بوابات الكود خضراء، وبوابة القبول على staging حمراء عند رأس `main`. سببها على الأرجح أن staging لم يصل إلى الجاهزية التي ينتظرها الـworkflow (بيئة staging الحالية على محوّل الذاكرة وبلا فهارس) — وهذا مرتبط مباشرة بالتعارض C-07. أي «CI أخضر» في معايير القبول يجب أن يشمل هذه البوابة، فهي ليست خضراء الآن.

## 5) حالة البيئات كما هي موثّقة (لم تُفحص حيًّا)

- **الإنتاج**: مشروع Vercel `z-qr-menu` (Hobby) → `https://z-qr-menu.vercel.app`. لم يُلمس.
- **Staging**: مشروع Vercel مستقل `z-qr-menu-staging` → `https://z-qr-menu-staging.vercel.app`، مضبوط حاليًا على `DB_ADAPTER=memory` (ديمو في الذاكرة) و`MFA_ENFORCED=0`.
- **قيد جوهري على هذه الخطة**: مشروع Firebase مستقل لـstaging **لم يُنشأ**. الطريق الوحيد المتاح للكتابة الحقيقية في Firestore هو نفس مشروع الإنتاج `elmohandes7stock` مع بادئة مجموعات `stg_` عبر `FIRESTORE_COLLECTION_PREFIX`. أي رحلة كتابة على Firestore ستقع داخل مشروع الإنتاج. هذا يحتاج قرار المالك قبل أي دفعة تكتب بيانات. (مسجّل في `conflict-matrix.md` كـC-07.)

## 6) مطابقة معايير القبول العامة (القياس المحلي فقط)

| المعيار | الحالة | الدليل |
|---|---|---|
| `npm test` أخضر | **PASS** | 367/367 |
| `npm run build` و`tsc` أخضران | **PASS** | بناء ناجح |
| `npm audit --omit=dev` أخضر | **PASS** | 0 ثغرات |
| حزمة الزبون < 200KB gzip | **PASS** | 158.5 KB |
| اختبارات Flutter/Android خضراء | **NOT MEASURED** | لا SDK في البيئة؛ يبقى CI هو المرجع |
| CI أخضر على رأس `main` | **PARTIAL** | `ci.yml` و`fingerprint` أخضران، لكن `staging-acceptance` **أحمر** (`75c6eb4`, run `48330037971`) |
| صفر ثغرات حرجة/عالية | **PARTIAL** | التبعيات: صفر. الكود: بنود مفتوحة موثّقة في `security-baseline.md` (أعلاها P2) |
| صفر تسريب cross-tenant | **NOT MEASURED حيًّا** | توجد اختبارات عزل ناجحة (`isolation`, `public-session-security`, `branch-isolation`) لكن على محوّل الذاكرة فقط |
| Lighthouse accessibility ≥ 95 | **NOT MEASURED** | يحتاج متصفح؛ دفعة 05 |
| p95 API < 500ms، وصول الطلب اللحظي < 2s | **NOT MEASURED** | يحتاج بيئة حيّة؛ دفعة 03/05 |
| توافر 99.9% | **NOT MEASURED** | لا مراقبة مثبتة بعد |
| backup/restore/rollback مجرَّبة | **NOT DONE** | ميزة نسخ Drive موجودة (`BACKUP_ENABLED=0` افتراضيًا)؛ لا تجربة استرجاع ولا rollback موثّق |

## 7) ما لم يُنفَّذ في هذه الدفعة ولماذا

- أي تعديل على كود التطبيق: الدفعة 01 مخصّصة للقياس والمصفوفات فقط، حسب ترتيب الخطة.
- أي نشر أو دمج أو push إلى `main`.
- أي لمس للإنتاج أو لبيانات حقيقية.

## 8) المخاطر المعروفة عند نقطة البداية

1. staging بلا قاعدة بيانات حقيقية → رحلات القبول الكاملة (تأخير 24 ساعة، تاريخ الطلبات) غير قابلة للتنفيذ بصدق حتى تُحل (C-07).
1ب. **بوابة القبول على staging حمراء على رأس `main`**: الـworkflow يفشل عند خطوة انتظار نشر staging وجاهزية الفهارس. لا يمكن اعتبار CI «أخضر» قبل إغلاقها.
2. Node 22 مقابل متطلب `>=24.12` في `@firebase/auth` — تحذير فقط اليوم، لكنه قد يصبح فشلًا صلبًا عند تحديث الحزمة.
3. الوثائق الرئيسية متأخرة عن الكود (عدد الاختبارات، نسخة React، سقف إثبات الدفع، قنوات الإشعار) — مسجّل في `conflict-matrix.md`.
