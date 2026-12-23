'use strict';

/**
 * الطلبات المجدولة وتنبيه التأخير.
 *
 * الزبون (أو الكاشير) بيحدد وقتًا للطلب. الطلب بيتخزن بحالة `scheduled` ورقمه
 * اليومي بيتاخد وقت الإنشاء، والمطبخ ما بيشوفهوش ولا بيتنبّه له قبل وقته.
 *
 * مفيش عامل خلفي دائم على Vercel (التكلفة صفر)، فالتفعيل بيحصل عند أول نداء من
 * الفريق بعد الوقت: شاشة المطبخ أو قائمة الطلبات بتنادي `sweep`، و`sweep` نفسه
 * مقفول بـ`shop.scheduled_gate` — وقت أقرب حدث — فمعظم النداءات بتقرا وثيقة
 * المحل بس (قراءة واحدة) وما بتعملش أي استعلام.
 *
 * التأخير: طلب فات وقته وما اشتغلش (ما اتحوّلش لـ`pending`) بيتحوّل في أول
 * نداء، وبيتعلّم `late` بعدد الدقايق، وبيتبعت تنبيه للمالك والكاشير مرة واحدة.
 * وطلب اتحوّل في وقته وما اتحمّلش (ما اتحقبلش) خلال فترة السماح بيتنبّه عنه كذلك.
 */

const { HttpError } = require('../lib/errors');

const ORDERS = 'orders';
const DEFAULT_GRACE_MINUTES = 5;
const MIN_LEAD_MINUTES = 5;
const MAX_DAYS = 7;
const MAX_PER_SWEEP = 25;
/** بعد ما مفيش طلبات مجدولة: نعيد الفحص بعد دقيقتين بدل ما نستعلم مع كل نداء */
const IDLE_RECHECK_MS = 120000;
/** نطاق البحث: الطلبات اللي فات وقتها في آخر ٦ ساعات (الأقدم من كده اتعالج أو اتساب) */
const LOOKBACK_MS = 6 * 3600000;

function graceMs(env = process.env) {
  const raw = Number(env && env.SCHEDULED_GRACE_MINUTES);
  const minutes = Number.isFinite(raw) && raw >= 0 ? Math.min(120, Math.floor(raw)) : DEFAULT_GRACE_MINUTES;
  return minutes * 60000;
}

/** وقت الطلب المجدول: بعد ٥ دقائق على الأقل وخلال ٧ أيام، و`null` يعني طلب فوري */
function parseScheduledFor(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(ms)) throw new HttpError(400, 'INVALID_SCHEDULE', 'وقت الطلب المجدول غير صحيح');
  if (ms < now + MIN_LEAD_MINUTES * 60000)
    throw new HttpError(400, 'SCHEDULE_TOO_SOON', 'الطلب المجدول لازم يكون بعد ٥ دقائق على الأقل');
  if (ms > now + MAX_DAYS * 86400000)
    throw new HttpError(400, 'SCHEDULE_TOO_FAR', 'أقصى مدة للحجز المسبق ٧ أيام');
  return ms;
}

/**
 * تفعيل الطلبات اللي جاء وقتها + تنبيه التأخير.
 * يرجع عدّادات صغيرة للاختبار والمراقبة، وما بيرمي أخطاء للراوتر أبدًا:
 * فشل التفعيل ما يمنعش عرض الطلبات.
 */
