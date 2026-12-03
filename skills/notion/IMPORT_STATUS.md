# حالة استيراد مهارات Notion — 2026-12-03

## النتيجة الفعلية

**استيراد المحتوى الكامل لجميع المهارات لم يكتمل.** لا ينبغي تسمية هذا التحديث «تثبيت جميع المهارات».

- توجد مسبقًا 68 نسخة `SKILL.md` داخل سبع مجموعات؛ حُفظ جرد مساراتها وبصماتها SHA-256 في `catalog.json` ولم تُستبدل أو تُكرر.
- فُهرست 73 صفحة داخل مكتبة QR Menu: 66 صفحة أحدث و7 صفحات مرجعية قديمة. الصفحات ليست مساوية لعدد المهارات الفرعية، وبعضها له مقابل محلي بالفعل.
- 7 صفحات مرجعية قديمة لها استيراد سابق بالمستودع؛ مصدر وإصدارات المصادر العامة موثقة في `../README.md`. هذا لا يعني تطابق النسخ مع كل تحديث في Notion.
- 8 صفحات أحدث لها مقابل محلي **لم تُقارن نصيًا**.
- قُرئت صفحة motion-graphics مع جدولها، ومقتطفات من video-generation وhtml-video-production؛ حُفظت ملاحظاتها في `VIDEO_WORKFLOW_NOTES.md`، لا نسخ SKILL كاملة.
- بقية الصفحات في هذا الجرد بيانات وصفية فقط؛ يلزم جلب كتل المحتوى كاملة مع pagination والأطفال والمراجع قبل وصفها بأنها مستوردة.
- لم تُثبّت إضافات أو hooks، ولم تُشغّل سكربتات الاستعادة الواردة في Notion. لم تتغير أدوات Arena أو إعدادات الجلسة، ولم تُنشأ فروع أو worktrees إضافية.

## كيفية استعمال الموجود

في هذه المهمة استُخدمت المراجع المحلية للتخطيط والتحقق (`superpowers/writing-plans` و`verification-before-completion`)، ومراجعة التصميم (`ancs` وApple HIG)، وتقسيم timelines (`gsap-timeline`) وبساطة التنظيم (`clean-code`)، مع مبادئ الفيديو المقروءة والمذكورة في ملف الملاحظات. الأثر العملي موثق في `../../video-planning/PHASE_1_PLAN.md`.

لا تُطبق مهارات السفر أو الدفع أو الشبكات أو إعدادات منصات أخرى على فيديو المنتج لمجرد وجودها في المكتبة. استيراد المرجع لا يعني تنفيذ إجراء غير مطلوب. تعليمات المستخدم وحدود الأدوات وخصوصية البيانات تظل حاكمة.

## استكمال الاستيراد دون فقد أو ادعاء اكتمال زائف

1. استخدم `page_id` من `catalog.json` مع موصل Notion للقراءة فقط؛ لا حاجة لرموز وصول في الملفات أو المحادثة.
2. اجلب الكتل على دفعات صغيرة لتجنب اقتطاع النتائج. تابع بـ`next_cursor` الحقيقي، واجلب كل كتلة ذات أطفال، بما فيها الجداول.
3. احفظ المحتوى الكامل في مسار مرجعي مستقل ولا تستبدل النسخ المثبتة سابقًا دون مقارنة. احتفظ بالنص والكود والروابط والترخيص إن وُجد.
4. صرّح بالمراجع والملفات النسبية غير المتاحة؛ لا تحول رابطًا مفقودًا إلى ادعاء تثبيت أو توليد أداة غير موجودة.
5. غيّر حالة الصفحة إلى `imported-body` **فقط** بعد وجود ملف المحتوى محليًا واكتمال القراءة؛ لا تضف checksum لمحتوى لم يُحفظ.
6. راجع الإرشادات قبل استعمالها؛ لا تشغّل ملفات أو تغيّر شبكات أو مدفوعات أو إعدادات بناءً على محتوى مرجع وحده.

## صفحات المكتبة المكتشفة

