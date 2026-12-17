'use strict';

/**
 * تصدير CSV متدفق لطلبات محل.
 *
 * التصدير القديم كان يقرا لحد 10000 وثيقة طلب في طلب واحد: خطر مهلة 60 ثانية
 * على Vercel، وحصة قراءات كاملة لو اتعمل مرتين. هنا:
 *   1. عدّ النافذة أولًا (قراءة واحدة لكل 1000 مدخل فهرس) — بلا وثائق.
 *   2. لو النافذة أكبر من السقف: 413 صريح برسالة بتقول العدد والسقف.
 *   3. غير كده الملف بيتكتب دفعة بدفعة (500 طلب) على الرد — الذاكرة ثابتة
 *      وأول سطور بتوصل بدري، ولو العميل قفل الاتصال بنبطّل القراءة.
 */
const { HttpError } = require('./errors');
const ordersService = require('../services/orders');
const { ordersCsvHeader, ordersCsvRows } = require('./csv');

async function streamOrdersCsv({ db, env, res, shopId, from, to, branchId }) {
  const { maxRows, batch } = ordersService.exportLimits(env);
  const total = await ordersService.countRange(db, shopId, { from, to, branchId });
  if (total > maxRows) {
    throw new HttpError(
      413,
      'EXPORT_TOO_LARGE',
      `الفترة دي فيها ${total} طلب، وأقصى تصدير في الملف الواحد ${maxRows}. قسّمها على فترات أصغر وجرب تاني.`
    );
  }
  const shopDoc = await db.get('shops', shopId);
  const timeZone = require('./tz').shopTz(shopDoc || {});
  res.set('content-type', 'text/csv; charset=utf-8');
  res.set('content-disposition', `attachment; filename="orders-${shopId}.csv"`);
  res.set('cache-control', 'no-store');
  res.set('x-export-rows', String(total));
  res.write(ordersCsvHeader());
  let aborted = false;
  res.on('close', () => { aborted = true; });
  for await (const rows of ordersService.listRangeBatches(db, shopId, { from, to, branchId, maxRows, batch })) {
    if (aborted) return;
    const lines = ordersCsvRows(rows, { timeZone });
    if (lines.length) res.write('\r\n' + lines.join('\r\n'));
  }
  if (!aborted) res.end();
}

module.exports = { streamOrdersCsv };
