'use strict';

const tz = require('./tz');

/**
 * رقم الطلب اليومي لكل فرع (D25).
 *
 * الطلب كان بيتعرف بآخر ٤ حروف من الـUUID: رقمين مختلفين ممكن يتشاركوا نفس اللاحقة،
 * والتذكرة تبقى غامضة للكاشير والزبون. هنا الرقم تسلسلي داخل (المحل + الفرع + اليوم):
 * بيبدأ من ١ كل يوم، وبيتولّد جوه نفس معاملة إنشاء الطلب على وثيقة عدّاد واحدة،
 * فطلبان متزامنان بياخدوا رقمين مختلفين بلا فجوة ولا تكرار.
 *
 * العدّاد وثيقة في `order_counters` بمعرّف `shop__branch__day`، واليوم بحساب
 * توقيت المحل نفسه (مش UTC) عشان الإقفال اليومي يطابق يوم الكافيه.
 */
const COLLECTION = 'order_counters';

/** يوم المحل بصيغة YYYY-MM-DD */
function dayFor(shop, now = Date.now()) {
  return tz.dayKey(now, tz.shopTz(shop));
}

/** معرّف عدّاد الفرع/اليوم — بدون فرع بيبقى الفرع الرئيسي */
function counterId(shopId, branchId, day) {
  return `${shopId}__${branchId || 'main'}__${day}`;
}

/** الرقم اللي الطلب الجديد بياخده: اللي بعد آخر رقم، و١ لو مفيش عدّاد */
function nextSeq(counter) {
  const n = counter && Number(counter.next_seq);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/** الرقم كما يُعرض: الرقم اليومي لو موجود، وإلا آخر ٤ حروف (طلبات قديمة قبل الترقيم) */
function labelOf(order) {
  if (!order) return '';
  const no = Number(order.order_no);
  if (Number.isInteger(no) && no > 0) return String(no);
  return String(order.id || '').slice(-4);
}

module.exports = { COLLECTION, dayFor, counterId, nextSeq, labelOf };