دلالات الحالات: `previous-import` = مرجع للاستيراد السابق؛ `local-counterpart-not-compared` = مقابل محلي غير مقارن؛ `read-excerpts` = قراءة جزئية؛ `body-read-not-copied` = قراءة جسم الصفحة دون نسخه؛ `metadata-only` = فهرسة فقط.

| الصفحة | الحالة | المقابل المحلي إن وجد |
| --- | --- | --- |
| [ancs](https://app.notion.com/p/ancs-42b7620c10ee81e6a75cfd604af305e3) | `local-counterpart-not-compared` | `skills/ancs/SKILL.md` |
| [ancs — تدقيق التذوق البصري بطابع آبل](https://app.notion.com/p/4277620c10ee8186b9c1e0d6ae287694) | `previous-import` | `skills/ancs/SKILL.md` |
| [apple-design-skill — مرجع HIG (المعتمد بالمشروع)](https://app.notion.com/p/4277620c10ee81eea8f9e56f74cf9416) | `previous-import` | `skills/apple-design` |
| [appledesign1](https://app.notion.com/p/appledesign1-42b7620c10ee81a393f1ccd90dde09c9) | `local-counterpart-not-compared` | `skills/appledesign1` |
| [appledesign1 — حركة وتصميم آبل للويب (20 مهارة)](https://app.notion.com/p/4277620c10ee81fe91a3d905e795adb5) | `previous-import` | `skills/appledesign1` |
| [automation-and-scheduling](https://app.notion.com/p/automation-and-scheduling-42b7620c10ee811187edf80dcfc0872f) | `metadata-only` | — |
| [builtin-llm-models](https://app.notion.com/p/builtin-llm-models-42b7620c10ee817ba838e3acdd8d280f) | `metadata-only` | — |
| [business-model](https://app.notion.com/p/business-model-42b7620c10ee81d2aa4ddc282db64316) | `metadata-only` | — |
| [capcut-playbooks](https://app.notion.com/p/capcut-playbooks-42b7620c10ee81889839f8807d7c60fc) | `metadata-only` | — |
| [caveman](https://app.notion.com/p/caveman-42b7620c10ee817b8cc8ccfe4690bff8) | `local-counterpart-not-compared` | `skills/caveman` |
| [caveman — ضغط الردود والتوكنز (28 مهارة)](https://app.notion.com/p/4277620c10ee81fca01edf9d6b3636b6) | `previous-import` | `skills/caveman` |
| [chrome-devtools](https://app.notion.com/p/chrome-devtools-42b7620c10ee81929504e63dd145c09c) | `metadata-only` | — |
| [cleancode](https://app.notion.com/p/cleancode-42b7620c10ee8192b14dc2769014e3d5) | `local-counterpart-not-compared` | `skills/clean-code/SKILL.md` |
| [cleancode — Clean Code Framework](https://app.notion.com/p/4277620c10ee81768a64eaf778acebfe) | `previous-import` | `skills/clean-code/SKILL.md` |
| [copywriting](https://app.notion.com/p/copywriting-42b7620c10ee81c1b91eeba5cd732a3b) | `metadata-only` | — |
| [data-analysis](https://app.notion.com/p/data-analysis-42b7620c10ee81ae9b9de138abe37edf) | `metadata-only` | — |
| [data-api](https://app.notion.com/p/data-api-42b7620c10ee8195809def002f097f56) | `metadata-only` | — |
| [data-backup-restoration](https://app.notion.com/p/data-backup-restoration-42b7620c10ee814bb3d5fa754c252577) | `metadata-only` | — |
| [deep-research](https://app.notion.com/p/deep-research-42b7620c10ee81f9bdb0f93e938c2d9c) | `metadata-only` | — |
| [eccs](https://app.notion.com/p/eccs-42b7620c10ee81388f0eefcfca453fa3) | `metadata-only` | — |
| [finance-pro-playbooks](https://app.notion.com/p/finance-pro-playbooks-42b7620c10ee81fea461fefd66a201e0) | `metadata-only` | — |
| [game-asset-catalog](https://app.notion.com/p/game-asset-catalog-42b7620c10ee8191828bcac3b272e2d5) | `metadata-only` | — |
| [git-attribution](https://app.notion.com/p/git-attribution-42b7620c10ee8107b43ce0201c7e2294) | `metadata-only` | — |
| [github-gem-seeker](https://app.notion.com/p/github-gem-seeker-42b7620c10ee816eb699fc4c09d127d2) | `metadata-only` | — |
| [github-integration](https://app.notion.com/p/github-integration-42b7620c10ee81e180e2e29b4f16ae80) | `metadata-only` | — |
| [google-cloud-waf-security](https://app.notion.com/p/google-cloud-waf-security-42b7620c10ee81d8bafad81669d7d592) | `metadata-only` | — |
| [google-workspace-integration](https://app.notion.com/p/google-workspace-integration-42b7620c10ee81f0b40fe93f5f4f3e7d) | `metadata-only` | — |
| [grillme](https://app.notion.com/p/grillme-42b7620c10ee8168b6e0f681eb3529a6) | `metadata-only` | — |
| [gsap](https://app.notion.com/p/gsap-42b7620c10ee81d2b3aae4f647dc1c13) | `local-counterpart-not-compared` | `skills/gsap` |
| [gsap — المهارات الرسمية (8 مهارات)](https://app.notion.com/p/4277620c10ee816b926ace421d101c5b) | `previous-import` | `skills/gsap` |
| [gsap-plugins](https://app.notion.com/p/gsap-plugins-42b7620c10ee817b9506ff4af24a5cdc) | `local-counterpart-not-compared` | `skills/gsap/gsap-plugins/SKILL.md` |
| [gsap-scrolltrigger](https://app.notion.com/p/gsap-scrolltrigger-42b7620c10ee813dbbcecb4700593511) | `local-counterpart-not-compared` | `skills/gsap/gsap-scrolltrigger/SKILL.md` |
| [gws-best-practices](https://app.notion.com/p/gws-best-practices-42b7620c10ee81e99c36ebcc6ccb8fa0) | `metadata-only` | — |
| [handoff](https://app.notion.com/p/handoff-42b7620c10ee81b7ad47cdc1cc9870e7) | `metadata-only` | — |
| [html-video-production](https://app.notion.com/p/html-video-production-42b7620c10ee81e99cd3c2c2bc2d5a81) | `read-excerpts` | — |
| [humanizer](https://app.notion.com/p/humanizer-42b7620c10ee81b29298cd20f0d0eb7c) | `metadata-only` | — |
| [image-processing](https://app.notion.com/p/image-processing-42b7620c10ee8139a565fd0c21ebb9cd) | `metadata-only` | — |
| [imagegen](https://app.notion.com/p/imagegen-42b7620c10ee811ba560c11403292fa2) | `metadata-only` | — |
| [internet-skill-finder](https://app.notion.com/p/internet-skill-finder-42b7620c10ee81b1ba70dc992791bd6b) | `metadata-only` | — |
| [manus-api](https://app.notion.com/p/manus-api-42b7620c10ee817ea42fe319e8fe0d08) | `metadata-only` | — |
| [manus-config](https://app.notion.com/p/manus-config-42b7620c10ee8125b9dad2ab78840191) | `metadata-only` | — |
| [manus-tasks](https://app.notion.com/p/manus-tasks-42b7620c10ee8188b762cae22657bfb4) | `metadata-only` | — |
| [motion-graphics](https://app.notion.com/p/motion-graphics-42b7620c10ee8126b273d9bdfc14f841) | `body-read-not-copied` | — |
| [music-prompter](https://app.notion.com/p/music-prompter-42b7620c10ee81ebb9efc9c5ee610965) | `metadata-only` | — |
| [no-ai-slop](https://app.notion.com/p/no-ai-slop-42b7620c10ee81fdba4acbb041fe8399) | `metadata-only` | — |
| [office](https://app.notion.com/p/office-42b7620c10ee816cb7ccd0a657c504f4) | `metadata-only` | — |
| [office-documents](https://app.notion.com/p/office-documents-42b7620c10ee8125a9cddc5ce721c866) | `metadata-only` | — |
| [payment](https://app.notion.com/p/payment-42b7620c10ee810487ace2d4a70748f0) | `metadata-only` | — |
| [persistent-computing](https://app.notion.com/p/persistent-computing-42b7620c10ee81c68216d06d21c54601) | `metadata-only` | — |
| [programmatic-seo](https://app.notion.com/p/programmatic-seo-42b7620c10ee81caadb5c0c425196837) | `metadata-only` | — |
| [read-special-images](https://app.notion.com/p/read-special-images-42b7620c10ee81ff9e58fc4fdc849fef) | `metadata-only` | — |
| [secops-hunt](https://app.notion.com/p/secops-hunt-42b7620c10ee8107abc5e330cea48401) | `metadata-only` | — |
| [seo-competitor-analysis](https://app.notion.com/p/seo-competitor-analysis-42b7620c10ee8138ab8bc3900f6e1f22) | `metadata-only` | — |
| [session-self-config](https://app.notion.com/p/session-self-config-42b7620c10ee8122a191ee0c3456e8cc) | `metadata-only` | — |
| [skill-creator](https://app.notion.com/p/skill-creator-42b7620c10ee81a490f7c379c8345b45) | `metadata-only` | — |
| [slides](https://app.notion.com/p/slides-42b7620c10ee8143aacac27c35cc3cbc) | `metadata-only` | — |
| [superpower](https://app.notion.com/p/superpower-42b7620c10ee81448c4bfde01bd1d9c8) | `local-counterpart-not-compared` | `skills/superpowers` |
| [superpower — منهجية التطوير (15 مهارة)](https://app.notion.com/p/4277620c10ee811a8c72ded4a3994233) | `previous-import` | `skills/superpowers` |
| [support-policy](https://app.notion.com/p/support-policy-42b7620c10ee81c298e9f95cda01e47f) | `metadata-only` | — |
| [system-settings-playbooks](https://app.notion.com/p/system-settings-playbooks-42b7620c10ee814c8ac4de6140d4b15e) | `metadata-only` | — |
| [tailscale-network](https://app.notion.com/p/tailscale-network-42b7620c10ee81c4a566db8b80e59f88) | `metadata-only` | — |
| [ticketmaster](https://app.notion.com/p/ticketmaster-42b7620c10ee8135860af702e45b0686) | `metadata-only` | — |
| [touchpoint-contacts](https://app.notion.com/p/touchpoint-contacts-42b7620c10ee81f79839faa27413ec3d) | `metadata-only` | — |
| [triggers](https://app.notion.com/p/triggers-42b7620c10ee817cbd3dd8b526cee806) | `metadata-only` | — |
| [trip](https://app.notion.com/p/trip-42b7620c10ee810ebd9ccd8cc840e335) | `metadata-only` | — |
| [tts-prompter](https://app.notion.com/p/tts-prompter-42b7620c10ee81818cd6dcff9ce46f37) | `metadata-only` | — |
| [typst-pdf-maker](https://app.notion.com/p/typst-pdf-maker-42b7620c10ee81e48352c0c53b3fa83b) | `metadata-only` | — |
| [video-generation](https://app.notion.com/p/video-generation-42b7620c10ee811da5ace48f232aa128) | `read-excerpts` | — |
| [webdev](https://app.notion.com/p/webdev-42b7620c10ee810487a5ce19194cf8e8) | `metadata-only` | — |
| [webdev-seo](https://app.notion.com/p/webdev-seo-42b7620c10ee81088885fa48ff7221ff) | `metadata-only` | — |
| [webdev-worklocally](https://app.notion.com/p/webdev-worklocally-42b7620c10ee810dab52fbc2c524c3b8) | `metadata-only` | — |
| [workflow](https://app.notion.com/p/workflow-42b7620c10ee8156993dffced05cb80f) | `metadata-only` | — |
| [workflow-composer](https://app.notion.com/p/workflow-composer-42b7620c10ee8151bef3cb6f2a393634) | `metadata-only` | — |
