# تدقيق مستودع Z-QR-Code كما هو

- **الالتزام المدقَّق:** `be3fd1e` على `main` (17 ديسمبر 2026)
- **الغرض:** أساس للخطة في `docs/IMPLEMENTATION_PLAN.md`، وللإجابة على القسم 3 من المواصفة العربية التي طلبها صاحب المشروع.
- **القاعدة:** هذا تقرير عن الشيفرة الفعلية. كل بند مقترن بمساره، وكل ادعاء عن «مكتمل» له دليل تشغيل أو اختبار. لم يُعدَّل أي ملف خارج `docs/`.

## 1. نطاق التدقيق وطريقته

ما شُغّل فعليًا على هذا الالتزام:

| الأمر | النتيجة |
|---|---|
| `npm ci` | نجح، بلا أخطاء |
| `npm test` | **470 اختبارًا، 470 ناجحًا، 0 فاشل** (85 ثانية، Node 22.24) |
| `npm run build` | نجح (`tsc --noEmit` + Vite + حقن SEO) |
| `npm run check:bundle` | PASS، **158.6 KB gzip** للإقلاع من سقف 200 KB |
| `npm audit --audit-level=high` | 0 ثغرات |

ما **لم** يُشغّل، وما يترتب على ذلك:

- **لا اتصال بـFirestore حقيقي ولا بمحاكي القواعد.** كل ما يلي عن قواعد الأمان مستنتج من نص `firestore.rules` و`storage.rules` ومن مسار الوصول الفعلي في الشيفرة، لا من محاكي. الفارق مهم: القواعد ليست مُختبرة آليًا بأي شكل.
- **لا بناء APK ولا تثبيت على جهاز.** أرقام `mobile-expo` مأخوذة من تشغيلها الموثق في `mobile-expo/docs/PARITY.md` ومن قراءة الشيفرة.
- **لا E2E في متصفح.** فحص الواجهات من الشيفرة لا من pixels.

الطريقة: قراءة كاملة لطبقة الإقلاع (`server/app.js`, `api/index.js`, `server/index.js`)، الراوترات الستة، محوّلي القاعدة، `lib/session.js`، `lib/auth.js`، `lib/ratelimit.js`، `lib/notifier.js`، ثم استخراج آلي لكل تسجيل مسار مع الصلاحية المفروضة داخل معالجه، وربط كل مسار بملفات الاختبار التي تستدعي مساره حرفيًا. جدول القسم 4 ناتج هذا الاستخراج.

## 2. خريطة المجلدات والأحجام

945 ملفًا متتبعًا. الحجوم بعدد الأسطر:

| المسار | الملفات | الأسطر | الدور |
|---|---|---|---|
| `server/` | 92 | 16,153 | Express API: 6 راوترات، 40 خدمة، 40 وحدة `lib`، محوّلا قاعدة |
| `client/src/` | 90 | 25,246 | React 18 + Vite: صفحة هبوط، منيو الزبون، لوحة 15 صفحة، KDS، شاشة عرض، لوحة المنصة |
| `mobile-expo/src/` | 63 | 13,238 | **التطبيق الحي**: Expo SDK 58 / RN 0.88، نسختان (subscriber + superadmin) |
| `mobile/` | 25 | 10,009 | تطبيق Flutter القديم، **ميت** (انظر القسم 12) |
| `tests/` | 97 | 12,488 | `node:test`، محوّل ذاكرة، بلا اعتماديات اختبار خارجية |
| `scripts/` | 3 | 245 | حقن SEO، حارس حجم الحزمة، بصمة أمنية |
| `skills/` | 249 | — | 3.0 MB من حزم مهارات وكلاء منسوخة داخل المستودع |
| `docs/` + ملفات `.md` الجذر | — | — | 217 ملف Markdown |

نقطة معمارية واحدة تحكم كل ما بعدها: **كل وصول للبيانات يمر بالخادم عبر Firebase Admin SDK**. المتصفح لا يقرأ Firestore إلا لمستندات `signals` (رقم نسخة عشوائي فقط، بلا بيانات). هذا يعني أن قواعد Firestore **ليست** حد الأمان الفعلي، بل الخادم هو الحد. أي ثغرة في طبقة الخدمات تصبح قراءة عبر المستأجرين مباشرة، بلا طبقة ثانية تمنعها.

## 3. مسارات الويب

`client/src/App.tsx` كل الصفحات `lazy`، وهذا يحمي حجم الإقلاع (158.6 KB).

| المسار | الصفحة | الحماية في الواجهة |
|---|---|---|
| `/` | `Landing` | عام |
| `/:slug` و`/:slug/t/:table` | `CustomerMenu` | عام |
| `/:slug/cart` | `CartPage` | عام |
| `/:slug/o/:orderId` | `OrderStatus` | عام (المعرّف UUID غير قابل للتخمين) |
| `/dash/login` | `DashLogin` | عام |
| `/dash` | `DashHome` | جلسة |
| `/dash/orders` `/sessions` `/finance` `/pos` `/reservations` `/ratings` `/inventory` `/menu` `/tables` `/settings` `/staff` `/analytics` `/discounts` | 13 صفحة | جلسة + دور |
| `/dash/kds` | `KitchenDisplay` | جلسة + دور (خارج `DashLayout`) |
| `/dash/display` | `CustomerDisplay` | جلسة |
| `/admin` | `AdminPanel` | `platform_admin` |
| `/privacy` `/terms` | `LegalPage` | عام |

ملاحظات على هذه الطبقة:

- حماية المسارات في الواجهة **تجميلية**: الفرز الحقيقي في الخادم. صفحة تُفتح بلا صلاحية تُرجع 403 من كل نداء، لا بيانات.
- لا صفحة للنسخ الاحتياطي ولا لسجل التدقيق ولا لاستهلاك الخطة ولا للموردين، مع أن مساراتها موجودة في الخادم (`/api/shop/export`, `/audit`, `/usage`, `/backup/*`). هذه فجوة واجهة لا فجوة خادم.

## 4. مسارات API: كل مسار مع مصادقته وصلاحيته

**195 نقطة نهاية.** العمود الأخير يعني: هل يوجد اختبار يستدعي هذا المسار حرفيًا؟ علامة «لا» تعني «لا اختبار يلمس هذا المسار»، لا «معطّل».

### `server/routes/auth.js`

بلا جلسة إلا ما ذُكر داخل المعالج

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 1 | POST | `/login` | حد معدل | نعم |
| 2 | GET | `/admin-exists` | — | نعم |
| 3 | POST | `/bootstrap-admin` | حد معدل | نعم |
| 4 | PUT | `/password` | جلسة، حد معدل | نعم |
| 5 | POST | `/request-reset` | — (503 دائمًا) | لا |
| 6 | POST | `/reset-password` | — (503 دائمًا) | لا |
| 7 | POST | `/recovery/telegram/send` | حد معدل | نعم |
| 8 | POST | `/recovery/reset` | حد معدل | نعم |
| 9 | POST | `/recovery/telegram/link` | جلسة، حد معدل | نعم |
| 10 | DELETE | `/recovery/telegram` | جلسة | نعم |
| 11 | POST | `/logout` | — | نعم |
| 12 | POST | `/logout-all` | جلسة | نعم |
| 13 | GET | `/sessions` | جلسة | نعم |
| 14 | DELETE | `/sessions/:id` | جلسة | نعم |
| 15 | POST | `/2fa/setup` | جلسة، حد معدل | نعم |
| 16 | POST | `/2fa/verify` | جلسة، حد معدل | نعم |
| 17 | POST | `/2fa/challenge` | حد معدل | نعم |
| 18 | POST | `/2fa/disable` | جلسة، حد معدل | لا |
| 19 | POST | `/2fa/recovery-codes` | جلسة، حد معدل | لا |
| 20 | GET | `/me` | جلسة | نعم |

### `server/routes/public.js`

بلا جلسة (زبون) — الحماية داخل كل معالج

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 21 | GET | `/resolve` | حد معدل | نعم |
| 22 | GET | `/shops/:slug/menu` | حد معدل | نعم |
| 23 | POST | `/shops/:slug/orders` | حد معدل | نعم |
| 24 | POST | `/shops/:slug/orders/quote` | حد معدل | نعم |
| 25 | GET | `/realtime-config` | — | نعم |
| 26 | GET | `/images/:key` | حد معدل | نعم |
| 27 | GET | `/orders/:id` | حد معدل | نعم |
| 28 | PUT | `/orders/:id/phone` | حد معدل | نعم |
| 29 | POST | `/orders/:id/rating` | حد معدل | نعم |
| 30 | POST | `/shops/:slug/sessions` | حد معدل | نعم |
| 31 | POST | `/shops/:slug/sessions/open` | حد معدل | لا |
| 32 | GET | `/sessions/:id` | حد معدل | لا |
| 33 | POST | `/sessions/:id/orders` | حد معدل | لا |
| 34 | POST | `/sessions/:id/close` | حد معدل | لا |
| 35 | GET | `/shops/:slug/chat` | حد معدل | نعم |
| 36 | POST | `/shops/:slug/chat/messages` | حد معدل | نعم |
| 37 | POST | `/shops/:slug/waiter-call` | حد معدل | نعم |
| 38 | GET | `/shops/:slug/waiter-call` | حد معدل | نعم |
| 39 | POST | `/shops/:slug/waiter-call/:id/cancel` | حد معدل | نعم |
| 40 | POST | `/shops/:slug/ask` | حد معدل | نعم |
| 41 | GET | `/platform` | — | نعم |
| 42 | POST | `/signup-requests` | حد معدل | نعم |
| 43 | GET | `/shops/:slug/loyalty` | حد معدل | نعم |
| 44 | POST | `/shops/:slug/loyalty/register` | حد معدل | نعم |
| 45 | POST | `/shops/:slug/loyalty/totp/setup` | حد معدل | نعم |
| 46 | POST | `/shops/:slug/loyalty/telegram/start-link` | حد معدل | نعم |
| 47 | POST | `/shops/:slug/loyalty/telegram/send-code` | حد معدل | لا |
| 48 | POST | `/shops/:slug/loyalty/verify` | حد معدل | نعم |
| 49 | POST | `/notify/telegram` | — | نعم |

