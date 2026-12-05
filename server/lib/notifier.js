'use strict';

/**
 * واجهة إشعارات المالك والفريق الموحدة — قنوات مستقلة تُفعَّل بمتغيرات
 * البيئة، وغياب أي قناة يعطلها بصمت دون التأثير على الباقي:
 * - Web Push (VAPID): اشتراكات لكل جهاز في push_subscriptions.
 * - Telegram: بوت — الربط عبر رمز مؤقت يصدره مالك المحل أو لتأكيد نقاط الولاء.
 * قناة WhatsApp Cloud API ملغاة حتى عند وجود مفاتيحها القديمة.
 */
function createNotifier(env, db, sms = null, fetchImpl = null) {
  const smsGateway = sms || require('./sms').createSms(env);
  const telegramToken = env.TELEGRAM_BOT_TOKEN || '';
  let vapid = null;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    try {
      const webpush = require('web-push');
      webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:support@qrmenu.app', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
      vapid = webpush;
    } catch (e) {
      console.error('[notifier] web-push غير متاح:', e.message);
    }
  }

  function orderText(shop, order) {
    return `[${shop.name}] طلب جديد #${String(order.id).slice(-4)} — طاولة ${order.table_number} — ${order.total} ج.م`;
  }

  async function sendTelegram(chatId, text, extra = {}) {
    if (!telegramToken || !chatId) return;
    const f = fetchImpl || fetch;
    try {
      await f(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, ...extra }),
      });
    } catch (e) {
      console.error('[notifier] telegram:', e.message);
    }
  }

  function eventRole(event) {
    return createNotifier.eventRole(event);
  }

  function fallbackRoles(event) {
    return createNotifier.fallbackRoles(event);
  }

  function normalizedRole(role) {
    return role === 'staff' ? 'cashier' : role;
  }

  async function sendPush(shopId, payload, { role, fallback = [], roles = null } = {}) {
    if (!vapid) return;
    let subs = [];
    try {
      subs = await db.query('push_subscriptions', [{ field: 'shop_id', value: shopId }]);
    } catch {
      return;
    }
    const wanted = Array.isArray(roles) && roles.length ? roles : role ? [role, ...fallback] : null;
    let selected = wanted ? subs.filter((sub) => wanted.includes(normalizedRole(sub.role))) : subs;
    if (wanted && !selected.length) selected = subs.filter((sub) => normalizedRole(sub.role) === 'owner');
    await Promise.allSettled(
      selected.map(async (sub) => {
        try {
          await vapid.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload));
        } catch (e) {
          // اشتراك ميت (404/410) → تنظيف
          if (e && (e.statusCode === 404 || e.statusCode === 410)) {
            db.delete('push_subscriptions', sub.id).catch(() => {});
          }
        }
      })
    );
  }

  async function sendSms(to, text) {
    if (!to) return;
    await smsGateway.send(to, text).catch(() => {});
  }

  /** إشعار «طلب جديد» لكل القنوات المتاحة — fire and forget */
  async function orderCreated(shop, order) {
    const text = orderText(shop, order);
    await Promise.allSettled([
      shop.notify_telegram_verified === true ? sendTelegram(shop.notify_telegram_chat_id, text) : Promise.resolve(),
      sendSms(shop.phone, text),
      sendPush(shop.id, { title: shop.name, body: text, tag: `order:${order.id}`, event: 'created', role: 'cashier', url: '/dash' }, { role: eventRole('created'), fallback: fallbackRoles('created') }),
    ]);
  }

  /** نص حالة الطلب بلغة المنيو — أرقام مختصرة (آخر 4 خانات) كما تظهر للكاشير */
  function customerText(shop, order, kind) {
    const no = String(order.id).slice(-4);
    const en = shop.menu_language === 'en';
    if (kind === 'cancelled') {
      return en
        ? `[${shop.name}] Sorry, order #${no} was cancelled${order.cancel_reason ? `: ${order.cancel_reason}` : ''}`
        : `[${shop.name}] نعتذر، تم إلغاء طلبك #${no}${order.cancel_reason ? ` — ${order.cancel_reason}` : ''}`;
    }
    if (kind === 'ready') {
      return en
        ? `[${shop.name}] Your order #${no} is ready — enjoy!`
        : `[${shop.name}] طلبك #${no} جاهز — بالهنا والشفا`;
    }
    return en
      ? `[${shop.name}] Order #${no} accepted — it will be ready in ~${order.eta_minutes} min`
      : `[${shop.name}] تم قبول طلبك #${no} — سيكون جاهزًا خلال ${order.eta_minutes} دقيقة تقريبًا`;
  }

  /** إرسال حالة الطلب للزبون على هاتفه — لا يُرسل شيئًا بلا رقم مسجل */
  async function notifyCustomer(shop, order, kind) {
    const to = order && order.customer_phone;
    if (!to || !shop) return;
    const text = customerText(shop, order, kind);
    await sendSms(to, text);
  }

  /** «تم قبول طلبك بالوقت المتوقع» — تستدعى بعد قبول الكاشير للطلب */
  async function orderAccepted(shop, order) {
    await Promise.allSettled([
      notifyCustomer(shop, order, 'accepted'),
      sendPush(shop.id, { title: shop.name, body: `طلب #${String(order.id).slice(-4)} مقبول — ابدأ التحضير`, tag: `order:${order.id}:accepted`, event: 'accepted', role: 'barista', url: '/dash/kds' }, { role: eventRole('accepted'), fallback: fallbackRoles('accepted') }),
    ]);
  }

  /** نداء الباريستا للويتر والكاشير لاستلام الطلب المجهز فورًا */
  async function baristaPickupCall(shop, order) {
    const no = String(order.id).slice(-4);
    const place = order.table_number ? `ترابيزة ${order.table_number}` : order.service === 'delivery' ? 'توصيل' : 'تيك أواي';
    const text = `[${shop.name}] نداء استلام فوري من الباريستا — طلب #${no} (${place}) جاهز للاستلام والتقديم`;
    await Promise.allSettled([
      shop.notify_telegram_verified === true ? sendTelegram(shop.notify_telegram_chat_id, text) : Promise.resolve(),
      sendPush(
        shop.id,
        { title: shop.name, body: text, tag: `pickup:${order.id}:${Date.now()}`, event: 'pickup_call', role: 'waiter', url: '/dash' },
        { roles: ['waiter', 'cashier', 'owner'] }
      ),
    ]);
  }

  /** تنبيه مخصص يكتبه الباريستا للمدير أو الكاشير بخصوص شيء يحتاج تعديلًا أو متابعة */
  async function baristaNote(shop, alert) {
    const targetRoles = Array.isArray(alert.target_roles) && alert.target_roles.length ? alert.target_roles : ['owner', 'cashier'];
    const sender = alert.sender_name || 'الباريستا';
    const text = `[${shop.name}] تنبيه من ${sender}: ${alert.message}`;
    await Promise.allSettled([
      targetRoles.includes('owner') && shop.notify_telegram_verified === true
        ? sendTelegram(shop.notify_telegram_chat_id, text)
        : Promise.resolve(),
      sendPush(
        shop.id,
        { title: `${shop.name} — تنبيه فريق العمل`, body: `${sender}: ${alert.message}`, tag: `staff-alert:${alert.id}`, event: 'barista_note', role: targetRoles[0], url: '/dash' },
        { roles: targetRoles }
      ),
    ]);
  }

  /** نداء الزبون للويتر من الطاولة */
  async function waiterCalled(shop, call) {
    if (!shop || !call) return;
    const text = `[${shop.name}] ترابيزة ${call.table_number} تطلب الويتر`;
    await sendPush(
      shop.id,
      { title: shop.name, body: text, tag: `waiter:${call.id}`, event: 'waiter_call', role: 'waiter', url: '/dash' },
      { roles: ['waiter', 'cashier', 'owner'] }
    );
  }

  /** «طلبك جاهز» — تستدعى عند تحويل المرحلة إلى جاهز */
  async function orderReady(shop, order) {
    await Promise.allSettled([
      notifyCustomer(shop, order, 'ready'),
      sendPush(shop.id, { title: shop.name, body: `طلب #${String(order.id).slice(-4)} جاهز — اذهب للتسليم`, tag: `order:${order.id}:ready`, event: 'ready', role: 'waiter', url: '/dash/waiter' }, { role: eventRole('ready'), fallback: fallbackRoles('ready') }),
    ]);
  }

  async function orderDone(shop, order) {
    await sendPush(shop.id, { title: shop.name, body: `تم تسليم الطلب #${String(order.id).slice(-4)}`, tag: `order:${order.id}:done`, event: 'done', role: 'cashier', url: '/dash' }, { role: eventRole('done'), fallback: fallbackRoles('done') });
  }

  /** إلغاء الطلب (MISS-01): الزبون عبر SMS إن وُجد رقمه، وصفحة الحالة تعرض السبب */
  async function orderCancelled(shop, order) {
    await notifyCustomer(shop, order, 'cancelled');
  }

  return {
    orderCreated,
    orderCancelled,
    sendTelegram,
    sendSms,
    orderAccepted,
    baristaPickupCall,
    baristaNote,
    waiterCalled,
    orderReady,
    orderDone,
    pushEnabled: !!vapid,
    smsEnabled: !!smsGateway.provider,
    publicKey: env.VAPID_PUBLIC_KEY || null,
  };
}

createNotifier.eventRole = (event) => ({
  created: 'cashier',
  accepted: 'barista',
  pickup_call: 'waiter',
  barista_note: 'owner',
  waiter_call: 'waiter',
  ready: 'waiter',
  done: 'cashier',
})[event] || 'owner';

createNotifier.fallbackRoles = (event) => {
  if (event === 'created') return ['owner'];
  if (event === 'accepted') return ['cashier', 'owner'];
  if (event === 'pickup_call') return ['cashier', 'owner'];
  if (event === 'barista_note') return ['cashier'];
  return ['owner', 'cashier'];
};

module.exports = { createNotifier };
