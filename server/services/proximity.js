'use strict';

/**
 * عرض «قريب منك» (القرب الجغرافي) — إعداد المحل فقط.
 *
 * الموقع نفسه لا يمر من هنا: الخادم يخزّن إحداثيات المحل (مكان عام) ونصف القطر،
 * والزبون يحسب المسافة على جهازه. لا يُرسل موقع الزبون للسيرفر ولا يُخزَّن في أي مكان،
 * ولا يوجد تتبع في الخلفية — العرض يظهر فقط بعد ما الزبون يدوس «شارك موقعي».
 * المتصفح لا يدعم الـ geofencing الحقيقي (اللي بيشتغل والتطبيق مقفول)، فالنسخة دي
 * هي اللي تنفع على الويب فعلًا.
 */

const { HttpError } = require('../lib/errors');
const { asStr, asInt } = require('../lib/validate');
const discounts = require('./discounts');

// نفس الحدود في client/src/lib/proximity.mjs — الاتنين لازم يفضلوا متطابقين
const RADIUS_MIN_M = 50;
const RADIUS_MAX_M = 5000;
const RADIUS_DEFAULT_M = 300;

/** إحداثية واحدة: رقم صالح داخل المدى أو null لو المستخدم مسحها */
function asCoord(v, limit, label) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > limit)
    throw new HttpError(400, 'INVALID_COORD', `${label} غير صحيح`);
  // ٦ خانات عشرية = دقة ~١١ سم، أكتر من كفاية ومش بنخزّن أكتر من اللازم
  return Math.round(n * 1e6) / 1e6;
}

/**
 * دمج إعدادات القرب مع المخزّن والتحقق منها.
 * التفعيل يتطلب إحداثيات محل معروفة، وإلا هيبقى فيه مفتاح شغال بلا أي حسابات.
 */
async function normalizeConfig(db, shopId, input, current) {
  const cur = current && typeof current === 'object' ? current : {};
  const merged = { ...cur, ...(input || {}) };

  const enabled = merged.enabled === true;
  const lat = asCoord(merged.lat, 90, 'خط العرض');
  const lng = asCoord(merged.lng, 180, 'خط الطول');
  if ((lat === null) !== (lng === null))
    throw new HttpError(400, 'INVALID_COORD', 'حدد خط العرض وخط الطول مع بعض أو امسحهم مع بعض');
  if (enabled && lat === null)
    throw new HttpError(400, 'NO_LOCATION', 'حدد موقع المحل الأول عشان تفعّل عرض القريبين');

  const radiusRaw =
    merged.radius_m === undefined || merged.radius_m === null || merged.radius_m === ''
      ? RADIUS_DEFAULT_M
      : merged.radius_m;
  const radius_m = asInt(radiusRaw, { min: RADIUS_MIN_M, max: RADIUS_MAX_M });
  if (!radius_m) throw new HttpError(400, 'INVALID_RADIUS', `نصف القطر بين ${RADIUS_MIN_M} و${RADIUS_MAX_M} متر`);

  const title = asStr(merged.title === null || merged.title === undefined ? '' : String(merged.title), { max: 60 });
  const message = asStr(merged.message === null || merged.message === undefined ? '' : String(merged.message), { max: 160 });

  // كود خصم اختياري يظهر مع العرض — لازم يكون كود حقيقي موجود عند نفس المحل
  let code = null;
  if (merged.code !== undefined && merged.code !== null && String(merged.code).trim() !== '') {
    const raw = discounts.normalizeCode(merged.code);
    try {
      const doc = await discounts.findByCode(db, shopId, raw);
      code = doc.code;
    } catch {
      throw new HttpError(400, 'UNKNOWN_DISCOUNT', 'الكود ده مش من أكواد الخصم بتاعتك — اعمل الكود الأول من قسم الخصومات');
    }
  }

  return {
    enabled,
    lat,
    lng,
    radius_m,
    title: title || null,
    message: message || null,
    code,
  };
}

/**
 * الحقول اللي بتظهر للزبون في المنيو العام.
 * المكان العام للمحل + نص العرض + الكود الاختياري. مفيش أي حاجة عن الزبون هنا.
 */
function publicProjection(shop) {
  const p = shop && shop.proximity;
  if (!p || p.enabled !== true) return null;
  if (typeof p.lat !== 'number' || typeof p.lng !== 'number') return null;
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
  return {
    radius_m: p.radius_m || RADIUS_DEFAULT_M,
    lat: p.lat,
    lng: p.lng,
    title: p.title || null,
    message: p.message || null,
    code: p.code || null,
  };
}

module.exports = {
  RADIUS_MIN_M,
  RADIUS_MAX_M,
  RADIUS_DEFAULT_M,
  normalizeConfig,
  publicProjection,
};