### `server/routes/shop.js`

`r.use`: توثيق + عضوية نشطة + `x-shop-id` مُتحقَّق منه قبل أي معالج

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 50 | GET | `/payment-requests` | مالك فقط | نعم |
| 51 | POST | `/payment-requests` | مالك فقط | نعم |
| 52 | GET | `/finance/shift` | perm:orders | نعم |
| 53 | POST | `/finance/shift/open` | perm:orders | نعم |
| 54 | POST | `/finance/shift/close` | perm:orders | نعم |
| 55 | POST | `/finance/petty-expenses` | perm:orders | نعم |
| 56 | POST | `/finance/expenses` | perm:finance_manage | نعم |
| 57 | GET | `/finance/report` | perm:finance_read أو finance_manage | نعم |
| 58 | POST | `/finance/orders/:id/pay` | perm:orders | نعم |
| 59 | POST | `/finance/orders/:id/refund` | perm:finance_manage | نعم |
| 60 | GET | `/summary` | — | نعم |
| 61 | GET | `/realtime` | — | نعم |
| 62 | GET | `/orders` | perm:orders | نعم |
| 63 | GET | `/sessions` | perm:orders | لا |
| 64 | POST | `/sessions/:id/close` | perm:orders | لا |
| 65 | GET | `/ratings` | perm:orders | نعم |
| 66 | GET | `/reservations` | perm:orders | نعم |
| 67 | POST | `/reservations` | perm:orders | نعم |
| 68 | PUT | `/reservations/:id` | perm:orders | نعم |
| 69 | PATCH | `/reservations/:id` | perm:orders | نعم |
| 70 | GET | `/inventory` | perm:orders | نعم |
| 71 | GET | `/inventory/moves` | perm:orders | نعم |
| 72 | POST | `/inventory` | perm:menu | نعم |
| 73 | PUT | `/inventory/:id` | perm:menu | نعم |
| 74 | POST | `/inventory/:id/stock` | perm:menu | نعم |
| 75 | DELETE | `/inventory/:id` | perm:menu | نعم |
| 76 | GET | `/recipes` | perm:orders | نعم |
| 77 | PUT | `/recipes/:itemId` | perm:menu | نعم |
| 78 | DELETE | `/recipes/:itemId` | perm:menu | نعم |
| 79 | GET | `/pos/menu` | perm:orders | نعم |
| 80 | POST | `/orders/pos` | perm:orders | نعم |
| 81 | GET | `/push/key` | — | نعم |
| 82 | POST | `/push/subscribe` | حد معدل | نعم |
| 83 | POST | `/push/unsubscribe` | — | نعم |
| 84 | POST | `/orders/:id/accept` | perm:orders | نعم |
| 85 | POST | `/orders/:id/call-pickup` | perm:orders | نعم |
| 86 | POST | `/orders/:id/stage` | perm:orders | نعم |
| 87 | POST | `/orders/:id/cancel` | perm:orders | نعم |
| 88 | GET | `/staff-alerts` | perm:orders | نعم |
| 89 | POST | `/staff-alerts` | perm:orders، حد معدل | نعم |
| 90 | POST | `/staff-alerts/:id/resolve` | perm:orders | نعم |
| 91 | GET | `/chats` | perm:orders | نعم |
| 92 | GET | `/chats/:id/messages` | perm:orders | لا |
| 93 | POST | `/chats/:id/reply` | perm:orders | نعم |
| 94 | POST | `/chats/:id/seen` | perm:orders | نعم |
| 95 | POST | `/chats/:id/close` | perm:orders | نعم |
| 96 | GET | `/waiter-calls` | perm:orders | نعم |
| 97 | POST | `/waiter-calls/:id/acknowledge` | perm:orders | نعم |
| 98 | POST | `/waiter-calls/:id/complete` | perm:orders | نعم |
| 99 | GET | `/menu` | perm:menu | نعم |
| 100 | POST | `/categories` | perm:menu | نعم |
| 101 | PUT | `/categories/:id` | perm:menu | نعم |
| 102 | DELETE | `/categories/:id` | perm:menu | نعم |
| 103 | POST | `/items` | perm:prices | نعم |
| 104 | PUT | `/items/:id` | perm:menu | نعم |
| 105 | DELETE | `/items/:id` | perm:menu | نعم |
| 106 | POST | `/items/:id/groups` | perm:prices، perm:menu | نعم |
| 107 | PUT | `/groups/:id` | perm:prices، perm:menu | نعم |
| 108 | DELETE | `/groups/:id` | perm:menu | نعم |
| 109 | POST | `/telegram/link-code` | مالك فقط، حد معدل | نعم |
| 110 | POST | `/telegram/staff-link-code` | حد معدل | نعم |
| 111 | GET | `/telegram/staff-status` | — | نعم |
| 112 | GET | `/settings` | perm:settings | نعم |
| 113 | GET | `/domain` | perm:settings | نعم |
| 114 | PUT | `/domain` | perm:settings | نعم |
| 115 | POST | `/domain/verify` | perm:settings، حد معدل | نعم |
| 116 | PUT | `/settings` | perm:settings | نعم |
| 117 | GET | `/payment-methods` | perm:orders | نعم |
| 118 | PUT | `/payment-methods` | perm:payments | نعم |
| 119 | POST | `/uploads` | perm:menu، حد معدل | نعم |
| 120 | POST | `/items/:id/generate-image` | perm:menu، حد معدل | نعم |
| 121 | POST | `/menu/translate` | perm:menu، حد معدل | نعم |
| 122 | GET | `/analytics` | perm:finance_read أو finance_manage | نعم |
| 123 | GET | `/audit` | مالك فقط | نعم |
| 124 | GET | `/export` | مالك فقط | نعم |
| 125 | GET | `/discounts` | perm:finance_manage + مالك (وليس موظف فرع) | نعم |
| 126 | POST | `/discounts` | perm:finance_manage + مالك (وليس موظف فرع) | نعم |
| 127 | DELETE | `/discounts/:id` | perm:finance_manage + مالك (وليس موظف فرع) | نعم |
| 128 | GET | `/usage` | مالك فقط | نعم |
| 129 | GET | `/orders/export` | perm:finance_read أو finance_manage | نعم |
| 130 | GET | `/staff` | مالك فقط | نعم |
| 131 | POST | `/staff` | مالك فقط | نعم |
| 132 | PUT | `/staff/:userId` | مالك فقط | نعم |
| 133 | POST | `/staff/:userId/reset-password` | مالك فقط | نعم |
| 134 | DELETE | `/staff/:userId` | مالك فقط | نعم |
| 135 | PUT | `/staff/:userId/perms` | مالك فقط | نعم |
| 136 | GET | `/branch-plan` | perm:settings | نعم |
| 137 | GET | `/branches` | perm:settings | نعم |
| 138 | POST | `/branches` | perm:settings | نعم |
| 139 | PUT | `/branches/:id` | perm:settings | نعم |
| 140 | DELETE | `/branches/:id` | perm:settings | نعم |
| 141 | GET | `/menu/import-template` | perm:menu | نعم |
| 142 | POST | `/menu/import` | perm:prices | نعم |
| 143 | GET | `/loyalty/reward-alerts` | perm:settings | لا |
| 144 | GET | `/loyalty/accounts` | perm:settings | نعم |
| 145 | POST | `/ai/extract-menu` | مالك فقط، حد معدل | نعم |
| 146 | GET | `/ai/quota` | — | نعم |

### `server/routes/admin.js`

