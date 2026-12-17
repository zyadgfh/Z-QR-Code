'use strict';

const { HttpError } = require('./errors');
const { asStr } = require('./validate');

/**
 * محطات التحضير: المطبخ والبار محطتان مدمجتان، وللمحل أن يضيف محطات بأسماء يختارها
 * (مشويات، فرن، حلويات…). كل صنف بيتنسب لمحطة، وشاشة التحضير والتذكرة بيتفلتروا بالمحطة،
 * فالشاي مش بيروح لطابعة المطبخ.
 *
 * المحطة بتتخزن على وثيقة المحل في `stations` (قائمة id/name/name_en)، والصنف بيحمل `station`
 * بمعرّف المحطة. لو الصنف مالوش محطة أو محطته اتشالت، بيرجع للمحطة الافتراضية (الأولى في القائمة).
 */
const BUILTIN = Object.freeze([
  { id: 'kitchen', name: 'المطبخ', name_en: 'Kitchen' },
  { id: 'bar', name: 'البار', name_en: 'Bar' },
]);

const MAX_STATIONS = 12;
/** معرّف المحطة بيدخل في الـAPI والتذاكر: حروف إنجليزية صغيرة وأرقام وشرطات، ويبدأ بحرف */
const ID_RE = /^[a-z][a-z0-9_-]{0,23}$/;

const copy = (s) => ({ id: s.id, name: s.name, name_en: s.name_en || null, target_minutes: s.target_minutes || null });

/** الدقايق المستهدفة للمحطة: 1..120، أو null يعني الافتراضي (15) */
function targetMinutes(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1 || n > 120) return null;
  return n;
}

/** قائمة محطات المحل — المدمجة لو مفيش تخصيص، ومضمونة غير فارغة دائمًا */
function listOf(shop) {
  const raw = shop && Array.isArray(shop.stations) ? shop.stations : null;
  if (!raw || !raw.length) return BUILTIN.map(copy);
  const out = [];
  for (const s of raw) {
    if (!s || typeof s.id !== 'string' || !ID_RE.test(s.id)) continue;
    if (out.some((x) => x.id === s.id)) continue;
    const builtin = BUILTIN.find((b) => b.id === s.id);
    const name = asStr(s.name, { max: 40 }) || (builtin && builtin.name) || s.id;
    const name_en = asStr(s.name_en, { max: 40 }) || (builtin && builtin.name_en) || null;
    out.push({ id: s.id, name, name_en, target_minutes: targetMinutes(s.target_minutes) });
  }
  return out.length ? out : BUILTIN.map(copy);
}

function ids(shop) {
  return listOf(shop).map((s) => s.id);
}

function has(shop, id) {
  return typeof id === 'string' && ids(shop).includes(id);
}

/** المحطة الافتراضية: الأولى في القائمة (المطبخ ما لم يغيّرها المحل) */
function defaultId(shop) {
  return listOf(shop)[0].id;
}

/** محطة الصنف الفعلية: قيمة الصنف لو لسه موجودة في قائمة المحل، وإلا الافتراضية */
function effective(shop, station) {
  return has(shop, station) ? station : defaultId(shop);
}

function label(shop, id, lang = 'ar') {
  const hit = listOf(shop).find((s) => s.id === id);
  if (!hit) return String(id || '');
  return lang === 'en' ? hit.name_en || hit.name : hit.name;
}

/** تحقق وتطبيع قائمة محطات جاية من الإعدادات — أي خلل بيترفض كله بدل ما يتخزن نصّه */
function normalize(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_STATIONS)
    throw new HttpError(400, 'INVALID_STATIONS', `المحطات: من 1 إلى ${MAX_STATIONS} محطة`);
  const out = [];
  for (const raw of input) {
    const id = asStr(raw && raw.id, { max: 24 });
    if (!id || !ID_RE.test(id))
      throw new HttpError(400, 'INVALID_STATION_ID', 'معرّف المحطة: حروف إنجليزية صغيرة وأرقام و(- أو _)، ويبدأ بحرف');
    if (out.some((s) => s.id === id))
      throw new HttpError(400, 'DUPLICATE_STATION', 'فيه محطة مكررة بنفس المعرّف');
    const name = asStr(raw && raw.name, { max: 40, min: 1 });
    if (!name) throw new HttpError(400, 'INVALID_STATION_NAME', 'اسم المحطة مطلوب');
    const name_en = asStr(raw && raw.name_en, { max: 40 });
    const target = raw && raw.target_minutes;
    const mins = target === undefined || target === null || target === '' ? null : targetMinutes(target);
    if (target !== undefined && target !== null && target !== '' && mins === null)
      throw new HttpError(400, 'INVALID_STATION_TARGET', 'زمن تحضير المحطة لازم يكون من 1 إلى 120 دقيقة');
    out.push({ id, name, name_en: name_en || null, target_minutes: mins });
  }
  return out;
}

module.exports = { BUILTIN, MAX_STATIONS, listOf, ids, has, defaultId, effective, label, normalize, targetMinutes };
