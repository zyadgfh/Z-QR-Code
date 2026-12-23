'use strict';

/**
 * دورة حياة الاشتراك (المرحلة 3، البند 2): trial → active → grace → suspended.
 *
 * الحالة نفسها **مشتقة** من تواريخ المحل في lib/subscriptionState، فالقفل والفتح
 * بيحصلوا في لحظتهم بلا كرون. الملف ده بيعمل الحاجتين اللي محتاجين تشغيلًا:
 *
 *   1. **تسجيل الانتقالات**: بيقارن الحالة الحالية بالمخزنة على وثيقة المحل
 *      (`subscription_state`)، ولو اتغيرت بيكتب حدثًا في `subscription_events`
 *      ويحدّث الحالة المخزنة. التشغيل مرتين متتاليتين مش بيكتب حدثًا تاني.
 *   2. **الإشعارات**: رسالة واحدة لكل انتقال (تجربة خلصت، دخل السماح، السماح خلص،
 *      رجع نشط بعد دفعة) + تذكيرات قبل النهاية. القنوات هي الموجودة أصلًا:
 *      تيليجرام المحل (لو مربوط) وFCM لتطبيق التاجر — الاتنين بتكلفة صفر.
 *
 * مفيش إشعار متكرر: كل انتقال بيتبعت مرة واحدة، والتذكيرات مرة واحدة في اليوم.
 */

const crypto = require('crypto');

const subscriptionState = require('../lib/subscriptionState');
const planCatalog = require('../lib/planCatalog');

const EVENTS = 'subscription_events';
const DAY = 86400000;
const TRIAL_REMINDER_DAYS = 3;
const GRACE_REMINDER_DAYS = 1;

const STATUS_LABEL = {
  trial: 'تجربة',
  active: 'مفعّل',
  grace: 'فترة سماح',
  suspended: 'موقوف',
};

