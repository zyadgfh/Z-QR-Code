'use strict';

/**
 * حالة اشتراك المحل في مكان واحد — بتقرأها خدمات المحل واللوحة وبوابة القراءة فقط.
 *
 * الحالات (المرحلة 3، البند 2):
 *   trial      = جوه التجربة المجانية بتاريخ انتهاء
 *   active     = مدفوع وساري (paid_until في المستقبل)
 *   grace      = الفترة المدفوعة خلصت وفاضل أيام سماح (grace_days من كتالوج المنصة):
 *                المحل **شغال بالكامل** — الكتابة والمنيو العام والطلبات — بس اللوحة
 *                بتعرض شريط عدّ تنازلي بتاريخ انتهاء السماح.
 *   suspended  = بعد السماح (أو قفل يدوي من المنصة) → **قراءة فقط**: البيانات كلها
 *                باقية، والكتابة بترجع 402، والمنيو العام بيقفل.
 *
 * مفيش هنا أي حذف ولا تعطيل: انتهاء الفترة بيقفل الكتابة بس، والمحل بيفضل يقرأ
 * بياناته ويشوف اشتراكه ويجدّد.
 *
 * الحالة **مشتقة** من تواريخ المحل + أيام السماح في الكتالوج، فالقفل بيحصل في
 * لحظته بلا ما يستنى أي كرون. الكرون بيسجل الانتقالات ويبعت الإشعارات فقط.
 */

const planCatalog = require('./planCatalog');

const DAY = 86400000;

/** الحالة اللي فيها الكتابة مقفولة */
const INACTIVE_STATUS = 'suspended';
const STATUSES = ['trial', 'active', 'grace', 'suspended'];

function graceDays() {
  return planCatalog.graceDays();
}

/** نهاية فترة السماح: بعد آخر يوم مدفوع بمقدار أيام السماح */
function graceUntil(shop) {
  const paidUntil = Number(shop && shop.paid_until) || 0;
  if (!paidUntil) return null;
  return paidUntil + graceDays() * DAY;
}

function statusOf(shop, now = Date.now()) {
  if (!shop) return INACTIVE_STATUS;
  if (shop.locked) return INACTIVE_STATUS;
  const paidUntil = Number(shop.paid_until) || 0;
  if (paidUntil) {
    if (now < paidUntil) return 'active';
    const until = graceUntil(shop);
    if (until && now < until) return 'grace';
    return INACTIVE_STATUS;
  }
  if (now < (Number(shop.trial_ends_at) || 0)) return 'trial';
  return INACTIVE_STATUS;
}

/** نهاية الفترة الحالية اللي العدّ بيحسب لها (تجربة / مدفوعة / سماح) */
function periodEnd(shop, now = Date.now()) {
  if (!shop) return 0;
  const paidUntil = Number(shop.paid_until) || 0;
  const trialEnd = Number(shop.trial_ends_at) || 0;
  if (paidUntil && now < paidUntil) return paidUntil;
  if (paidUntil) {
    const until = graceUntil(shop);
    if (until && now < until) return until;
    return paidUntil;
  }
  return trialEnd;
}

/** أيام متبقية حتى نهاية الفترة الحالية (تجربة أو اشتراك أو سماح) */
function daysLeft(shop, now = Date.now()) {
  if (!shop) return 0;
  return Math.max(0, Math.ceil((periodEnd(shop, now) - now) / DAY));
}

/** الشكل اللي بيتبعت للوحة: الحالة + أيام الفترة + هل الكتابة مقفولة + عدّاد السماح */
function stateOf(shop, now = Date.now()) {
  const status = statusOf(shop, now);
  const grace_until = graceUntil(shop);
  return {
    status,
    days_left: daysLeft(shop, now),
    read_only: status === INACTIVE_STATUS,
    trial_ends_at: shop && shop.trial_ends_at ? shop.trial_ends_at : null,
    paid_until: shop && shop.paid_until ? shop.paid_until : null,
    grace_days: graceDays(),
    grace_until,
    grace_days_left: status === 'grace' ? Math.max(0, Math.ceil((grace_until - now) / DAY)) : 0,
    locked_by_admin: Boolean(shop && shop.locked === true),
    paid: status === 'active',
  };
}

function isBlocked(status) {
  return status === INACTIVE_STATUS;
}

module.exports = {
  DAY,
  INACTIVE_STATUS,
  STATUSES,
  graceDays,
  graceUntil,
  periodEnd,
  statusOf,
  daysLeft,
  stateOf,
  isBlocked,
};