`r.use`: `platform_admin` فقط + MFA إلزامي

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 147 | GET | `/read-stats` | — | نعم |
| 148 | GET | `/overview` | — | نعم |
| 149 | GET | `/shops` | — | نعم |
| 150 | GET | `/shops/:id` | — | نعم |
| 151 | PATCH | `/shops/:id` | — | نعم |
| 152 | GET | `/shops/:id/staff` | — | نعم |
| 153 | POST | `/shops/:id/staff` | — | نعم |
| 154 | PATCH | `/shops/:id/staff/:userId/perms` | — | نعم |
| 155 | DELETE | `/shops/:id/staff/:userId` | — | نعم |
| 156 | GET | `/shops/:id/finance/report` | — | نعم |
| 157 | GET | `/shops/:id/orders` | — | نعم |
| 158 | GET | `/shops/:id/orders/export` | — | نعم |
| 159 | GET | `/shops/:id/orders/:orderId` | — | نعم |
| 160 | POST | `/shops/:id/orders/:orderId/accept` | — | نعم |
| 161 | POST | `/shops/:id/orders/:orderId/stage` | — | نعم |
| 162 | POST | `/shops` | — | نعم |
| 163 | POST | `/shops/:id/mark-paid` | — | نعم |
| 164 | POST | `/shops/:id/branch-plan` | — | نعم |
| 165 | POST | `/shops/:id/plan` | — | نعم |
| 166 | POST | `/shops/:id/lock` | — | نعم |
| 167 | POST | `/shops/:id/archive` | — | نعم |
| 168 | POST | `/shops/:id/reset-owner-password` | — | نعم |
| 169 | GET | `/settings` | — | نعم |
| 170 | PUT | `/settings` | — | نعم |
| 171 | GET | `/payment-requests` | — | نعم |
| 172 | GET | `/payment-requests/stale` | — | نعم |
| 173 | GET | `/analytics/summary` | — | نعم |
| 174 | POST | `/notifications/fcm-token` | — | نعم |
| 175 | GET | `/notifications` | — | نعم |
| 176 | POST | `/notifications/read-all` | — | نعم |
| 177 | POST | `/notifications/:id/read` | — | لا |
| 178 | GET | `/signup-requests` | — | لا |
| 179 | POST | `/signup-requests/:id/review` | — | نعم |
| 180 | POST | `/telegram/link` | — | لا |
| 181 | GET | `/push/vapid-key` | — | لا |
| 182 | POST | `/push/subscribe` | — | لا |
| 183 | GET | `/payment-requests/:id/escalation-whatsapp` | — | نعم |
| 184 | POST | `/payment-requests/:id/review` | — | نعم |
| 185 | GET | `/payment-requests/:id/proof` | — | نعم |

### `server/routes/backup.js`

`/drive/callback` و`/cron/run` عامّان؛ الباقي جلسة + عضوية، **بلا فحص دور على مستوى الراوتر**

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 186 | GET | `/drive/callback` | — | نعم |
| 187 | GET | `/cron/run` | جلسة، CRON_SECRET | نعم |
| 188 | GET | `/status` | — | نعم |
| 189 | POST | `/drive/connect` | مالك فقط، حد معدل | نعم |
| 190 | POST | `/drive/disconnect` | مالك فقط | لا |
| 191 | POST | `/drive/run` | مالك فقط، حد معدل | نعم |
| 192 | GET | `/drive/files` | مالك فقط | لا |
| 193 | POST | `/restore/preview` | مالك فقط | لا |
| 194 | POST | `/restore` | مالك فقط، حد معدل | لا |

### `server/routes/telemetry.js`

عام بحد معدل (30/دقيقة لكل IP)

| # | METHOD | المسار | حماية/صلاحية | اختبار |
|---|---|---|---|---|
| 195 | POST | `/client-error` | حد معدل | نعم |

ملاحظة على عمود الاختبار: المطابقة آلية على شكل المسار بين نمط كل نقطة نهاية وحرفيات `/api/...` في ملفات `tests/`، حيث يُعامل `${...}` في قوالب النصوص كمعرّف. المطابقة لا تميّز الطريقة (GET مقابل POST على نفس المسار)، فـ«نعم» تعني «هذا المسار مُستدعى في اختبار»، لا «كل طريقة عليه مغطاة».

## 5. نموذج البيانات كما هو مخزَّن فعلًا

لا يوجد مخطط رسمي. الحقول مستخرجة من مواضع الكتابة في الخدمات. **48 مجموعة** مستخدمة فعليًا، منها 42 عبر `db.*` مباشرة، و6 بأسماء ثابتة في وحدات أخرى (`payment_proofs`, `public_images`, `signals`, `backup_connections`, `item_limit_locks`, `waiter_table_active`).

**التسلسل الهرمي:** `users` عالمي، و`memberships` تربط مستخدمًا بمحل مع `role` و`perms` و`branch_id`. لا يوجد كيان `tenant` منفصل، المحل (`shops`) هو المستأجر.

| المجموعة | المفتاح | حقول جوهرية | `shop_id` | `branch_id` |
|---|---|---|---|---|
| `shops` | معرّف عشوائي | `slug` (فريد منطقيًا)، `name`، `phone`، `currency`، `menu_language`، `table_count`، `hours`، `archived`، `locked`، `trial_ends_at`، `paid_until`، `plan`، `notify_telegram_chat_id`، `telegram_link_hash` | هو | — |
| `users` | معرّف | `email`، `phone`، `password_hash` (scrypt)، `role` (`owner`\|`staff`\|`platform_admin`)، `active`، `token_version`، `mfa_enabled`، `mfa_secret` | لا | لا |
| `memberships` | معرّف | `user_id`، `shop_id`، `role`، `perms` `{orders,menu,settings,prices,payments,finance_read,finance_manage}`، `active`، `branch_id`، `display_name` | نعم | نعم (اختياري) |
| `branches` | معرّف | `name`، `address`، `phone`، `active` | نعم | هو |
| `categories` | معرّف | `name`، `name_en`، `sort_order` | نعم | لا |
| `items` | معرّف | `name`، `name_en`، `price`، `available`، `sold_out`، `hidden`، `image_url`، `category_id`، `allergens[]`، `sort_order` | نعم | لا |
| `option_groups` / `options` | معرّف | `item_id`، `required`، `max_select` / `group_id`، `price_delta` | نعم | لا |
| `orders` | **UUID** | `status`، `payment_status`، `payment_method`، `payment_kind`، `payment_snapshot`، `payment_shift_id`، `items[]` (لقطة مدمجة)، `total`، `tax_percent`، `tax_total`، `tip`، `delivery_fee`، `discount_amount`، `loyalty_*`، `table_number`، `service`، `branch_id`، `eta_minutes`، `accepted_at`، `ready_at`، `delivered_at`، `cancel_reason`، `rating{stars,comment}`، `client_session_hash` | نعم | نعم |
| `customer_sessions` | `cs_<uuid>` | `code` (6 أرقام)، `table`، `status`، `order_ids[]`، `total` | نعم | لا |
| `reservations` | معرّف | `customer_name`، `phone`، `party_size`، `date`، `time`، `table_number`، `status` (`booked`\|`arrived`\|`no_show`\|`cancelled`) | نعم | نعم |
| `waiter_calls` / `waiter_table_active` | `WC-<hex>` / مؤشر لكل ترابيزة | `table_number`، `status`، `acknowledged_at`، `staff_user_id`، `client_session_hash` | نعم | لا |
| `chat_sessions` / `chat_messages` | معرّف | `status`، `last_message_at` / `session_id`، `from`، `body`، `seen_at` | نعم | لا |
| `staff_alerts` | معرّف | `target` (`owner`\|role)، `message`، `order_id`، `resolved_at` | نعم | نعم |
| `inventory_items` | معرّف | `name`، `unit`، `stock`، `par_level`، `unit_cost`، `supplier` (نص حر)، `active` | نعم | لا |
| `recipes` | معرّف | `item_id`، `lines[{ingredient_id, qty}]` | نعم | لا |
| `stock_moves` | `mov_<uuid>` | `ingredient_id`، `delta`، `stock_after`، `reason` (`restock`\|`waste`\|`count`\|`manual`\|`order`\|`cancel`) | نعم | لا |
| `finance_shifts` | `uuid` | `status`، `opening_cash`، `counted_cash`، `difference`، `totals{cash,card,instapay,wallet,other}`، `cash_expenses` | نعم | نعم |
| `finance_events` | `uuid` | `type` (`payment`\|`refund`\|`expense`)، `amount`، `method_kind`، `method_snapshot` | نعم | نعم |
| `finance_active_shifts` | sha256(shop:user) | `shift_id` (مؤشر تفرد لكل موظف) | ضمنيًا | — |
| `discounts` | معرّف | `code`، `kind`، `value`، `max_uses`، `used_count`، `expires_at`، `min_total` | نعم | لا |
| `loyalty_accounts` / `loyalty_identities` | معرّف | `phone`، `points`، `totp_secret` / روابط تيليجرام | نعم | لا |
| `payment_requests` | معرّف | `amount`، `status`، `method_id`، `proof_key`، `reviewed_by` | نعم | — |
| `payment_proofs` | مفتاح | `data` (base64)، `mime`، `size` (سقف 700 KB) | نعم | — |
| `public_images` + `chunks/` | مفتاح | صورة مقسّمة إلى base64 (سقف 8 MB) | نعم | — |
| `signals` | HMAC | `v`، `at` (رقم نسخة فقط) | — | — |
| `push_subscriptions` | sha256(endpoint) | `endpoint`، `keys`، `role`، `user_id` | نعم | نعم |
| `user_sessions` | `jti` | `revoked_at`، `last_seen`، `user_id` | لا | لا |
| `audit_log` | معرّف | `shop_id`، `user_id`، `action`، `detail` | نعم | — |
| `signup_requests` / `platform_notifications` / `platform_fcm_tokens` / `platform_settings` | معرّف | طلبات تسجيل، إشعارات المنصة، رموز FCM، إعدادات عامة | — | — |
| `backup_connections` | `shop_id` | `refresh_token` مشفّر، `folder_id`، `last_status` | هو | — |
| `ai_usage` | معرّف | عدّاد يومي لكل محل/ميزة | نعم | — |

