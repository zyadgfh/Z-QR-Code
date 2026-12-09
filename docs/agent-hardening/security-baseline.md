# Step 01 — خط الأساس الأمني المتحقَّق

> تاريخ الفحص: 2026-12-09. النطاق: الكود على `main` @ `75c6eb4` (فرع العمل `agent/zqrcode-comprehensive-hardening`).
> المنهج: قراءة كود فعلية + تشغيل الاختبارات المحلية. **لم يُنفَّذ أي اختبار على بيئة حيّة**، ولا أي محاولة استغلال خارج بيئة الاختبار.
> المرجع السابق: `audit/05-security-vulnerabilities.md` (2026-12-05، أساس `23c110a`) — كثير من بنوده أُغلق بعد ذلك، وهذا الملف يصحّح الحالة.

## 1) الحالة الحالية لكل بند في تدقيق 2026-12-05

| البند | العنوان | الحالة الآن | الدليل في الكود |
|---|---|---|---|
| SEC-01 | موظف بلا صلاحية `orders` يقبل/يغيّر الطلبات | **مُغلق** | `server/routes/shop.js:200` (القائمة)، `:312` (accept)، `:347` (stage) كلها تستدعي `requirePerm(req,'orders')` |
| SEC-02 | حارس اللوحة يتجاهل حالة العضوية/المحل؛ البث بلا MFA | **مُغلق (step 03)** | البث `enforceMfa: true`؛ والحارس يرفض العضوية غير النشطة (`MEMBERSHIP_INACTIVE`) والمحل المؤرشف/المفقود (`SHOP_UNAVAILABLE`) ويحترم `x-shop-id` (`NO_ACCESS_TO_SHOP`) — `server/routes/shop.js` + `server/lib/shopStatus.js` |
| SEC-03 | الاستيلاء المسبق على الدومين | **مُغلق** | `server/services/domains.js`: `setDomain` لا يمنع إلا إذا كان الدومين لدى محل آخر بحالة `verified`؛ المطالبة `pending` لا تحجز |
| SEC-04 | تجاوز حد الدخول بصيغ الهاتف + قفل DoS | **مُغلق** | `server/routes/auth.js`: الدخول يمرّ بـ`loginDelay` على مفتاح موحّد بعد `parseUserIdentifier`، وتأخير متزايد بدل قفل صلب |
| SEC-05 | `X-Forwarded-For` يلغي حدود IP بدون بروكسي | **مُغلق (step 02)** | `server/lib/trustProxy.js` + `app.set('trust proxy', resolveTrustProxy(env))`؛ افتراضي `false` إلا على منصات بروكسي معروفة (Vercel/Render/Fly) |
| SEC-06 | إعادة استخدام كود TOTP وسباقات MFA | **مُغلق (step 03)** | `/2fa/challenge` يستهلك `mfa` jti ذرّيًا (`claimOnce`)، ويستهلك كود الاسترداد داخل معاملة، ويرفض إعادة استخدام خطوة TOTP (`totp:<userId>:<step>`) — `server/routes/auth.js` + `matchTotpStep` في `server/lib/totp.js` |
| SEC-07 | إعداد 2FA وتغيير كلمة المرور بلا إعادة مصادقة | **مُغلق جزئيًا (step 02)** | `/2fa/setup` يتحقق من كلمة المرور إن أُرسلت، وإلا يطلب جلسة عمرها ≤ 10 دقائق (`server/lib/reauth.js`) وإلا `REAUTH_REQUIRED`. تغيير كلمة المرور نفسه يبقى بكلمة المرور الحالية فقط |
| SEC-08 | إعادة تعيين كلمة مالك: عشوائية ضعيفة وبلا تدقيق | **مُغلق** | `admin.js:304` يستخدم `crypto.randomInt`؛ يرفع `token_version` ويضبط `must_change_password`؛ ويُسجَّل `admin.reset_owner_password` في `routes/admin.js:200`. يبقى أن كلمة المرور تُعاد نصًا في الرد (بالقصد، مرة واحدة) |
| SEC-09 | الاستيلاء على حساب ولاء برقم غير محمي | **غير متحقق** | يحتاج قراءة مسار إعداد TOTP للولاء (`loyalty.js`) واختبارًا |
| SEC-10 | رقم الهاتف وتوكن الولاء في query string | **مُغلق (step 03)** | الرقم من `x-loyalty-phone` والتوكن من `x-loyalty-token` فقط؛ fallback الـquery للتوكن أُزيل (`server/routes/public.js`). العميل الويب يرسل الترويسات (`client/src/lib/api.ts`، `WelcomeGate.tsx`، `LoyaltyVerifyCard.tsx`). يبقى `?phone=` مقبولًا للتوافق، وجانب الجوال يحتاج إصدارًا |
| SEC-11 | اختطاف اشتراك Push | **مُغلق (step 03)** | `/push/subscribe` خلف `rateLimit` (10/دقيقة لكل مستخدم) + سقف `MAX_PUSH_SUBS_PER_USER` (افتراضي 10) يُبقي الأحدث — `server/routes/shop.js` |
| SEC-12 | `/api/health` يكشف تفاصيل داخلية، ولا CSP | **مُغلق جزئيًا (step 02)** | نصوص الأخطاء الداخلية استُبدلت بأعلام/أكواد (`seed_error: true`, `error: 'DB_UNAVAILABLE'`, `error: 'WEBHOOK_ERROR'`)؛ وأُضيفت `Content-Security-Policy` على ردود الخادم. سياسة صفحة الـSPA (Vercel) تحتاج جولة تحقق في متصفح قبل الفرض |
| SEC-13 | أسرار احتياطية مكتوبة في الكود | **مُغلق (step 02)** | مصدر واحد `server/lib/secrets.js`: البيئة، وإلا خطأ صريح في الإنتاج، وإلا سر عشوائي لكل عملية. لم يبقَ أي ثابت `dev-secret-change-me` أو `qm-pepper` في الخادم |
| SEC-14 | توكن اللوحة في `localStorage` | **مفتوح** | `client/src/stores/auth.ts:64,68,93` |
| SEC-15 | `signup_requests` تحتفظ بـ`password_hash` بعد المراجعة | **مُغلق (step 02)** | القبول والرفض يضبطان `password_hash: null` بعد نسخه للمحل (أو بعد الرفض) |
| SEC-16 | أسرار Vercel قابلة للقراءة ومشتركة مع Preview | **غير متحقق** | لا توجد أداة Vercel في سطح هذه المهمة. يحتاج فحصًا من المالك أو من وكيل يملك الصلاحية |
| SEC-17 | ثقة شهادات في debug + جلب خطوط وقت التشغيل (موبايل) | **غير متحقق** | لا Flutter SDK هنا |

