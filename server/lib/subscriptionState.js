'use strict';

/**
 * حالة اشتراك المحل في مكان واحد — بتقرأها خدمات المحل واللوحة وبوابة القراءة فقط.
 *
 * الحالة:
 *   locked  = مفيش اشتراك ساري (التجربة خلصت أو القفل اليدوي) → **قراءة فقط**، البيانات كلها باقية
 *   trial   = جوه التجربة المجانية
 *   active  = مدفوع وساري
 *
 * مفيش هنا أي حذف ولا تعطيل: انتهاء الفترة بيقفل الكتابة بس، والمحل بيفضل يقرأ
 * بياناته ويشوف اشتراكه ويجدّد.
 */

const DAY = 86400000;

function statusOf(shop, now = Date.now()) {
  if (!shop) return 'locked';
  if (shop.locked) return 'locked';
  if (shop.paid_until && now < shop.paid_until) return 'active';
  if (now < (shop.trial_ends_at || 0)) return 'trial';
  return 'locked';
}

/** أيام متبقية حتى نهاية الفترة الحالية (تجربة أو اشتراك) */
function daysLeft(shop, now = Date.now()) {
  if (!shop) return 0;
  const paidEnd = shop.paid_until && now < shop.paid_until ? shop.paid_until : 0;
  const trialEnd = shop.trial_ends_at || 0;
  const end = Math.max(paidEnd, trialEnd);
  return Math.max(0, Math.ceil((end - now) / DAY));
}

/** الشكل اللي بيتبعت للوحة: الحالة + أيام الفترة + هل الكتابة مقفولة */
function stateOf(shop, now = Date.now()) {
  const status = statusOf(shop, now);
  return {
    status,
    days_left: daysLeft(shop, now),
    read_only: status === 'locked',
    trial_ends_at: shop && shop.trial_ends_at ? shop.trial_ends_at : null,
    paid_until: shop && shop.paid_until ? shop.paid_until : null,
    paid: status === 'active',
  };
}

module.exports = { DAY, statusOf, daysLeft, stateOf };
