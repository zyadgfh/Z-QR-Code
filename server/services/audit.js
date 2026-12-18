'use strict';

const crypto = require('crypto');

/**
 * سجل تدقيق المحل (D8): الإجراءات الحساسة (إعدادات/موظفون/أسعار/فروع/أكواد
 * وأفعال المنصة على المحل) تُسجل خادميًا — عرض للمالك فقط عبر GET /api/shop/audit.
 * لا أسرار ولا توكنات — تفاصيل نصية قصيرة فقط.
 */

async function log(db, member, action, detail, extra = null) {
  try {
    let email = (member && member.email) || null;
    const userId = (member && member.user_id) || null;
    if (!email && userId) {
      const u = await db.get('users', userId);
      email = u ? u.email : null;
    }
    const entry = {
      shop_id: (member && member.shop_id) || null,
      user_id: userId,
      email,
      role: (member && member.role) || null,
      action: String(action).slice(0, 60),
      detail: detail ? String(detail).slice(0, 600) : '',
      created_at: Date.now(),
    };
    // قبل/بعد: بيسمح بمراجعة أي تعديل على إعدادات أو طرق دفع من غير ما نصدّق الواجهة.
    // السقف 1200 حرف لكل جانب، ومفيش أسرار: الأسرار مش بتتخزن في الإعدادات أصلًا.
    if (extra && typeof extra === 'object') {
      if (extra.entity) entry.entity = String(extra.entity).slice(0, 40);
      if (extra.entity_id) entry.entity_id = String(extra.entity_id).slice(0, 80);
      if (extra.before !== undefined) entry.before = String(typeof extra.before === 'string' ? extra.before : JSON.stringify(extra.before)).slice(0, 1200);
      if (extra.after !== undefined) entry.after = String(typeof extra.after === 'string' ? extra.after : JSON.stringify(extra.after)).slice(0, 1200);
    }
    // أي حدث بيحصل أثناء جلسة دعم منتحلة بياخد علامة عليها: مين كان بيعمل الإجراء
    // (الطلب نفسه مش بيتسجل — الجلسة وبدايتها/نهايتها هي المسجلة، راجع services/impersonation.js)
    if (member && member.impersonated_by) {
      entry.impersonated_by = String(member.impersonated_by).slice(0, 160);
      if (member.imp_id) entry.imp_id = String(member.imp_id).slice(0, 80);
    }
    await db.set('audit_log', 'aud_' + crypto.randomUUID(), entry);
  } catch {
    /* التدقيق لا يُسقط الإجراء الأصلي أبدًا */
  }
}

/**
 * آخر أحداث التدقيق للمحل. كان بيقرا سجل التدقيق كله (بيكبر بلا حد) ويرتّب في
 * الذاكرة لكل فتحة صفحة؛ بقى استعلامًا مرتّبًا بحد أقصى 200 وثيقة.
 * محتاج فهرس (shop_id, created_at DESC) في firestore.indexes.json.
 */
async function listForShop(db, shopId, limit = 100) {
  const size = Math.max(1, Math.min(200, limit));
  if (typeof db.queryOrdered === 'function') {
    return db.queryOrdered('audit_log', [{ field: 'shop_id', value: shopId }], {
      orderBy: 'created_at',
      direction: 'desc',
      limit: size,
    });
  }
  const rows = await db.query('audit_log', [{ field: 'shop_id', value: shopId }]);
  return rows.sort((a, b) => b.created_at - a.created_at).slice(0, size);
}

module.exports = { log, listForShop };
