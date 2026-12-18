'use strict';

/**
 * مسافة بين نقطتين على سطح الأرض — بلا أي مزوّد خارجي ولا مفتاح ولا تكلفة.
 *
 * نستخدم نفس معادلة `client/src/lib/proximity.mjs` بالحرف (هافرساين، نفس نصف
 * قطر الأرض)، فاللي الزبون بيشوفه على جهازه هو نفسه اللي الخادم بيحسبه عند
 * إنشاء الطلب. المنطق هنا للسيرفر فقط: التحقق من نطاق التوصيل.
 */

const EARTH_RADIUS_M = 6371008.8;

/** إحداثية واحدة صالحة؟ */
function isValidCoord(lat, lng) {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/** مسافة الدائرة العظمى بالأمتار بين نقطتين (haversine) */
function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

module.exports = { EARTH_RADIUS_M, isValidCoord, haversineMeters };