function fmtDate(ms) {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** يوم القاهرة كرقم — لضمان تذكير واحد في اليوم مهما تكرر التشغيل */
function dayStamp(now) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    return parts;
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

/** نص الإشعار لكل انتقال — عربي، قصير، وقابل للتنفيذ */
function transitionMessage(shop, from, to, state) {
  const name = (shop && shop.name) || '';
  if (to === 'grace') {
    const left = state.grace_days_left;
    return {
      title: `${name} — انتهت فترة الاشتراك`,
      body: `اشتراكك خلص. عندك ${left} ${left === 1 ? 'يوم' : 'أيام'} سماح لحد ${fmtDate(state.grace_until)}، والمحل شغال بالكامل. بعد التاريخ ده اللوحة تتحول للقراءة فقط.`,
    };
  }
  if (to === 'suspended') {
    if (state.locked_by_admin) {
      return {
        title: `${name} — المحل مقفول من المنصة`,
        body: 'الحساب مقفول يدويًا من فريق المنصة. بياناتك محفوظة، وكلّم الدعم لمعرفة السبب.',
      };
    }
    return {
      title: `${name} — اللوحة بقت للقراءة فقط`,
      body: 'انتهت فترة السماح — اللوحة بقت للقراءة فقط. البيانات كلها موجودة، والكتابة ترجع تفتح أول ما الدفعة تتسجل. حوّل قيمة الاشتراك وارفع الإثبات.',
    };
  }
  if (to === 'active') {
    return {
      title: `${name} — الاشتراك اتفعّل`,
      body: `تم تفعيل الاشتراك لحد ${fmtDate(state.paid_until)}. الكتابة والمنيو شغالين عادي.`,
    };
  }
  if (to === 'trial') {
    return {
      title: `${name} — التجربة بدأت`,
      body: `تجربتك المجانية شغالة لحد ${fmtDate(state.trial_ends_at)}.`,
    };
  }
  return { title: `${name} — حالة الاشتراك اتغيرت`, body: `الحالة بقت: ${STATUS_LABEL[to] || to}` };
}

function reminderMessage(shop, kind, state) {
  const name = (shop && shop.name) || '';
  if (kind === 'trial_ending') {
    const n = state.days_left;
    return {
      title: `${name} — التجربة قربت تخلص`,
      body: `فاضل ${n} ${n === 1 ? 'يوم' : 'أيام'} على نهاية التجربة (${fmtDate(state.trial_ends_at)}). فعّل الاشتراك عشان المنيو والطلبات يفضلوا شغالين.`,
    };
  }
  return {
    title: `${name} — آخر يوم سماح`,
    body: `فاضل ${state.grace_days_left} ${state.grace_days_left === 1 ? 'يوم' : 'أيام'} على نهاية فترة السماح (${fmtDate(state.grace_until)}). بعدها اللوحة تتحول للقراءة فقط.`,
  };
}

/**
 * إرسال إشعار واحد للمحل: تيليجرام (لو مربوط ومؤكد) + FCM للتطبيق.
 * القناتين best-effort: أي فشل بيتسجل وما بيمنعش الباقي ولا بيرجع خطأ للمستدعي.
 */
async function notify(ctx, shop, message, meta = {}) {
  const out = { telegram: false, fcm: 0 };
  if (!ctx || !shop) return out;
  const { notifier, merchantNotifications } = ctx;
  const text = `[${shop.name}] ${message.body}`;
  if (notifier && typeof notifier.sendTelegram === 'function' && shop.notify_telegram_verified === true && shop.notify_telegram_chat_id) {
    try {
      out.telegram = await notifier.sendTelegram(shop.notify_telegram_chat_id, text);
    } catch {
      out.telegram = false;
    }
  }
  if (merchantNotifications && typeof merchantNotifications.sendShopNotice === 'function') {
    try {
      const sent = await merchantNotifications.sendShopNotice(shop, {
        title: message.title,
        body: message.body,
        data: { type: 'subscription', kind: meta.kind || 'transition', status: meta.status || '' },
      });
      out.fcm = (sent && sent.sent) || 0;
    } catch {
      out.fcm = 0;
    }
  }
  return out;
}

async function writeEvent(db, shop, { kind, from, to, state, now, note }) {
  const id = 'sub_' + crypto.randomUUID();
  const row = {
    id,
    shop_id: shop.id,
    kind,
    from: from || null,
    to: to || null,
    plan: (shop && shop.plan) || null,
    paid_until: state.paid_until || null,
    trial_ends_at: state.trial_ends_at || null,
    grace_until: state.grace_until || null,
    days_left: state.days_left,
    note: note || '',
    created_at: now,
  };
  try {
    await db.set(EVENTS, id, row);
  } catch {
    /* سجل الأحداث لا يُسقط التشغيل */
  }
  return row;
}

/**
 * تشغيل الدورة: بيمشي على المحلات غير المؤرشفة، بيسجل أي انتقال، بيبعت إشعاراته،
 * وبيبعت تذكيرات النهاية. بيرجع ملخصًا للتشغيل (يظهر في رد الكرون/اللوحة).
 */
async function sweep(ctx, { now = Date.now(), notify: shouldNotify = true } = {}) {
  const { db, env } = ctx;
  await planCatalog.ensure(db, env);
  const summary = { at: now, scanned: 0, transitions: [], reminders: 0, notices: 0, errors: [] };
  let shops = [];
  try {
    shops = await db.query('shops', []);
  } catch (err) {
    // تفاصيل الخطأ في السجل فقط — الملخص يخرج في رد الكرون/اللوحة
    require('../lib/monitor').logServerError('subscription:sweep-query', err);
    summary.errors.push('SWEEP_QUERY_FAILED');
    return summary;
  }

  for (const shop of shops) {
    if (!shop || shop.archived === true) continue;
    summary.scanned += 1;
    try {
      const state = subscriptionState.stateOf(shop, now);
      const previous = typeof shop.subscription_state === 'string' ? shop.subscription_state : null;

      if (state.status !== previous) {
        const event = await writeEvent(db, shop, { kind: 'transition', from: previous, to: state.status, state, now });
        await db.update('shops', shop.id, {
          subscription_state: state.status,
          subscription_state_at: now,
        });
        summary.transitions.push({ shop_id: shop.id, from: previous, to: state.status, at: now });
        if (shouldNotify) {
          const message = transitionMessage(shop, previous, state.status, state);
          const sent = await notify(ctx, shop, message, { kind: 'transition', status: state.status });
          if (sent.telegram || sent.fcm) summary.notices += 1;
        }
        void event;
        continue; // الانتقال أهم من التذكير، والتذكير بيجي في تشغيل تالي
      }

      // تذكيرات النهاية: مرة واحدة في اليوم لكل نوع
      const stamp = dayStamp(now);
      const reminders = { ...(shop.subscription_reminders || {}) };
      let kind = null;
      if (state.status === 'trial' && state.days_left <= TRIAL_REMINDER_DAYS) kind = 'trial_ending';
      else if (state.status === 'grace' && state.grace_days_left <= GRACE_REMINDER_DAYS) kind = 'grace_ending';
      if (!kind) continue;
      if (reminders[kind] === stamp) continue;
      reminders[kind] = stamp;
      await db.update('shops', shop.id, { subscription_reminders: reminders });
      await writeEvent(db, shop, { kind: 'reminder', from: state.status, to: state.status, state, now, note: kind });
      summary.reminders += 1;
      if (shouldNotify) {
        const sent = await notify(ctx, shop, reminderMessage(shop, kind, state), { kind, status: state.status });
        if (sent.telegram || sent.fcm) summary.notices += 1;
      }
    } catch (err) {
      require('../lib/monitor').logServerError(`subscription:shop:${shop.id}`, err);
      summary.errors.push(`${shop.id}: SHOP_SWEEP_FAILED`);
    }
  }
  return summary;
}

/**
 * إشعار «الاشتراك اتفعّل» بعد تسجيل دفعة أو تمديد. الحالة بتتحدث هنا كمان
 * (مش بس في الكرون) عشان لو المحل كان موقوف يرجع نشط في نفس اللحظة.
 */
async function paymentRecorded(ctx, shopId, { paidUntil, months } = {}) {
  if (!ctx || !ctx.db || !shopId) return { notified: false };
  const db = ctx.db;
  try {
    await planCatalog.ensure(db, ctx.env || {});
    const shop = await db.get('shops', shopId);
    if (!shop) return { notified: false };
    const now = Date.now();
    const state = subscriptionState.stateOf(shop, now);
    const previous = typeof shop.subscription_state === 'string' ? shop.subscription_state : null;
    await db.update('shops', shopId, {
      subscription_state: state.status,
      subscription_state_at: now,
      subscription_reminders: {},
    });
    if (state.status !== previous) {
      await writeEvent(db, shop, { kind: 'transition', from: previous, to: state.status, state, now, note: 'payment' });
    }
    const message = {
      title: `${shop.name} — الاشتراك اتفعّل`,
      body: `تم تسجيل دفعة ${months ? `${months} شهر ` : ''}وتفعيل الاشتراك لحد ${fmtDate(paidUntil || state.paid_until)}. الكتابة والمنيو شغالين عادي.`,
    };
    const sent = await notify(ctx, shop, message, { kind: 'payment', status: state.status });
    return { notified: Boolean(sent.telegram || sent.fcm), status: state.status };
  } catch (err) {
    require('../lib/monitor').logServerError('subscription:payment-recorded', err);
    return { notified: false, error: 'NOTIFY_FAILED' };
  }
}

async function listEvents(db, shopId, limit = 50) {
  const rows = await db.query(EVENTS, [{ field: 'shop_id', value: shopId }]);
  return rows
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

module.exports = {
  EVENTS,
  TRIAL_REMINDER_DAYS,
  GRACE_REMINDER_DAYS,
  STATUS_LABEL,
  sweep,
  paymentRecorded,
  listEvents,
  transitionMessage,
  reminderMessage,
  dayStamp,
};
