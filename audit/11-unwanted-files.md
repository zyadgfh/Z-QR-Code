# 11 — ملفات واعتماديات غير مرغوبة (JUNK)

> المستودع: 678 ملفًا متتبعًا. لم يُحذف أي شيء.

| المعرّف | المسار | الحجم/الدليل | المشكلة | الإجراء المقترح | الخطورة |
|---|---|---|---|---|---|
| JUNK-01 | `video/` (157 ملفًا) | ≈ 27MB، ملفات صوت WAV تصل 3.4MB | مشروع فيديو تسويقي داخل مستودع المنتج — يضخم كل clone وكل build على Vercel (`npm install` في الجذر) | نقله لمستودع منفصل أو Git LFS | P3 |
| JUNK-02 | `client/public/media/z-qr-film.mp4` | ≈ 28.8MB | يُنسخ لـ `client/dist` ويُنشر مع كل build؛ متتبع في Git | CDN/استضافة فيديو | P2 (PERF-11) |
| JUNK-03 | `client/public/manus-routes.json` | ملف عام يسرد كل المسارات بما فيها `/admin`, `/dash/*` | لا يستخدمه أي كود (grep على `manus-routes` = لا شيء)؛ بقايا أداة بناء | حذف | P3 |
| JUNK-04 | `skills/` (212 ملفًا، ≈ 2MB) | كتالوجات مهارات وكلاء AI | ليست جزءًا من التطبيق؛ تُنشر مع المستودع العام | نقلها خارج المستودع أو إلى `.github/` خاص | P3 |
| JUNK-05 | `.superpowers/`، `video-planning/` | متتبعة في Git | ملفات تخطيط/أدوات محلية | `.gitignore` | P3 |
| JUNK-06 | ملفات توثيق متعددة متداخلة (`START_HERE_AR.md`, `TODO.md`, `plan.md`, `docs/` 26 ملفًا) | — | لم تُقيّم محتوىً (حسب التعليمات)؛ تُذكر فقط كحجم صيانة | دمجها في `docs/` واحد | P3 |
| JUNK-07 | `branding` PNG ≈ 1MB في `client/public/branding/` | — | صورة غير مضغوطة تُخدم للمتصفح | WebP/AVIF | P3 (PERF-11) |

## الاعتماديات
| المعرّف | الاعتمادية | الدليل | الإجراء |
|---|---|---|---|
| JUNK-08 | `google-auth-library` مستخدمة دون إعلان | CODE-01 | إعلانها صراحة (عكس "غير مرغوبة" — اعتمادية **ناقصة**) |
| JUNK-09 | `node-domexception@1.0.0` (تبعية مُهملة) | تحذير `npm ci`: "deprecated… Use your platform's native DOMException" | تأتي عبر حزمة تبعية؛ تُتابع مع Dependabot |
| JUNK-10 | إصدارات رئيسية حديثة جدًا: `typescript ^7`، `vite ^8`، `express ^5.3`، `firebase-admin ^14.5` | `client/package.json`، `server/package.json` | البناء والاختبارات تعمل حاليًا؛ يُنصح بتثبيت الإصدار الدقيق (بدون `^`) للحزم الرئيسية لتقليل مفاجآت `npm install` في Vercel (FLOW-06) |

**تم التحقق:** `npm audit --omit=dev` = 0 ثغرات؛ `client/dist` و`node_modules` غير متتبعة (`.gitignore` سليم).
