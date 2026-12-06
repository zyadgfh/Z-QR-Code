# 10 — وظائف محذوفة لم تُحذف أكوادها (DEAD)

> كل بند تحقق بـ grep على `server/`, `client/src/`, `mobile/lib/`, `tests/`.

| المعرّف | الكود | الدليل | ملاحظة | الإجراء المقترح |
|---|---|---|---|---|
| DEAD-01 | `discounts.validateForOrder` | معرّف في `s/services/discounts.js:112` ومُصدّر `:119`؛ **لا استدعاء** في أي مكان (ولا في الاختبارات) | الطلبات تستخدم `findByCode`/`validateDoc` | حذف |
| DEAD-02 | `loyalty.applyRedeem` | `s/services/loyalty.js:540` ومُصدّر `:587`؛ لا استدعاء خارج الملف | منطق الاستبدال انتقل إلى `orders.js:205-211` | حذف أو توحيد |
| DEAD-03 | `totp.generate` | `s/lib/totp.js`؛ لا استدعاء `.generate(` في المستودع | — | حذف أو إبقاؤه للاختبارات فقط |
| DEAD-04 | مسارات `/request-reset` و`/reset-password` (stub 503) | `s/routes/auth.js:166`؛ لا عميل يستدعيها | إما إكمالها (INC-01) أو حذفها | قرار منتج |
| DEAD-05 | `module.exports.authUserFor = null` | `s/routes/auth.js:417` | تصدير بقايا لا يستورده أحد | حذف |
| DEAD-06 | `client_token: null` في استجابة قراءة الدردشة العامة | `s/routes/public.js:105` | حقل ثابت null — بقايا قبل `x-client-session` | حذف بعد التأكد من الموبايل |
| DEAD-07 | `PRICE_FIELDS` و`saved` | `s/routes/shop.js:111` (لا مرجع آخر) و`:565` (`saved` يُعاد ثم يُعاد جلب المحل في `:566`) | قراءة Firestore إضافية بلا داعٍ | حذف/استخدام `saved` |
| DEAD-08 | خدمة SMS stub ومتغيراتها | `s/lib/sms.js` + تعليق "القناة الافتراضية ملغاة" في `s/routes/shop.js:279`؛ WhatsApp Cloud API معطل دائمًا (اختبار `WhatsApp Cloud API remains disabled…`) | واجهات notifier تُستدعى ولا تفعل شيئًا | حذف القنوات الملغاة أو إخفاؤها خلف علم واضح |
| DEAD-09 | حفظ الجسم الخام لتوقيع بوابات الدفع | `s/app.js:74` (التعليق نفسه: "أُلغي بالتحويلات اليدوية") | يحتفظ بنسخة من كل جسم طلب في الذاكرة بلا مستهلك | حذف |
| DEAD-10 | `normalizeStaffRole` فرع ثلاثي بلا معنى | `s/services/shops.js:305` `perms.orders === true ? 'cashier' : 'cashier'` | الفرعان متطابقان | تبسيط |