ثلاث نقاط جوهرية في هذا النموذج:

1. **`order_items` و`kitchen_tickets` غير موجودين.** أصناف الطلب مصفوفة مدمجة داخل وثيقة الطلب، وهذا يقيّد الطلب بوثيقة واحدة. حالة الصنف الواحد (المطلوبة في المرحلة الأولى) لا مكان لها في النموذج الحالي إلا بإضافة `items[].status` داخل المصفوفة، وهو ما يجعل تحديث صنف واحد يعيد كتابة الوثيقة كلها ويكسر أي قارئ متزامن.
2. **المال أرقام عشرية (`float`).** `roundMoney` في `server/lib/validate.js:81` هو `Math.round(n*100)/100`، ولا توجد وحدة صغرى صحيحة ولا حقل عملة على الطلب (`currency` على المحل فقط). المواصفة تمنع هذا صراحة (القسم 6).
3. **9 فهارس مركبة فقط** في `firestore.indexes.json` لـ48 مجموعة (orders ×3، payment_requests ×3، chat_messages، finance_events، platform_notifications). أي استعلام مركّب آخر يسقط إلى القراءة الكاملة داخل الذاكرة، وهذا موضوع القسم 13.

## 6. فروق محوّل الذاكرة عن Firestore

المحوّلان يطابقان نفس الواجهة، فكل الخدمات مكتوبة مرة واحدة. لكن الفروق التالية تعني أن **الاختبارات تنجح على سلوك لا يشبه الإنتاج**:

| الجانب | `server/db/firestore.js` | `server/db/memory.js` | الأثر |
|---|---|---|---|
| ترتيب `queryOrdered` | ترتيب Firestore الأصلي (نصوص، طوابع زمنية) | `:70` يقارن عدديًا `(b[orderBy]\|\|0)-(a[orderBy]\|\|0)` | ترتيب الحقول النصية/التاريخية مختلف تمامًا. اختبار يعتمد على ترتيب نصي يمر في الذاكرة ويفشل في الإنتاج |
| الفهرس الناقص | `:114` و`:129` يسقطان إلى `this.query(c, eq)` أي **قراءة المجموعة كاملة** ثم تصفية في الذاكرة | لا مفهوم للفهرس | استعلام واحد بلا فهرس يستهلك آلاف القراءات في الإنتاج ويظهر سريعًا في الاختبار |
| `queryPaged` | `:95` يستخدم `offset()` + `count()` في كل صفحة | شريحة في الذاكرة | `offset` يُحتسب قراءات في Firestore ويكبر خطيًا. صفحة 2 من 500 طلب تكلّف 100 قراءة لا 50 |
| `update` | `:176` يقرأ الوثيقة بعد الكتابة لإرجاعها | يرجع الكائن من الذاكرة | كل تحديث = قراءة إضافية في الإنتاج، صفر في الاختبار |
| الصور العامة | Storage ثم `public_images` مقسّمة، سقف 8 MB، `getPublicImage` | `:214` يحفظ في `Map` ويرجع `/api/files/<id>`، بلا سقف ولا تقسيم، **ويضيع عند إعادة التشغيل** | اختبار رفع صورة كبيرة يمر في الذاكرة ويرفض في الإنتاج |
| تعطّل Storage | `:262` بعد أول فشل يتحول دائمًا إلى Firestore (`_storageBroken`) | لا يوجد مسار | مسار الاحتياط غير مختبَر |
| المعاملات | ذرية حقيقية عبر `runTransaction`، مع إعادة محاولة عند التعارض | `:105` سلسلة وعود متسلسلة داخل العملية | «قبول طلبين متزامنين» يمر في الذاكرة بحكم التسلسل، لا بحكم ضمانة القاعدة |
| `realtimeConfig` | يرجع `{project_id, database_id, collection}` | `:27` يرجع `null` | الواجهة تعمل بالاستطلاع دائمًا في الاختبار، ومسار الإشارات اللحظية غير مغطّى |
| `consumeTelegramLink` | داخل معاملة | متزامن | سلوك تزامن مختلف |
| `savePrivateProof` | base64 في Firestore، سقف 700 KB | `Buffer` في `Map` | حدود الحجم غير مغطاة |

## 7. ما هو مكتمل، وما هو جزئي، وما هو وهمي

### مكتمل، بدليل

| الميزة | الدليل |
|---|---|
| منيو عام بـQR + طلب طاولة/تاك أوي/توصيل + تسعير خادمي كامل | `services/orders.js:21-400`، `tests/orders.test.mjs` (يختبر أن سعر العميل يُهمَل) |
| حالة الطلب للزبون + تقييم بالنجوم بجلسة جهاز | `orders.js` `publicStatus`/`rateOrder`، `tests/d6`، `ratings` |
| POS كاونتر + دفع كاشير + ورديات + صندوق + مصروفات + استرداد + تقرير وردية | `services/finance.js`، `services/orders.js` `createShopOrder`، `tests/finance` |
| KDS + طباعة ESC/POS raster بالعربي | `client/src/lib/escpos.mjs` (رسم على canvas ثم `GS v 0`)، `tests/escpos`، `client/src/pages/dash/KitchenDisplay.tsx` |
| شاشة عرض للعميل | `client/src/pages/dash/CustomerDisplay.tsx` |
| حجوزات بحالات وتعارض 90 دقيقة | `services/reservations.js`، `tests/reservations` |
| مخزون + وصفات + خصم تلقائي + حركات | `services/inventory.js`، `tests/inventory` |
| ولاء ونقاط + أكواد خصم + استرداد نقاط | `services/loyalty.js`، `services/discounts.js`، `tests/loyalty2` |
| جلسات طاولة بكود 6 أرقام وتجميع فاتورة | `services/sessions.js`، `tests/table-session-bounds` |
| شات زبون↔محل + نداء ويتر + تنبيهات فريق | `services/chat.js`، `services/waiter.js`، `services/staffAlerts.js` |
| مصادقة: scrypt + JWT HS256 + `jti` + TOTP + استعادة بتيليجرام | `lib/auth.js`، `lib/session.js`، `routes/auth.js`، `tests/authplus` |
| إشعارات Web Push (VAPID) + Telegram + FCM لأدمن المنصة | `lib/notifier.js`، `lib/telegramWebhook.js`، `services/platformNotifications.js:108-137` |
| نسخ احتياطي إلى Google Drive + استعادة بمعاينة | `services/backup.js` (554 سطرًا)، `services/googleDrive.js` |
| لوحة منصة: محلات، دفع يدوي، إيقاف، أرشفة، إعادة تعيين كلمة مرور المالك | `routes/admin.js`، `services/admin.js` |
| SEO للزواحف (robots/sitemap/رأس صفحة المحل) | `routes/seo.js`، `scripts/seo-html.mjs` |
| طبقة AI قابلة للاستبدال + حصص يومية، مغلقة بلا مفتاح | `server/ai/*`، `services/aiQuota.js`، `tests/ai-port` |

### جزئي

| الميزة | الموجود | الناقص |
|---|---|---|
| الطاولات | عدد الطاولات + قائمة + جلسات | خريطة مرئية، سحب وإفلات، دمج/فصل طاولات. `DashTables.tsx` (298 سطرًا) لا يحتوي أي منطق سحب |
| الفروع | كيان + تفرّع الطلبات/الورديات/الحجوزات/الموظفين | كتالوج مركزي باختلافات محلية (المنيو على مستوى المحل فقط)، لا صفحة فروع في الواجهة |
| الاشتراكات | خطط وحدود (`branchPlans`, `free_item_limit`, `free_order_limit`) + `trial_ends_at`/`paid_until` + دفع يدوي بمراجعة | دورة حياة كاملة (تجربة، انتهاء، فترة سماح، تخفيض)، فواتير مستمرة، بوابة مالك للاشتراك، webhooks |
| التقارير | `services/analytics.js` يحسب من الطلبات الحقيقية | snapshots يومية، فصل التقارير عن مسار الطلب، ربحية طبق |
| سجل التدقيق | `audit_log` + `services/audit.js` | لا يغطي كل الأفعال الحساسة، ولا تصدير للمستأجر من الواجهة |
| الطباعة | ESC/POS على الويب (USB/جسر/متصفح) | توجيه KOT حسب محطة المطبخ، طباعة من الموبايل، تذاكر متعددة الطابعات |
| KDS | شاشة واحدة لكل الطلبات مع مراحل | محطات، مؤقتات، أصوات، `kitchen_tickets` |
| الموبايل | 9 شاشات + 4 تبويبات تاجر (كاشير، حجوزات، تقييمات، مخزون) | محرر منيو، طاولات، خصومات، موظفين، إعدادات، طباعة، إشعارات التاجر |
| الإشعارات | Web Push + Telegram + FCM (منصة) | تفضيلات لكل مستخدم، ساعات هدوء، opt-out، سجل تسليم، إعادة إرسال |
| عزل المستأجرين | `shop_id` في كل مكان + `x-shop-id` متحقَّق منه | اختبارات عزل آلية، لا حدود لكل مستأجر، ولا فصل على مستوى القواعد |

