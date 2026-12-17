'use strict';

/**
 * واجهة إشعارات المالك والفريق الموحدة — قنوات مستقلة تُفعَّل بمتغيرات
 * البيئة، وغياب أي قناة يعطلها بصمت دون التأثير على الباقي:
 * - Web Push (VAPID): اشتراكات لكل جهاز في push_subscriptions.
 * - Telegram: بوت — الربط عبر رمز مؤقت يصدره مالك المحل أو لتأكيد نقاط الولاء.
 * قناة WhatsApp Cloud API ملغاة حتى عند وجود مفاتيحها القديمة.
 */
const orderNumbers = require('./orderNumbers');

// قناة SMS ملغاة بقرار المالك (DEAD-08): لا بوابة ولا إرسال؛ الوسيط الثالث يُتجاهل للتوافق
function createNotifier(env, db, _unused = null, fetchImpl = null) {
  const telegramToken = env.TELEGRAM_BOT_TOKEN || '';
  // مفاتيح VAPID: من env لو موجودة، وإلا مشتقة من JWT_SECRET (مفيش خطوة استضافة)
  const pushKeys = require('./pushKeys').resolve(env);
  // web-push@4 حزمة ESM خالصة: require() منها بيفشل على رانتايم Vercel (ERR_REQUIRE_ESM)،
  // وكان بيقتل قناة Web Push في الإنتاج بصمت. بنحمّلها بـ import() مرة واحدة ونكاش الناتج.
  let vapidPromise = null;
  let vapidState = pushKeys ? 'loading' : 'off';
  const loadVapid = () => {
    if (!pushKeys) return Promise.resolve(null);
    if (!vapidPromise) {
      vapidPromise = import('web-push')
        .then((mod) => {
          const webpush = (mod && mod.default) || mod;
          webpush.setVapidDetails(pushKeys.subject, pushKeys.publicKey, pushKeys.privateKey);
          vapidState = 'ready';
          return webpush;
        })
        .catch((e) => {
          vapidState = 'failed';
          console.error('[notifier] web-push غير متاح:', (e && e.message) || e);
          return null;
        });
    }
    return vapidPromise;
  };
  // نبدأ التحميل مع إنشاء الـ notifier بدل أول إشعار (الإقلاع البارد بيجهّز القناة بدري)
  if (pushKeys) loadVapid();

  function orderText(shop, order) {
    return `[${shop.name}] طلب جديد #${orderNumbers.labelOf(order)} — طاولة ${order.table_number} — ${order.total} ج.م`;
  }

  /** يعيد true فقط عند قبول تيليجرام للرسالة (res.ok) — المستدعون القدامى يتجاهلون القيمة */
  async function sendTelegram(chatId, text, extra = {}) {
    if (!telegramToken || !chatId) return false;
    const f = fetchImpl || fetch;
    try {
      const res = await f(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, ...extra }),
      });
      if (res && res.ok === false) {
        console.error('[notifier] telegram: HTTP', res.status);
        return false;
      }
      return true;
    } catch (e) {
      console.error('[notifier] telegram:', e.message);
      return false;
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
    const vapid = await loadVapid();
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

  /** إشعار «طلب جديد» لكل القنوات المتاحة — fire and forget */
  async function orderCreated(shop, order) {
    const text = orderText(shop, order);
    await Promise.allSettled([
      shop.notify_telegram_verified === true ? sendTelegram(shop.notify_telegram_chat_id, text) : Promise.resolve(),
      sendPush(shop.id, { title: shop.name, body: text, tag: `order:${order.id}`, event: 'created', role: 'cashier', url: '/dash' }, { role: eventRole('created'), fallback: fallbackRoles('created') }),
    ]);
  }

  // إشعارات الزبون (قبول/جاهز/إلغاء) انتقلت إلى services/customerNotify.js:
  // Telegram Bot تلقائيًا + رسالة واتساب جاهزة للكاشير. لا SMS للزبون بعد الآن.

  /** «تم قبول طلبك بالوقت المتوقع» — تستدعى بعد قبول الكاشير للطلب */
  async function orderAccepted(shop, order) {
    await Promise.allSettled([
      sendPush(shop.id, { title: shop.name, body: `طلب #${orderNumbers.labelOf(order)} مقبول — ابدأ التحضير`, tag: `order:${order.id}:accepted`, event: 'accepted', role: 'barista', url: '/dash/kds' }, { role: eventRole('accepted'), fallback: fallbackRoles('accepted') }),
    ]);
  }

  /** نداء الباريستا للويتر والكاشير لاستلام الطلب المجهز فورًا */
  async function baristaPickupCall(shop, order) {
    const no = orderNumbers.labelOf(order);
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
      sendPush(shop.id, { title: shop.name, body: `طلب #${orderNumbers.labelOf(order)} جاهز عند البار — استلمه للتسليم`, tag: `order:${order.id}:ready`, event: 'ready', role: 'waiter', url: '/dash' }, { role: eventRole('ready'), fallback: fallbackRoles('ready') }),
    ]);
  }

  /** تنبيه الطلب المتأخر: طلب مجدول فات وقته وما اشتغلش أو ما اتحمّلش في وقته */
  async function orderLate(shop, order) {
    const no = orderNumbers.labelOf(order);
    const mins = Math.max(1, Math.floor(Number(order.late_minutes) || 0));
    const text = `[${shop.name}] طلب مجدول متأخر — #${no} فات وقته ${mins} دقيقة ولم يبدأ التحضير`;
    await Promise.allSettled([
      shop.notify_telegram_verified === true ? sendTelegram(shop.notify_telegram_chat_id, text) : Promise.resolve(),
      sendPush(shop.id, { title: shop.name, body: text, tag: `late:${order.id}`, event: 'late', role: 'cashier', url: '/dash' }, { roles: ['owner', 'cashier'] }),
    ]);
  }

  async function orderDone(shop, order) {
    await sendPush(shop.id, { title: shop.name, body: `تم تسليم الطلب #${orderNumbers.labelOf(order)}`, tag: `order:${order.id}:done`, event: 'done', role: 'cashier', url: '/dash' }, { role: eventRole('done'), fallback: fallbackRoles('done') });
  }

  return {
    orderCreated,
    orderLate,
    sendTelegram,
    orderAccepted,
    baristaPickupCall,
    baristaNote,
    waiterCalled,
    orderReady,
    orderDone,
    telegramEnabled: !!telegramToken,
    // القناة مفعّلة لو المفاتيح موجودة، وتفضل مفعّلة وهي بتتحمّل؛ بتقفل بس لو التحميل فشل
    get pushEnabled() {
      return Boolean(pushKeys) && vapidState !== 'failed';
    },
    publicKey: pushKeys ? pushKeys.publicKey : null,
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
