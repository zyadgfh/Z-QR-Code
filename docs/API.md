# مرجع الـAPI كما هو في الكود

> مكتوب من تعريفات الراوترات في `server/routes/` على `main` (18 ديسمبر 2026).
> القوائم مُولَّدة من الكود نفسه، لا مكتوبة يدويًا. الأساس: كل المسارات تحت `/api`
> عدا صفحات الزواحف.

## 1. الاصطلاحات

- **الشكل**: JSON. الطلب `content-type: application/json` (حد الجسم 4MB، و2MB
  لـ`/api/shop/payment-requests`، و32KB لـ`/api/telemetry`. الصورة نفسها لحد 3MB وإثبات
  التحويل 700KB).
- **المصادقة**: `authorization: Bearer <jwt>` للوحة والمنصة (الموبايل وأي عميل)، أو كوكي
  `__Host-qm_session` للويب لو الدخول اتبعت معاه `x-session-mode: cookie`. الهيدر بيكسب
  الكوكي. و`x-client-session` لجلسة الزبون/الطاولة.
- **الخطأ** دائمًا بنفس الشكل:

  ```json
  { "error": { "code": "BAD_CREDENTIALS", "message": "بيانات الدخول غير صحيحة" } }
  ```

  و`details` يظهر فقط حين يحمل تفاصيل قابلة للعرض (مثل شكل فهرس Firestore المطلوب).
  الخطأ غير المتوقع يعود `500` بـ`SERVER_ERROR` و`request_id` بلا أي تفاصيل داخلية.
- **حدود المعدل**: `429` بكود `RATE_LIMITED`. العدّاد مشترك بين النسخ عبر
  Firestore (`rate_limits`)، ولو القاعدة مش متاحة بيبقى لكل نسخة.
- **المال**: كل مبلغ في الردود بالجنيه للعرض، وفي القاعدة قروش صحيحة.
- **الترقيم**: `cursor`/`limit` في المسارات الطويلة، لا `offset` إلا حيث هو موثّق.
- **الوقت**: مللي ثانية.

## 2. حراس كل راوتر

### `/api/auth/*` (18 مسارًا)

عام بحدود معدل صارمة؛ المسارات التي تحتاج جلسة تستدعي `authenticate` داخليًا (مثل `/me`, `/sessions`)

| Method | Path |
|---|---|
| POST | `/login` |
| GET | `/admin-exists` |
| POST | `/bootstrap-admin` |
| PUT | `/password` |
| POST | `/recovery/telegram/send` |
| POST | `/recovery/reset` |
| POST | `/recovery/telegram/link` |
| DELETE | `/recovery/telegram` |
| POST | `/logout` |
| POST | `/logout-all` |
| GET | `/sessions` |
| DELETE | `/sessions/:id` |
| POST | `/2fa/setup` |
| POST | `/2fa/verify` |
| POST | `/2fa/challenge` |
| POST | `/2fa/disable` |
| POST | `/2fa/recovery-codes` |
| GET | `/me` |

### `/api/public/*` (33 مسارًا)

عام للزبون: بلا توكن، لكن بحدود معدل وبجلسة طاولة (`x-client-session`) حيث يلزم

| Method | Path |
|---|---|
| GET | `/resolve` |
| GET | `/shops/:slug/menu` |
| POST | `/shops/:slug/menu-views` |
| POST | `/shops/:slug/visits` |
| GET | `/shops/:slug/manifest.webmanifest` |
| GET | `/shops/:slug/delivery` |
| POST | `/shops/:slug/orders` |
| POST | `/shops/:slug/orders/quote` |
| GET | `/realtime-config` |
| GET | `/images/:key` |
| GET | `/orders/:id` |
| PUT | `/orders/:id/phone` |
| POST | `/orders/:id/rating` |
| POST | `/shops/:slug/sessions` |
| POST | `/shops/:slug/sessions/open` |
| GET | `/sessions/:id` |
| POST | `/sessions/:id/orders` |
| POST | `/sessions/:id/close` |
| GET | `/shops/:slug/chat` |
| POST | `/shops/:slug/chat/messages` |
| POST | `/shops/:slug/waiter-call` |
| GET | `/shops/:slug/waiter-call` |
| POST | `/shops/:slug/waiter-call/:id/cancel` |
| POST | `/shops/:slug/ask` |
| GET | `/platform` |
| POST | `/signup-requests` |
| GET | `/shops/:slug/loyalty` |
| POST | `/shops/:slug/loyalty/register` |
| POST | `/shops/:slug/loyalty/totp/setup` |
| POST | `/shops/:slug/loyalty/telegram/start-link` |
| POST | `/shops/:slug/loyalty/telegram/send-code` |
| POST | `/shops/:slug/loyalty/verify` |
| POST | `/notify/telegram` |

