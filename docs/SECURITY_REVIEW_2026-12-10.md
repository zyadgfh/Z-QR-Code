# مراجعة أمنية — /safe · 2026-12-10

الأمر: `npx safe-anything . --offline --json`
الاكتمال: `incomplete: []` — الفحص انتهى كاملًا (رمز الخروج 1 = وُجدت نتائج، لا 2 = فحص ناقص).
السبب في `--offline`: الشبكة هنا لا تصل إلى `osv.dev`، فالبحث عن CVEs للاعتماديات جرى عبر `npm audit` بدلًا منه.

## النتيجة

| المصدر | النتيجة |
|---|---|
| safe-anything | 28 نتيجة: 18 high، 5 medium، 5 low |
| `npm audit` | **0 ثغرة** في كل الدرجات (low/mod moderate/high/critical = 0) |
| ملفات سرية متتبَّعة في git | `.env.example` فقط، وقيمه عناصر نائبة |
| إعدادات وكيل (`.mcp.json`, hooks, settings) | لا توجد في المستودع |

## الفرز: صفر أسرار إنتاج حقيقية

| الفئة | العدد | الحكم | الدليل |
|---|---|---|---|
| `secret.hardcoded-password` — `audit/12-bugs.md` | 6 | إيجابية كاذبة | سجل تدقيق يوثّق أخطاء سابقة، وكلمة المرور مُقتطعة `abc****` |
| `secret.hardcoded-password` — `mobile/.../api_client.dart:950` | 1 | إيجابية كاذبة | بيانات `_demoPlatformShops` التجريبية، لا حساب حقيقي |
| `secret.hardcoded-password` — `server/lib/signals.js:17` | 1 | إيجابية كاذبة | `qm-dev-signal-secret` قيمة احتياطية للتطوير، تُستبدل في `app.js:109` بـ `SIGNAL_SECRET \|\| JWT_SECRET`، و`app.js:21` يرفض الإقلاع في الإنتاج بسر ضعيف أو غير مضبوط |
| `secret.hardcoded-password` — `scripts/security-fingerprint.mjs:51` | 1 | إيجابية كاذبة | محاولة دخول فاشلة مقصودة: `CiFingerprint-Not-A-Real-Attempt-1` |
| `secret.hardcoded-password` — `video/**` | 5 | إيجابية كاذبة | اعتماديات تسجيل فيديو محلي (`film-demo-2026`) لسيرفر معاينة |
| `secret.hardcoded-password` — `AdminPanel.tsx:1854` | 1 | إيجابية كاذبة | حقل `<Input type="password">` مربوط بحالة النموذج، لا قيمة مكتوبة |
| `secret.hardcoded-password` — `skills/caveman/.../compress.py:425,430` | 2 | إيجابية كاذبة | أسماء متغيرات بيئة (`ANTHROPIC_API_KEY`) لا قيمها |
| `code.weak-hash` — `server/lib/etag.js:11` | 1 | إيجابية كاذبة | sha1 لتوليد ETag للتخزين المؤقت؛ ليس استخدامًا أمنيًا |
| `code.weak-hash` — `server/services/loyalty.js:51,55` | 2 | إيجابية كاذبة | sha1 لتوليد **معرّف مستند** (`loy_…`) لا رمز تفويض؛ رموز الجلسات تُولَّد بـ sha256 (`sessionDocId`) |
| `code.weak-hash` — `skills/superpowers/.../server.cjs:13` | 1 | إيجابية كاذبة | تنفيذ WebSocket handshake في أداة تطوير مورّدة |
| `code.xss-document-write` — `OrderStatus.tsx:499`, `DashOrders.tsx:547` | 2 | إيجابية كاذبة | كل قيمة ديناميكية تمر عبر `esc()` الذي يهرّب `< > & "` قبل الكتابة في نافذة الطباعة |
| `code.xss-inner-html` — `skills/superpowers/.../helper.js:70` | 1 | إيجابية كاذبة | سكربت أداة تطوير مورّد، HTML ثابت |
| `code.xss-inner-html` — `video/v2/film/film.js:16,404` | 2 | إيجابية كاذبة | مشغّل الفيلم التعريفي، محتوى من ملف محلي لا من مدخل مستخدم |
| `code.cors-wildcard` — `video/scripts/serve.mjs:4` | 1 | إيجابية كاذبة | سيرفر معاينة محلي لتسجيل الفيديو، لا يُنشر |
| `agent.sensitive-file-access` — `skills/caveman/.../SKILL.md:13` | 1 | إيجابية كاذبة | جملة تحذير توثيقية، لا كود ينفّذ قراءة ملفات |

## الخطر الحقيقي الوحيد

**`skills/caveman/caveman-compress/scripts/compress.py`** — سكربت يرسل محتوى الملف إلى نموذج لغوي للضغط.
- الوجهة الافتراضية محلية (`http://localhost:11434/v1` — Ollama) لكنها قابلة للتغيير عبر متغيرات بيئة إلى مزوّد خارجي.
- SKILL.md نفسه يقول صراحة: *Data leaves the machine.*
- لم يُربط بأي hook أو build أو سكربت مشروع، ولا يُنفَّذ تلقائيًا — الخطر نظري ما دام لا يُستدعى على بيانات تجار حقيقيين.

**التوصية:** لا تشغّله على ملفات تحتوي أسرارًا أو بيانات زبائن؛ وأبقِ الوجهة محلية إن استُخدم أصلًا.

## ما لا تعنيه هذه المراجعة

safe-anything يطابق أنماطًا معروفة؛ النتيجة النظيفة **لا تُثبت** غياب الأخطاء. لم تُجرَ مراجعة منطقية لتخويل المسارات (authorization)، ولا اختبار اختراق، ولا فحص تبعيات على مستوى الشيفرة (SAST كامل).

## الخلاصة

لا شيء يستدعي تدوير أي مفتاح: **لم يُعثر على سر إنتاج واحد**. لا إصلاح مطلوب من هذه المراجعة، ولا ملف إعانات (`safe-anything:ignore`) أُضيف.
