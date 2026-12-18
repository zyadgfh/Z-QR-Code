'use strict';

/**
 * مناطق التوصيل ورسومها — إعداد المحل + حسم المنطقة عند الطلب.
 *
 * القواعد اللي الكود ده بيحرسها:
 *  - الرسوم والحد الأدنى أعداد صحيحة بالقروش (minor units) زي باقي المنتج.
 *  - صفر تكلفة: مفيش أي مزوّد خرائط ولا geocoding. المنطقة إما **قائمة أسماء**
 *    (المالك بيكتبها بنفسه) أو **نصف قطر** حوالين إحداثيات المحل اللي عنده
 *    أصلًا في `shop.proximity`، والمسافة بتتحسب على الخادم بمعادلة هافرساين.
 *  - المحل اللي مالوش مناطق بيفضل على الرسوم القديمة المسطحة (`shop.delivery_fee`)
 *    زي ما هو، فمفيش كسر لأي طلب أو اختبار قديم.
 */

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { asStr, asInt, asMinor } = require('../lib/validate');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const geo = require('../lib/geo');

const MAX_ZONES = 12;
const MAX_AREAS_PER_ZONE = 20;
const AREA_MAX_LEN = 40;
const RADIUS_MIN_M = 100;
const RADIUS_MAX_M = 50000;
const FEE_MAX_MAJOR = 1000;
const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;

function newZoneId() {
  return 'dz_' + crypto.randomBytes(6).toString('hex');
}

/**
 * تطبيع اسم المنطقة للمقارنة: تشكيل وتطويل وهمزات وألف مقصورة وتاء مربوطة
 * كلها بتتوحّد، فـ«الجزيرة» و«الجزيره» و« الجَزِيرَة » كلهم نفس المنطقة.
 */
function normalizeAreaName(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** إحداثيات المحل من إعداد القرب (مكان عام، مفيش موقع زبون هنا) */
function shopCenter(shop) {
  const p = shop && shop.proximity;
  if (!p || !geo.isValidCoord(p.lat, p.lng)) return null;
  return { lat: p.lat, lng: p.lng };
}

function centerOf(zone, shop) {
  if (zone && geo.isValidCoord(zone.lat, zone.lng)) return { lat: zone.lat, lng: zone.lng };
  return shopCenter(shop);
}

/** إحداثية من جسم الطلب — رقم صالح داخل المدى أو null */
function readCoord(value, limit) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > limit) return null;
  return Math.round(n * 1e6) / 1e6;
}

/** مناطق المحل المفعّلة — الوحيدة اللي بتدخل الحساب */
function enabledZones(shop) {
  const list = shop && Array.isArray(shop.delivery_zones) ? shop.delivery_zones : [];
  return list.filter((z) => z && typeof z === 'object' && z.enabled !== false);
}

function hasZones(shop) {
  return Boolean(shop && Array.isArray(shop.delivery_zones) && shop.delivery_zones.length);
}

/** رسوم مسطحة قديمة (جنيه على الحدود ← قروش) */
function flatFee(shop) {
  return Math.max(0, money.orZero(shop && shop.delivery_fee));
}

/**
 * تطبيع ومراجعة قائمة المناطق القادمة من اللوحة.
 * `input === null` معناها «امسح المناطق وارجع للرسوم المسطحة».
 */