### وهمي أو معطّل بقرار

| البند | الموضع | الحقيقة |
|---|---|---|
| فاتورة اشتراك | `server/lib/payments.js:11-20` | `createInvoice` يبني رقمًا عشوائيًا `INV-YYYYMM-XXXX` بـ`Math.random()`، **لا يُحفظ ولا يضمن التفرد**. المسارات `admin.js:151` و`:334` ترجعه للعميل كأنه فاتورة |
| بوابة دفع | `lib/payments.js` بالكامل | `provider: 'manual'` فقط. لا Stripe، لا ويب هوك، لا توقيع. الدفع الفعلي هو رفع إثبات تحويل ومراجعة أدمن |
| استعادة كلمة المرور بالبريد | `routes/auth.js:194-199` | ترجع 503 دائمًا بقرار المالك |
| WhatsApp وSMS | `lib/notifier.js:5-8`، `lib/sms.js` | قنوات ملغاة صراحةً (قرار صفر تكلفة)، مع اختبارات تثبت بقاءها مقفولة |
| الإشارات اللحظية في وضع الذاكرة | `db/memory.js:27` | معطّلة، الاستطلاع هو البديل |
| بيانات الديمو | `server/seed.js:15-34` | `admin@qrmenu.app/admin123`، `owner@nile.app/owner123`، `staff@nile.app/staff123`. محمية في الإنتاج (`app.js:24-30` يمنع memory بلا `ALLOW_DEMO_IN_PRODUCTION`)، لكن `SEED_DEMO_ON_BOOT=1` على Firestore يزرعها في قاعدة حقيقية |
| صور AI | `services/aiImageProviders.js` | حقيقية عند وجود مفتاح Cloudflare/BytePlus، مغلقة بلا مفتاح |

## 8. المسارات بلا تغطية اختبار

**173 من 195 نقطة نهاية يستدعيها اختبار واحد على الأقل.** العشرون الباقية، مرتبة بالأثر، وكلها تحتاج اختبارًا قبل أي إعادة هيكلة. (نقطتا `/request-reset` و`/reset-password` تُرجعان 503 دائمًا فلا تُحسبان.)

| المسار | لماذا يهم |
|---|---|
| `POST /api/backup/restore` | **أخطر عملية في المنتج**: كتابة نسخة قديمة فوق قاعدة حية. بلا اختبار واحد |
| `POST /api/backup/restore/preview` | المعاينة التي يُفترض أن تحمي من الاستعادة الخطأ |
| `GET /api/backup/drive/files` | سرد ملفات النسخ على درايف المحل |
| `POST /api/backup/drive/disconnect` | فصل درايف (مسار يفكّ ارتباطًا خارجيًا) |
| `POST /api/auth/2fa/disable` | تعطيل التحقق بخطوتين: مسار أمني حسّاس |
| `POST /api/auth/2fa/recovery-codes` | إعادة توليد أكواد الاسترداد |
| `POST /api/public/shops/:slug/sessions/open` | فتح جلسة بكود 6 أرقام: سطح تخمين مباشر |
| `GET /api/public/sessions/:id` | قراءة فاتورة الجلسة |
| `POST /api/public/sessions/:id/orders` | ضم طلب لجلسة (له منطق ملكية) |
| `POST /api/public/sessions/:id/close` | إغلاق الجلسة والمصالحة |
| `POST /api/public/shops/:slug/loyalty/telegram/send-code` | إرسال كود ولاء عبر تيليجرام: تكلفة وسبام |
| `GET /api/shop/sessions` | قائمة جلسات الطاولات في اللوحة |
| `POST /api/shop/sessions/:id/close` | إغلاق من الكاشير |
| `GET /api/shop/chats/:id/messages` | محتوى محادثة الزبون (بيانات زبون) |
| `GET /api/shop/loyalty/reward-alerts` | تنبيهات مكافآت الولاء |
| `POST /api/admin/notifications/:id/read` | تعليم إشعار مقروءًا |
| `GET /api/admin/signup-requests` | قائمة طلبات التسجيل (مسار نمو) |
| `POST /api/admin/telegram/link` | ربط تيليجرام أدمن المنصة |
| `GET /api/admin/push/vapid-key` | مفتاح Web Push للأدمن |
| `POST /api/admin/push/subscribe` | اشتراك push للأدمن |

## 9. العزل بين المستأجرين وIDOR: ما هو سليم وما هو خطر

### ما هو مبني بشكل صحيح

1. **`shopId` لا يأتي من جسم الطلب أبدًا.** `server/routes/shop.js:50-71`: التوثيق، ثم العضويات النشطة، ثم اختيار المحل من ترويسة `x-shop-id` **مقارنًا بعضويات المستخدم**، وأي تعارض يُرفض بـ`NO_ACCESS_TO_SHOP`. لا يوجد مسار واحد يقرأ `body.shop_id`. فحص شامل لـ`server/` وجد موضعًا واحدًا فقط يقرأ `query.shop_id` (`admin.js:236`) وهو داخل راوتر أدمن المنصة.
2. **الطلبات تُقرأ داخل معاملة مع فحص المحل والفرع** (`orders.js:606-610` `txShopOrder`)، فقراءة طلب مستأجر آخر بمعرّفه ترجع 404 لا بيانات.
3. **حالة الطلب العامة بمعرّف UUID** (`orders.js:213`)، والهاتف مُقنَّع (`orders.js:454`)، والتعديل (هاتف/تقييم) يحتاج بصمة جلسة الجهاز (`publicSession.requireMatch`).
4. **الموظف لا يستطيع تصعيد نفسه:** `ownerOnly` على كل مسارات الموظفين، والصلاحيات تُفحص في الخادم لا في الواجهة (`shop.js:99-106`).

### الخطر الأول: مسارات النسخ الاحتياطي تتجاوز اختيار المحل وتتجاهل تعطيل العضوية

`server/routes/backup.js:146-158`:

```js
const { user } = await authenticate(ctx, req, { enforceMfa: true });
let { value: mems } = await authCache.getMemberships(db, user.id);
if (!mems.length) throw new HttpError(403, 'NO_SHOP', ...);
req.user = user;
req.member = mems[0];
```

- `mems[0]` لا `x-shop-id`: مالك محلين يرى نسخ المحل الأول دائمًا، ولو ضغط "استعادة" وهو يقصد الثاني استعاد بيانات الأول فوقه.
- **لا فحص `active !== false`**، بخلاف `shop.js:57`. عضوية موقوفة تمر إلى مسارات النسخ.
- `requireOwner` (`backup.js:73-75`) يفحص الدور فقط.

النتيجة: أخطر عملية في المنتج (استعادة كاملة فوق قاعدة حية) محمية بأقل فحص في المستودع. **عالٍ**.

### الخطر الثاني: اختيار المحل في الواجهة غير موجود

البحث عن `x-shop-id` في المستودع كله يرجع **موضعًا واحدًا**: قراءته في `server/routes/shop.js:59`. لا الويب (`client/src/lib/api.ts`، `DashLayout.tsx:250`) ولا Expo (`mobile-expo/src/api/client.ts`) يرسل الترويسة. أي مالك بأكثر من عضوية يعمل دائمًا على `active[0]`، بلا أي مؤشر في الواجهة. هذا ليس اختراقًا بين مستأجرين، لكنه **كتابة في المحل الخطأ بصمت**، وهو أسوأ من خطأ ظاهر. **عالٍ للمحلات متعددة الفروع/العضويات**.

### الخطر الثالث: جلسات الطاولات تُقرأ وتُغلق بمعرّفها فقط

`server/routes/public.js:199-250`: التعليق يقول "بتوكن الجهاز (بدون كود)" لكن المعالج لا يفحص أي توكن. `getSession` تفحص المحل فقط. المعرّف `cs_<uuid>` غير قابل للتخمين، فالنموذج مقبول كرابط قدرة، لكن `POST /sessions/:id/close` تسمح لأي حامل للمعرّف بإغلاق الجلسة، والتعليق يضلّل القارئ عن الحماية الفعلية. **متوسط**.

### الخطر الرابع: حدود المعدل غير موزعة افتراضيًا

`lib/ratelimit.js:12` عدّاد في ذاكرة النسخة، ويُفعَّل Redis المشترك فقط عند ضبط `UPSTASH_REDIS_REST_URL/TOKEN`. على Vercel كل نسخة serverless لها عدّادها، فتحديد 10 محاولات/دقيقة على `/login` يصبح 10×عدد النسخ. `/2fa/challenge` و`/bootstrap-admin` و`/recovery/*` كلها معتمدة على هذا. **متوسط**.

