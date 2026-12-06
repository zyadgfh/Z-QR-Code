# 00 — مصفوفة الأولويات الموحدة

## ملخص التحقق الفعلي (2026-12-05)
| الفحص | النتيجة |
|---|---|
| `npm ci` | ناجح (295 حزمة، تحذير مُهمل واحد — JUNK-09) |
| `npm test` (206 اختبار، node:test) | **206/206 ناجح**، 0 متخطى. لا اختبار يصل لـ Firebase حقيقي (الاختبارات تستخدم `MemoryDB` و`fetchImpl` وهمي؛ `tests/staging/**` منفصل ولم يُشغّل) |
| `npm run build` (Vite) | ناجح |
| `npx tsc --noEmit -p client` | بلا أخطاء |
| `npm run check:bundle` | PASS — 158.3KB gzip من سقف 200KB (PERF-11) |
| `npm audit --omit=dev` | 0 ثغرات |
| سكربت إعادة الإنتاج (محلي، ذاكرة) | أكّد SEC-01، SEC-03، SEC-08، BUG-01..05، PERF-07 (ملحق A في `12-bugs.md`) |
| اختبار حمل محلي | انظر `13-load-performance.md` — PERF-01 مُقاس (تدهور ~70×) |
| Vercel (قراءة فقط) | مشروع `z-qr-menu` (hobby)، `z-qr-menu-staging`؛ آخر نشر إنتاج READY من main؛ ملاحظات SEC-16/FLOW-07 |
| Supabase (قراءة فقط) | لا مشروع مرتبط بهذا المستودع — لا إجراء |
| فهارس Firestore | كل `queryOrdered/queryPaged` الحالية مغطاة بـ `firestore.indexes.json` (orders ×3، payment_requests ×3، platform_notifications، chat_messages، finance_events) |

## المصفوفة (مرتبة: الخطورة ثم العائد/الجهد)

