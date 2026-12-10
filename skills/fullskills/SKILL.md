---
name: fullskills
description: Unified command for the QR Menu skill library — runs all installed skills together on this project in one pass. Use when the user says /fullskills, asks to use all skills at once, or wants a feature, screen, refactor, or release done end-to-end with methodology, clean code, Apple-grade design, unslop review, and a safe-anything security scan. Routes each step to the right skill group, enforces the verification gate (tests, build, detectors), and never starts the app without the owner's approval.
---

# /fullskills — كل المهارات معًا

هذا الأمر الموحّد يشغّل مكتبة مهارات QR Menu كاملة (9 مجموعات، 71 مهارة) على هذا المشروع في مسار واحد منسّق، دون أخطاء ودون بدء التطبيق قبل موافقة المالك.

المكتبة المحلية: `skills/` — مرجع داخل المشروع، وليست تفعيلًا تلقائيًا لأدوات خارجية. صفحة Notion الأم: «مكتبة المهارات — QR Menu» (https://app.notion.com/p/QR-Menu-4277620c10ee8196a2a0c5ac2a74fb77).

## خريطة المهارات

| المجموعة | المسار | متى تُستخدم |
| --- | --- | --- |
| `superpowers` | `skills/superpowers/` | المنهجية: brainstorming، writing-plans، test-driven-development، systematic-debugging، verification-before-completion، executing-plans |
| `caveman` | `skills/caveman/` | أسلوب العمل المضغوط: safe-refactor، surgical-patch، caveman-review — دون تغيير سلوك |
| `clean-code` | `skills/clean-code/` | أسماء واضحة، دوال صغيرة، معالجة أخطاء نظيفة |
| `apple-design` | `skills/apple-design/` | مرجع HIG المعتمد: المبادئ الثمانية وLiquid Glass |
| `appledesign1` | `skills/appledesign1/` | حركة وتصميم آبل للويب: springs، gestures، motion craft |
| `gsap` | `skills/gsap/` | حركات GSAP الرسمية: matchMedia، ScrollTrigger، reduced-motion |
| `ancs` | `skills/ancs/` | تدقيق التذوق البصري الخاص بالمشروع (Apple-grade) — What / Why / Fix |
| `unslop-anything` | `skills/unslop-anything/` | `/unslop` — مراجعة وعلاج الواجهات المولّدة (review / treat / scan / chart / follow-up) |
| `safe-anything` | `skills/safe-anything/` | `/safe` — فحص أمني: ثغرات، أسرار، اعتماديات، إعدادات الوكلاء |
| `notion-library` | `skills/notion-library/` | الطبقة المرجعية لبقية صفحات Notion (73 صفحة): `CATALOG.md` + مرايا محلية بعلامة اكتمال. تُستدعى فقط عندما لا تغطي المجموعات الثماني الموضوع |

### طبقة `notion-library` — الوضع الافتراضي: استدعاء حي (بلا تنزيل)
- **القاعدة:** لا تُنسخ صفحات Notion. تُقرأ لحظة الحاجة عبر الموصل وتُطبّق فورًا.
- **التوجيه:** `skills/notion-library/ROUTES.md` (موضوع ← page_id) — لا بحث عشوائي.
- **القراءة:** `get_block_children` بـ `page_size` 8–12، و`next_call` فقط عند الحاجة للبقية.
- **البروتوكول الكامل:** `skills/notion-library/ON-DEMAND.md` (6 خطوات + قواعد الفشل الصريح).
- **التخزين:** ملف محلي فقط إذا تكرر الاستخدام (مرتين أو أكثر) أو لحاجة بلا اتصال Notion.
- **المرايا الحالية (7):** ذاكرة تخزين مؤقت، لا مصدر حقيقة — المصدر هو الصفحة نفسها.

### طبقة `notion-library` — قواعد المرايا المخزّنة
- كل مرآة تحمل `completeness`: **full** (قُرئت كاملة) أو **partial** (قُرئ جزء ومعه `next_cursor`) أو **catalog-only** (لا متن).
- لا يجوز تقديم مرآة `partial` أو `catalog-only` على أنها المهارة الكاملة، ولا الاستناد إلى متن لم يُقرأ.
- المستورد فعليًا حتى 2026-12-10: **7 مرايا** — `support-policy` (**full**)، و`webdev`، `copywriting`، `no-ai-slop`، `handoff`، `payment`، `business-model` (**partial** بمؤشر استكمال).
- سبب التوقف موثّق في `skills/notion-library/SKILL.md` (حدّ الحمولة، وصفحات غير مشتركة مع اتصال Notion مثل `git-attribution`).

## سير العمل الموحّد

### ميزة جديدة
1. `superpowers/brainstorming` — فهم المتطلب قبل الكود.
2. `superpowers/writing-plans` — خطة قصيرة قابلة للتنفيذ.
3. `superpowers/test-driven-development` — اختبار أولًا.
4. `clean-code` + `caveman/safe-refactor` — كود نظيف دون تغيير سلوك.
5. إن كانت واجهة: `ancs` + `apple-design` + `appledesign1`/`gsap`، ثم `/unslop review`.
6. `/safe` — مسح أمني قبل الدمج.
7. `superpowers/verification-before-completion` — بوابة التحقق أدناه.

### شاشة أو واجهة
1. `ancs` — تدقيق التذوق (What / Why / Fix).
2. `apple-design` + `appledesign1` — التنفيذ بلغة آبل.
3. `/unslop review` — تشخيص بدرجات؛ `/unslop treat` فقط بعد موافقة المالك على الاتجاه.
4. `/safe` إن وُجدت نماذج أو بيانات.

### إصلاح أو إعادة هيكلة
1. `superpowers/systematic-debugging` — تشخيص قبل الإصلاح.
2. `caveman/safe-refactor` + `clean-code` — إصلاح جراحي.
3. الاختبارات + `/safe` + `/unslop scan` على الملفات المتغيرة.

### إصدار
1. `/safe` كاملًا — فرز كل نتيجة (حقيقية أم إيجابية كاذبة)؛ السر المسرّب يُبطَل ويُدوَّر، لا يُحذف فقط.
2. `/unslop follow-up` — مقارنة الدرجات بالزيارة السابقة.
3. بوابة التحقق الكاملة أدناه. لا يُبدأ التطبيق ولا يُنشر قبل موافقة المالك الصريحة.

## قواعد التعارض

- تعليمات المستخدم ووثائق المشروع (`docs/DESIGN_SYSTEM.md`، `docs/SECURITY.md`، `.unslop-anything/chart.md`) تحكم فوق أي مهارة.
- العلامة تفوز على أي tell (chart: Keep). عناصر Ask first تنتظر قرار المالك — لا تُنفذ ضمن «كل شيء».
- لا تُشغَّل سكربتات المكتبة تلقائيًا؛ راجعها أولًا. لا تُضاف اعتماديات دون سؤال.
- لا تُخترع أرقامًا أو شهادات أو بيانات. البيانات الحقيقية فقط.
- الأداء لا يُحكم عليه دون قياس: «Not profiled» ما لم يُقَس فعليًا.

## بوابة التحقق (دون أخطاء)

```bash
npm test                          # 367 اختبارًا — يجب أن تمر كلها
npm run build                     # tsc + vite + check:bundle — يجب أن ينجح
node skills/unslop-anything/scripts/detect.js client/src --platform web
npx safe-anything . --offline     # فرز النتائج: حقيقي أم إيجابية كاذبة
```

- كل ملف `SKILL.md` يحمل frontmatter صالحًا (name + description).
- ملفات البائعين (vendor skills) مستثناة من فحص الإيموجي في `tests/no-emoji-audit.test.mjs` — نصها الأصلي يُحفظ.
- التوصيلات (wiring) تُسجَّل قبل أي علاج وتُفحص بعده: `record.js --check`.

## الحالة (2026-12-10)

- `/unslop`: تدفق الزبون 20/24 (بعد موافقة المالك على التصفح أولًا)، اللوحة 19/24، الجوال 17/24 — كلها Outpatient، بلا Critical.
- آخر تشغيل موحّد `/fullskills` (2026-12-10-0243): الكاشف 105 → 97 بعد إغلاق 8 نتائج حقيقية (تسميات LoyaltyVerifyCard، SessionCodeCard، StaffAlerts، DashPOS)؛ الـ30 المتبقية عمى تحليل ثابت داخل `Field`. التوصيلات 13/13 و189/189، والاختبارات 367/367.
- `/safe`: 28 نتيجة، صفر أسرار إنتاج حقيقية (بيانات تجريبية/تطوير/مورّد فقط).
- الاختبارات: 367/367 بعد إصلاح اختبارين (إيموجي البائعين + تقطع تحليلات عند منتصف الليل).
- قرارات المالك الموثقة: التصفح أولًا قبل الهاتف (WelcomeGate)، إبقاء لغة row-icon.
- ما يزال محظورًا تقنيًا (لا قرارًا): علاج الجوال (يحتاج Flutter SDK)، قياس الأداء على جهاز حقيقي، لقطات الشاشات الحية.