### الخطر الخامس: لا حد أقصى لاستهلاك مستأجر واحد

لا حدود على مستوى المستأجر لأي مورد: طلبات/دقيقة، صور، قراءات. `ai_usage` هو الوحيد المحدود. مستأجر واحد (أو زائر واحد) يستطيع استهلاك حصة Firestore اليومية لكل المنصة، وهذا حدث فعلًا في 8 ديسمبر بحسب قرار المالك المسجل. **عالٍ تشغيليًا**.

### ما لم أجده

لا IDOR في مسارات `/api/shop/*` (كل قراءة بمعرّف تمر بفحص `shop_id`)، ولا تصعيد صلاحيات من موظف إلى مالك، ولا حقن SQL (لا SQL أصلًا)، ولا رفع ملفات بلا فحص نوع في مسار رفع الصور (المسار `shop.js:896` يمرر الصورة إلى `parseDataUrl` في `services/ai.js:73` الذي يرفض غير JPG/PNG/WebP فوق 3MB). المخاطر أعلاه هي ما يستحق العمل.

## 10. `firestore.rules` و`storage.rules` سطرًا سطرًا

### `firestore.rules` (17 سطرًا)

| السطر | المحتوى | القراءة |
|---|---|---|
| 1 | `rules_version = '2'` | صيغة حديثة، تسمح بدوال `matches` |
| 2-6 | تعليق: كل الوصول من الخادم عبر Admin SDK، والاستثناء الوحيد مستندات `signals` | الوصف مطابق للواقع |
| 9-11 | `match /{document=**} { allow read, write: if false; }` | إغلاق شامل |
| 12 | `match /{col}/{id}` | قاعدة أضيق تفتح `get` فقط |
| 13 | `allow get: if col.matches('^[A-Za-z0-9_]*signals$')` | قراءة مستند إشارة بعينه. دلالات Firebase هي OR، فهذه القاعدة تتغلب على الإغلاق في 9-11 بقصد |
| 14 | `allow list, write: if false` | منع تعداد المجموعة ومنع الكتابة من المتصفح |

التقييم: **سليمة لما تفعله، وصغيرة أكثر من اللازم لما يحتاجه المنتج.**

- `get` بلا `list` يعني أن المتصفح يحتاج معرفة معرّف HMAC مسبقًا، والمعرّف مشتق من سر الخادم، فلا تعداد. سليم.
- النمط `[A-Za-z0-9_]*signals` يطابق `signals` و`stg_signals` وأي بادئة أخرى. مقصود لعزل البيئات.
- **القصور الجوهري:** لأن كل قراءة تمر بالخادم، القواعد لا تعبّر عن أي عزل بين المستأجرين. لا يوجد شرط `shop_id` ولا عضوية ولا دور في أي قاعدة، ولا يمكن أن يوجد. هذا يعني أن أمان العزل كله في شيفرة الخدمات وحدها، بلا طبقة ثانية. المواصفة (القسم 11) تطلب "تحقّق من الملكية والعضوية والدور في القواعد والخادم": النصف الأول غير ممكن في هذا التصميم، والنصف الثاني مبني فعليًا.
- **لا اختبار محاكي.** لا `firebase-tools` ولا `@firebase/rules-unit-testing` في أي `package.json`. `tests/realtime.test.mjs:137` يقرأ الملف كنص ويتحقق من شكله فقط.

### `storage.rules` (22 سطرًا)

| السطر | المحتوى | القراءة |
|---|---|---|
| 6-11 | تعليق يشرح دلالات التداخل (OR) ولماذا لا يوجد `{allPaths=**}` مع `allow read` | صحيح تقنيًا |
| 14-17 | `match /shops/{allPaths=**} { allow read: if true; allow write: if false; }` | قراءة عامة لكل ما تحت `shops/`، كتابة مقفولة |
| 18-20 | `match /private-payment-proofs/{allPaths=**}` منع كامل | مقصود |

التقييم: **الملف يعبّر عن نية، والحالة المنشورة عليه مختلفة.**

- لا يوجد `match` شامل، فالباقي مرفوض افتراضيًا. صحيح.
- القراءة العامة مفتوحة لكل ما تحت `shops/`. المسار الوحيد الذي يكتب هناك هو `firestore.js:262` (`shops/<shopId>/<filename>`)، أي صور الأصناف والشعار. مقبول اليوم، وخطر غدًا: أي ملف يُكتب تحت `shops/` يصبح مقروءًا للعالم بلا تفكير.
- **الحقيقة المنشورة:** `scripts/security-fingerprint.mjs:11` و`:63` يقول صراحة إن نشر قواعد default-deny على Storage **يتطلب ترقية Blaze**، وإن القواعد الحية هي قواعد الكونسول القديمة، وأن الإثباتات نُقلت إلى Firestore في 2026-12-02 كي لا تعتمد على Storage. أي أن هذا الملف ليس الحالة الفعلية للمشروع.
- **الضابط التعويضي الجيد:** `.github/workflows/security-fingerprint.yml` يشغّل فحصًا يوميًا على الإنتاج يتحقق أن مسار خدمة الإثباتات يعيد 401/403 بلا مصادقة وأن بوابة `bootstrap-admin` مغلقة، ويفشل بصوت عالٍ عند أي انفتاح. هذا أذكى من اختبار محاكي لهذا التصميم.
- **لا اختبار محاكي هنا أيضًا.** `tests/storage-rules.test.mjs` يقرأ النص ويتحقق من ثلاثة شروط شكلية.

## 11. أين يعتمد المنتج على ماذا

| الخدمة | أين في الشيفرة | ماذا يحدث لو غابت |
|---|---|---|
| **Vercel** | `vercel.json`، `api/index.js`، `server/index.js` (مسار Node طويل التشغيل) | لا نشر. حد الدالة 60 ثانية (`maxDuration`)، وكرونَان يوميان فقط (`/api/cron/retention` 02:30، `/api/backup/cron/run` 03:15). خطة Hobby: نشر محدود يوميًا (تعطّل عليه فعلًا في 7 ديسمبر)، و**شروط Hobby تمنع الاستخدام التجاري** |
| **Firebase Firestore** | `server/db/firestore.js` كامل، 48 مجموعة، Admin SDK عبر `FIREBASE_SERVICE_ACCOUNT_B64` | لا بيانات. حصة Spark: 50 ألف قراءة و20 ألف كتابة يوميًا (الأرقام موثقة في `ARCHITECTURE_PROPOSAL.md` ملحق أ). تجاوزها أوقف الخدمة في 8 ديسمبر |
| **Firebase Storage** | `firestore.js:262-290` لصور الأصناف | يتحول تلقائيًا إلى تخزين الصور في Firestore (`public_images`)، بحد 8 MB وبقراءة أبطأ |
| **Firebase FCM** | `services/platformNotifications.js:108-137` | **لأدمن المنصة فقط**. لا مسار FCM للتاجر |
| **Firebase Web SDK (متصفح)** | `client/src/lib/signal.ts` (تحميل ديناميكي) | يعود كل شيء إلى الاستطلاع، بلا كسر |
| **Telegram Bot API** | `lib/telegramWebhook.js` (تسجيل الويب هوك عند الإقلاع + إعادة فحص من `/api/health`)، `lib/notifier.js`، `routes/public.js:476` (ويب هوك)، `services/passwordRecovery.js`، `services/loyalty.js` | تنبيهات الطلبات للمالك، استعادة كلمة المرور، وتأكيد أرقام الولاء كلها تتوقف. لا بديل في الكود |
| **Google Drive (OAuth)** | `services/googleDrive.js`، `services/backup.js`، `routes/backup.js` | النسخ الاحتياطي يتوقف. التوكن مشفّر AES-256-GCM بـ`BACKUP_TOKEN_KEY` (`lib/tokenVault.js`) |
| **Google Auth Library** | `lib/indexBootstrap.js` (إنشاء الفهارس عند الإقلاع) | تعطّل مسار إنشاء الفهارس التلقائي، يبقى النشر اليدوي |
| **Upstash Redis** | `lib/redis.js`، `lib/ratelimit.js` (حدود مشتركة) | كل العدادات تصبح لكل نسخة على حدة |
| **Sentry** | `lib/monitor.js` (بروتوكول Envelope بلا SDK)، `routes/telemetry.js`، `client/src/lib/errorReporter.ts`، مهمة `release` في `ci.yml` | **يعمل بلا DSN: يسجّل JSON منظم فقط ولا يرسل**. رفع خرائط المصدر يُتخطى بلا `SENTRY_AUTH_TOKEN` بلا فشل |
| **مزوّدو AI** | `server/ai/adapters/{gemini,groq,noop}.js`، `services/aiImageProviders.js` (Cloudflare Workers AI، BytePlus)، `services/aiQuota.js` | الميزات تُغلق وتظهر "غير مهيّأة". لا كسر (اختبار `tests/ai-fallback` يثبته) |

مقارنة بالمواصفة: Stripe وSentry وSecret Manager وCDN و"مشروع Firebase لكل بيئة" ليست كلها غائبة. Sentry موجود كخيار مجاني، وعزل البيئات موجود بطريقتين بديلتين (بادئة مجموعات `FIRESTORE_COLLECTION_PREFIX` و`FIRESTORE_DB_ID`)، والأسرار تُدار كمتغيرات بيئة على المنصة لا في Secret Manager.