| # | المعرّف | العنوان | الخطورة | الثقة | الجهد | الملف |
|---|---|---|---|---|---|---|
| 1 | SEC-01 | موظف بلا صلاحية orders يقبل/يغير الطلبات | **P1** | عالية (مُعاد) | S | 05 |
| 2 | PERF-01 | `scryptSync` يجمّد الخادم أثناء الدخول | **P1** | عالية (مُقاس) | S | 13 |
| 3 | BUG-02 | تغيير كلمة المرور الإجباري لا يعمل أبدًا | **P1** | عالية (مُعاد) | S–M | 12 |
| 4 | BUG-04 | إجمالي السلة ≠ إجمالي الخادم | **P1** | عالية (مُعاد) | M | 12 |
| 5 | SEC-03 | الاستيلاء المسبق على الدومين المخصص | **P1** | عالية (مُعاد) | S | 05 |
| 6 | SEC-08 | إعادة تعيين كلمة المالك: نص صريح + Math.random + بلا تدقيق | **P1** | عالية (مُعاد جزئيًا) | S | 05 |
| 7 | BUG-06 | البث الحي لا يُعاد وصله (Vercel 60s) | **P1** | عالية | S | 12 |
| 8 | FUNC-05 | موافقة مزدوجة على طلب الدفع | **P1** | متوسطة | S | 08 |
| 9 | FUNC-02 | وردية بلا فرع تمنع الدفع/POS | **P1** | متوسطة–عالية | S | 08 |
| 10 | MISS-01 | لا إلغاء/رفض للطلب | **P1** | عالية | M | 01 |
| 11 | INC-01 | استعادة كلمة المرور stub 503 | **P1** | عالية | M | 03 |
| 12 | INC-03 | الوقت الحقيقي على Vercel محدود | **P1** | عالية | M | 03 |
| 13 | PERF-04 | استطلاع مكثف حتى في التبويب المخفي | **P1** | عالية | M | 13 |
| 14 | PERF-02 | مسحات كاملة لمجموعات Firestore | **P1** | عالية | L | 13 |
| 15 | BUG-03 | slug محجوز (admin/api/dash…) | P2 | عالية (مُعاد) | S | 12 |
| 16 | BUG-05 | إحصاءات/MRR متناقضة في الأدمن | P2 | عالية (مُعاد) | S | 12 |
| 17 | BUG-01 | 500 عند إنشاء موظف بلا بريد | P2 | عالية (مُعاد) | S | 12 |
| 18 | PERF-07 | المنيو العام بلا Cache-Control | P2 | عالية (مُقاس) | S | 13 |
| 19 | SEC-04 | تجاوز حد الدخول بصيغ الهاتف + قفل DoS | P2 | عالية | S | 05 |
| 20 | SEC-05 | XFF مزيف يلغي حدود IP (بدون بروكسي) | P2 | متوسطة (مُقاس محليًا) | S | 05 |
| 21 | SEC-06 | إعادة استخدام TOTP وسباقات MFA | P2 | عالية | S–M | 05 |
| 22 | SEC-07 | إعداد 2FA بلا إعادة مصادقة | P2 | عالية | S | 05 |
| 23 | SEC-16 / FLOW-07 | أسرار قابلة للقراءة ومشتركة مع Preview | P2 | متوسطة | S | 05 / 07 |
| 24 | SEC-02 | الحارس يتجاهل حالة العضوية/المحل؛ البث بلا MFA | P2 | عالية | S–M | 05 |
| 25 | SEC-11 | اختطاف اشتراك Push | P2 | متوسطة | S | 05 |
| 26 | SEC-14 | التوكن في localStorage | P2 | عالية | M | 05 |
| 27 | SEC-09 | الاستيلاء على حساب ولاء | P2 | متوسطة | M | 05 |
| 28 | FUNC-10 | انتقالات حالة الطلب غير ذرية (صُحح الوصف — الفحص كان موجودًا) | P3 | عالية | S | 08 |
| 29 | FUNC-11 | حذف موظف لا يُبطل جلساته وإشعاراته | P2 | عالية | S | 08 |
| 30 | FUNC-03 | الاسترداد لا يعكس النقاط/الخصم | P2 | عالية | M | 08 |
| 31 | FUNC-07 | حذف فرع يترك بيانات يتيمة | P2 | عالية | S | 08 |
| 32 | FUNC-08 | إعادة توليد معرّفات الخيارات | P2 | عالية | S | 08 |
| 33 | FUNC-06 | هاتف وهمي + محل مكرر عند موافقة التسجيل | P2 | عالية/متوسطة | S | 08 |
| 34 | FUNC-12 | سباقات التفرد والحدود | P2 | متوسطة | M | 08 |
| 35 | FUNC-01 | محل بلا trial يُعتبر مقفولًا | P2 | عالية | S | 08 |
| 36 | CODE-01 | `google-auth-library` غير معلنة | P2 | عالية | S | 06 |
| 37 | CODE-02 | CORS ينقصه PATCH و x-client-session | P2 | عالية | S | 06 |
| 38 | CODE-03 | fetch مباشر يتجاوز VITE_API_BASE | P2 | عالية | S | 06 |
| 39 | CODE-05 / PERF-05 | AI بلا مهلة + تدوير slug | P2 | عالية | S | 06 / 13 |
| 40 | PERF-03 | N+1 و O(n²) | P2 | عالية | S–M | 13 |
| 41 | PERF-06 | محدد المعدل يفشل مفتوحًا / نافذة ثابتة | P2 | عالية | S–M | 13 |
| 42 | PERF-09 | إثباتات الدفع base64 داخل Firestore | P2 | عالية | M | 13 |
| 43 | PERF-11 / JUNK-02 | فيديو 28.8MB + GSAP/Motion في الحزمة الأولية | P2 | عالية (مُقاس) | S–M | 13 / 11 |
| 44 | INC-02 | حالة الزبون مرحلتان فقط | P2 | عالية | S | 03 |
| 45 | INC-05 | لا سياسة احتفاظ/مهام مجدولة | P2 | عالية | M | 03 |
| 46 | MISS-05 | لا سجل تدقيق للأدمن | P2 | عالية | S–M | 01 |
| 47 | MISS-07 | لا مراقبة أخطاء | P2 | عالية | S–M | 01 |
| 48 | MISS-02 / MISS-03 | تعديل الطلب / دفع إلكتروني | P2 | عالية | M / L | 01 |
| 49 | FLOW-01 | CI بلا build/typecheck/bundle | P2 | عالية | S | 07 |
| 50 | FLOW-02 | صلاحية contents:write عامة في Flutter CI | P2 | عالية | S | 07 |
| 51 | FLOW-06 | Vercel `npm install` بدل `npm ci` | P2 | عالية | S | 07 |
| 52 | SEC-10/12/13/15/17 | تحسينات أمنية منخفضة | P3 | عالية | S | 05 |
| 53 | FUNC-04/09/13/14 | منطق منخفض الأثر | P3 | عالية | S | 08 |
| 54 | BUG-07..10 | قائمة السياق، رسالة 4MB، dry-run، CSV عربي | P3 | عالية | S | 12 |
| 55 | CODE-04/06 | require داخلي، نماذج Gemini ثابتة | P3 | عالية/متوسطة | S | 06 |
| 56 | INC-06/07 | الدومين مع Vercel، تعدد اللغات | P3 | متوسطة/عالية | M | 03 |
| 57 | MISS-06 | نسخ احتياطي/تصدير كامل | P3 | عالية | M | 01 |
| 58 | PERF-08/10/12 | حد JSON، offset، resolve | P3 | عالية | S–M | 13 |
| 59 | FLOW-03/04/05/08 | إصدار ثابت، flutter create، التوقيع، الفحوص المطلوبة | P3 | عالية/متوسطة | S–M | 07 |
| 60 | DEAD-01..10 | كود ميت | P3 | عالية | S | 10 |
| 61 | JUNK-01..10 | ملفات/اعتماديات | P3 | عالية | S | 11 |
| — | PROP-01..15 | ميزات مقترحة + SEO | — (ليست عيوبًا) | — | S–L | 02 |
| — | ARCH-01..14 | تحسينات بنيوية | — (ليست عيوبًا) | — | S–L | 09 |

