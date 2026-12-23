'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');
const orderNumbers = require('../lib/orderNumbers');

/**
 * إشعارات الموبايل (FCM) لتطبيق التاجر: الطلبات الجديدة وإلغاء الطلب.
 *
 * - الأدوار المستهدفة: owner و cashier فقط. staff والزبون والسوبر أدمن لهم مساراتهم
 *   (السوبر أدمن عبر services/platformNotifications.js كما هو، بلا أي تعديل).
 * - التوكن مربوط بالمحل (shop_id) وبالفرع إن وُجد، ففرع لا ينبّه مالك فرع آخر.
 * - التوكنات تُخزَّن في merchant_fcm_tokens، مجموعة منفصلة عن platform_fcm_tokens.
 */

const MERCHANT_PUSH_ROLES = ['owner', 'cashier'];
const CHANNEL_ID = 'zqr_merchant_alerts';

function orderTitle(kind) {
  if (kind === 'order_cancelled') return 'طلب ملغي';
  return 'طلب جديد';
}

function orderBody(shop, order, kind) {
  const no = orderNumbers.labelOf(order);
  const place = order && order.table_number
    ? `ترابيزة ${order.table_number}`
    : order && order.service === 'delivery'
      ? 'توصيل'
      : order && order.service === 'takeaway'
        ? 'تيك أواي'
        : 'طلب';
  const shopName = (shop && shop.name) || '';
  if (kind === 'order_cancelled') return `${shopName} — طلب #${no} (${place}) اتلغى`;
  const total = order && order.total !== undefined && order.total !== null ? ` — ${order.total}` : '';
  return `${shopName} — طلب جديد #${no} (${place})${total}`;
}

/**
 * الإرسال المرفوض لازم يبان في اللوج: مشروع Firebase مختلف بين السيرفر والتطبيق أو
 * صلاحية ناقصة كانت بتعدّي في صمت. الأكواد والأعداد بس، من غير أي توكن.
 */
