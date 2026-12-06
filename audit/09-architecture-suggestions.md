# 09 — اقتراحات البنية البرمجية (ARCH) + SEO التقني

| المعرّف | المقترح | الدافع (دليل) | الجهد | يحل/مرتبط |
|---|---|---|---|---|
| ARCH-01 | **طبقة سياق طلب** (`req.ctx = {shop, member, perms}`) تُحمّل مرة واحدة وتُمرر للخدمات بدل `db.get('shops')` في كل خدمة و`require` داخل الدوال | `byId(db, shopId)` مكرر في معظم `s/services/*.js`؛ `require('./finance')` داخل `shops.js` | M | CODE-04، PERF-02 |
| ARCH-02 | **معاملات Firestore لكل عملية متعددة الخطوات** (موافقة دفع، موافقة تسجيل، إنشاء محل+مالك+عضوية، تفرد slug/كود خصم عبر وثائق مفاتيح) — مع واجهة `db.transaction` في المحوّلين | سباقات FUNC-05/06/12، SEC-06 | M | FUNC-05، FUNC-06، FUNC-12 |
| ARCH-03 | **وحدة نطاق واحدة لحالة الاشتراك** (`domain/subscription.js`: `statusOf`, `mrr`) | `statusOf` مكرر في `shops.js:17` و`analytics.js:148` بمنطق مختلف | S | BUG-05، FUNC-01 |
| ARCH-04 | **عدادات تجميعية يومية** تكتب مع كل طلب/دفع بدل مسح المجموعات | PERF-02 | L | PERF-02 |
| ARCH-05 | **قناة وقت حقيقي واحدة**: Firestore listeners عبر توكن مخصص مقيد بالمحل، أو Ably/Pusher — بدل SSE (محدود 60s على Vercel) + استطلاع موازٍ | INC-03، PERF-04 | M–L | INC-03، BUG-06، PERF-04 |
| ARCH-06 | **جلسات بكوكي HttpOnly** + CSRF، و CSP صارم | SEC-14، SEC-12 | M | SEC-12، SEC-14 |
| ARCH-07 | **آلة حالات للطلب** (`domain/orderState.js`) يستخدمها accept/stage/cancel/refund وKDS والعميل | FUNC-10، MISS-01، INC-02 | S–M | FUNC-10، MISS-01 |
| ARCH-08 | **حقن `<head>` من الخادم لصفحات المنيو** (Express/Vercel function يقرأ `index.html` ويحقن العنوان/الوصف/OG/JSON-LD للمحل) — بديل خفيف عن SSR كامل | PROP-13 (SEO ومشاركة واتساب) | M | PROP-11..14 |
| ARCH-09 | **تقسيم الملفات الضخمة**: `c/pages/admin/AdminPanel.tsx` (1728 سطر)، `c/pages/customer/CustomerMenu.tsx` (1533)، `m/lib/core/api/api_client.dart` (1471)، `s/routes/shop.js` (888) | صعوبة المراجعة والاختبار | M | — |
| ARCH-10 | **عميل API موحد** في الويب (لا `fetch` مباشر) مع معالجة 401/must_change_password/إعادة المحاولة مركزيًا | CODE-03، BUG-02 | S | CODE-03 |
| ARCH-11 | **ملف إعداد مركزي** (`s/lib/config.js`) يتحقق من كل متغيرات البيئة عند الإقلاع (أسماء موحدة، أسرار، `TRUST_PROXY`) | SEC-05، SEC-13، FUNC-14 | S | — |
| ARCH-12 | **تخزين الملفات خارج Firestore** (إثباتات الدفع، صور AI) عبر Storage مع روابط موقعة | PERF-09 | M | PERF-09 |
| ARCH-13 | **عقد API مولد** (OpenAPI/zod) يُشارك بين الخادم والويب والموبايل | `MeUser` ينقصه `must_change_password`؛ 1471 سطر يدوي في Dart | L | BUG-02 |
| ARCH-14 | **طبقة مراقبة** (Sentry/OTel) + سجلات منظمة JSON بمعرّف طلب | MISS-07 | S–M | MISS-07 |

## SEO تقني (بنيوي)
- ARCH-08 أعلاه هو الأساس؛ بدونه لن تُفهرس صفحات المحلات ولن تظهر معاينة الرابط.
- فصل مسارات اللوحة عن الفهرسة: ترويسة `X-Robots-Tag: noindex` لـ `/dash*` و`/admin*` من `vercel.json`/Express (بالإضافة لـ robots.txt في PROP-12).
- ملف `client/public/manus-routes.json` يكشف خريطة المسارات بما فيها `/admin` للجميع (انظر JUNK-03).