لا يوجد بند **P0**: لم يُثبت استغلال يسمح بالوصول عبر المحلات (العزل بين المحلات صمد في سكربت الإعادة واختبارات المستودع)، ولا فقد بيانات مباشر.

## ترتيب تنفيذ مقترح (عند موافقتك — لم يُنفّذ شيء)
1. **دفعة سريعة (≈ يوم):** SEC-01، BUG-01، BUG-02 (الخادم)، BUG-03، SEC-03، SEC-08، PERF-01، PERF-07، CODE-01، CODE-02، FLOW-01، FLOW-06.
2. **دفعة صحة البيانات:** FUNC-05/06/12 + ARCH-02 (معاملات)، FUNC-10 + MISS-01 + ARCH-07 (آلة الحالات + الإلغاء)، FUNC-02/03/07/11.
3. **الواجهة:** BUG-04 + PROP-02، BUG-06 + PERF-04، INC-02، BUG-02 (العميل/الموبايل)، CODE-03.
4. **التوسع:** PERF-02 + ARCH-04، PERF-09 + ARCH-12، INC-05، MISS-07، ARCH-05.
5. **SEO والتنظيف:** PROP-11..15 + ARCH-08، DEAD/JUNK.

---

## حالة التنفيذ — الدفعة 1 (على هذا الفرع)