function logRejected(results) {
  const counts = new Map();
  for (const result of results) {
    if (result.status !== 'rejected') continue;
    const code = (result.reason && result.reason.code) || 'unknown';
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  for (const [code, count] of counts) {
    console.error(`[merchant notifications] FCM rejected ${count}/${results.length}: ${code}`);
  }
}

function createMerchantNotifications({ db, env = {}, getMessaging = null }) {
  const COLLECTION = 'merchant_fcm_tokens';

  function assertEligibleRole(role) {
    if (!MERCHANT_PUSH_ROLES.includes(role)) {
      throw new HttpError(403, 'ROLE_NOT_ELIGIBLE', 'تنبيهات الطلبات متاحة للمالك والكاشير فقط');
    }
  }

  async function registerToken(shopId, { userId = null, role, branchId = null, token, platform = 'android' } = {}) {
    if (!shopId) throw new HttpError(400, 'SHOP_REQUIRED', 'المحل مطلوب');
    assertEligibleRole(role);
    const clean = String(token || '').trim();
    if (!clean || clean.length < 20 || clean.length > 4096) {
      throw new HttpError(400, 'INVALID_FCM_TOKEN', 'FCM token غير صالح');
    }
    const existing = await db.query(COLLECTION, [{ field: 'token', value: clean }]);
    const doc = existing[0] || { id: crypto.randomUUID(), token: clean, created_at: Date.now() };
    const saved = await db.set(COLLECTION, doc.id, {
      ...doc,
      shop_id: shopId,
      user_id: userId,
      role,
      branch_id: branchId || null,
      platform,
      updated_at: Date.now(),
    });
    return { id: saved.id, platform: saved.platform, updated_at: saved.updated_at };
  }

  async function unregisterToken(shopId, token) {
    const clean = String(token || '').trim();
    if (!shopId || !clean) return { removed: 0 };
    const rows = await db.query(COLLECTION, [{ field: 'token', value: clean }]);
    const mine = rows.filter((row) => row.shop_id === shopId);
    await Promise.all(mine.map((row) => db.delete(COLLECTION, row.id)));
    return { removed: mine.length };
  }

  // توكنات المحل: الأدوار المؤهلة فقط، ومع فلتر فرع اختياري (توكن بلا فرع يصل لكل الفروع)
  async function tokensFor(shopId, branchId = null) {
    if (!shopId) return [];
    const rows = await db.query(COLLECTION, [{ field: 'shop_id', value: shopId }]);
    return rows
      .filter((row) => MERCHANT_PUSH_ROLES.includes(row.role))
      .filter((row) => !branchId || !row.branch_id || row.branch_id === branchId);
  }

  /**
   * إشعار عام لكل توكنات المحل (اشتراك، سماح، تعطيل…). نفس مسار الطلبات بالظبط:
   * بلا اعتمادية Firebase بيرجع {sent:0} بلا فشل، والتوكن الميت بيتنضف.
   */
  async function sendShopNotice(shop, { title, body, data = {}, branchId = null } = {}) {
    if (!env.FIREBASE_SERVICE_ACCOUNT_B64 || !shop || !shop.id) return { sent: 0 };
    if (!title || !body) return { sent: 0 };
    const tokens = await tokensFor(shop.id, branchId);
    if (!tokens.length) return { sent: 0 };
    return sendToTokens(tokens, {
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 400),
      data: { shop_id: String(shop.id), ...Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])) },
    });
  }

  async function sendToShop(shop, order, kind) {
    if (!env.FIREBASE_SERVICE_ACCOUNT_B64 || !shop || !shop.id) return { sent: 0 };
    const tokens = await tokensFor(shop.id, (order && order.branch_id) || null);
    if (!tokens.length) return { sent: 0 };
    const title = orderTitle(kind);
    const body = orderBody(shop, order, kind);
    const data = {
      type: kind,
      shop_id: String(shop.id),
      order_id: String((order && order.id) || ''),
    };
    if (order && order.branch_id) data.branch_id = String(order.branch_id);
    return sendToTokens(tokens, { title, body, data });
  }

  async function sendToTokens(tokens, { title, body, data }) {
    try {
      // getMessaging قابل للحقن حتى يمكن اختبار مسار الإرسال بلا اعتماد على Firebase حقيقي
      const resolveMessaging = getMessaging || require('firebase-admin/messaging').getMessaging;
      const messaging = resolveMessaging();
      const results = await Promise.allSettled(
        tokens.map((row) =>
          messaging.send({
            token: row.token,
            notification: { title, body },
            android: {
              priority: 'high',
              notification: { channelId: CHANNEL_ID, sound: 'default' },
            },
            data,
          })
        )
      );
      logRejected(results);
      // توكن ميت (التطبيق اتشال أو التوكن اتجدد) → تنظيف حتى لا يتكرر الإرسال الفاشل
      await Promise.allSettled(
        results.map((result, index) => {
          const failed = result.status === 'rejected';
          const code = failed && result.reason && result.reason.code;
          const dead = code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token';
          return dead ? db.delete(COLLECTION, tokens[index].id) : Promise.resolve();
        })
      );
      return { sent: results.filter((r) => r.status === 'fulfilled').length };
    } catch (err) {
      console.error('[merchant notifications] FCM unavailable:', err.message);
      return { sent: 0 };
    }
  }

  // fire and forget — الإشعار لا يُسقط الطلب أبدًا
  function orderCreated(shop, order) {
    return sendToShop(shop, order, 'order_new').catch(() => ({ sent: 0 }));
  }

  function orderCancelled(shop, order) {
    return sendToShop(shop, order, 'order_cancelled').catch(() => ({ sent: 0 }));
  }

  return { registerToken, unregisterToken, tokensFor, sendShopNotice, orderCreated, orderCancelled };
}

module.exports = { createMerchantNotifications, MERCHANT_PUSH_ROLES, CHANNEL_ID };
