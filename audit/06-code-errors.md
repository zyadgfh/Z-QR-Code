# 06 — الأخطاء البرمجية (CODE)

---

### CODE-01 — ‏`google-auth-library` مطلوبة دون أن تكون اعتمادية مباشرة
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `s/lib/indexBootstrap.js` يستدعي `require('google-auth-library')`؛ لا تظهر في `package.json` ولا `server/package.json` — موجودة فقط تبعيًا في `package-lock.json` (عبر `firebase-admin`).
- **الأثر:** أي تحديث لـ `firebase-admin` يغيّر شجرة التبعيات قد يكسر إنشاء الفهارس تلقائيًا وقت التشغيل.
- **الإصلاح:** إضافتها صراحة. الجهد S.

### CODE-02 — CORS لا يسمح بـ `PATCH` ولا بالترويسة `x-client-session`
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `s/app.js:100-104` `Access-Control-Allow-Methods` بدون PATCH و`Allow-Headers` بدون `x-client-session`، رغم أن العميل/الموبايل يرسلانها (`tests/helpers.mjs` و`c/lib/api.ts`).
- **الأثر:** أي واجهة على أصل مختلف (نطاق دومين مخصص يستدعي API الرئيسي، أو `VITE_API_BASE`) تفشل في preflight لطلبات الزبون (حالة الطلب، الدردشة).
- **الإصلاح:** إضافتهما. الجهد S.

### CODE-03 — استدعاءات `fetch('/api…')` مباشرة تتجاوز `VITE_API_BASE`
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `c/stores/auth.ts:73`، `c/hooks/useOrdersLive.ts`، `c/pages/Landing.tsx:515`، `c/pages/dash/DashLayout.tsx:201`، `c/pages/dash/DashOrders.tsx:190`، `c/pages/admin/AdminPanel.tsx:421` و`:1540-1603`.
- **الأثر:** نشر الواجهة منفصلة عن الـ API يكسر هذه الوظائف (تسجيل الخروج، البث، تحميلات الأدمن) بينما يعمل الباقي.
- **الإصلاح:** تمريرها كلها عبر `c/lib/api.ts`. الجهد S.

### CODE-04 — ‏`require` داخل الدوال وإعادة جلب المحل في كل خدمة
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** مثال `s/services/shops.js:430+` `require('./finance')` داخل `setStaffPerms`؛ أنماط مشابهة لتجنب الاعتماد الدائري.
- **الأثر:** إخفاء اعتماديات دائرية، وصعوبة الاختبار.
- **الإصلاح:** ضمن ARCH-01.

### CODE-05 — مهلات مفقودة لنداءات AI الخارجية
- **الخطورة:** P2 · **الثقة:** عالية
- **الدليل:** `s/services/ai.js` يستدعي Gemini بـ `fetch` بدون `AbortSignal.timeout`.
- **الأثر:** على Vercel تُستهلك الدالة حتى `maxDuration` وتتراكم الاتصالات؛ محليًا قد تعلّق للأبد.
- **الإصلاح:** `signal: AbortSignal.timeout(15000)`. الجهد S. **مرتبط:** PERF-05.

### CODE-06 — نماذج Gemini بمعرّفات ثابتة في الكود
- **الخطورة:** P3 · **الثقة:** متوسطة
- **الدليل:** `s/services/ai.js:10` و`:338`.
- **الأثر:** إيقاف النموذج من المزود يكسر ميزة AI بلا تغيير إعداد.
- **الإصلاح:** `GEMINI_MODEL` في البيئة مع افتراضي. الجهد S.

---
**تم التحقق ولا مشكلة:** `tsc --noEmit -p client` = بلا أخطاء؛ `vite build` ناجح؛ 206/206 اختبار ناجح (انظر `00-priority-matrix.md`).
**مراجع:** BUG-01 (TypeError في `addStaff` — مُدرج كـ Bug لأنه قابل للإعادة من الواجهة).