### `/api/shop/*` (156 مسارًا)

جلسة `owner` أو `staff` + عضوية محل مُتحقَّقة (`shopContext.resolveMember`)؛ المسارات الحساسة `ownerOnly`

| Method | Path |
|---|---|
| GET | `/payment-requests` |
| POST | `/payment-requests` |
| GET | `/subscription` |
| GET | `/payments` |
| GET | `/payments/:id` |
| GET | `/finance/shift` |
| POST | `/finance/shift/open` |
| POST | `/finance/shift/close` |
| POST | `/finance/petty-expenses` |
| POST | `/finance/expenses` |
| GET | `/finance/report` |
| GET | `/finance/shifts` |
| GET | `/finance/shifts/:id` |
| GET | `/attendance/staff` |
| POST | `/attendance/staff/:userId/code` |
| POST | `/attendance/scan` |
| GET | `/attendance/now` |
| GET | `/attendance/summary` |
| GET | `/reports` |
| POST | `/finance/orders/:id/pay` |
| POST | `/finance/orders/:id/refund` |
| GET | `/summary` |
| GET | `/realtime` |
| GET | `/orders` |
| GET | `/floor` |
| PUT | `/floor` |
| GET | `/sessions` |
| POST | `/sessions/:id/close` |
| GET | `/sessions/:id/bill` |
| POST | `/sessions/:id/split` |
| POST | `/sessions/:id/split/cancel` |
| POST | `/sessions/:id/split/payments` |
| POST | `/sessions/:id/split/payments/:paymentId/refund` |
| GET | `/ratings` |
| GET | `/reservations` |
| POST | `/reservations` |
| PUT | `/reservations/:id` |
| PATCH | `/reservations/:id` |
| GET | `/inventory` |
| GET | `/inventory/moves` |
| POST | `/inventory` |
| PUT | `/inventory/:id` |
| POST | `/inventory/:id/stock` |
| DELETE | `/inventory/:id` |
| GET | `/recipes` |
| PUT | `/recipes/:itemId` |
| DELETE | `/recipes/:itemId` |
| GET | `/suppliers` |
| POST | `/suppliers` |
| PUT | `/suppliers/:id` |
| DELETE | `/suppliers/:id` |
| GET | `/purchase-orders` |
| POST | `/purchase-orders` |
| GET | `/purchase-orders/:id` |
| PUT | `/purchase-orders/:id` |
| POST | `/purchase-orders/:id/send` |
| POST | `/purchase-orders/:id/receive` |
| POST | `/purchase-orders/:id/cancel` |
| DELETE | `/purchase-orders/:id` |
| GET | `/inventory/:id/costs` |
| GET | `/pos/menu` |
| POST | `/orders/pos` |
| GET | `/push/key` |
| POST | `/push/subscribe` |
| POST | `/push/unsubscribe` |
| POST | `/orders/:id/accept` |
| POST | `/orders/:id/call-pickup` |
| POST | `/orders/:id/stage` |
| POST | `/orders/:id/cancel` |
| POST | `/orders/:id/lines/:index/status` |
| GET | `/kitchen/tickets` |
| POST | `/orders/:id/lines/:index/void` |
| POST | `/orders/:id/close` |
| POST | `/orders/:id/edit` |
| GET | `/stations` |
| PUT | `/stations` |
| POST | `/notifications/fcm-token` |
| DELETE | `/notifications/fcm-token` |
| GET | `/staff-alerts` |
| POST | `/staff-alerts` |
| POST | `/staff-alerts/:id/resolve` |
| GET | `/chats` |
| GET | `/chats/:id/messages` |
| POST | `/chats/:id/reply` |
| POST | `/chats/:id/seen` |
| POST | `/chats/:id/close` |
| GET | `/waiter-calls` |
| POST | `/waiter-calls/:id/acknowledge` |
| POST | `/waiter-calls/:id/complete` |
| GET | `/menu` |
| POST | `/categories` |
| PUT | `/categories/:id` |
| DELETE | `/categories/:id` |
| POST | `/items` |
| PUT | `/items/:id` |
| DELETE | `/items/:id` |
| POST | `/items/:id/groups` |
| PUT | `/groups/:id` |
| DELETE | `/groups/:id` |
| POST | `/telegram/link-code` |
| POST | `/telegram/staff-link-code` |
| GET | `/telegram/staff-status` |
| GET | `/settings` |
| GET | `/domain` |
| PUT | `/domain` |
| POST | `/domain/verify` |
| PUT | `/settings` |
| GET | `/payment-methods` |
| PUT | `/payment-methods` |
| POST | `/uploads` |
| POST | `/items/:id/generate-image` |
| POST | `/menu/translate` |
| GET | `/analytics` |
| GET | `/analytics/views` |
| GET | `/visits` |
| GET | `/visits/export` |
| GET | `/audit` |
| GET | `/support/tickets` |
| POST | `/support/tickets` |
| GET | `/support/tickets/:id` |
| POST | `/support/tickets/:id/messages` |
| GET | `/webhooks` |
| PUT | `/webhooks` |
| DELETE | `/webhooks` |
| POST | `/webhooks/rotate` |
| POST | `/webhooks/test` |
| GET | `/support/access` |
| GET | `/export` |
| GET | `/discounts` |
| POST | `/discounts` |
| DELETE | `/discounts/:id` |
| GET | `/usage` |
| GET | `/orders/export` |
| GET | `/staff` |
| POST | `/staff` |
| PUT | `/staff/:userId` |
| POST | `/staff/:userId/reset-password` |
| DELETE | `/staff/:userId` |
| PUT | `/staff/:userId/perms` |
| GET | `/branch-plan` |
| GET | `/branches` |
| POST | `/branches` |
| PUT | `/branches/:id` |
| DELETE | `/branches/:id` |
| GET | `/menu/import-template` |
| POST | `/menu/import` |
| GET | `/loyalty/reward-alerts` |
| GET | `/loyalty/accounts` |
| POST | `/ai/extract-menu` |
| GET | `/ai/proposals` |
| GET | `/ai/approvals` |
| POST | `/ai/suggest` |
| POST | `/ai/proposals` |
| POST | `/ai/proposals/:id/approve` |
| POST | `/ai/proposals/:id/reject` |
| GET | `/ai/quota` |

