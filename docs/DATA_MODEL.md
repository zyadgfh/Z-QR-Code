# نموذج البيانات كما هو مخزَّن فعلًا

> مكتوب من الكود على `main` (18 ديسمبر 2026). أسماء المجموعات مستخرجة من نداءات
> `db.*` في `server/`. التفاصيل الحقلية للمال في `docs/MONEY.md`، وللمشتريات في
> `docs/PURCHASING.md`، وللورديات في `docs/SHIFTS-ATTENDANCE-REPORTS.md`،
> وللمخطط الأرضي في `docs/FLOOR-PLAN.md`.

## 1. الاصطلاحات

- **معرّفات بادئة**: `shop_<slug>`, `user_<...>`, `ord_...`, `cat_...`, `item_...`
  (المنشئ في الخدمة نفسها، ومكتوبة صريحة لا مولَّدة عشوائيًا إلا حيث يلزم).
- **`shop_id` على كل وثيقة تخص محلًا**. العزل يُفحص في الخدمة، وليس في القاعدة.
- **الوقت**: أرقام مللي ثانية (`created_at`, `updated_at`) لا طوابع نصية.
- **المال**: أعداد صحيحة بالقروش (`server/db/moneyStore.js` يحوّل عند الحدود).
- **البادئة في البيئات**: `FIRESTORE_COLLECTION_PREFIX` يسبق أسماء المجموعات في
  staging حتى لا تتلوث بيانات الإنتاج.
- **قواعد Firebase**: منع افتراضي لكل شيء. الاستثناء الوحيد قراءة مستند إشارة
  واحد (`*signals`)؛ كل كتابة من الخادم فقط.

## 2. الهوية والوصول

| المجموعة | ماذا فيها | حقول مفتاحية |
|---|---|---|
| `users` | حسابات المنصة وأصحاب المحلات | `email`, `phone_login`, `password_hash` (scrypt), `role`, `active`, `token_version`, `mfa_enabled`, `must_change_password` |
| `user_sessions` | جهاز لكل جلسة، للإبطال الفردي | `jti` (المعرّف), `user_id`, `revoked_at`, `last_seen`, `created_at` |
| `memberships` | ربط مستخدم بمحل ودوره | `shop_id`, `user_id`, `role`, `perms`, `telegram_chat_id` |
| `used_mfa_tokens` | منع إعادة استخدام توكن التحدي | `jti`, `expires_at` |
| `staff_codes` | أكواد دخول سريعة للفريق | `shop_id`, `code_hash`, `role`, `expires_at` |
| `bootstrap_locks` | قفل بوابة الإعداد الأول | `created_at` |
| `impersonation_sessions` | انتحال مدعوم مؤقت | `admin_id`, `shop_id`, `expires_at`, `ended_at` |
| `platform_fcm_tokens` | أجهزة أدمن المنصة | `token`, `platform` |

## 3. المحل والمنيو

| المجموعة | ماذا فيها | حقول مفتاحية |
|---|---|---|
| `shops` | وثيقة المحل | `slug`, `name`, `plan`, `paid_until`, `trial_ends_at`, `locked`, `archived`, `subscription_state`, `table_count`, `currency`, `notify_*` |
| `branches` | فروع المحل | `shop_id`, `name`, `slug`, `active` |
| `categories` | أقسام المنيو | `shop_id`, `name`, `sort`, `active` |
| `items` | الأصناف | `shop_id`, `category_id`, `name`, `price`, `available`, `sold_out`, `photo_url`, `allergens` |
| `option_groups` / `options` | مجموعات الخيارات وخياراتها | `shop_id`, `group_id`, `name`, `price_delta`, `required`, `min`, `max` |
| `discounts` / `discount_codes` | خصومات وأكواد | `shop_id`, `kind`, `value`, `code`, `expires_at` |
| `menu_proposals` | اقتراح تعديل منيو (استيراد/مراجعة/نشر) | `shop_id`, `status`, `payload`, `created_at` |
| `floor_plans` / `floor_gates` | المخطط الأرضي وبوابات الطاولات | `shop_id`, `tables`, `layout` |
| `reservations` | حجوزات | `shop_id`, `table_number`, `at`, `party_size`, `status` |
| `delivery_zones` | مناطق التوصيل | `shop_id`, `name`, `fee`, `min_total` |

## 4. الطلبات والمال

