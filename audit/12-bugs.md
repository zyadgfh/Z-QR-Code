# 12 — Bugs قابلة للإعادة (BUG)

> كل البنود هنا أُعيد إنتاجها فعليًا بتشغيل الخادم بمحوّل الذاكرة محليًا (ملحق A)، أو بخطوات واجهة حتمية من الكود.

---

### BUG-01 — إنشاء موظف بدون بريد يُسقط الخادم بـ 500
- **الخطورة:** P2 · **الثقة:** عالية (مُعاد إنتاجه)
- **الدليل:** `s/services/shops.js:324` `asStr(email,…).toLowerCase()` — `asStr` تُرجع `null` عند غياب القيمة فيُرمى `TypeError`.
- **الإعادة:** `POST /api/shop/staff {password:"abcdefgh1"}` بتوكن المالك → **500 `SERVER_ERROR`** وسجل `TypeError: Cannot read properties of null (reading 'toLowerCase')`.
- **المتوقع:** 400 `INVALID_EMAIL`.
- **الإصلاح:** `(asStr(...) || '').toLowerCase()`. الجهد S.

### BUG-02 — "تغيير كلمة المرور الإجباري" لا يُرفع أبدًا ولا يُفرض في الواجهات
- **الخطورة:** P1 · **الثقة:** عالية (مُعاد إنتاجه)
- **الدليل:** `s/routes/auth.js:145-163` (`PUT /password`) لا يمسح `must_change_password` من `users` ولا من `memberships`؛ `s/services/shops.js:430-431` يضبطه في الاثنين. العميل: النوع `MeUser` في `c/stores/auth.ts` لا يحتوي الحقل ولا يوجد أي توجيه لصفحة تغيير؛ الموبايل لا يقرأه. استجابة MFA لا تحمله (`auth.js` مسار `/2fa/verify`).
- **الإعادة:** المالك يعيد تعيين كلمة موظف → الموظف يدخل ويغيّر كلمته بنجاح (200) → `GET /api/auth/me` ما زال يعيد `memberships[0].must_change_password: true`.
- **الأثر:** كلمة المرور المؤقتة التي يعرفها المالك/الأدمن تبقى صالحة إلى الأبد عمليًا؛ العلم يبقى `true` فيُفسد أي فرض مستقبلي.
- **الإصلاح:** مسح العلم في الجدولين داخل `PUT /password`، إضافته لـ `MeUser`، وحارس توجيه في `App.tsx` والموبايل. الجهد S–M.

### BUG-03 — يمكن إنشاء محل بـ slug محجوز (`admin`, `api`, `dash`, `privacy`, `terms`)
- **الخطورة:** P2 · **الثقة:** عالية (مُعاد إنتاجه)
- **الدليل:** `s/lib/validate.js:63` `isSlug` بلا قائمة محجوزات؛ `s/services/shops.js:71` و`s/services/signupRequests.js:21,31,116,158` يعتمدون عليها. مسارات العميل `c/App.tsx` (`/admin`, `/dash`, `/privacy`, `/terms`) تُطابق قبل `/:slug`.
- **الإعادة:** `POST /api/admin/shops {slug:"admin",…}` → **201 slug=admin**؛ وكذلك `slug:"api"` → 201.
- **الأثر:** منيو المحل لا يُفتح أبدًا (يظهر لوحة الأدمن/صفحة أخرى)؛ QR مطبوع معطوب. طلبات التسجيل الذاتي تولّد slug من الاسم فقد تصيب ذلك تلقائيًا.
- **الإصلاح:** `RESERVED_SLUGS` في `validate.js` تُفحص في كل المسارات. الجهد S.

### BUG-04 — إجمالي السلة في الواجهة لا يطابق إجمالي الخادم
- **الخطورة:** P1 · **الثقة:** عالية (مُعاد إنتاجه رقميًا)
- **الدليل:** `c/pages/customer/CartPage.tsx:55` يحسب المجموع من الأصناف فقط (ونص زر السحب يعرضه) متجاهلًا الضريبة ورسوم التوصيل والخصم؛ الخادم `s/services/orders.js:199-223` يضيفها.
- **الإعادة:** محل بـ `delivery_fee=25, tax_percent=14`، صنف بـ 15 → السلة تعرض **15**، والخادم يسجل **42.1** (15 + 2.1 ضريبة + 25 توصيل).
- **الأثر:** الزبون يؤكد مبلغًا ويُطالب بآخر — شكاوى ونزاعات.
- **الإصلاح:** endpoint `quote` (dry-run لـ `createPublicOrder`) أو تكرار نفس المعادلة في العميل مع عرض التفصيل. الجهد M.