**الخلاصة بعد step 03**: من 17 بندًا، 13 مُغلقة أو مُغلقة جزئيًا بقيود موثّقة (SEC-01/02/03/04/05/06/07/08/10/11/12/13/15)، و1 مفتوح (SEC-14: التوكن في `localStorage`)، و3 غير متحققة (SEC-09/16/17). لا يوجد أي بند مفتوح بدرجة P0/P1 حسب تصنيف التدقيق الأصلي؛ أعلى ما تبقّى P2.

## 2) سطح جديد لم يكن في تدقيق 2026-12-05

### NEW-01 — `JWT_SECRET` أصبح مفتاح جذر لأكثر من غرض
- **الخطورة**: P2 · **الثقة**: عالية (قراءة كود) · **المصدر**: commit `75c6eb4`
- **ما يحدث**:
  - مفتاح VAPID الخاص (Web Push) **يُشتق** من `JWT_SECRET` لو لم تُضبط `VAPID_*` (`server/lib/pushKeys.js`: `derive()` يعمل SHA-256 موسوم ثم ECDH P-256).
  - مفتاح تشفير توكنات Google Drive **يُشتق** من `JWT_SECRET` لو لم تُضبط `BACKUP_TOKEN_KEY` (`server/services/backupConfig.js`: `tokenKey()`).
  - `MFA_PEPPER` يرجع إلى `JWT_SECRET` عند غيابه في 4 ملفات.
- **الأثر**:
  1. تدوير `JWT_SECRET` — وهو إجراء موصى به في `docs/SECURITY.md` §6.2 — يُبطل كل اشتراكات Push ويجعل توكنات Drive المخزّنة غير قابلة للفك (المستند يعترف بذلك ويطلب إعادة ربط).
  2. من يحصل على `JWT_SECRET` يحصل تلقائيًا على مفتاح Push الخاص وقدرة فك تشفير توكنات Drive لكل المحلات، لا على انتحال الجلسات فقط.
