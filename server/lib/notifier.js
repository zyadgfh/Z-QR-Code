'use strict';

/**
 * واجهة إشعارات المالك الموحدة — قنوات مستقلة تُفعَّل بمتغيرات
 * البيئة، وغياب أي قناة يعطلها بصمت دون التأثير على الباقي:
 * - Web Push (VAPID): اشتراكات لكل جهاز في push_subscriptions.
 * - Telegram: بوت — الربط عبر رمز مؤقت يصدره مالك المحل.
 * قناة WhatsApp Cloud API ملغاة حتى عند وجود مفاتيحها القديمة.
 */
function createNotifier(env, db, sms = null) {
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

  async function sendTelegram(chatId, text) {
    if (!telegramToken || !chatId) return;
    try {
      await fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
    } catch (e) {
      console.error('[notifier] telegram:', e.message);
    }
  }

  function eventRole(event) {
    return ({ created: 'cashier', accepted: 'barista', ready: 'waiter', done: 'cashier' })[event] || 'owner';
  }

  function fallbackRoles(event) {
    return event === 'created' ? ['owner'] : event === 'accepted' ? ['cashier', 'owner'] : ['owner', 'cashier'];
  }

  function normalizedRole(role) {
    return role === 'staff' ? 'cashier' : role;
  }

  async function sendPush(shopId, payload, { role, fallback = [] } = {}) {
    if (!vapid) return;
    let subs = [];
    try {
      subs = await db.query('push_subscriptions', [{ field: 'shop_id', value: shopId }]);
    } catch {
      return;
    }
    const wanted = role ? [role, ...fallback] : null;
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

  // واجهة إشعارات حالة الطلب متوافقة مع SMS؛ القناة الافتراضية ملغاة.

  /** نص حالة الطلب بلغة المنيو — أرقام مختصرة (آخر 4 خانات) كما تظهر للكاشير */
  function customerText(shop, order, kind) {
    const no = String(order.id).slice(-4);
    const en = shop.menu_language === 'en';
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

  return {
    orderCreated,
    sendTelegram,
    sendSms,
    orderAccepted,
    orderReady,
    orderDone,
    pushEnabled: !!vapid,
    smsEnabled: !!smsGateway.provider,
    publicKey: env.VAPID_PUBLIC_KEY || null,
  };
}

createNotifier.eventRole = (event) => ({ created: 'cashier', accepted: 'barista', ready: 'waiter', done: 'cashier' })[event] || 'owner';
createNotifier.fallbackRoles = (event) => event === 'created' ? ['owner'] : event === 'accepted' ? ['cashier', 'owner'] : ['owner', 'cashier'];

module.exports = { createNotifier };