| المعرّف | الحالة | الاختبار |
|---|---|---|
| SEC-01 | مُصلح: `requirePerm('orders')` على accept/stage/call-pickup/stream، و`GET /orders` يقبل orders أو finance_manage، و`/me` يعيد نفس perms الافتراضية | `tests/batch1-fixes.test.mjs` |
| BUG-01 | مُصلح: 400 `INVALID_EMAIL` بدل 500 | نفسه |
| BUG-02 | مُصلح (خادم + ويب): تغيير الكلمة يرفع العلم من المستخدم والعضويات، وبوابة إجبارية في لوحة التحكم. والموبايل في الدفعة 3 | نفسه |
| BUG-03 | مُصلح: `RESERVED_SLUGS` في `isSlug` | نفسه |
| SEC-03 | مُصلح: الحجز يبدأ بعد إثبات TXT فقط، والتحقق يُسقط المطالبات المعلقة الأخرى | نفسه + `tests/d9.test.mjs` (عُدّل ليطابق السلوك الجديد) |
| SEC-08 | مُصلح: `crypto.randomInt`، وسجل تدقيق بلا الكلمة، و`must_change_password` بعد إعادة التعيين، وتدقيق setPlan/settings. الكلمة ما زالت تُعاد للأدمن مرة واحدة لأن واجهة الأدمن تعرضها | نفسه |
| PERF-01 | مُصلح: `verifyPasswordAsync`/`hashPasswordAsync` في مسارات الدخول وتغيير الكلمة (نفس صيغة التخزين) | نفسه |
| PERF-07 | مُصلح: `s-maxage=10, stale-while-revalidate=30` + ETag/304 + حد معدل سخي | نفسه |
| CODE-01 | مُصلح: `google-auth-library` مُعلن في `server/package.json` | نفسه |
| CODE-02 | مُصلح: CORS يسمح بـ PATCH و`x-client-session` و`if-none-match` | نفسه |
| FLOW-01 | مُصلح جزئيًا: `check:bundle` في CI + `npm audit --audit-level=high`. فحص tsc موجود أصلًا داخل `npm run build` للعميل | نفسه |
| FLOW-06 | مُصلح: `installCommand: npm ci` في `vercel.json` | نفسه |

**ملاحظة جديدة (خارج الدفعة):** `tests/analytics-dashboard.test.mjs:27` يعتمد على الساعة؛ يفشل حين يكون الوقت بعد منتصف الليل بتوقيت القاهرة وقبل أن تمر ~4.8 ساعة على منتصف ليل UTC، لأن السلسلة تُجمَّع بيوم القاهرة والاختبار يقارن بيوم UTC. فشل على الكود الأصلي أيضًا عند 22:49 UTC، وقد يُسقط CI في تلك النافذة.


## حالة التنفيذ — الدفعة 2: سلامة البيانات (على هذا الفرع)

| المعرّف | الحالة | الاختبار |
|---|---|---|
| MISS-01 + ARCH-07 | مُنفذ: حالة `cancelled` + `POST /api/shop/orders/:id/cancel` (سبب إلزامي، صلاحية orders، سجل تدقيق، SMS للزبون إن كانت القناة مفعلة)، وصفحة حالة الزبون تعرض الإلغاء، وزر «إلغاء» في لوحة الطلبات. الطلب المدفوع يُسترد أولًا (`REFUND_FIRST`). التحليلات تستبعد الملغى من الإيراد وتعدّه في `status_counts.cancelled` | `tests/batch2-fixes.test.mjs` |
| FUNC-10 | **تصحيح للتقرير** (انظر 08) + انتقالات ذرية داخل معاملة | نفسه |
| FUNC-03 | مُنفذ: `services/orderReversal.js` يعكس النقاط المكتسبة/المستبدلة وعدّاد الخصم داخل معاملة الإلغاء أو الاسترداد، مرة واحدة (`benefits_reversed`). الطلبات الجديدة تحفظ `discount_id` | نفسه |
| FUNC-02 | مُنفذ: الوردية بلا فرع = وردية على مستوى المحل؛ المقيدة بفرع تبقى مقيدة | نفسه |
| FUNC-05 | مُنفذ: مراجعة طلب الدفع داخل معاملة | نفسه |
| FUNC-06 | مُنفذ: لا رقم وهمي (`PHONE_REQUIRED`، والأدمن يُدخل الرقم من الواجهة)، وحجز ذري `approving` مع تراجع عند الفشل | نفسه + `tests/signup-and-apks.test.mjs` (عُدّل) |
| FUNC-12 | مُنفذ جزئيًا: `createShop` بـ `create` داخل معاملة (لا كتابة فوق محل قائم)، وقفل `discount_codes`، ومؤشر `waiter_table_active` لكل ترابيزة. **متبقٍ:** حد أصناف الخطة المجانية (أثره محدود: صنف أو اثنان زائدان) | نفسه |
| FUNC-07 | مُنفذ: رفض حذف فرع عليه موظفون (`BRANCH_HAS_STAFF`) أو وردية مفتوحة | نفسه |
| FUNC-11 | مُنفذ: حذف الموظف يزيل اشتراكات Push ويُبطل الجلسات | نفسه |
| ARCH-02 | مُطبق على المسارات أعلاه باستخدام `runTransaction` الموجود في المحولين (ذاكرة وFirestore) | — |

