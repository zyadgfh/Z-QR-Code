# دفتر العمليات التشغيلية — Runbook
> مرجع المهام التشغيلية خارج الكود · محدث مع الدفعة D1 (الأساس الأمني)

## 1) SEC-05 — حساب خدمة Firebase بأقل صلاحية

حساب الخدمة الحالي (`elmohandes7stock`) يعمل بدور واسع. للتقييد:

```bash
# 1. أنشئ حساب خدمة جديد بأقل صلاحية (Firestore + Storage على هذا المشروع فقط)
gcloud iam service-accounts create qrmenu-runtime \
  --display-name="QR Menu Runtime (least privilege)"

gcloud projects add-iam-policy-binding elmohandes7stock \
  --member="serviceAccount:qrmenu-runtime@elmohandes7stock.iam.gserviceaccount.com" \
  --role="roles/datastore.user"

gcloud projects add-iam-policy-binding elmohandes7stock \
  --member="serviceAccount:qrmenu-runtime@elmohandes7stock.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"

# 2. مفتاح جديد بصيغة JSON → أضفه لـ Vercel (FIREBASE_SERVICE_ACCOUNT_B64) ثم احذف مفتاح الحساب القديم
gcloud iam service-accounts keys create sa-new.json \
  --iam-account=qrmenu-runtime@elmohandes7stock.iam.gserviceaccount.com
```

**تدوير المفاتيح (كل 90 يومًا)**: أنشئ مفتاحًا جديدًا → حدّث Vercel → تحقق من /api/health → احذف المفتاح القديم:
```bash
gcloud iam service-accounts keys list --iam-account=qrmenu-runtime@elmohandes7stock.iam.gserviceaccount.com
gcloud iam service-accounts keys delete KEY_ID --iam-account=qrmenu-runtime@elmohandes7stock.iam.gserviceaccount.com
```

## 2) ARCH-04 — النسخ الاحتياطي وPITR

```bash
# تفعيل PITR (استعادة لأي لحظة خلال 7 أيام)
gcloud firestore databases update --enable-pitr

# تصدير مجدول يومي (أنشئ Cloud Scheduler job يدعو هذا الأمر عبر Cloud Function/Run job)
gcloud firestore export gs://elmohandes7stock-backups/firestore-$(date +%F) \
  --collection-ids=shops,users,memberships,items,categories,option_groups,options,orders,settings,user_sessions

# اختبار استعادة ربع سنوي (بيئة منفصلة)
gcloud firestore import gs://elmohandes7stock-backups/firestore-YYYY-MM-DD
```
**إجراء الاستعادة**: أنشئ مشروعًا مؤقتًا → استورد → قارن عدد المستندات → أعد التوجيه إن لزم. موثق كتدريب في تقويم الفريق.

## 3) ARCH-02 — Upstash Redis (حدود معدل مشتركة + إبطال جلسات فوري)

1. أنشئ حسابًا مجانيًا على upstash.com → قاعدة بيانات (منطقة أقرب: eur أو me).
2. انسخ **REST URL** و**REST Token** → أضفهما في Vercel:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
3. أعِد النشر. بدون هذه المتغيرات يعمل النظام بالوضع المحلي (حدود لكل نسخة) تلقائيًا.

المفاتيح المستخدمة: `rl:*` (عدادات المعدل) · `sess_revoked:{jti}` (إبطال جلسة) · `sess_seen:{jti}` (خمول 30 دقيقة منزلق).

## 4) البريد المعاملاتي وSMTP ملغيان

لا يرسل الخادم البريد ولا يطبع محتوى الرسائل أو الرموز في السجل، حتى عند وجود مفاتيح قديمة. إعادة تعيين كلمة المرور بالبريد غير متاحة؛ يستطيع أدمن المنصة تعيين كلمة مرور جديدة لصاحب المحل وتسليمها له بشكل آمن. الحفاظ على وصول أدمن المنصة وأكواد استرداد 2FA مسؤولية تشغيلية ضرورية؛ لا توجد استعادة ذاتية بديلة لحساب الأدمن.

## 5) SEC-03 — التحقق بخطوتين (TOTP)

