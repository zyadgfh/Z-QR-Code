'use strict';

/**
 * عكس مزايا الطلب عند الإلغاء أو الاسترداد (FUNC-03 + MISS-01):
 * نقاط الولاء المكتسبة/المستبدلة، وعدّاد استخدام كود الخصم.
 *
 * مقسوم لمرحلتين لاحترام عقد معاملات Firestore (كل القراءات قبل أي كتابة):
 *   1) prepare(): خارج المعاملة — يحدد معرّف وثيقة الخصم للطلبات القديمة بلا discount_id.
 *   2) readTx() ثم writeTx(): داخل المعاملة نفسها التي تغيّر حالة الطلب.
 * العلم `benefits_reversed` يمنع العكس مرتين (إلغاء ثم استرداد، أو نقرتان).
 */

const loyalty = require('./loyalty');
const discounts = require('./discounts');

async function prepare(db, order) {
  if (!order || order.benefits_reversed === true || !order.discount_code) return { discountId: order?.discount_id || null };
  if (order.discount_id) return { discountId: order.discount_id };
  try {
    const d = await discounts.findByCode(db, order.shop_id, order.discount_code);
    return { discountId: d ? d.id : null };
  } catch {
    return { discountId: null }; // الكود حُذف — لا عدّاد لإعادته
  }
}

function needsLoyalty(order) {
  const earned = order.loyalty_credited ? order.points_earned || 0 : 0;
  return Boolean(order.customer_phone) && (earned > 0 || (order.loyalty_points_used || 0) > 0);
}

/** القراءات داخل المعاملة — استدعِها قبل أي tx.set/update */
async function readTx(tx, order, prepared, env) {
  if (!order || order.benefits_reversed === true) return null;
  const discount = prepared.discountId ? await tx.get('discounts', prepared.discountId) : null;
  const account = needsLoyalty(order) ? await loyalty.readAccountTx(tx, order.shop_id, order.customer_phone, env) : null;
  return { discount, account };
}

/** الكتابات داخل المعاملة؛ تعيد حقول الطلب الواجب دمجها في تحديثه */
function writeTx(tx, order, state, now = Date.now()) {
  if (!state) return {};
  const { discount, account } = state;
  if (discount && discount.shop_id === order.shop_id && (discount.used_count || 0) > 0) {
    tx.update('discounts', discount.id, { shop_id: order.shop_id, used_count: discount.used_count - 1 });
  }
  const pointsEarned = order.loyalty_credited ? order.points_earned || 0 : 0;
  const pointsUsed = order.loyalty_points_used || 0;
  if (account) {
    loyalty.writeAccountReversalTx(tx, order.shop_id, order.customer_phone, account, { pointsEarned, pointsUsed }, now);
  }
  return { benefits_reversed: true, benefits_reversed_at: now, loyalty_credited: false };
}

module.exports = { prepare, readTx, writeTx };