**مجموعات Firestore جديدة (خادمية فقط، والقواعد ترفض العميل افتراضيًا):** `discount_codes` و`waiter_table_active`. لا فهارس مركبة جديدة، فكل الاستعلامات الجديدة تساوي فقط.

### تعديل بطلب المستخدم — قناة إشعار إلغاء الطلب
- أُزيل مسار SMS للإلغاء من `s/lib/notifier.js`.
- **Telegram Bot تلقائيًا:** `s/services/customerNotify.js` يرسل للزبون الذي ربط رقمه بالبوت من شاشة الولاء (`loyalty_identities.telegram_chat_id` الموثق). البوت لا يستطيع مراسلة من لم يبدأ محادثة معه.
- **زر واتساب:** رسالة جاهزة ورابط `wa.me` يفتحه الكاشير من نافذة الإلغاء، ومن بطاقة الطلب الملغى في قسم «ملغاة».
- `sendTelegram` يعيد الآن نجاح الإرسال (`res.ok`)، وهذا يعالج جزءًا من FUNC-13 لهذا المسار.
- الاختبار: `tests/cancel-notify.test.mjs`.

### Customer notifications: accepted / ready on Telegram + WhatsApp too (follow-up to the cancellation change)

| Change | Where | Verification |
|---|---|---|
| `customerNotify.notify(kind)` now covers `accepted` (with ETA), `ready` (table / pickup / delivery) and `cancelled` in the menu language, plus `notifyAndStore` that saves the last notice as `customer_notice` on the order | `server/services/customerNotify.js` | `tests/cancel-notify.test.mjs` (5) |
| Removed the customer SMS path entirely (`notifyCustomer`/`customerText`); `orderAccepted`/`orderReady` now only send push to the team | `server/lib/notifier.js` | source test |
| The accept and ready routes return `notice`, the dashboard shows a toast with the Telegram result, and the card shows a WhatsApp button matching its status (filled when Telegram did not reach the customer) | `server/routes/shop.js`, `DashOrders.tsx`, `useOrdersLive.ts` | tsc + build |
| Unified field: `cancel_notice_text/cancel_whatsapp_url/cancel_telegram` were replaced by `customer_notice {kind,text,whatsapp_url,telegram,at}` | | |

### Welcome screen on QR scan: phone number first (requested before batch 3)

