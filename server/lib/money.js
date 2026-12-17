'use strict';

/**
 * المال في المنتج كله أعداد صحيحة بالقروش (minor units). لا كسور عشرية في
 * التخزين ولا في الحساب؛ التحويل للجنيه يحدث عند العرض فقط.
 *
 * ليه: `0.1 + 0.2` في الفاصلة العائمة لا يساوي `0.3`، فكل مجموع وكل تقرير
 * وكل تسوية وردية كان معرّضًا لفروق قرش. القرش عدد صحيح، والجمع والطرح
 * والضرب فيه مضبوطة تمامًا، والقسمة الوحيدة (النسبة، والمتوسط) بتتقرب هنا
 * في مكان واحد بقاعدة واضحة: نصف قرش لفوق.
 */

const MINOR_PER_MAJOR = 100;
/** سقف القيمة الواحدة بالجنيه — نفس سقف `asMoney` القديم، محفوظ كما هو */
const MAX_MAJOR = 100000;
const MAX_MINOR = MAX_MAJOR * MINOR_PER_MAJOR;

/** هل القيمة عدد صحيح آمن بالقروش؟ */
function isMinor(v) {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

function notInteger(v, label) {
  const err = new Error(`money: ${label} ليس عددًا صحيحًا بالقروش (${String(v)})`);
  err.code = 'MONEY_NOT_INTEGER';
  return err;
}

/** يحرس الكتابة: أي مبلغ غير صحيح يُرفض بصوت عالٍ بدل ما يتخزن غلط */
function assertMinor(v, label = 'amount') {
  if (!isMinor(v)) throw notInteger(v, label);
  if (v < -MAX_MINOR || v > MAX_MINOR) {
    const err = new Error(`money: ${label} خارج المدى المسموح (${v})`);
    err.code = 'MONEY_OUT_OF_RANGE';
    throw err;
  }
  return v;
}

/**
 * مدخل العميل (جنيه، بحد أقصى خانتين عشريتين) ← قروش.
 * بيرجع `null` لأي قيمة غير صالحة، تمامًا زي `asMoney` القديم، فالتحقق
 * في الخدمات يفضل زي ما هو: `if (v === null) throw ...`.
 */
function parse(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
    const [whole, frac = ''] = s.split('.');
    const minor = Number(whole) * MINOR_PER_MAJOR + Number((frac + '00').slice(0, 2));
    return minor <= MAX_MINOR ? minor : null;
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_MAJOR) return null;
  const scaled = v * MINOR_PER_MAJOR;
  const rounded = Math.round(scaled);
  // أكثر من خانتين عشريتين = قيمة مش قرش كامل؛ بنرفضها بدل ما نخمّن
  if (Math.abs(scaled - rounded) > 1e-6) return null;
  return rounded;
}

/**
 * قيمة مخزَّنة قديمة (جنيه بفاصلة عائمة) ← قروش. التسامح هنا مقصود:
 * القراءة لازم تفضل شغالة على بيانات ما اترحّلتش بعد.
 */
function fromMajor(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const minor = Math.round(n * MINOR_PER_MAJOR);
  return isMinor(minor) ? minor : null;
}

/** قروش ← جنيه، للعرض على الحدود فقط (واجهة/CSV/فاتورة) */
function toMajor(minor) {
  return assertMinor(minor) / MINOR_PER_MAJOR;
}