- مفروض افتراضيًا على owner + platform_admin عبر `MFA_ENFORCED=1` (الافتراضي). للإيقاف المؤقت في حالات الطوارئ فقط: `MFA_ENFORCED=0` على Vercel ثم إعادة نشر.
- **مالك مقفول خارج تطبيق المصادق**: يفقد الأكواد؟ المسار: يستخدم كود استرداد، وإن نفدت → تُصدر أكوادًا جديدة من حساب أدمن المنصة عبر تعديل مباشر (يُفعّل لاحقًا مع SEC-04 سجل التدقيق). لحين ذلك: توثيقًا يمكن رفع `mfa_enabled=false` يدويًا في Firestore لمستند `users/{id}` بعد تحقق هاتفي من المالك.
- الرموز تعمل مع أي تطبيق TOTP (Google Authenticator، Authy، 1Password).

## 6) متغيرات البيئة — المرجع الكامل
| المتغير | إلزامي؟ | الغرض |
|---|---|---|
| DB_ADAPTER | نعم | `firestore` (إنتاج) / `memory` (تطوير) |
| JWT_SECRET | نعم | توقيع التوكنات + فلفلة تجزئة أكواد الاسترداد/الرموز |
| FIREBASE_SERVICE_ACCOUNT_B64 | نعم (firestore) | حساب الخدمة (انظر §1 للأقل صلاحية) |
| FIREBASE_STORAGE_BUCKET | نعم (firestore) | مخزن الصور |
| GEMINI_API_KEY | للاستيراد AI | مفاتيح Gemini (خادمي حصريًا) |
| CORS_ORIGIN | عند فصل النطاقين | قائمة نطاقات الواجهة |
| UPSTASH_REDIS_REST_URL/TOKEN | مستحسن | §3 |
| MFA_ENFORCED | افتراضي 1 | §5 |

## 7) NOTIF-04 — تيليجرام
1. أنشئ بوتًا عبر BotFather وأضف `TELEGRAM_BOT_TOKEN` في بيئة خادم Vercel. إن كان الرمز قد كُشف، ألغِه واستبدله قبل استخدامه.
2. أضف `TELEGRAM_WEBHOOK_SECRET` عشوائيًا وسريًا إلى البيئة نفسها؛ يرفض الويب هوك الطلبات إذا لم يُضبط السر. أعد النشر بعد تحديث متغيرات البيئة.
3. سجّل الويب هوك عبر Telegram `setWebhook` بعنوان `https://DOMAIN/api/public/notify/telegram` وبـ `secret_token` المطابق للسر في الخادم. لا تضع الرموز في المستودع أو في محادثة.
4. يدخل مالك المحل إلى الإعدادات وينشئ رمز ربط، ثم يرسل الأمر المعروض إلى البوت في **محادثة خاصة**. الرمز صالح 10 دقائق ولمرة واحدة؛ إنشاء رمز جديد يلغي السابق. لا تشاركه.
5. لم يعد `/start {slug}` يربط المحل. تُعطّل الإشعارات لكل الروابط القديمة غير الموثقة؛ على كل مالك إعادة الربط باستخدام الرمز الجديد لاستعادة الإشعارات.

استلام رسالة التأكيد واختبار وصول إشعار طلب فعلي لازمان للتحقق من الربط؛ إنشاء الرمز وحده لا يثبت نجاحه.

## 8) NOTIF-02 — واتساب Cloud API ملغى
لا يرسل الخادم إشعارات عبر WhatsApp Cloud API، حتى لو بقيت متغيرات `WHATSAPP_TOKEN` أو `WHATSAPP_PHONE_ID` في بيئة قديمة. روابط واتساب اليدوية منفصلة عن هذه القناة.

## 9) NOTIF-01 — Web Push (لوحة الطلبات)
```bash
npx web-push generate-vapid-keys
```
- أضف `VAPID_PUBLIC_KEY` و`VAPID_PRIVATE_KEY` (+`VAPID_SUBJECT`) في Vercel.
- زر « تنبيهات المتصفح» يظهر في لوحة الطلبات — يطلب الإذن ويسجل الجهاز؛ الإشعار يصل حتى والتبويب مغلق. الاشتراكات الميتة (404/410) تُحذف تلقائيًا.