| Change | Where | Verification |
|---|---|---|
| `POST /api/public/shops/:slug/loyalty/register` creates a zero-point loyalty account (transactional, never touches existing points; rate limit 8/min/IP) and returns the protection status | `server/services/loyalty.js` `registerCustomer`, `server/routes/public.js` | `tests/welcome-gate.test.mjs` (4) |
| A full-screen `WelcomeGate` before the menu. (1) Phone number (required), explaining points + automatic messages + the next step. (2) Google Authenticator (required to press "Start ordering", with an "Later" option behind a clear warning that reminds again next visit) + linking the Telegram bot via a deep link and a 6-digit code | `client/src/components/WelcomeGate.tsx`, `CustomerMenu.tsx` | tsc + build, bundle 158.3KB |
| The number is saved on the device (`qm-cust-phone`) and pre-filled in the cart; the per-shop state is `qm-cust-welcome:<slug>` | `client/src/lib/customerPhone.ts`, `CartPage.tsx` | source test |
| A returning customer whose number is linked to Telegram but has no Authenticator proves ownership with a Telegram code first (prevents swapping the key) | `WelcomeGate.tsx` | hijack test 401 |

## حالة التنفيذ — الدفعة 3: الواجهة (على هذا الفرع)

| ID | الحالة | الاختبار |
|---|---|---|
| BUG-04 + PROP-02 | مُصلح: مسار `POST /api/public/shops/:slug/orders/quote` يشغّل نفس دالة إنشاء الطلب بوضع `dryRun` (بلا كتابة، ولا استهلاك كوبون أو نقاط، ولا حد الخطة المجانية)؛ السلة تعرض تفصيل الضريبة والتوصيل والخصم والنقاط وتستخدم إجمالي الخادم في زر الإرسال | `tests/batch3-fixes.test.mjs` |
| BUG-06 | مُصلح: `useOrdersLive` يعيد وصل البث بتراجع 1ث→30ث (يُصفّر إن عاش الاتصال أكثر من 20ث)، ويتوقف عند 401/403، ويعيد تحميل الطلبات بعد كل وصل | نفسه |
| PERF-04 | مُصلح: `client/src/lib/visiblePoll.ts` — كل الاستطلاعات (الطلبات، الشات، التنبيهات، نداء الجرسون، لوحة الأدمن، حالة الطلب) تتوقف أو تتباطأ في التبويب المخفي وتتحدث فور الرجوع؛ الطلبات لا تُستطلع في الخلفية والبث حي | نفسه |
| INC-02 | مُصلح: `publicStatus` يعيد `stage` (waiting/preparing/ready/done/cancelled) مع بقاء `state` للتوافق؛ صفحة الزبون 4 خطوات مع نص وصوت خاص لـ«جاهز» | نفسه |
| CODE-03 | مُصلح: كل `fetch('/api…')` تمر عبر `API_BASE` (Landing, DashLayout, DashOrders, AdminPanel, DashLogin, stores/auth)؛ اختبار يمنع عودتها | نفسه |
| BUG-02 (موبايل) | مُصلح: `ForceChangePasswordScreen` (لا رجوع، تغيير أو خروج) بعد الدخول، وعند استعادة جلسة التاجر المحفوظة، وجلسة الأدمن؛ `ZQrApiClient.fetchMustChangePassword` و`changePassword` | نفسه (فحص مصدر — Flutter غير متاح في بيئة التدقيق) |

النتيجة: `npm test` 253/253، `npm run build` + `check:bundle` PASS (158.3 KB من 200 KB).

## حالة التنفيذ — بقايا الدفعات 2/3 + الدفعتان 4 و5 (فرع `arena/d0a41fbb-z-qr-code`)