### `/api/admin/*` (66 مسارًا)

حارس واحد في أول الراوتر: `platform_admin` فقط + `enforceMfa`

| Method | Path |
|---|---|
| GET | `/read-stats` |
| GET | `/ops/live` |
| GET | `/ops/daily` |
| POST | `/ops/run` |
| GET | `/overview` |
| GET | `/shops` |
| GET | `/shops/:id` |
| PATCH | `/shops/:id` |
| GET | `/shops/:id/staff` |
| POST | `/shops/:id/staff` |
| PATCH | `/shops/:id/staff/:userId/perms` |
| DELETE | `/shops/:id/staff/:userId` |
| GET | `/shops/:id/finance/report` |
| GET | `/shops/:id/orders` |
| GET | `/shops/:id/orders/export` |
| GET | `/shops/:id/orders/:orderId` |
| POST | `/shops/:id/orders/:orderId/accept` |
| POST | `/shops/:id/orders/:orderId/stage` |
| POST | `/shops` |
| POST | `/shops/:id/mark-paid` |
| POST | `/shops/:id/branch-plan` |
| POST | `/shops/:id/plan` |
| GET | `/shops/:id/subscription` |
| POST | `/shops/:id/payments` |
| GET | `/shops/:id/payments` |
| POST | `/shops/:id/extend` |
| POST | `/shops/:id/lock` |
| POST | `/shops/:id/archive` |
| POST | `/shops/:id/reset-owner-password` |
| GET | `/settings` |
| PUT | `/settings` |
| GET | `/plan-catalog` |
| PUT | `/plan-catalog` |
| DELETE | `/plan-catalog` |
| GET | `/feature-flags` |
| PUT | `/feature-flags/:key` |
| GET | `/shops/:id/feature-flags` |
| PUT | `/shops/:id/feature-flags` |
| GET | `/shops/:id/subscription-events` |
| POST | `/subscriptions/sweep` |
| GET | `/payment-requests` |
| GET | `/payment-requests/stale` |
| GET | `/analytics/summary` |
| POST | `/notifications/fcm-token` |
| GET | `/notifications` |
| POST | `/notifications/read-all` |
| POST | `/notifications/:id/read` |
| GET | `/signup-requests` |
| POST | `/signup-requests/:id/review` |
| POST | `/telegram/link` |
| GET | `/push/vapid-key` |
| POST | `/push/subscribe` |
| GET | `/payment-requests/:id/escalation-whatsapp` |
| POST | `/payment-requests/:id/review` |
| GET | `/payment-requests/:id/proof` |
| GET | `/shops/:id/health` |
| GET | `/health` |
| GET | `/support/summary` |
| GET | `/support/tickets` |
| GET | `/support/tickets/:id` |
| POST | `/support/tickets/:id/messages` |
| POST | `/support/tickets/:id/close` |
| POST | `/support/tickets/:id/reopen` |
| POST | `/shops/:id/impersonate` |
| GET | `/impersonation` |
| POST | `/impersonation/:id/end` |

