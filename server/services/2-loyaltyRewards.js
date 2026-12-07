'use strict';

/**
 * تنبيه حد المكافأة (F-17+): عندما يصل رصيد الزبون إلى حد المكافأة (٣٠ نقطة افتراضيًا،
 * وقابل للتغيير لكل كافيه) يُرسل إشعار تيليجرام لمالك المحل والكاشير، فيه اسم الزبون
 * ورقمه ونقاطه، ورسالة جاهزة يبعتها المالك للزبون، ورابط فتح شاشة أكواد الخصم.
 *
 * الإرسال يقع خارج معاملة الطلب: تعثر تيليجرام لا يُفشل الطلب ولا يُنقص نقاطًا.
 * التنبيه يُسجَّل مرة واحدة لكل وصول للحد؛ يُعاد ضبطه إذا نزل الرصيد تحت الحد
 * (استبدال نقاط أو إلغاء طلب) أو تغيّر حد المكافأة.
 */

const loyalty = require('./loyalty');
const seo = require('../lib/seo');
const { whatsappUrl } = require('./customerNotify');

const ALERT_TIMEOUT_MS = 1500;

/** حد المكافأة الفعّال — صفر يعني معطّل */
function thresholdOf(cfg) {
  const n = Number(cfg && cfg.reward_threshold);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** شاشة أكواد الخصم في لوحة التحكم — مع تعبئة رقم الزبون مسبقًا إن أمكن */
function discountsUrl(env = {}, phone = null) {
  const base = seo.baseUrl(env || {});
  const query = phone ? `?phone=${encodeURIComponent(phone)}` : '';
  return `${base}/dash/discounts${query}`;
}

/** الرسالة الجاهزة التي يبعتها المالك للزبون (الكود يضعه المالك بعد إنشائه) */
function customerMessage(shop, { customerName, points, threshold }) {
  const name = customerName || ((shop && shop.menu_language === 'en') ? 'dear customer' : 'عميلنا العزيز');
  const shopName = (shop && shop.name) || '';
  return `أهلاً ${name}، مبروك! رصيدك وصل ${points} نقطة في ${shopName} (حد المكافأة ${threshold} نقطة). كود خصمك: [الكود] — استخدمه في طلبك الجاي.`;
}

function alertText(shop, { customerName, phone, points, threshold, env, cfg }) {
  const ready = customerMessage(shop, { customerName, points, threshold });
  const value = Number(cfg && cfg.redeem_value) > 0 ? Number(cfg.redeem_value) : 1;
  const currency = (shop && shop.currency) || 'EGP';
  const lines = [
    `[${(shop && shop.name) || ''}] زبون وصل حد المكافأة`,
    `الاسم: ${customerName || 'بدون اسم'}`,
    `الموبايل: ${phone}`,
    `النقاط: ${points} (حد المكافأة ${threshold} نقطة، قيمة النقطة ${value} ${currency})`,
    '',
    'رسالة جاهزة تبعتها للزبون:',
    ready,
    '',
    'اعمل كود الخصم من لوحة التحكم:',
    discountsUrl(env, phone),
    '',
    `واتساب مباشر للزبون: ${whatsappUrl(phone, ready, env || {})}`,
  ];
  return lines.join('\n');
}

/**
 * محادثات تيليجرام المستهدفة: محادثة المحل الموثقة (المالك) + كل مالك/كاشير
 * ربط تيليجرام بحسابه من لوحة التحكم.
 */
async function telegramTargets(db, shop) {
  const ids = new Set();
  if (shop && shop.notify_telegram_verified === true && shop.notify_telegram_chat_id) {
    ids.add(String(shop.notify_telegram_chat_id));
  }
  try {
    const rows = await db.query('memberships', [{ field: 'shop_id', value: shop.id }]);
    for (const m of rows) {
      if (m.active === false) continue;
      const role = m.role === 'staff' ? 'cashier' : m.role;
      if (role !== 'owner' && role !== 'cashier') continue;
      if (m.telegram_verified === true && m.telegram_chat_id) ids.add(String(m.telegram_chat_id));
    }
  } catch {
    // قراءة العضويات ليست حرجة: محادثة المحل تكفي للتنبيه
  }
  return [...ids];
}

/**
 * يسجّل التنبيه مرة واحدة عند الوصول للحد ويُرسله.
 * @returns {Promise<null|{id, points, threshold, targets, delivered, results}>}
 */
async function notifyThreshold({ db, env = process.env, notifier, shop, phone, customerName }) {
  if (!shop || !shop.id || !phone) return null;
  const cfg = await loyalty.getConfig(db, shop);
  const threshold = thresholdOf(cfg);
  if (!cfg.enabled || !threshold) return null;

  // حجز التنبيه داخل معاملة: طلبان متزامنان لا يبعتان إشعارين
  const claim = await db.runTransaction(async (tx) => {
    const accState = await loyalty.readAccountTx(tx, shop.id, phone, env);
    const points = Math.max(0, Math.floor(accState.doc.points || 0));
    if (points < threshold) {
      if (accState.exists && accState.doc.reward_alerted === true) {
        tx.set('loyalty_accounts', accState.canonicalId, { ...accState.doc, reward_alerted: false, reward_threshold_sent: null });
      }
      return { send: false };
    }
    if (accState.doc.reward_alerted === true && Number(accState.doc.reward_threshold_sent) === threshold) {
      return { send: false };
    }
    tx.set('loyalty_accounts', accState.canonicalId, {
      ...accState.doc,
      reward_alerted: true,
      reward_threshold_sent: threshold,
      reward_alerted_at: Date.now(),
    });
    return { send: true, points };
  });
  if (!claim.send) return null;

  const text = alertText(shop, { customerName, phone, points: claim.points, threshold, env, cfg });
  const targets = await telegramTargets(db, shop);
  const results = [];
  if (notifier && typeof notifier.sendTelegram === 'function') {
    for (const chatId of targets) {
      const sent = await notifier.sendTelegram(chatId, text).catch(() => false);
      results.push({ chat_id: chatId, sent: sent === true });
    }
  }

  const record = {
    id: `lra_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    shop_id: shop.id,
    phone,
    customer_name: customerName || null,
    points: claim.points,
    threshold,
    targets: targets.length,
    delivered: results.filter((r) => r.sent).length,
    created_at: Date.now(),
  };
  await db.set('loyalty_reward_alerts', record.id, record).catch(() => {});
  return { ...record, results };
}

/** نسخة لا تُفشل الطلب: مهلة قصيرة ولا ترمي أخطاء */
async function notifyThresholdSafely(ctx) {
  let timer;
  try {
    return await Promise.race([
      notifyThreshold(ctx),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), ALERT_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    console.error('[loyalty reward] notify failed:', (e && e.message) || e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { notifyThreshold, notifyThresholdSafely, alertText, customerMessage, discountsUrl, thresholdOf };
