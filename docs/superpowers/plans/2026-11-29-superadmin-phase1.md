# Super Admin Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** إضافة تحكم السوبر أدمن في تفاصيل المتجر والفريق والطلبات دون كسر عزل المتاجر.

**Architecture:** طبقة endpoints جديدة في `admin.js` تستدعي خدمات الأعمال الحالية، مع توسيع `admin.js` service بدوال قراءة/تعديل آمنة. واجهة `AdminPanel` تضيف اختيار متجر وتبويبات فرعية للبيانات، وتستخدم نفس مكونات UI الحالية.

**Tech Stack:** Express، Node test runner، Firestore/memory DB، React + TypeScript + Tailwind.

**Spec:** `docs/superpowers/specs/2026-11-29-superadmin-phase1-design.md`

## Global Constraints

- `platform_admin` فقط يصل لمسارات `/api/admin`.
- لا تعاد كلمات المرور أو hashes أو tokens للواجهة.
- كل query كبير يحدد `limit` صريحًا ويستخدم `offset`.
- تغيير الطلبات يمر عبر انتقالات `ordersService` الحالية.
- كل mutation إداري يسجل في `audit_log`.
- لا حذف نهائي أو impersonation في هذه المرحلة.

## Review Focus

- `shopId/orderId` غير متطابقين يجب أن يعيدا 404 دون تسريب بيانات.
- limit سالب أو كبير يجب تطبيعه إلى 1..100.
- حقول متجر غير مسموحة يجب تجاهلها أو رفضها دون حفظها.
- حذف المالك أو تعديل صلاحيات غير معروفة يجب رفضه.
- انتقال طلب غير صالح يجب أن يبقى مرفوضًا.

---

### Task 1: Admin shop details API

**Files:**
- Modify: `server/services/admin.js`
- Modify: `server/routes/admin.js`
- Test: `tests/adminpanel.test.mjs`

- [ ] اكتب اختبارات فاشلة لقراءة وتعديل الحقول البيضاء، رفض المالك، وتسجيل التدقيق.
- [ ] شغّل الاختبارات وتحقق من فشلها بسبب المسارات غير الموجودة.
- [ ] أضف `getShopDetails` و`updateShopDetails` بقائمة حقول بيضاء وتحقق صريح.
- [ ] أضف `GET/PATCH /shops/:id` مع audit.
- [ ] شغّل الاختبار ثم suite كاملة.

### Task 2: Admin team API

**Files:**
- Modify: `server/routes/admin.js`
- Modify: `server/services/admin.js`
- Test: `tests/adminpanel.test.mjs`

- [ ] اكتب اختبارات فاشلة للقائمة والإضافة وتحديث الصلاحيات والحذف، مع منع حذف owner.
- [ ] شغّلها وتحقق من RED.
- [ ] أعد استخدام `shopsService` وأضف طبقة admin تمنع تسريب الأسرار وتتحقق من shopId.
- [ ] أضف routes team مع audit.
- [ ] شغّل الاختبار ثم suite كاملة.

### Task 3: Admin orders API

**Files:**
- Modify: `server/routes/admin.js`
- Modify: `server/services/admin.js`
- Test: `tests/adminpanel.test.mjs`

- [ ] اكتب اختبارات فاشلة للـ pagination والتفاصيل وعزل المتجر وانتقالات الحالة.
- [ ] شغّلها وتحقق من RED.
- [ ] أضف list/detail وaccept/stage باستخدام `ordersService`.
- [ ] سجّل mutations وطبّق حد 100.
- [ ] شغّل الاختبار ثم suite كاملة.

### Task 4: Admin UI

**Files:**
- Modify: `client/src/pages/admin/AdminPanel.tsx`
- Modify: `client/src/lib/i18n.ts`
- Test: `npm run build`

- [ ] أضف اختيار متجر وتبويبات details/team/orders.
- [ ] اربط النماذج بالـ endpoints وأضف تأكيدات للعمليات الحساسة.
- [ ] حافظ على responsive RTL/LTR وحالات loading/error.
- [ ] شغّل build.

### Task 5: Verification

- [ ] شغّل `npm test`.
- [ ] شغّل `npm run build`.
- [ ] شغّل `git diff --check`.
- [ ] راجع العزل وعدم تسريب الأسرار في الاستجابات.