function normalizeZones(shop, input) {
  if (input === null || input === '') return null;
  if (!Array.isArray(input)) throw new HttpError(400, 'INVALID_ZONES', 'مناطق التوصيل يجب أن تكون قائمة');
  if (input.length > MAX_ZONES) throw new HttpError(400, 'TOO_MANY_ZONES', `أقصى عدد مناطق ${MAX_ZONES}`);

  const center = shopCenter(shop);
  const seenIds = new Set();
  const out = [];

  for (let i = 0; i < input.length; i += 1) {
    const raw = input[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new HttpError(400, 'INVALID_ZONE', `المنطقة رقم ${i + 1} غير صالحة`);

    const name = asStr(raw.name, { min: 1, max: 40 });
    if (!name) throw new HttpError(400, 'INVALID_ZONE_NAME', `اسم المنطقة رقم ${i + 1} مطلوب (حتى 40 حرفًا)`);

    let id = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : null;
    if (!id || seenIds.has(id)) id = newZoneId();
    seenIds.add(id);

    const enabled = raw.enabled !== false;
    const areas = Array.isArray(raw.areas)
      ? raw.areas
          .map((a) => asStr(a, { max: AREA_MAX_LEN }))
          .filter(Boolean)
          .filter((a, idx, all) => all.findIndex((b) => normalizeAreaName(b) === normalizeAreaName(a)) === idx)
      : [];
    if (areas.length > MAX_AREAS_PER_ZONE)
      throw new HttpError(400, 'TOO_MANY_AREAS', `أقصى عدد مناطق فرعية للمنطقة الواحدة ${MAX_AREAS_PER_ZONE}`);

    const kind = raw.kind === 'radius' ? 'radius' : raw.kind === 'areas' ? 'areas' : areas.length ? 'areas' : 'radius';
    if (kind === 'areas' && !areas.length)
      throw new HttpError(400, 'INVALID_ZONE_AREAS', `«${name}»: اكتب اسم منطقة واحد على الأقل`);

    let radius_m = null;
    if (kind === 'radius') {
      radius_m = asInt(raw.radius_m, { min: RADIUS_MIN_M, max: RADIUS_MAX_M });
      if (!radius_m)
        throw new HttpError(400, 'INVALID_ZONE_RADIUS', `«${name}»: نصف القطر بين ${RADIUS_MIN_M} و${RADIUS_MAX_M} متر`);
    }

    const lat = readCoord(raw.lat, 90);
    const lng = readCoord(raw.lng, 180);
    if ((lat === null) !== (lng === null))
      throw new HttpError(400, 'INVALID_COORD', `«${name}»: حدد خط العرض وخط الطول مع بعض أو امسحهم مع بعض`);
    if (kind === 'radius' && enabled && !center && lat === null)
      throw new HttpError(400, 'NO_SHOP_LOCATION', `«${name}»: حدد موقع المحل (خط العرض والطول) أو اكتب مناطق بالأسماء`);

    const fee = asMinor(raw.fee === undefined || raw.fee === null || raw.fee === '' ? 0 : raw.fee);
    if (fee === null || fee < 0 || fee > FEE_MAX_MAJOR * money.MINOR_PER_MAJOR)
      throw new HttpError(400, 'INVALID_FEE', `«${name}»: رسوم التوصيل بين 0 و${FEE_MAX_MAJOR}`);

    const minOrderRaw = raw.min_order === undefined || raw.min_order === null || raw.min_order === '' ? 0 : raw.min_order;
    const min_order = asMinor(minOrderRaw);
    if (min_order === null || min_order < 0)
      throw new HttpError(400, 'INVALID_MIN_ORDER', `«${name}»: الحد الأدنى للطلب غير صحيح`);

    const eta_minutes = asInt(raw.eta_minutes, { min: 0, max: 300 });

    out.push({
      id,
      name,
      kind,
      enabled,
      areas: kind === 'areas' ? areas : [],
      radius_m: kind === 'radius' ? radius_m : null,
      lat,
      lng,
      fee,
      min_order,
      eta_minutes: eta_minutes || null,
      sort: out.length,
    });
  }

  return out;
}

/** شكل المناطق للزبون: أسماء ورسوم بس، بلا إحداثيات داخلية أو حسابات */
function publicProjection(shop) {
  const all = shop && Array.isArray(shop.delivery_zones) ? shop.delivery_zones : [];
  const zones = enabledZones(shop);
  return {
    // flat = المحل لسه على رسوم واحدة مسطحة؛ zones = بيدير مناطق
    mode: all.length ? 'zones' : 'flat',
    // مناطق متعرّفة ومقفولة كلها = التوصيل مقفول
    enabled: all.length ? zones.length > 0 : true,
    flat_fee: moneyView.amount(flatFee(shop)),
    zones: zones.map((z) => ({
      id: z.id,
      name: z.name,
      kind: z.kind,
      areas: Array.isArray(z.areas) ? z.areas : [],
      fee: moneyView.amount(money.orZero(z.fee)),
      min_order: moneyView.amount(money.orZero(z.min_order)),
      eta_minutes: z.eta_minutes || null,
    })),
  };
}

function amountLabel(minor, shop) {
  const currency = (shop && shop.currency) || 'EGP';
  return `${moneyView.amount(minor)} ${currency === 'EGP' ? 'ج.م' : currency}`;
}

function zoneById(shop, id) {
  return enabledZones(shop).find((z) => z.id === id) || null;
}

/**
 * حسم منطقة الطلب: بالمنطقة المكتوبة، أو بالإحداثيات (أقرب منطقة نصف قطر
 * بتغطي الموقع)، أو بمنطقة واحدة مفعّلة. وبيتحقق من الحد الأدنى.
 *
 * بيرجع { zone, fee, area } — و`zone = null` معناها رسوم مسطحة قديمة.
 */
function resolveForOrder(shop, payload = {}, { subtotal = 0 } = {}) {
  const all = shop && Array.isArray(shop.delivery_zones) ? shop.delivery_zones : [];
  if (!all.length) return { zone: null, fee: flatFee(shop), area: null };

  const zones = enabledZones(shop);
  if (!zones.length) throw new HttpError(409, 'DELIVERY_CLOSED', 'التوصيل غير متاح حاليًا — جرّب التيك أواي');

  const areaRaw = asStr(payload.delivery_area, { max: AREA_MAX_LEN }) || '';
  const areaKey = normalizeAreaName(areaRaw);
  const lat = readCoord(payload.delivery_lat, 90);
  const lng = readCoord(payload.delivery_lng, 180);
  const wantedId = typeof payload.delivery_zone_id === 'string' ? payload.delivery_zone_id.trim() : '';

  let zone = null;
  let area = areaRaw ? areaRaw : null;

  // 1) منطقة مكتوبة بالاسم — الحالة الأدق
  if (areaKey) {
    zone = zones.find((z) => z.kind === 'areas' && (z.areas || []).some((a) => normalizeAreaName(a) === areaKey)) || null;
    if (zone) area = (zone.areas || []).find((a) => normalizeAreaName(a) === areaKey) || areaRaw;
  }

  // 2) إحداثيات الزبون — أقرب منطقة نصف قطر بتغطيه
  if (!zone && lat !== null && lng !== null) {
    let best = null;
    let bestRadius = Infinity;
    let nearest = null;
    let nearestDistance = Infinity;
    for (const z of zones) {
      if (z.kind !== 'radius' || !z.radius_m) continue;
      const center = centerOf(z, shop);
      if (!center) continue;
      const d = geo.haversineMeters(lat, lng, center.lat, center.lng);
      if (d < nearestDistance) {
        nearestDistance = d;
        nearest = z;
      }
      if (d <= z.radius_m && z.radius_m < bestRadius) {
        best = z;
        bestRadius = z.radius_m;
      }
    }
    if (best) zone = best;
    else if (nearest) {
      throw new HttpError(
        400,
        'DELIVERY_OUT_OF_RANGE',
        `موقعك خارج نطاق التوصيل — أقرب منطقة «${nearest.name}» بتغطي حتى ${nearest.radius_m} متر`
      );
    }
  }

  // 3) منطقة صريحة من القائمة
  if (!zone && wantedId) {
    zone = zoneById(shop, wantedId);
    if (!zone) throw new HttpError(400, 'INVALID_ZONE', 'منطقة التوصيل غير معروفة');
  }

  // 4) منطقة وحيدة بلا اختيار: بناخدها بدل ما نزعّل الزبون بسؤال
  if (!zone && !areaKey && lat === null && zones.length === 1) zone = zones[0];

  if (!zone) {
    if (areaKey)
      throw new HttpError(400, 'DELIVERY_OUT_OF_RANGE', `منطقة «${areaRaw}» خارج نطاق التوصيل — اختر منطقة من القائمة`);
    if (zones.some((z) => z.kind === 'radius') && lat === null && lng === null)
      throw new HttpError(400, 'DELIVERY_LOCATION_REQUIRED', 'شارك موقعك أو اكتب اسم منطقتك عشان نحسب التوصيل');
    throw new HttpError(400, 'DELIVERY_ZONE_REQUIRED', 'اختر منطقة التوصيل الأول');
  }

  // منطقة بنصف قطر بلا إحداثيات = مفيش طريقة نتأكد إن الزبون جواها
  if (zone.kind === 'radius' && lat === null && lng === null && !areaKey) {
    const center = centerOf(zone, shop);
    if (center) throw new HttpError(400, 'DELIVERY_LOCATION_REQUIRED', 'شارك موقعك عشان نتأكد إنك داخل نطاق التوصيل');
  }

  const fee = Math.max(0, money.orZero(zone.fee));
  const minOrder = Math.max(0, money.orZero(zone.min_order));
  if (minOrder > 0 && subtotal < minOrder) {
    throw new HttpError(
      400,
      'DELIVERY_MIN_ORDER',
      `الحد الأدنى للتوصيل في «${zone.name}» ${amountLabel(minOrder, shop)} — أضف أصنافًا بقيمة ${amountLabel(minOrder - subtotal, shop)}`
    );
  }

  return { zone, fee, area: area || null };
}

module.exports = {
  MAX_ZONES,
  MAX_AREAS_PER_ZONE,
  RADIUS_MIN_M,
  RADIUS_MAX_M,
  newZoneId,
  normalizeAreaName,
  normalizeZones,
  publicProjection,
  enabledZones,
  hasZones,
  flatFee,
  resolveForOrder,
};
