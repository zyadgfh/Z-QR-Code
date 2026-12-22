'use strict';

const tzLib = require('./tz');
const { memo } = require('./memo');
const { isSlug } = require('./validate');
const { isBlocked } = require('./subscriptionState');
const shopsService = require('../services/shops');

const TTL_MS = 5 * 60_000;
const HEX = /^#[0-9a-f]{3,8}$/i;

/**
 * بيانات المحل الثابتة اللي مسارات الزبون الكتيرة محتاجاها (عدّاد الفتحات، سجل
 * الزيارات، بيان التطبيق) من كاش النسخة: قراية واحدة كل 5 دقايق لكل محل مش لكل طلب.
 * null = المحل مش موجود أو مؤرشف أو منيوه مقفول.
 */
async function publicShop(db, slug) {
  const key = String(slug || '').toLowerCase();
  if (!isSlug(key)) return null;
  return memo(db, `public-shop:${key}`, TTL_MS, async () => {
    const shop = await shopsService.findBySlug(db, key);
    if (!shop || shop.archived === true || isBlocked(shopsService.statusOf(shop))) return null;
    return {
      id: shop.id,
      slug: key,
      tz: tzLib.shopTz(shop),
      name: String(shop.name || key),
      lang: shop.menu_language === 'en' ? 'en' : 'ar',
      color: HEX.test(String(shop.brand_color || '')) ? shop.brand_color : null,
    };
  });
}

/**
 * بيان تطبيق الويب لمنيو محل. `start_url` من غير رقم ترابيزة عن قصد: الأيقونة بتفضل
 * على الموبايل بعد الزيارة، ولو حفظت الترابيزة هيطلب المرة الجاية على ترابيزة غيره.
 */
function menuManifest(shop) {
  const icon = (size, purpose) => ({ src: `/icons/menu-${purpose === 'maskable' ? 'maskable-' : ''}${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose });
  return {
    id: `/${shop.slug}`,
    name: shop.name,
    lang: shop.lang,
    dir: shop.lang === 'ar' ? 'rtl' : 'ltr',
    start_url: `/${shop.slug}`,
    scope: `/${shop.slug}`,
    display: 'standalone',
    background_color: '#f5f5f7',
    theme_color: shop.color || '#f5f5f7',
    icons: [icon(192, 'any'), icon(512, 'any'), icon(512, 'maskable')],
  };
}

module.exports = { publicShop, menuManifest };