### BUG-05 — لوحة الأدمن: إحصاءات "مقفول/نشط" وMRR متناقضة بين صفحتين
- **الخطورة:** P2 · **الثقة:** عالية (مُعاد إنتاجه)
- **الدليل:** `s/services/analytics.js:150` يفحص `s.status === 'locked'` بينما القفل اليدوي يكتب الحقل `locked: true` (القفل في الأدمن)؛ `analytics.js:192` MRR = `active × السعر الموحد` بينما `s/services/admin.js:253` MRR = مجموع أسعار خطة `pro` لكل محل.
- **الإعادة:** محل مدفوع لـ 10 أيام ثم قفل يدوي → `/api/admin/overview`: `shops_locked=1, active=0, mrr=0`؛ `/api/admin/analytics/summary`: `locked=0, active=1, estimated_mrr=399`.
- **الإصلاح:** دالة `statusOf` واحدة مشتركة (انظر ARCH-03) ومعادلة MRR واحدة. الجهد S.

### BUG-06 — بث الطلبات الحي لا يُعاد وصله بعد انقطاعه
- **الخطورة:** P1 · **الثقة:** عالية (قراءة كود حتمية)
- **الدليل:** `c/hooks/useOrdersLive.ts:103`: عند انتهاء القارئ (`done`) لا توجد إعادة محاولة، و`live` يبقى `true`. على Vercel `maxDuration=60` (`vercel.json`) فالبث ينتهي كل ≤60 ث حتمًا.
- **الإعادة:** فتح `/dash` على Vercel → بعد ≤60 ث تتوقف التحديثات الفورية بصمت ويعتمد الأمر على الاستطلاع كل 4 ث (إن كان مفعّلًا مع `live=true`، فقد يُعطَّل).
- **الأثر:** تأخر/فقد تنبيه طلبات جديدة في وقت الذروة.
- **الإصلاح:** إعادة اتصال بتراجع أسي، و`setLive(false)` عند الانتهاء. الجهد S. **مرتبط:** INC-03.

### BUG-07 — قائمة السياق (Right-click) معطلة لكل غير الأدمن
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** `c/App.tsx:185` يمنع `contextmenu` عالميًا.
- **الأثر:** يمنع نسخ رابط/صورة، يضر الوصولية، ولا يوفّر حماية فعلية.
- **الإصلاح:** إزالته. الجهد S.

### BUG-08 — رسالة خطأ حجم الصورة (AI) تقول 4MB والحد الفعلي 3MB
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** `s/services/ai.js:76` (حد 3MB) مقابل الرسالة `:138` ("أقصى حجم 4MB").
- **الإصلاح:** توحيد الرقم. الجهد S.

### BUG-09 — تقرير المعاينة (dry-run) لاستيراد المنيو يضع الإشعار في `errors`
- **الخطورة:** P3 · **الثقة:** عالية (قراءة كود)
- **الدليل:** `s/services/menu.js:379-380` دالة `importMenu` (مسار dry-run) تدفع رسالة إعلامية إلى مصفوفة `errors` فتظهر في الواجهة كخطأ.
- **الإصلاح:** حقل `notices` منفصل. الجهد S.

### BUG-10 — تصدير CSV يعرض الحالة بالعربية فقط
- **الخطورة:** P3 · **الثقة:** عالية
- **الدليل:** `s/lib/csv.js:18` `statusLabel` ثابتة عربية بغض النظر عن لغة المستخدم.
- **الإصلاح:** تمرير `lang`. الجهد S.

---

## ملحق A — سكربت الإعادة (للتشغيل المحلي فقط، لم يُضف للمستودع)

احفظه خارج المستودع (مثلًا `/tmp/repro.mjs`) ثم: `node --test --test-reporter=spec /tmp/repro.mjs` من جذر المستودع بعد `npm ci`.
يستخدم `startServer()` من `tests/helpers.mjs` (محوّل الذاكرة + بيانات البذر — بدون Firebase).