### `/api/backup/*` (9 مسارًا)

مالك المحل فقط؛ `/drive/callback` عام لكنه محمي بـ`state` موقّع (15 دقيقة)

| Method | Path |
|---|---|
| GET | `/drive/callback` |
| GET | `/cron/run` |
| GET | `/status` |
| POST | `/drive/connect` |
| POST | `/drive/disconnect` |
| POST | `/drive/run` |
| GET | `/drive/files` |
| POST | `/restore/preview` |
| POST | `/restore` |

### `/api/telemetry/*` (1 مسارًا)

عام بحد 30/دقيقة لكل IP، ويرد 204 دائمًا

| Method | Path |
|---|---|
| POST | `/client-error` |

### `/seo` (داخلي) (7 مسارًا)

يُركَّب على التطبيق كله: يخدم robots/sitemap/HTML للبوتات

| Method | Path |
|---|---|
| GET | `/robots.txt` |
| GET | `/sitemap.xml` |
| GET | `/` |
| GET | `/privacy` |
| GET | `/terms` |
| GET | `/:slug` |
| GET | `/:slug/t/:table` |

## 3. مسارات ليست في راوتر

| Method | Path | الحماية |
|---|---|---|
| GET | `/api/health` | عام: `ok`, `adapter`, `build` (أول 7 من sha)، حالة بوت تيليجرام بلا أسرار |
| GET | `/api/cron/retention` | `authorization: Bearer $CRON_SECRET` (وبدونه 503 `CRON_DISABLED`) |
| GET | `/api/files/:id` | عام: صورة مخزنة بمعرّف غير قابل للتخمين |
| GET | `/api/public/images/:key` | عام: صورة صنف |
| GET | `/.well-known/assetlinks.json` | عام: روابط تطبيق أندرويد |
| GET | `/robots.txt`, `/sitemap.xml`, `/:slug`, `/:slug/t/:table` | عام: HTML للزواحف فقط (يُفعَّل ب`user-agent`) |

## 4. ما تغيّر في هذه المرحلة

- `/api/admin/ops/live`، `/api/admin/ops/daily`، `/api/admin/ops/run` (جديدة):
  مقاييس التشغيل وسطر اليوم. التفاصيل في `docs/OBSERVABILITY.md`.
- `/api/cron/retention` صار يرد `{ ok, results, subscriptions, ops }`.
- `PUT /api/shop/webhooks` صار يرفض العناوين الداخلية ويحلّل DNS
  (`server/lib/urlSafety.js`)، والإرسال لا يتبع التحويلات.

## 5. ما لا يوجد

- لا OpenAPI/Swagger مُولَّد. هذه القائمة هي المرجع الحالي.
- لا إصدارات (versioning) في المسار (`/v1` غير مستخدم): كل التغييرات تراكمية على
  نفس المسارات.
