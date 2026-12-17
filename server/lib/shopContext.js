'use strict';

const { HttpError } = require('./errors');
const authCache = require('./authCache');

/**
 * اختيار المحل للطلب الواحد (عزل المستأجرين).
 *
 * المصدر الوحيد للحقيقة هو العضوية: العضوية اللي في هيدر `x-shop-id` لو المستخدم
 * بعتها، أو العضوية الوحيدة لو عنده محل واحد بس. صاحب أكتر من محل **لازم** يختار
 * صراحة — مفيش «أول عضوية» هنا، لأن الاختيار الصامت معناه إنه بيقرا أو بيكتب على
 * محل تاني من غير ما يحس. والعضوية الموقوفة ما بتفتحش أي حاجة.
 */
async function membershipsFor(db, userId) {
  let { value: mems, cached } = await authCache.getMemberships(db, userId);
  if (!mems.length && cached) mems = (await authCache.getMemberships(db, userId, { fresh: true })).value;
  return mems;
}

/** العضوية النشطة المطلوبة، أو خطأ واضح — لا رجوع صامت لأول عضوية */
async function resolveMember(db, req, user) {
  const mems = await membershipsFor(db, user && user.id);
  const active = mems.filter((m) => m && m.active !== false);
  if (!active.length) {
    if (!mems.length) throw new HttpError(403, 'NO_SHOP', 'لا يوجد محل مرتبط بهذا الحساب');
    throw new HttpError(403, 'MEMBERSHIP_INACTIVE', 'العضوية موقوفة — تواصل مع مالك المحل');
  }
  const wanted = String((req.get && req.get('x-shop-id')) || '').trim();
  if (wanted) {
    const hit = active.find((m) => m.shop_id === wanted);
    if (!hit) throw new HttpError(403, 'NO_ACCESS_TO_SHOP', 'لا تملك عضوية في هذا المحل');
    return hit;
  }
  if (active.length > 1)
    throw new HttpError(400, 'SHOP_REQUIRED', 'عندك أكتر من محل — اختار المحل اللي بتشتغل عليه الأول');
  return active[0];
}

module.exports = { resolveMember, membershipsFor };
