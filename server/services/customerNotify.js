'use strict';

/**
 * إشعار الزبون بإلغاء طلبه — بلا SMS:
 *   1) Telegram Bot تلقائيًا إن كان الزبون ربط رقمه بالبوت (من شاشة نقاط الولاء).
 *   2) رسالة جاهزة + رابط واتساب (wa.me) يفتحه الكاشير بضغطة ويرسلها من جهازه.
 * صفحة حالة الطلب تعرض الإلغاء وسببه في كل الأحوال.
 */

const loyalty = require('./loyalty');
const { toE164 } = require('../lib/sms');

const TELEGRAM_TIMEOUT_MS = 5000;

function cancelText(shop, order) {
  const no = String(order.id).slice(-4);
  const en = shop && shop.menu_language === 'en';
  const name = (shop && shop.name) || '';
  const reason = order.cancel_reason ? (en ? `\nReason: ${order.cancel_reason}` : `\nالسبب: ${order.cancel_reason}`) : '';
  const phone = shop && shop.phone ? (en ? `\nFor questions: ${shop.phone}` : `\nللاستفسار: ${shop.phone}`) : '';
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
 * @returns {{ text: string, whatsapp_url: string, telegram: 'sent'|'failed'|'not_linked'|'no_phone'|'not_configured' }}
 */
async function orderCancelled({ db, env = {}, notifier, shop, order }) {
  const text = cancelText(shop, order);
  const out = { text, whatsapp_url: whatsappUrl(order.customer_phone, text, env), telegram: 'not_configured' };
  if (!notifier || !notifier.telegramEnabled || typeof notifier.sendTelegram !== 'function') return out;
  if (!order.customer_phone) return { ...out, telegram: 'no_phone' };
  const chatId = await loyalty.telegramChatForPhone(db, order.customer_phone, env).catch(() => null);
  if (!chatId) return { ...out, telegram: 'not_linked' };
  const sent = await Promise.race([
    notifier.sendTelegram(chatId, text),
    new Promise((resolve) => setTimeout(() => resolve(false), TELEGRAM_TIMEOUT_MS).unref?.()),
  ]);
  return { ...out, telegram: sent ? 'sent' : 'failed' };
}

module.exports = { orderCancelled, cancelText, whatsappUrl };