| ID | الحالة | الاختبار |
|---|---|---|
| (متابعة) تيليجرام | `unchanged` غير المُتحقق منه (تعذر `getWebhookInfo`) يُعاد فحصه بعد دقيقة لا 10 | `tests/telegram-webhook.test.mjs` |
| (متابعة) CI iOS | مهلة ملف 30 دقيقة (`@Timeout`) تغطي `pod install` + بناء Xcode، وكاش CocoaPods | CI |
| FUNC-12 | مُصلح بالكامل: حد أصناف الخطة المجانية داخل معاملة بوثيقة قفل لكل محل (`item_limit_locks/<shopId>`) عند الإنشاء وعند إظهار صنف مخفي؛ الصنف المخفي لا يستهلك من الحد | `tests/batch-leftovers.test.mjs` (يفشل بدون الإصلاح) |
| MISS-01 (بقايا) | الطلب الملغى: لا يظهر نشطًا في المطبخ (ويب + موبايل)، تسمية «ملغى» في لوحة الأدمن (كان `stage` = undefined فيتعطل العرض)، وشريحة «ملغاة» في التحليلات | نفسه |
| FUNC-06 (بقايا) | رفض طلب التسجيل ذري: لا يكتب فوق طلب قيد الاعتماد | نفسه (يفشل بدون الإصلاح) |
| FUNC-11 | كان مكتملًا: `removeStaff` يحذف المستخدم والاشتراكات والجلسات | — |
| PERF-02 + ARCH-04 | مُصلح: نظرة الأدمن العامة وطلبات الاشتراك تعدّ بـ `count()` بدل تحميل الوثائق؛ تحليلات المحل مخزنة بمفتاح مؤشر تغيّر الطلبات (تتحدث فور أي تغيير)، وتحليلات المنصة 5 دقائق | نفسه |
| PERF-09 + ARCH-12 | كان مُصلحًا سابقًا: إثباتات الدفع في Storage خاص (`savePrivateProof`) والوثيقة تحفظ المسار فقط | — |
| INC-05 | مُصلح جزئيًا: `GET /api/cron/retention` + Vercel Cron يومي 02:30 UTC يحذف رموز MFA وجلسات الولاء وروابط تيليجرام المنتهية، وجلسات اللوحة الميتة، وسجل التدقيق بعد 365 يومًا (`AUDIT_RETENTION_DAYS`) وإشعارات المنصة بعد 90 (`PLATFORM_NOTIFICATION_RETENTION_DAYS`). **مغلق (503) حتى يُضبط `CRON_SECRET` في Vercel** | نفسه |
| PROP-11 | مُصلح: وصف وOG وTwitter افتراضية في `client/index.html` داخل كتلة `<!--seo-->` | `tests/seo.test.mjs` |
| PROP-12 | مُصلح: `robots.txt` و`sitemap.xml` ديناميكيان (المحلات النشطة فقط) | نفسه |
| PROP-13 + ARCH-08 | مُصلح: رأس خاص بالمحل (عنوان، وصف، صورة، canonical) يُحقن من الخادم في `index.html`؛ على Vercel تُوجَّه **الزواحف فقط** (شرط user-agent) فالزبائن يبقون على الملف الثابت بلا تكلفة؛ صفحات الترابيزة `noindex, follow` | نفسه |
| PROP-14 | مُصلح: JSON-LD من نوع `Restaurant` مع `Menu/MenuSection/MenuItem/Offer` (مُهرّب ضد `</script>`) | نفسه |
| PROP-15 | مُصلح جزئيًا: `lang/dir` من لغة المنيو في HTML الخادم (الواجهة كانت تضبطه عميليًا). **hreflang لم يُضف**: لا توجد روابط منفصلة لكل لغة يُشار إليها | نفسه |
| ARCH-08 (ترويسات) | `X-Robots-Tag: noindex, nofollow` لـ `/dash*` و`/admin*` في `vercel.json` | نفسه |
| DEAD-01/02/05/06/07/08/10 | حُذفت: `validateForOrder`، `applyRedeem`، `authUserFor`، `client_token: null` في قراءة الشات (العميل يتعامل مع غيابه)، `PRICE_FIELDS` والقراءة الزائدة في `/domain`، واجهة SMS الخاملة بالكامل (`createSms`/`sendSms`/`smsEnabled`)، والفرع الثلاثي في `normalizeStaffRole` | `npm test` |
| DEAD-03 | مُبقى عمدًا: `totp.generate` يستخدمه الاختبار `d5` | — |
| DEAD-09 | كان محذوفًا سابقًا (لا `verify` لحفظ الجسم الخام) | — |
| JUNK-03 | حُذف `client/public/manus-routes.json` | `tests/seo.test.mjs` |
| JUNK-05 / JUNK-08 / JUNK-10 | كانت منفذة: `.superpowers` و`video-planning` في `.gitignore`، و`google-auth-library` مُعلن في `server/package.json`، والإصدارات بـ `^` (الرقم الرئيسي مثبت) | — |

