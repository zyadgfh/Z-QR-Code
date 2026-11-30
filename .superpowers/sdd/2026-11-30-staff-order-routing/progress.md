# SDD ledger — plan: docs/superpowers/plans/2026-11-30-staff-order-routing.md

Task 1: account management slice complete (tests: node --test tests/staff-routing.test.mjs + npm test → 132/132).
Ruling: فصلت حواجز انتقال الطلب عن إدارة الحسابات — السبب: تقليل سطح التغيير والحفاظ على دورة TDD مستقلة؛ التكلفة إن كان القرار خاطئًا هي تأخير حواجز التشغيل إلى Task 2 فقط.

Task 2: routed order transitions complete (tests: node --test tests/staff-routing.test.mjs + npm test → 133/133).
Ruling: أبقيت `staff` القديم قادرًا على إكمال الدورة، وسمحت لـ `platform_admin` بإدارة طلبات المنصة — السبب: توافق رجعي مثبت بالاختبارات؛ التكلفة إن كان القرار خاطئًا هي بقاء صلاحية legacy أوسع حتى ترحيل الحسابات.
