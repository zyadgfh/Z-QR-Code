# مكتبة مهارات QR Menu

> **حالة المزامنة — 2026-12-03:** النسخ الـ68 أدناه موجودة مسبقًا وليست استيرادًا جديدًا لكل محتوى Notion. اكتُشفت 73 صفحة في المكتبة، وفُصلت حالات النسخ المحلية والقراءة الجزئية والفهرسة فقط في [سجل الاستيراد](notion/IMPORT_STATUS.md) و[الفهرس القابل للفحص](notion/catalog.json). **استيراد المحتوى الكامل لكل الصفحات الجديدة لم يكتمل**. تطبيق المهارات المناسبة على الطلب الحالي موثق في [خطة الفيديو](../video-planning/PHASE_1_PLAN.md).

هذه نسخة مرجعية داخل المشروع من المكتبة المسجلة في [Notion](https://app.notion.com/p/QR-Menu-4277620c10ee8196a2a0c5ac2a74fb77). تحتوي على تعليمات ومراجع للمهام، وليست ميزات تُضاف إلى تطبيق QR Menu تلقائيًا. اختيرت نسخ المصادر العامة وفق المعرفات أدناه وقت الاستيراد؛ قد تختلف عن محتوى Notion أو إصداراته السابقة.

| المجموعة | مصدر النسخة | المراجعة المثبتة |
| --- | --- | --- |
| `caveman` | https://github.com/JuliusBrussee/caveman/tree/41d4d9afb04a62a4ced3285326998b44895493b1/skills | `41d4d9afb04a62a4ced3285326998b44895493b1` |
| `superpowers` | https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7/skills | `22f0b463e7a5e579904dd6211a520321035526f7` |
| `gsap` | https://github.com/greensock/gsap-skills/tree/aed9cfd3277740755f6bfc1155c7aa645403b760/skills | `aed9cfd3277740755f6bfc1155c7aa645403b760` |
| `apple-design` | https://github.com/tzzs/apple-design-skill/tree/0387580473df697d1de037987f7ca94c9564cf72 | `0387580473df697d1de037987f7ca94c9564cf72` |
| `appledesign1` | https://github.com/emilkowalski/skills/tree/cdc447ac47ade70daa931b5134a56f9ba0b26e95/skills | `cdc447ac47ade70daa931b5134a56f9ba0b26e95` |
| `clean-code` | https://github.com/wondelai/skills/tree/c37678106e63ef1c5472d848fb3d8b8c5b33fafe/plugins/wondelai-skills/skills/clean-code | `c37678106e63ef1c5472d848fb3d8b8c5b33fafe` |
| `ancs` | [صفحة Notion المخصصة للمشروع](https://app.notion.com/p/ancs-4277620c10ee8186b9c1e0d6ae287694) | نُسخت من الصفحة |
| `unslop-anything` (`/unslop`) | https://github.com/erkamyaman/unslop-anything/tree/449e69e01538b3f97a76d7c08d7be74dffda41b8/skills/unslop-anything | `449e69e01538b3f97a76d7c08d7be74dffda41b8` |
| `safe-anything` (`/safe`) | https://github.com/erkamyaman/safe-anything/tree/e4a1f0966b27401b63327bcb514fa8fb0c5be90a/skills/safe-anything | `e4a1f0966b27401b63327bcb514fa8fb0c5be90a` |
| `fullskills` (`/fullskills`) | مهارة موحّدة خاصة بالمشروع (منسّق المكتبة كاملة) | أُنشئت في 2026-12-10 |
| `notion-library` (طبقة مرجعية) | `CATALOG.md` (73 صفحة) + `ROUTES.md` (توجيه بالموضوع) + `ON-DEMAND.md` (استدعاء حي بلا تنزيل) + 7 مرايا مخزّنة | بدأت في 2026-12-10 |

كل مجموعة من المصادر العامة تحتفظ بملف الترخيص الخاص بها، ومع Caveman ملف NOTICE أيضًا. نُظّفت بعض المسافات الزائدة في الملفات المنسوخة لتوافق فحص Git. المجلدات تضم 79 ملف `SKILL.md` فريدًا (68 + `unslop-anything` + `safe-anything` + `fullskills` + 7 مرايا في `notion-library`)؛ أصل Caveman يحتوي أيضًا على ست نسخ مكررة ضمن مجلد الإضافة، ولهذا قد يختلف الإجمالي عن رقم 74 في صفحة Notion.

## الاستخدام والحدود

- اقرأ المهارة المناسبة للمهمة ومراجعها عند الحاجة، وطبّق الإرشادات المتوافقة مع متطلبات المستخدم وأمان المشروع. ليست كل المهارات مناسبة للمهمة نفسها، وبعضها خاص بأسلوب الرد أو سير عمل أدوات أخرى.
- الاستيراد لا يثبت إضافات Claude Code ولا يفعّل الأدوات أو الخطافات تلقائيًا في Arena. بعض السكربتات والروابط تشير إلى ملفات أو أدوات خارج هذه النسخة؛ لا تفترض أنها تعمل دون مراجعة واعتمادياتها.
- مهارة `ancs` تُبقي المسارات كما وردت في Notion؛ بدائل المراجع المحلية هنا هي `skills/apple-design/references/` و`skills/appledesign1/apple-design/SKILL.md`.
- لا تشغّل سكربتات من هذه المكتبة تلقائيًا. راجعها أولًا، خاصة تلك التي تنشئ فروعًا أو تغيّر الملفات أو تعتمد على أدوات غير متاحة.
