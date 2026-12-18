'use strict';

const shopStatus = require('../lib/shopStatus');
const shopsService = require('./shops');

/**
 * صفحة صحة المستأجر (المرحلة 3، البند 5): كل حاجة من اللي **متخزن خلاص**.
 *
 * مفيش استطلاع ولا كرون ولا نداء شبكة: بنقرا آخر طلب، آخر نسخة احتياطية ناجحة،
 * حالة ربط تيليجرام، اشتراك البوش، والاشتراك. كل ده لمحل واحد = عدد قراءات
 * صغير وثابت تقريبًا، عشان الصفحة تتفتح من لوحة المنصة بلا ما تاكل الحصة.
 *
 * تعريف «المنيو متاح»: أصناف متاحة > 0 والمحل مش مؤرشف ولا مقفول — نفس الشروط
 * اللي مسار المنيو العام بيستخدمها، مش فحص HTTP للموقع نفسه.
 */

function ageMs(at, now = Date.now()) {
  const t = Number(at) || 0;
  return t > 0 ? Math.max(0, now - t) : null;
}

async function forShop(db, shopId, { ttlMs = 0 } = {}) {
  const shop = await db.get('shops', shopId);
  if (!shop) return null;
  const now = Date.now();

  const [items, lastOrder, backup, pushRows, subscription] = await Promise.all([
    db.query('items', [{ field: 'shop_id', value: shopId }]),
    db.queryOrdered('orders', [{ field: 'shop_id', value: shopId }], { orderBy: 'created_at', direction: 'desc', limit: 1 }),
    db.get('backup_connections', shopId),
    db.query('push_subscriptions', [{ field: 'shop_id', value: shopId }]).catch(() => []),
    shopStatus.subscription(db, shopId, ttlMs),
  ]);

  const available = items.filter((i) => i.available !== false).length;
  const archived = shop.archived === true;
  const locked = shop.locked === true;
  const last = lastOrder[0] || null;

  const pushSubs = (pushRows || []).filter((r) => r && r.shop_id === shopId);
  const telegramChat = shop.telegram_chat_id || null;
  const staffTelegram = (await db
    .query('memberships', [{ field: 'shop_id', value: shopId }])
    .catch(() => []))
    .filter((m) => m && m.telegram_chat_id).length;

  return {
    shop: {
      id: shop.id,
      slug: shop.slug,
      name: shop.name,
      archived,
      locked,
    },
    menu: {
      // قابل للوصول = فيه أصناف متاحة والمحل مش موقوف/مؤرشف
      reachable: !archived && !locked && available > 0,
      items_total: items.length,
      items_available: available,
    },
    orders: {
      last_order_at: last ? last.created_at || null : null,
      last_order_age_ms: last ? ageMs(last.created_at, now) : null,
      last_order_total: last && last.total != null ? last.total : null,
      last_order_status: last ? last.status || null : null,
    },
    backup: {
      connected: Boolean(backup && backup.refresh_token_enc),
      last_success_at: backup ? backup.last_backup_at || null : null,
      last_success_age_ms: backup ? ageMs(backup.last_backup_at, now) : null,
      last_status: backup ? backup.last_status || null : null,
      // نص الخطأ مخزّن للمالك؛ هنا بنقول بس إن فيه خطأ عشان الصفحة تفضل مختصرة
      last_error: backup && backup.last_status === 'error' ? true : false,
    },
    telegram: {
      shop_linked: Boolean(telegramChat),
      linked_at: shop.telegram_linked_at || null,
      staff_linked: staffTelegram,
    },
    push: {
      devices: pushSubs.length,
      subscribed: pushSubs.length > 0,
    },
    subscription: subscription
      ? {
          status: subscription.status,
          plan: subscription.plan || null,
          read_only: Boolean(subscription.read_only),
          paid_until: subscription.paid_until || null,
          trial_ends_at: subscription.trial_ends_at || null,
          days_left: subscription.days_left != null ? subscription.days_left : null,
          grace_until: subscription.grace_until || null,
        }
      : {
          status: shopsService.statusOf(shop),
          plan: shop.plan || shop.plan_id || null,
          read_only: false,
          paid_until: shop.paid_until || null,
          trial_ends_at: shop.trial_ends_at || null,
          days_left: shopsService.daysLeft(shop),
          grace_until: null,
        },
    checked_at: now,
  };
}

/** ملخص سريع لكل المحلات — نفس الحقول بس بلا تفاصيل، لجدول في لوحة المنصة */
async function overview(db, { limit = 50 } = {}) {
  const shops = await db.query('shops', []);
  const rows = [];
  for (const shop of shops.slice(0, limit)) {
    // eslint-disable-next-line no-await-in-loop
    const health = await forShop(db, shop.id);
    if (!health) continue;
    rows.push({
      shop_id: shop.id,
      name: shop.name,
      slug: shop.slug,
      menu_reachable: health.menu.reachable,
      last_order_at: health.orders.last_order_at,
      backup_last_success_at: health.backup.last_success_at,
      telegram_linked: health.telegram.shop_linked || health.telegram.staff_linked > 0,
      push_devices: health.push.devices,
      subscription_status: health.subscription.status,
      read_only: health.subscription.read_only,
    });
  }
  return rows;
}

module.exports = { forShop, overview };