**لم يُنفذ بعد:** ARCH-05 (خدمة بث لحظي خارجية)، سياسات TTL في Firestore (تغيير إعدادات في حساب Google Cloud؛ مهمة retention اليومية تغطي التنظيف حاليًا)، hreflang (لا توجد نسخ لغة بعناوين مستقلة بعد)، تشغيل Sentry فعليًا (الكود جاهز، ينقصه SENTRY_DSN من حسابك)، نقل `video/` و`skills/` لمستودع منفصل (قرار تنظيمي؛ مستبعدان من النشر الآن).

## حالة التنفيذ — "نفذ كل ده" (فرع `arena/d0a41fbb-z-qr-code`)

| المعرّف | ما تم | الدليل |
|---|---|---|
| DEAD-04 / INC-01 | استعادة كلمة المرور **بتيليجرام أو Google Authenticator فقط** (المستخدم يختار وقت الاستعادة، بلا بريد). كود 6 أرقام عبر البوت (صلاحية 10 دقائق، استخدام واحد، فاصل 60 ثانية) أو كود GA (أكواد الاسترداد مرفوضة هنا، منع إعادة الاستخدام). 5 محاولات خاطئة تقفل الاستعادة 15 دقيقة؛ رد موحد `RECOVERY_FAILED` لا يكشف وجود الحساب؛ عند النجاح: إبطال كل الجلسات + `token_version`++ + إشعار تيليجرام + سجل تدقيق. ربط تيليجرام من الإعدادات (المالك) أو "حسابي" (الطاقم) ولوحة المنصة. شاشة استعادة في تطبيق الموبايل | `server/services/passwordRecovery.js`، `server/routes/auth.js`، `client/src/components/RecoveryTelegramCard.tsx`، `client/src/pages/dash/DashLogin.tsx`، `mobile/lib/features/merchant/password_recovery_screen.dart`؛ `tests/password-recovery.test.mjs`، `mobile/test/password_recovery_test.dart` |
| MISS-07 / ARCH-14 | `x-request-id` لكل طلب (في الترويسة ورد الـ 500)، سجل JSON منظم للأعطال بلا query أو جسم، وإرسال اختياري لـ Sentry عند ضبط `SENTRY_DSN` (بلا اعتمادية جديدة) | `server/lib/monitor.js`، `server/app.js`؛ `tests/monitor.test.mjs` |
| JUNK-02 / PERF-11 | الفيديو 720p مع faststart: 29.5MB إلى 12.6MB (أصغر بـ 57%)، مقارنة لقطة: النص مقروء بنفس الوضوح | `client/public/media/z-qr-film.mp4` |
| JUNK-07 | الشعار غير المستخدم 2048px/993KB إلى 512px/56KB + نسخة WebP 12KB | `client/public/branding/` |
| JUNK-01 / JUNK-04 | `.vercelignore` يستبعد `mobile/ video/ video-planning/ skills/ audit/ docs/ tests/` من رفع النشر | `.vercelignore`؛ اختبار في `tests/seo.test.mjs` |
| INC-05 | `CRON_SECRET` مضبوط على Vercel (production، نوع sensitive، القيمة غير محفوظة في أي ملف) فتعمل مهمة retention اليومية بعد النشر | Vercel env `blNmSUjaKHjKchej` |

التحقق: `npm test` 282/282، `tsc` نظيف، `npm run build` ناجح، `check:bundle` PASS.

النتيجة: `npm test` 273/273، `tsc` نظيف، `npm run build` + `check:bundle` PASS (158.3 KB من 200 KB).