## 12. فجوات الويب والموبايل، وتطبيق Flutter الميت

### أي تطبيق هو الحي

**`mobile-expo/` هو التطبيق الحي.** الدليل: نسخة 1.2.0، `versionCode 3`، حزمة `com.zqrmenu.app`، أربعة ملفات EAS (subscriber/admin × preview/production)، `google-services.json` متتبع في المستودع، APK بُني فعلًا اليوم 17 ديسمبر، و109 اختبارات jest ناجحة موثقة في `mobile-expo/docs/PARITY.md`.

**`mobile/` هو تطبيق Flutter القديم، وهو ميت.** 25 ملف Dart و10,009 سطر، 9 شاشات، أندرويد فقط، وله سير عمل خاص `.github/workflows/flutter-ci.yml` يعمل عند أي تغيير تحت `mobile/**`. لا شيء في المنتج الحالي يبنيه أو ينشره.

هذا خطر حقيقي، وليس نظافة: **الوثائق لا تزال تقول Flutter.** `docs/adr/0001-stack-decisions.md:9` ينص "Flutter قائم؛ Expo يُدرَس فقط عند حاجة iOS"، و`README.md:191` فيه قسم "بناء Flutter وAndroid". القرار تغيّر بكلام صاحب المشروع في 13 ديسمبر ("احذف واستبدل Flutter من مشروعي الى EXPO")، والتطبيق بُني، لكن ADR والـREADME لم يُحدَّثا. النتيجة العملية: أي وكيل أو مطور جديد يقرأ ADR ويعدّل `mobile/` ويظن أنه عدّل التطبيق. أوصي بحذف `mobile/` و`flutter-ci.yml` وتحديث ADR في نفس الالتزام (انظر الخطة، المرحلة 5).

### فجوات التطابق

| القدرة | الويب | Expo | الأثر |
|---|---|---|---|
| منيو الزبون + سلة + دفع + حالة + تقييم | موجود | موجود | متطابق |
| تسجيل دخول التاجر + 2FA + استعادة + تغيير كلمة مرور | موجود | موجود | متطابق |
| الطلبات المباشرة + قبول بالسحب + KDS + POS + تحليلات مختصرة | موجود | موجود | متطابق |
| كاشير + وردية + حجوزات + تقييمات + مخزون (قراءة وتعديل كمية) | موجود | 4 تبويبات | جزئي: بلا إضافة صنف مخزون أو وصفة |
| محرر المنيو (أقسام، أصناف، مجموعات خيارات، صور، توليد صورة AI) | موجود | ناقص | التاجر لا يدير منيوه من الموبايل |
| الطاولات | إعداد فقط | ناقص | |
| خصومات، موظفون، إعدادات (طرق دفع، تيليجرام، دومين، نسخ احتياطي)، سجل تدقيق، استهلاك الخطة، تصدير | موجود | ناقص | إدارة المحل كاملة على الويب فقط |
| طباعة ESC/POS | USB/جسر/متصفح | ناقص | **الموبايل لا يطبع تذاكر.** `escpos.mjs:194` يحتاج `document` |
| إشعارات الطلبات للتاجر | Web Push | ناقص | `mobile-expo/src/notifications/push.ts:5` يقول صراحة "FCM registration for platform_admin only"، والخادم لا يملك مسار FCM للتاجر |
| لوحة المنصة | 5 تبويبات | 5 تبويبات | متطابق تقريبًا |

الخلاصة العملية: التطبيق يغطي الزبون والتاجر التشغيلي، ولا يغطي إدارة المحل ولا الطباعة ولا إشعارات التاجر.

## 13. الأداء وحجم الحزمة

- **الإقلاع 158.6 KB gzip** من 6 ملفات، والسقف 200 KB يفحصه `scripts/check-bundle.cjs` في CI. أكبر ثلاث حزم: `vendor-react` 55.6، `vendor-motion` 51.9، `vendor-gsap` 45.6. Firebase محمّل ديناميكيًا ولا يدخل الإقلاع.
- **`motion` + `gsap` معًا** = 97.5 KB gzip، أي 61% من ميزانية الإقلاع لمكتبتَي حركة. هذا اختيار تصميمي مقصود لكنه أغلى بند في الحزمة.
- **أربع نقاط استهلاك Firestore مكلفة**، بترتيب الأثر:
  1. `analytics.js:37-42`: يقرأ كل طلبات نافذتين متتاليتين (افتراضيًا 30+30 يومًا) بلا حد أقصى، عند كل فتح لصفحة التحليلات أو التقييمات.
  2. `listRange` بـ`limit = 10000` (`orders.js:569`)، ويستخدمه تصدير CSV من الواجهة ومن لوحة المنصة: طلب واحد قد يقرأ 10 آلاف وثيقة طلب.
  3. `queryPaged` بـ`offset()` و`count()` في كل صفحة (`firestore.js:90-97`).
  4. `update` يقرأ بعد الكتابة (`firestore.js:176`).
- **حد 100 طلب** في `listForShop` (`orders.js:531-535`) يعني أن شاشة الطلبات الحية تُظهر آخر 100 فقط بلا ترقيم. في يوم مزدحم تختفي الطلبات القديمة من اللوحة.
- الصور: `getPublicImage` (`firestore.js:323`) يقرأ وثيقة الميتا ثم كل جزء بالتسلسل. صورة 600 KB بأجزاء 256 KB = 4 قراءات متسلسلة لكل عرض.

## 14. عيوب ملموسة، بمسار وسطر

مرتبة بالأثر. "عالٍ" يعني يمس مالًا أو بيانات مستأجر أو موثوقية البيع.