| المجموعة | ماذا فيها | حقول مفتاحية |
|---|---|---|
| `orders` | الطلب وبنوده | `shop_id`, `number`, `table_number`, `status` (scheduled/pending/preparing/ready/done/cancelled), `total`, `subtotal`, `items[]`, `session_id`, `created_at`, `restored` |
| `order_counters` | عدّاد رقم الطلب لكل محل | `shop_id`, `value` |
| `idempotency_keys` | منع تكرار الطلب/الدفع | `key`, `shop_id`, `result` |
| `customer_sessions` / `session_attempts` / `session_splits` | جلسة الطاولة، محاولات كود الجلسة، تقسيم الفاتورة | `shop_id`, `session_id`, `code_hash`, `attempts`, `splits` |
| `finance_events` | حركة مالية لكل حدث | `shop_id`, `order_id`, `kind`, `amount` |
| `finance_shifts` / `finance_active_shifts` | ورديات الكاشير والمفتوحة | `shop_id`, `branch_id`, `opened_at`, `closed_at` |
| `invoices` / `invoice_counters` | فواتير وعدّادها | `shop_id`, `number`, `total` |
| `payment_requests` | إثبات تحويل يرفعه المحل | `shop_id`, `status`, `amount`, `proof_storage_key`, `created_at` |
| `platform_payments` | مدفوعات مسجلة على المنصة | `shop_id`, `amount`, `months`, `by` |
| `subscription_events` | سجل انتقالات الاشتراك | `shop_id`, `kind`, `from`, `to`, `created_at` |
| `loyalty_accounts` / `loyalty_identities` / `loyalty_sessions` / `loyalty_reward_alerts` | برنامج الولاء وجلسات التحقق وتنبيهات المكافآت | `shop_id`, `phone`, `points`, `expires_at` |
| `loyalty_tg_links` / `loyalty_tg_chats` | ربط تيليجرام للولاء | `phone`, `chat_id`, `expires_at` |

## 5. المخزون والمشتريات

| المجموعة | ماذا فيها |
|---|---|
| `inventory_items`, `stock_moves`, `ingredient_costs`, `recipes` | أصناف المخزون، حركاته، تكاليف المكوّنات، وصفات الصنف |
| `suppliers`, `purchase_orders`, `purchase_order_counters`, `approval_log` | الموردون وأوامر الشراء وسجل الموافقات |

## 6. التشغيل والدعم

| المجموعة | ماذا فيها |
|---|---|
| `audit_log` | سجل تدقيق لكل تغيير حساس (`shop_id`, `user_id`, `role`, `action`, `detail`) |
| `support_tickets`, `support_messages` | تذاكر الدعم ومحادثاتها |
| `chat_sessions`, `chat_messages` | محادثة الزبون مع الكاشير داخل الطلب |
| `waiter_calls`, `waiter_table_active` | نداء الويتر والطاولات النشطة |
| `staff_alerts` | تنبيهات الفريق |
| `push_subscriptions` | اشتراكات Web Push للأجهزة |
| `webhook_endpoints`, `webhook_deliveries` | ويب هوك المحل ومحاولات التسليم |
| `backup_connections` | ربط درايف وحالة آخر نسخة (`last_status`, `last_backup_at`) |
| `platform_notifications`, `platform_settings` | إشعارات المنصة وإعداداتها |
| `ops_daily`, `ops_alert_state` | سطر التشغيل اليومي وتهدئة التنبيهات (المرحلة 6) |
| `analytics_daily` | ملخصات يومية محسوبة للوحة |
| `menu_views` | فتحات المنيو ومسحات QR: مستند لكل محل في الشهر (`<shopId>__<YYYY-MM>`) جواه خريطة أيام `days.DD.{views,scans}` |
| `customer_visits` | زيارة لكل جلسة ترابيزة (المعرّف = معرّف الجلسة): أول وآخر ظهور وعدد الطلبات، بلا اسم ولا رقم. `final` بعد قفل الجلسة |
| `ai_usage` | عدّاد حصة الذكاء الاصطناعي لكل زبون/محل |
| `rate_limits` | عدّادات تحديد المعدل المشتركة (المعرّف HMAC، `count`, `reset_at`, `expires_at`) |
| `attendance_events`, `attendance_state` | حضور وغياب الفريق |
| `feature_flags`, `plan_catalog`, `system_state` | أعلام ميزات، كتالوج باقات، حالة نظام |

## 7. ما ليس في القاعدة

- الصور تُخزَّن كوثائق في القاعدة (`saveImage`) وتُقرأ من
  `/api/public/images/:key` أو `/api/files/:id`، لا من Firebase Storage.
- الإشارات اللحظية مستندات بلا بيانات (`v`, `at`) معرّفها HMAC.
- لا يوجد Redis: الجلسات كلها في `user_sessions` وعدّادات المعدل في `rate_limits`.

## 8. صيانة

- `services/retention.js` يحذف بانتهاء الصلاحية: `used_mfa_tokens`,
  `loyalty_sessions`, `loyalty_tg_links`, `ai_usage`, `rate_limits`, `user_sessions` القديمة،
  و`audit_log` / `platform_notifications` بمدة قابلة للضبط.
- أي مجموعة جديدة تحتاج: `shop_id`، `created_at`، ودخولًا في قواعد الاحتفاظ إن
  كانت مؤقتة.