async function sweep(db, shopId, opts = {}) {
  const now = opts.now || Date.now();
  const grace = opts.grace !== undefined ? opts.grace : graceMs(opts.env);
  const out = { checked: false, activated: 0, late: 0, alerted: 0, next_gate: null };
  try {
    const shop = await db.get('shops', shopId);
    if (!shop || shop.archived === true) return out;
    const gate = Number(shop.scheduled_gate) || 0;
    if (gate && now < gate) return out;
    out.checked = true;

    const rows = await db.query(ORDERS, [
      { field: 'shop_id', value: shopId },
      { field: 'scheduled_for', op: '>=', value: now - LOOKBACK_MS },
      { field: 'scheduled_for', op: '<=', value: now },
    ]);

    const due = rows
      .filter((o) => o && (o.status === 'scheduled' || (o.status === 'pending' && !o.accepted_at)))
      .sort((a, b) => (a.scheduled_for || 0) - (b.scheduled_for || 0))
      .slice(0, MAX_PER_SWEEP);

    const shopDoc = shop;
    for (const row of due) {
      const dueAt = Number(row.scheduled_for) || 0;
      if (row.status === 'scheduled') {
        const lateBy = Math.max(0, now - dueAt - grace);
        const patch = {
          status: 'pending',
          activated_at: now,
          scheduled_state: 'active',
        };
        if (lateBy > 0) {
          patch.late = true;
          patch.late_minutes = Math.floor(lateBy / 60000);
          patch.late_detected_at = now;
        }
        let updated = null;
        try {
          updated = await db.runTransaction(async (tx) => {
            const fresh = await tx.get(ORDERS, row.id);
            if (!fresh || fresh.status !== 'scheduled' || fresh.shop_id !== shopId) return null;
            tx.update(ORDERS, row.id, { shop_id: shopId, ...patch });
            return { ...fresh, ...patch };
          });
        } catch (e) {
          if (typeof opts.log === 'function') opts.log(e);
          continue;
        }
        if (!updated) continue;
        out.activated += 1;
        if (updated.late) out.late += 1;
        if (opts.notifier) {
          const send = updated.late ? opts.notifier.orderLate : opts.notifier.orderCreated;
          if (typeof send === 'function') {
            await send.call(opts.notifier, shopDoc, updated).catch(() => {});
            out.alerted += 1;
          }
        }
        // موبايل التاجر (FCM): الطلب المجدول ما اتبعتش عنه إشعار وقت الإنشاء، فده وقته
        if (opts.merchantNotifications) await opts.merchantNotifications.orderCreated(shopDoc, updated).catch(() => {});
        continue;
      }
      // pending + scheduled + اتأخر في القبول: تنبيه واحد بس
      const lateAt = dueAt + grace;
      if (row.late_alerted_at || now < lateAt) continue;
      const lateMinutes = Math.max(1, Math.floor((now - dueAt) / 60000));
      try {
        await db.update(ORDERS, row.id, { shop_id: shopId, late: true, late_minutes: lateMinutes, late_alerted_at: now });
      } catch (e) {
        if (typeof opts.log === 'function') opts.log(e);
        continue;
      }
      out.late += 1;
      if (opts.notifier && typeof opts.notifier.orderLate === 'function') {
        await opts.notifier.orderLate(shopDoc, { ...row, late: true, late_minutes: lateMinutes }).catch(() => {});
        out.alerted += 1;
      }
    }

    // البوابة الجديدة: أقرب حدث قادم، وإلا إعادة فحص هادئة بعد دقيقتين
    let next = now + IDLE_RECHECK_MS;
    const upcoming = await db.query(ORDERS, [
      { field: 'shop_id', value: shopId },
      { field: 'status', value: 'scheduled' },
      { field: 'scheduled_for', op: '>', value: now },
    ]);
    for (const row of upcoming) {
      const at = Number(row.scheduled_for) || 0;
      if (at > now && at < next) next = at;
    }
    for (const row of rows) {
      if (row.status !== 'pending' || row.accepted_at || row.late_alerted_at) continue;
      const at = (Number(row.scheduled_for) || 0) + grace;
      if (at > now && at < next) next = at;
    }
    out.next_gate = next;
    await db.update('shops', shopId, { scheduled_gate: next }).catch(() => {});
    return out;
  } catch (e) {
    if (typeof opts.log === 'function') opts.log(e);
    return out;
  }
}

module.exports = { sweep, parseScheduledFor, graceMs, ORDERS, DEFAULT_GRACE_MINUTES, MIN_LEAD_MINUTES, MAX_DAYS, IDLE_RECHECK_MS };