| # | العيب | الموضع | الأثر |
|---|---|---|---|
| D1 | مسارات النسخ الاحتياطي والاستعادة تأخذ `mems[0]`، وتتجاهل `x-shop-id`، ولا تفحص `active !== false`، ولا تفحص الدور على مستوى الراوتر | `server/routes/backup.js:146-158` مع `:73-75` | **عالٍ**: استعادة نسخة محل فوق محل آخر لمالك متعدد المحلات، وموظف بعضوية موقوفة يصل للمسارات |
| D2 | لا عميل يرسل `x-shop-id`: لا الويب ولا Expo | `server/routes/shop.js:59-60` مقابل `client/src/lib/api.ts`، `client/src/pages/dash/DashLayout.tsx:250`، `mobile-expo/src/api/client.ts` | **عالٍ**: مالك بأكثر من عضوية يكتب في المحل الأول بلا مؤشر، والآلية التي بُنيت للتبديل غير مستخدمة |
| D3 | التحليلات تقرأ كل طلبات نافذتين كاملتين في الذاكرة | `server/services/analytics.js:37-42` | **عالٍ** تشغيليًا: كل فتح صفحة يستهلك حصة Firestore اليومية |
| D4 | غياب فهرس مركّب يسقط إلى قراءة المجموعة كاملة بصمت | `server/db/firestore.js:114` و`:129` | **عالٍ**: تحذير في السجل فقط، والاستعلام "يعمل" بآلاف القراءات |
| D5 | لا مفتاح idempotency لإنشاء الطلب ولا للدفع | `orders.js` `createPublicOrder`، `finance.js` `payOrder` | **عالٍ**: نقرة مزدوجة أو إعادة محاولة شبكة تنشئ طلبين أو تدفع مرتين |
| D6 | المال أرقام عشرية | `server/lib/validate.js:81`، وكل `total`/`tax_total` في `orders.js` | متوسط: فروق تقريب في التقارير والتسوية |
| D7 | الفاتورة تُولَّد عشوائيًا ولا تُحفظ | `server/lib/payments.js:11-20`، يُستخدم في `admin.js:151` و`:334` | متوسط: رقم فاتورة بلا سجل ولا تفرد، يظهر للعميل كأنه محاسبي |
| D8 | إشعارات التاجر على الموبايل غير موجودة: التطبيق يسجّل FCM لأدمن المنصة فقط | `mobile-expo/src/notifications/push.ts:5,49-51`، `services/platformNotifications.js:109` | **عالٍ**: صاحب المطعم لا يصله تنبيه طلب على التطبيق (قيد الإصلاح الآن من وكيل آخر) |
| D9 | `listForShop` بحد 100 بلا ترقيم | `server/services/orders.js:534`، `server/routes/shop.js:213` | متوسط: طلبات تختفي من اللوحة في الذروة |
| D10 | آلة الحالات 5 حالات فقط، بلا حالة لكل صنف ولا `kitchen_tickets` | `server/services/orders.js:600` | متوسط: لا يمكن تتبع صنف واحد ولا توجيه KOT لمحطة |
| D11 | توكن وصول 14 يومًا بلا refresh rotation، ومخزَّن في `localStorage` | `server/lib/auth.js:49`، `client/src/stores/auth.ts:72` | متوسط: أي XSS يسرق جلسة أسبوعين |
| D12 | حدود المعدل في ذاكرة النسخة افتراضيًا | `server/lib/ratelimit.js:12` | متوسط: على serverless الحد الفعلي = الحد × عدد النسخ |
| D13 | لا سياسة CSP على تطبيق SPA نفسه | `server/app.js:145-160` يضبط CSP لردود API فقط، و`vercel.json` لا يضيف ترويسة للملفات الثابتة | متوسط: مع D11 يصبح XSS كافيًا لسرقة الجلسة |
| D14 | محوّل الذاكرة يرتب عدديًا أي حقل | `server/db/memory.js:70` | متوسط: اختبارات الترتيب تنجح على سلوك لا وجود له في الإنتاج |
| D15 | محوّل الذاكرة يتجاهل سقف حجم الصورة ويفقد الصور عند إعادة التشغيل | `server/db/memory.js:214-218` مقابل `firestore.js:348` | منخفض: اختبار رفع صورة كبيرة يمر خطأً |
| D16 | طباعة النص تحوّل العربي إلى `?`، والطباعة العربية تعمل فقط برسم canvas في المتصفح | `client/src/lib/escpos.mjs:18-28` و`:194` | متوسط: لا طباعة من الموبايل، والمسار البديل (متصفح) هو الوحيد |
| D17 | إعداد طابعة واحد لكل شاشة، بلا توجيه حسب المحطة | `client/src/pages/dash/KitchenDisplay.tsx:32,77-85` | متوسط: مطبخ بثلاث محطات يطبع كل شيء على طابعة واحدة |
| D18 | جلسة الطاولة تُقرأ وتُغلق بمعرّفها وحده، والتعليق يدّعي فحص توكن | `server/routes/public.js:199-250` | منخفض: رابط قدرة `cs_<uuid>`، لكن التعليق مضلّل و`close` بلا إثبات حيازة |
| D19 | حسابات ديمو بكلمات مرور معروفة يمكن زرعها في Firestore | `server/seed.js:15-34` مع `server/app.js:53-54` | متوسط: `SEED_DEMO_ON_BOOT=1` على قاعدة حقيقية يزرع `admin@qrmenu.app/admin123` |
| D20 | `storage.rules` غير منشور؛ الحالة الحية قواعد الكونسول القديمة | `storage.rules`، `scripts/security-fingerprint.mjs:11` و`:63` | متوسط: الملف يوثّق نية لا واقعًا، ومن يقرأه يفترض حماية غير قائمة |
| D21 | لا اختبار محاكي لأي من مجموعتي القواعد | `tests/realtime.test.mjs:137`، `tests/storage-rules.test.mjs` (نص فقط) | متوسط: المواصفة (القسم 11) تطلب اختبارات Emulator |
| D22 | 9 فهارس مركبة لـ48 مجموعة | `firestore.indexes.json` | متوسط: مع D4 يعني سقوطًا صامتًا في الاستعلامات الجديدة |
| D23 | تطبيق Flutter ميت بجوار الحي، والوثائق تقول Flutter | `mobile/`، `.github/workflows/flutter-ci.yml`، `docs/adr/0001-stack-decisions.md:9`، `README.md:191` | متوسط: تعديل الملف الخطأ |
| D24 | تصدير الطلبات يقرأ حتى 10 آلاف وثيقة في طلب واحد | `server/services/orders.js:569`، `routes/shop.js:1049`، `routes/admin.js:98` | متوسط: خطر مهلة 60 ثانية على Vercel وحصة قراءات |
| D25 | **مغلق** (رقم يومي لكل فرع في `lib/orderNumbers.js`، `f29c4e5`) — كان: لا حقل رقم طلب لكل فرع؛ الواجهة تعرض آخر 4 أحرف من UUID | `orders.js:213`، `lib/notifier.js:41` | منخفض: طلبان يمكن أن يتشاركا آخر 4 أحرف، والتذكرة تصبح غامضة |
| D26 | 3.0 MB من حزم مهارات وكلاء منسوخة داخل مستودع المنتج | `skills/` (249 ملفًا) | منخفض: تضخيم مستودع وتضليل بحث |

## 15. جودة التوثيق وتهيئة بيئة جديدة

- **التوثيق غزير وغير متسق.** 217 ملف Markdown، منها `README.md` (268 سطرًا)، `AGENTS.md` (115)، `ARCHITECTURE_PROPOSAL.md` (314)، `docs/SECURITY.md` (146)، `docs/adr/0001` (30)، وخمسة سجلات في `docs/agent-hardening/`. لكن `README.md` و`docs/adr/0001` يصفان Flutter كتطبيق قائم، وهو خطأ منذ 13 ديسمبر.
- **لا `docs/ARCHITECTURE.md` ولا `docs/DATA_MODEL.md` ولا `docs/API.md`** كما تطلب المواصفة (القسم 24). `ARCHITECTURE_PROPOSAL.md` يصف المستقبل، لا الحاضر. هذا التدقيق وخطة التنفيذ هما أول وصف للحاضر.
- **تهيئة بيئة جديدة ممكنة فعلًا**: `.env.example`، و`npm ci` + `npm run dev` يعملان بمحوّل الذاكرة بلا أي سر. هذا أفضل من معظم المشاريع في هذه المرحلة. مخطط البيئة (`lib/env.js`) يفشل برسالة عربية قابلة للتنفيذ بدل 500 غامض، وهو بند قوي.
- **ثلاثة أشياء تعطّل onboarding مطوّر جديد:** لا مخطط قاعدة بيانات مكتوب، لا اختبار محاكي للقواعد، ولا توثيق لمسار Firestore المطلوب للإنتاج (service account، فهارس، بادئة، قاعدة مسماة).

## 16. ما لم أتحقق منه

أذكره صريحًا كي لا يُقرأ التقرير كأنه أوسع مما هو:

1. **سلوك Firestore الحقيقي**: الترتيب، الفهارس، الحدود، والتزامن. كل ما في القسمين 6 و13 عن هذه النقاط مستنتج من الشيفرة والتوثيق، لا من قياس.
2. **قواعد Firestore/Storage المنشورة فعلًا** على المشروع. اعتمدت على وصف `scripts/security-fingerprint.mjs` وعلى نص الملفين.
3. **APK الحالي**: لم أبنه ولم أثبته. أرقامه من `PARITY.md` ومن سجل الجلسة.
4. **واجهات المستخدم بصريًا**: لا لقطات ولا فحص pixels في هذا التدقيق.
5. **`mobile-expo` لم أشغّل اختباراته** (109 ادعاء في PARITY.md). لم أنفّذ `npm ci` داخل `mobile-expo` لأن ذلك خارج نطاق «لا تلمس mobile-expo».
6. **`tests/live` و`tests/staging`**: لم أشغّلهما، فهما يحتاجان بيئة حقيقية.

## 15. حالة D5 وD6 وD7 (17 ديسمبر 2026)

هذا قسم حالة، لا تدقيق جديد: يصف ما تغيّر في الشيفرة بعد التقرير أعلاه، وما بقي على صاحب المشروع.

| # | الحالة | ما تغيّر | الاختبارات |
|---|---|---|---|
| D5 | **مُصلح** | مفتاح `Idempotency-Key` (أو `idempotency_key` في الجسم) لإنشاء الطلب وللدفع. وثيقة المفتاح تُكتب داخل نفس معاملة الطلب/الدفعة، فهي القفل والنتيجة معًا: محاولتان متزامنتان بنفس المفتاح لا تنجحان معًا، والخاسرة ترجع الرد الأصلي. `server/lib/idempotency.js`، `services/orders.js`، `services/finance.js`، `routes/public.js`، `routes/shop.js` | `tests/money-idempotency.test.mjs` (تكرار متسلسل، سباق متزامن للطلب والدفع، مفاتيح مختلفة، وبلا مفتاح) |
| D6 | **مُصلح في الشيفرة، والبيانات القديمة في انتظار قراره** | المال كله أعداد صحيحة بالقروش في الحساب والتخزين (`<field>_minor`)، والعرض بالجنيه على الحدود فقط. `server/lib/money.js`، `server/db/moneyStore.js`، `server/lib/moneyView.js`، وربطها بكل الخدمات. الوثائق القديمة بالجنيه تُقرأ صحيحة، فالنشر قبل الترحيل لا يغيّر أي سعر. أداة الترحيل جاهزة في `server/scripts/migrate-money-minor.js` ولم تُشغّل على الإنتاج (انظر `docs/MONEY.md`) | `tests/money-units.test.mjs`، `tests/money-migration.test.mjs`، `tests/money-order-rounding.test.mjs` |
| D7 | **مُصلح** | الفاتورة وثيقة محفوظة في `invoices` برقم تسلسلي لكل مستأجر من عدّاد داخل معاملة، ويُصدر مرة واحدة: نفس الاشتراك في نفس الشهر يرجع نفس الرقم. `server/lib/payments.js`، `routes/admin.js` | `tests/money-invoices.test.mjs` |

ما لم يتغيّر: `roundMoney` أُزيل من `lib/validate.js`، و`asMoney` استُبدلت بـ`asMinor` (مدخل العميل ← قروش) و`asPercent` (النسب مش فلوس). `mobile-expo/` لم يُلمس.
