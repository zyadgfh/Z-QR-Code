'use strict';

/**
 * إشعارات الزبون بحالة طلبه (قبول / جاهز / إلغاء) — بلا SMS:
 *   1) Telegram Bot تلقائيًا إن كان الزبون ربط رقمه بالبوت (شاشة الترحيب أو نقاط الولاء).
 *   2) رسالة جاهزة + رابط واتساب (wa.me) يفتحه الكاشير بضغطة ويرسلها من جهازه.
 * صفحة حالة الطلب تعرض الحالة في كل الأحوال.
 */

const loyalty = require('./loyalty');
const orderNumbers = require('../lib/orderNumbers');
const { toE164 } = require('../lib/sms');

const TELEGRAM_TIMEOUT_MS = 5000;
const KINDS = ['accepted', 'ready', 'cancelled'];

function noticeText(kind, shop, order) {
  const no = orderNumbers.labelOf(order);
  const en = shop && shop.menu_language === 'en';
  const name = (shop && shop.name) || '';
  const phone = shop && shop.phone ? (en ? `\nFor questions: ${shop.phone}` : `\nللاستفسار: ${shop.phone}`) : '';
  if (kind === 'accepted') {
    const eta = order.eta_minutes ? (en ? ` It will be ready in about ${order.eta_minutes} min.` : ` سيكون جاهزًا خلال ${order.eta_minutes} دقيقة تقريبًا.`) : '';
    return en ? `${name}\nYour order #${no} has been accepted.${eta}` : `${name}\nتم قبول طلبك رقم ${no}.${eta}`;
  }
  if (kind === 'ready') {
    const where = order.service === 'delivery'
      ? (en ? ' It is on its way to you.' : ' وهو في الطريق إليك.')
      : order.table_number
        ? (en ? ` It will be served to table ${order.table_number}.` : ` سيُقدَّم لك على ترابيزة ${order.table_number}.`)
        : (en ? ' You can pick it up now.' : ' يمكنك استلامه الآن.');
    return en ? `${name}\nYour order #${no} is ready!${where}` : `${name}\nطلبك رقم ${no} جاهز!${where} بالهنا والشفا`;
  }
  const reason = order.cancel_reason ? (en ? `\nReason: ${order.cancel_reason}` : `\nالسبب: ${order.cancel_reason}`) : '';
  return en
    ? `${name}\nSorry, your order #${no} has been cancelled.${reason}${phone}`
    : `${name}\nنعتذر، تم إلغاء طلبك رقم ${no}.${reason}${phone}`;
}

/** رابط واتساب برسالة جاهزة؛ بلا رقم يفتح واتساب ليختار الكاشير جهة الاتصال */
function whatsappUrl(phone, text, env = {}) {
  const cc = env.DEFAULT_COUNTRY_CODE || env.DEFAULT_PHONE_COUNTRY_CODE || '20';
  const digits = phone ? toE164(phone, cc).replace(/\D/g, '') : '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * يرسل إشعار الحالة ويعيد ما يُعرض للكاشير ويُحفظ على الطلب.
 * @returns {{ kind, text, whatsapp_url, telegram: 'sent'|'failed'|'not_linked'|'no_phone'|'not_configured', at }}
 */
async function notify(kind, { db, env = {}, notifier, shop, order }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown notice kind: ${kind}`);
  const text = noticeText(kind, shop, order);
  const out = { kind, text, whatsapp_url: whatsappUrl(order.customer_phone, text, env), telegram: 'not_configured', at: Date.now() };
  if (!notifier || !notifier.telegramEnabled || typeof notifier.sendTelegram !== 'function') return out;
  if (!order.customer_phone) return { ...out, telegram: 'no_phone' };
  const chatId = await loyalty.telegramChatForPhone(db, order.customer_phone, env).catch(() => null);
  if (!chatId) return { ...out, telegram: 'not_linked' };
  let timer;
  const sent = await Promise.race([
    notifier.sendTelegram(chatId, text),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), TELEGRAM_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
  return { ...out, telegram: sent ? 'sent' : 'failed' };
}

/** يرسل ثم يحفظ آخر إشعار على الطلب (customer_notice) ليظهر زر واتساب على بطاقته */
async function notifyAndStore(kind, ctx) {
  const notice = await notify(kind, ctx);
  await ctx.db.update('orders', ctx.order.id, { shop_id: ctx.order.shop_id, customer_notice: notice }).catch(() => {});
  return notice;
}

module.exports = { notify, notifyAndStore, noticeText, whatsappUrl, KINDS };
