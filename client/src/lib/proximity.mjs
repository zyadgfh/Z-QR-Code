/**
 * منطق القرب (proximity) — كله على جهاز الزبون.
 *
 * الموقع بيتبعت هنا كإحداثيات لحظية في الذاكرة، المسافة بتتحسب محليًا،
 * والإحداثيات بتتمسح بعد الحساب. مفيش أي نداء شبكة بالموقع ومفيش تخزين،
 * ومفيش تتبع في الخلفية: الحساب بيبدأ بس لما الزبون يدوس «شارك موقعي».
 */

export const RADIUS_MIN_M = 50;
export const RADIUS_MAX_M = 5000;
export const RADIUS_DEFAULT_M = 300;

const EARTH_RADIUS_M = 6371008.8;

export function isValidCoord(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/** مسافة الدائرة العظمى بالأمتار بين نقطتين (haversine) */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * حالة القرب:
 *  - off  : الميزة مقفولة عند المحل، أو مفيش إحداثيات صالحة (مش بنعرض حاجة)
 *  - near : الزبون داخل نصف القطر → يظهر العرض
 *  - far  : بره النطاق → يظهر نص المسافة بس
 */
export function proximityState(proximity, coords) {
  if (!proximity || proximity.enabled === false) return { state: 'off' };
  if (!isValidCoord(proximity.lat, proximity.lng)) return { state: 'off' };
  if (!coords || !isValidCoord(coords.lat, coords.lng)) return { state: 'off' };
  const radius_m =
    Number.isFinite(proximity.radius_m) && proximity.radius_m > 0 ? proximity.radius_m : RADIUS_DEFAULT_M;
  const distance_m = Math.round(haversineMeters(coords.lat, coords.lng, proximity.lat, proximity.lng));
  return { state: distance_m <= radius_m ? 'near' : 'far', distance_m, radius_m };
}

/** مسافة مقروءة للزبون: متر تحت الكيلو (مقرّبة لعشرة)، وكيلومتر فوقها */
export function formatDistance(lang, meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) {
    const m = Math.max(10, Math.round(meters / 10) * 10);
    return lang === 'ar' ? `${m} متر` : `${m} m`;
  }
  const km = meters / 1000;
  const s = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return lang === 'ar' ? `${s} كم` : `${s} km`;
}