- **التخفيف القائم**: كل شيء داخل الخادم، ولا تُعاد أي قيمة سرية في أي رد.
- **القرار المطلوب**: هل نقبل هذا التصميم (أرخص تشغيليًا، بلا خطوة ضبط في الاستضافة) أم نفصل المفاتيح بمتغيرات مستقلة؟ إصلاحه تغيير إعداد لا كود، لكنه يحتاج قرار مالك لأنه يمسّ التشغيل والتكلفة.
- **لا يُصلَح تلقائيًا** — يُرفع للمالك.

## 3) ما تم التحقق منه سليمًا

- `npm audit --omit=dev` = 0 ثغرات.
- `firestore.rules`: default-deny، والاستثناء الوحيد قراءة مستند إشارة بعينه بـHMAC؛ لا `list` ولا كتابة من المتصفح.
- `storage.rules`: default-deny مع قراءة عامة محصورة ببادئة `shops/` فقط، وكتابة ممنوعة.
- لا أسرار متتبَّعة في Git (مسح أنماط)، و`.env.example` فقط.
- اختبارات العزل والصلاحيات موجودة وناجحة: `tests/isolation.test.mjs`, `tests/public-session-security.test.mjs`, `tests/branch-isolation.test.mjs`, `tests/anti-tamper.test.mjs`, `tests/prodguard.test.mjs` (367 اختبارًا إجمالًا، 0 فشل).
- ترويسات `nosniff` / `SAMEORIGIN` / `Referrer-Policy` / `Permissions-Policy` / HSTS موجودة في `server/app.js` (CSP هي الناقص).

## 4) ما تحتاجه الدفعات التالية (مقترح ترتيب)

1. **SEC-13** (أسرار احتياطية): مصدر سر واحد يرمي خطأ في كل بيئة غير اختبار — أرخص وأعلى أثر دفاعي.
2. **SEC-05** (`TRUST_PROXY`): متغير بيئة افتراضي `false` + توثيق، يمنع تجاوز كل حدود IP عند التشغيل خارج بروكسي.
3. **SEC-07** (إعادة مصادقة قبل تغيير 2FA/كلمة المرور).
4. **SEC-15** (تفريغ `password_hash` بعد المراجعة) و**SEC-12** (فصل health العام عن التفصيلي + CSP).
5. **SEC-06** (ذرّية استهلاك رموز MFA) و**SEC-14** (نقل التوكن من `localStorage`).
6. **NEW-01** بعد قرار المالك.

كل بند يُنفَّذ باختبار انحدار يثبت الإغلاق، في commits منفصلة، ولا يُدمج شيء بلا موافقة.

## 5) تحديث step 02 — ما أُغلق فعليًا

| البند | التغيير | الاختبار |
|---|---|---|
| SEC-13 | `server/lib/secrets.js` (جديد): `jwtSecret()` و`mfaPepper()` — البيئة، وإلا خطأ في الإنتاج، وإلا سر عشوائي لكل عملية. استُخدم في `session.js` و`routes/auth.js` و`lib/totp.js` و`services/passwordRecovery.js` و`services/loyalty.js` | 3 اختبارات وحدة |
| SEC-05 | `server/lib/trustProxy.js` (جديد): `TRUST_PROXY` صريح، والافتراضي `false` إلا على منصة بروكسي معروفة | 2 اختبار وحدة |
| SEC-07 | `server/lib/reauth.js` (جديد) + `/2fa/setup` يطلب كلمة المرور أو جلسة حديثة | 4 اختبارات (منها مسار التطبيق القديم) |
| SEC-15 | تفريغ `password_hash` بعد القبول/الرفض | اختبار خدمة واحد |
| SEC-12 | أعلام بدل نصوص الأخطاء في `/api/health` + CSP على ردود الخادم | اختبار واحد |

الملف: `tests/agent-hardening-sec.test.mjs` (12 اختبارًا، كلها ناجحة). الاختبارات الكاملة بعد التغيير: **379 ناجح / 0 فاشل**، والبناء و`check:bundle` و`npm audit` خضراء.

**ما تبقّى مفتوحًا بعد step 03**: SEC-14 (التوكن في localStorage)، SEC-09 (الاستيلاء على حساب ولاء)، SEC-16 (أسرار Vercel)، SEC-17 (شهادات debug/خطوط الموبايل)، NEW-01 (مفتاح اشتقاق `JWT_SECRET`). الثلاثة الأولى تحتاج إصدار عميل أو صلاحية Vercel أو بناء الجوال؛ NEW-01 قرار المالك.