```js
import { startServer, api, raw } from '/ABS/PATH/Z-QR-Code/tests/helpers.mjs';
import { test } from 'node:test';
const j = (r) => r.json;
async function login(base, email, password) {
  return (await api(base, '/api/auth/login', { method: 'POST', body: { email, password } })).json.token;
}
test('repro', async () => {
  const out = {};
  const { base, db } = await startServer();
  const owner = await login(base, 'owner@nile.app', 'owner123');
  const admin = await login(base, 'admin@qrmenu.app', 'admin123');
  // BUG-01
  let r = await api(base, '/api/shop/staff', { method: 'POST', token: owner, body: { password: 'abcdefgh1' } });
  out.BUG01 = r.status; // 500
  // SEC-01
  r = await api(base, '/api/shop/staff', { method: 'POST', token: owner, body: { email: 'nop@nile.app', password: 'abcdefgh1', role: 'cashier' } });
  const staff = j(r);
  await api(base, `/api/shop/staff/${staff.id}/perms`, { method: 'PUT', token: owner, body: { orders: false } });
  const st = await login(base, 'nop@nile.app', 'abcdefgh1');
  const menu = j(await api(base, '/api/public/shops/nile-cafe/menu'));
  const item = menu.items.find((i) => !(i.groups || []).some((g) => g.required) && !i.sold_out);
  const order = j(await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 1, items: [{ item_id: item.id, qty: 1 }] } }));
  out.SEC01_list = (await api(base, '/api/shop/orders', { token: st })).status;                       // 200
  out.SEC01_accept = (await api(base, `/api/shop/orders/${order.id}/accept`, { method: 'POST', token: st, body: { eta_minutes: 5 } })).status; // 200
  out.SEC01_stage = (await api(base, `/api/shop/orders/${order.id}/stage`, { method: 'POST', token: st, body: { stage: 'ready' } })).status;   // 200
  // BUG-03
  r = await api(base, '/api/admin/shops', { method: 'POST', token: admin, body: { name: 'Admin Cafe', slug: 'admin', phone: '+201000000001', table_count: 3, owner_email: 'o1@x.app', owner_password: 'Passw0rd!!' } });
  out.BUG03 = [r.status, j(r).slug]; // 201 admin
  // BUG-05
  const nile = j(await api(base, '/api/admin/shops', { token: admin })).find((s) => s.slug === 'nile-cafe');
  await db.update('shops', nile.id, { paid_until: Date.now() + 10 * 86400000 });
  await api(base, `/api/admin/shops/${nile.id}/lock`, { method: 'POST', token: admin, body: { locked: true } });
  const ov = j(await api(base, '/api/admin/overview', { token: admin }));
  const an = j(await api(base, '/api/admin/analytics/summary', { token: admin }));
  out.BUG05 = { ov_locked: ov.shops_locked, ov_mrr: ov.mrr_estimate, an: an.shops, an_mrr: an.estimated_mrr };
  await api(base, `/api/admin/shops/${nile.id}/lock`, { method: 'POST', token: admin, body: { locked: false } });
  // BUG-02
  await api(base, `/api/shop/staff/${staff.id}/perms`, { method: 'PUT', token: owner, body: { orders: true } });
  await api(base, `/api/shop/staff/${staff.id}/reset-password`, { method: 'POST', token: owner, body: { password: 'temp-pass-1' } });
  const st2 = await login(base, 'nop@nile.app', 'temp-pass-1');
  const ch = await api(base, '/api/auth/password', { method: 'PUT', token: st2, body: { current_password: 'temp-pass-1', new_password: 'brand-new-pass-2' } });
  out.BUG02 = j(await api(base, '/api/auth/me', { token: j(ch).token })).memberships[0].must_change_password; // true
  // SEC-03
  const burger = await login(base, 'owner@burger.app', 'owner123');
  await api(base, '/api/shop/domain', { method: 'PUT', token: burger, body: { domain: 'menu.realcafe.com' } });
  out.SEC03 = (await api(base, '/api/shop/domain', { method: 'PUT', token: owner, body: { domain: 'menu.realcafe.com' } })).status; // 409
  // BUG-04
  await db.update('shops', nile.id, { delivery_fee: 25, tax_percent: 14 });
  r = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { service: 'delivery', customer_phone: '01012345678', items: [{ item_id: item.id, qty: 1 }] } });
  out.BUG04 = { cart_shows: item.price, server_total: j(r).total }; // 15 vs 42.1
  // SEC-08
  await api(base, `/api/admin/shops/${nile.id}/reset-owner-password`, { method: 'POST', token: admin, body: {} });
  out.SEC08_audit = (await db.query('audit_log', [{ field: 'shop_id', value: nile.id }])).map((a) => a.action);
  // SEC-12 / PERF-07
  out.health = j(await api(base, '/api/health'));
  const m = await raw(base, '/api/public/shops/nile-cafe/menu');
  out.menu_headers = { etag: m.headers.etag, cache: m.headers['cache-control'] || null };
  console.log(JSON.stringify(out, null, 1));
});
```

**النتيجة الفعلية المسجلة (2026-12-05):**
```
BUG01 500 · SEC01 list/accept/stage = 200/200(preparing)/200(ready) · BUG03 201 "admin" و201 "api"
BUG05 overview{locked:1,active:0,mrr:0} vs analytics{active:1,locked:0,mrr:399}
BUG02 must_change_password بعد التغيير = true · SEC03 المالك الحقيقي 409 DOMAIN_TAKEN
BUG04 السلة 15 / الخادم 42.1 (ضريبة 2.1 + توصيل 25) · SEC08 audit = [staff.create, staff.perms, shop.lock, shop.unlock, staff.perms, staff.password_reset] (لا reset_owner)
health {"ok":true,"adapter":"memory"} · menu ETag موجود، Cache-Control = null
```