/** قروش ← نص بمنزلتين: «60.50» — للطبع والتصدير */
function format(minor) {
  assertMinor(minor);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / MINOR_PER_MAJOR)}.${String(abs % MINOR_PER_MAJOR).padStart(2, '0')}`;
}

/** جمع قروش — بدون أي تقريب، ومحمي من القيم غير الصحيحة */
function sum(list) {
  let total = 0;
  for (const v of list || []) {
    if (v === null || v === undefined) continue;
    total += assertMinor(v);
  }
  return total;
}

/** سعر وحدة × كمية */
function mul(unitMinor, qty) {
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 0) throw notInteger(qty, 'qty');
  return assertMinor(unitMinor) * n;
}

/**
 * قسمة نصف لفوق على أعداد صحيحة كبيرة. الكميات العشرية × المبالغ بالقروش
 * بتخرج عن مدى `Number` الآمن (10^16)، فالحساب هنا بـBigInt والناتج بيرجع رقمًا.
 */
function roundDivBig(n, d) {
  if (d === 0n) return 0n;
  const q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const absR = r < 0n ? -r : r;
  const absD = d < 0n ? -d : d;
  const away = (r > 0n) === (d > 0n);
  return away && absR * 2n >= absD ? q + (d > 0n ? 1n : -1n) : q;
}

/** كمية بثلاث خانات عشرية ← أجزاء من الألف (عدد صحيح)، وإلا خطأ صريح */
function qtyThousandths(qty) {
  const n = typeof qty === 'string' && qty.trim() !== '' ? Number(qty) : qty;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw notInteger(qty, 'qty');
  const t = Math.round(n * 1000);
  if (!Number.isSafeInteger(t)) throw notInteger(qty, 'qty');
  return BigInt(t);
}

/**
 * سعر وحدة × كمية عشرية ← قرش كامل، بتقريب نصف لفوق.
 * `mulQty(320, 0.5)` = 160 قرش. الكمية بتتقرأ بثلاث خانات عشرية زي المخزون.
 */
function mulQty(unitMinor, qty) {
  const total = roundDivBig(BigInt(assertMinor(unitMinor)) * qtyThousandths(qty), 1000n);
  return assertMinor(Number(total), 'qty total');
}

/**
 * متوسط تكلفة الوحدة من قيمة رصيد وكميته: `averageCost(3500, 10)` = 350 قرش.
 * كل المدخلات أعداد صحيحة (قروش وأجزاء من الألف) فمفيش فاصلة عائمة في الطريق.
 */
function averageCost(totalMinor, qty) {
  const q = qtyThousandths(qty);
  if (q === 0n) return 0;
  const unit = roundDivBig(BigInt(assertMinor(totalMinor)) * 1000n, q);
  return assertMinor(Number(unit), 'unit cost');
}

/** قسمة صحيحة مع تقريب نصف لفوق (للمتوسطات) */
function divRound(numerator, denominator) {
  const d = Math.trunc(Number(denominator));
  if (!d) return 0;
  const n = Math.trunc(Number(numerator));
  const q = Math.trunc(n / d);
  const r = n - q * d;
  if (r === 0) return q;
  const away = (r > 0) === (d > 0);
  return away && Math.abs(r) * 2 >= Math.abs(d) ? q + (d > 0 ? 1 : -1) : q;
}

/** قسمة صحيحة لتحت (للنقاط) */
function divFloor(numerator, denominator) {
  const d = Math.trunc(Number(denominator));
  if (!d) return 0;
  const n = Math.trunc(Number(numerator));
  const q = Math.trunc(n / d);
  const r = n - q * d;
  return r !== 0 && (r > 0) !== (d > 0) ? q - 1 : q;
}

/**
 * نسبة من مبلغ: `percent(6000, 12.5)` = 750 قرش.
 * النسبة بتتحوّل لنقاط أساس (12.5% = 1250) فالحساب كله أعداد صحيحة،
 * والتقريب نصف قرش لفوق — نفس سلوك `Math.round` القديم على القيم الموجبة.
 */
function percent(amountMinor, pct) {
  const bp = Math.round(Number(pct) * 100);
  if (!Number.isFinite(bp) || bp < 0) return 0;
  const n = assertMinor(amountMinor) * bp;
  const q = Math.trunc(n / 10000);
  const r = n - q * 10000;
  return r * 2 >= 10000 ? q + 1 : q;
}

/** تقييد بين حدين، وقصّ عند الصفر (المبالغ السالبة غير مسموحة في الطلبات) */
function clamp(value, min, max) {
  const v = assertMinor(value);
  return Math.min(Math.max(v, min), max);
}

/** 0 لو القيمة غير صالحة — للاستخدام في القراءة التسامحية فقط */
function orZero(v) {
  return isMinor(v) ? v : 0;
}

module.exports = {
  MINOR_PER_MAJOR,
  MAX_MAJOR,
  MAX_MINOR,
  isMinor,
  assertMinor,
  parse,
  fromMajor,
  toMajor,
  format,
  sum,
  mul,
  mulQty,
  averageCost,
  qtyThousandths,
  divRound,
  divFloor,
  percent,
  clamp,
  orZero,
};
