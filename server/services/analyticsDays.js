'use strict';

/**
 * لقطات التحليلات اليومية — أساس تقليل قراءات صفحة التحليلات.
 *
 * المشكلة: صفحة التحليلات كانت تقرا كل طلبات نافذتين (30 + 30 يومًا) في كل مرة،
 * فمحل بـ50 طلبًا في اليوم = 3000 قراءة لأول فتح بعد كل طلب جديد. على Vercel
 * الكاش في الذاكرة بيموت مع كل نسخة باردة، فالمشكلة كانت بتتكرر كتير.
 *
 * الحل: مستند واحد لكل محل ولكل يوم بالتوقيت المحلي للمحل (`analytics_daily`)،
 * فيه مجاميع اليوم كاملة (إيراد، بقشيش، خصم، ضريبة، حالات، ساعات، فروع، أصناف،
 * تقييمات). قراءة نافذة 30 يومًا بقت 30–60 قراءة مستند صغير بدل آلاف وثائق طلب.
 *
 * الإبطال (invalidation) واضح وقصير:
 *   - أي يوم لسه ممكن يتغيّر (اليوم وأمس) **مايتقراش من لقطة أبدًا** — بيتحسب من
 *     طلباته الحقيقية كل مرة. أي طلب جديد بيتولد بتاريخ «الآن»، فبيقع دايمًا في
 *     اليوم الحيّ، يعني أي طلب جديد بيبطّل النتيجة القديمة تلقائيًا.
 *   - أي لقطة عليها `dirty: true` بتُعاد بناؤها من طلبات يومها فقط (markDayDirty).
 *   - لقطة ليوم قديم بتتوثق بالتوقيت اللي اتبنت بيه؛ تغيير حالة طلب أقدم من يومين
 *     نادر، والمسار اللي بيغيّرها (استعادة نسخة احتياطية) بينادي markDayDirty.
 */

const tzLib = require('../lib/tz');

const COLLECTION = 'analytics_daily';
/** الأيام اللي بتتحسب حيّة دايمًا: النهارده وأمس (تغييرات حالة الصبح على طلبات أمس) */
const LIVE_DAYS = 2;
/** حد أقصى للقراءات المتوازية للمستندات */
const READ_CONCURRENCY = 25;

const DAY = 24 * 60 * 60 * 1000;

function dayId(shopId, date) {
  return `${shopId}__${date}`;
}

/** حالة يوم فارغة */
function emptyDay() {
  return {
    orders: 0,
    cancelled: 0,
    revenue: 0,
    tips: 0,
    discount: 0,
    tax: 0,
    loyalty_discount: 0,
    points: 0,
    status: { pending: 0, preparing: 0, ready: 0, done: 0 },
    hourly: new Array(24).fill(0),
    branches: {},
    items: {},
    ratings: { count: 0, sum: 0, dist: [0, 0, 0, 0, 0] },
  };
}

/** يجمع طلبًا واحدًا في مجاميع يومه (نفس قواعد التحليلات القديمة بالحرف) */
function accumulate(day, o, tz) {
  if (o.status === 'cancelled') {
    day.cancelled += 1;
    return day;
  }
  day.orders += 1;
  day.revenue += o.total || 0;
  day.tips += o.tip || 0;
  day.discount += o.discount_amount || 0;
  day.tax += o.tax_total || 0;
  day.loyalty_discount += o.loyalty_discount || 0;
  day.points += o.points_earned || 0;
  if (day.status[o.status] !== undefined) day.status[o.status] += 1;
  day.hourly[tzLib.zonedParts(o.created_at, tz).hour] += 1;

  const branchKey = o.branch_name || '';
  const branch = day.branches[branchKey] || { orders: 0, revenue: 0 };
  branch.orders += 1;
  branch.revenue += o.total || 0;
  day.branches[branchKey] = branch;

  for (const it of o.items || []) {
    // المفتاح معرّف الصنف لما يكون موجود: تقرير ربحية الأطباق بيربط الوصفة بالصنف
    // بالمعرّف لا بالاسم (الأسماء بتتكرر وبتتغيّر). القديم بالاسم يفضل مقروءًا.
    const key = it.item_id || it.name;
    const item = day.items[key] || { id: it.item_id || null, name: it.name, name_en: it.name_en || null, qty: 0, revenue: 0 };
    if (!item.id && it.item_id) item.id = it.item_id;
    item.qty += it.qty;
    item.revenue += it.line_total || 0;
    day.items[key] = item;
  }

  if (o.rating && o.rating.stars >= 1 && o.rating.stars <= 5) {
    day.ratings.count += 1;
    day.ratings.sum += o.rating.stars;
    day.ratings.dist[o.rating.stars - 1] += 1;
  }
  return day;
}

/** دمج يوم في إجمالي نافذة */
function mergeDay(into, day) {
  into.orders += day.orders || 0;
  into.cancelled += day.cancelled || 0;
  into.revenue += day.revenue || 0;
  into.tips += day.tips || 0;
  into.discount += day.discount || 0;
  into.tax += day.tax || 0;
  into.loyalty_discount += day.loyalty_discount || 0;
  into.points += day.points || 0;
  for (const k of Object.keys(into.status)) into.status[k] += (day.status && day.status[k]) || 0;
  const hourly = day.hourly || [];
  for (let i = 0; i < 24; i += 1) into.hourly[i] += hourly[i] || 0;
  for (const [key, branch] of Object.entries(day.branches || {})) {
    const acc = into.branches[key] || { orders: 0, revenue: 0 };
    acc.orders += branch.orders || 0;
    acc.revenue += branch.revenue || 0;
    into.branches[key] = acc;
  }
  for (const [key, item] of Object.entries(day.items || {})) {
    const acc = into.items[key] || { id: item.id || null, name: item.name, name_en: item.name_en || null, qty: 0, revenue: 0 };
    if (!acc.id && item.id) acc.id = item.id;
    acc.qty += item.qty || 0;
    acc.revenue += item.revenue || 0;
    into.items[key] = acc;
  }
  into.ratings.count += (day.ratings && day.ratings.count) || 0;
  into.ratings.sum += (day.ratings && day.ratings.sum) || 0;
  const dist = (day.ratings && day.ratings.dist) || [];
  for (let i = 0; i < 5; i += 1) into.ratings.dist[i] += dist[i] || 0;
  return into;
}

/** خرائط الفروع/الأصناف: `revenue` → `revenue_minor` عند التخزين وبالعكس عند القراءة */
function minorMap(map) {
  const out = {};
  for (const [key, row] of Object.entries(map || {})) {
    const { revenue, ...rest } = row || {};
    out[key] = { ...rest, revenue_minor: Number(revenue) || 0 };
  }
  return out;
}

function majorMap(map) {
  const out = {};
  for (const [key, row] of Object.entries(map || {})) {
    if (!row || typeof row !== 'object') continue;
    const { revenue_minor, ...rest } = row;
    out[key] = { ...rest, revenue: Number(revenue_minor) || 0 };
  }
  return out;
}

/** وثيقة اللقطة كما تُخزَّن (أرقام صحيحة بالقروش؛ المجموعة غير معروفة لمحوّل المال فبتمر كما هي) */
function toSnapshot(shopId, date, tz, day, now = Date.now()) {
  return {
    id: dayId(shopId, date),
    shop_id: shopId,
    date,
    tz,
    orders: day.orders,
    cancelled: day.cancelled,
    // كل حقل مالي باسمه + `_minor` زي باقي القاعدة: القيمة قروش صحيحة
    revenue_minor: day.revenue,
    tips_minor: day.tips,
    discount_minor: day.discount,
    tax_minor: day.tax,
    loyalty_discount_minor: day.loyalty_discount,
    points: day.points,
    status: { ...day.status },
    hourly: [...day.hourly],
    branches: minorMap(day.branches),
    items: minorMap(day.items),
    ratings: { count: day.ratings.count, sum: day.ratings.sum, dist: [...day.ratings.dist] },
    built_at: now,
  };
}

/** لقطة مخزّنة → يوم قابل للدمج؛ لقطة بتوقيت مختلف بترجع null (المحل غيّر توقيته) */
function fromSnapshot(doc, tz) {
  if (!doc || doc.dirty === true) return null;
  if (doc.tz && doc.tz !== tz) return null;
  const day = emptyDay();
  day.orders = Number(doc.orders) || 0;
  day.cancelled = Number(doc.cancelled) || 0;
  day.revenue = Number(doc.revenue_minor) || 0;
  day.tips = Number(doc.tips_minor) || 0;
  day.discount = Number(doc.discount_minor) || 0;
  day.tax = Number(doc.tax_minor) || 0;
  day.loyalty_discount = Number(doc.loyalty_discount_minor) || 0;
  day.points = Number(doc.points) || 0;
  for (const k of Object.keys(day.status)) day.status[k] = Number(doc.status && doc.status[k]) || 0;
  const hourly = Array.isArray(doc.hourly) ? doc.hourly : [];
  for (let i = 0; i < 24; i += 1) day.hourly[i] = Number(hourly[i]) || 0;
  day.branches = majorMap(doc.branches);
  day.items = majorMap(doc.items);
  const ratings = doc.ratings || {};
  day.ratings.count = Number(ratings.count) || 0;
  day.ratings.sum = Number(ratings.sum) || 0;
  const dist = Array.isArray(ratings.dist) ? ratings.dist : [];
  for (let i = 0; i < 5; i += 1) day.ratings.dist[i] = Number(dist[i]) || 0;
  return day;
}

/**
 * تقويم النافذة بتوقيت المحل: `days` يومًا كاملة تنتهي بالنهارده + نفس العدد قبله،
 * وبداية النافذة الحيّة. الأيام كاملة (لا 24 ساعة متحركة) عشان اللقطات اليومية
 * تطابق الحدود بالحرف — وده كمان اللي بيخلي مجموع السلسلة = الإيراد بالظبط.
 */
function buildCalendar(now, tz, days) {
  const p = tzLib.zonedParts(now, tz);
  const dayAt = (offset) => {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day - offset));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const dd = d.getUTCDate();
    const start = tzLib.zonedToUtc(y, m, dd, 0, 0, tz);
    const n = new Date(Date.UTC(y, m - 1, dd + 1));
    const end = tzLib.zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), 0, 0, tz);
    return { date: tzLib.dayKey(start, tz), start, end, offset };
  };
  const current = [];
  for (let i = days - 1; i >= 0; i -= 1) current.push(dayAt(i));
  const previous = [];
  for (let i = days * 2 - 1; i >= days; i -= 1) previous.push(dayAt(i));
  const liveStart = dayAt(LIVE_DAYS - 1).start;
  return {
    current,
    previous,
    liveStart,
    since: current[0].start,
    prevSince: previous[0].start,
  };
}

/**
 * تقويم مدى صريح `from`..`to` (أيام المحل) — لتقارير الفترة المختارة.
 * نفس شكل `buildCalendar` عشان قارئ اللقطات مايفرقش بينهم: الأيام اللي بدايتها
 * قبل `liveStart` بتتقرا من اللقطات، والباقي بيتحسب حيّ من الطلبات.
 */
function buildRange(now, tz, from, to) {
  const parse = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
  };
  const a = parse(from);
  const b = parse(to);
  if (!a || !b) return null;
  const dayAt = (p) => {
    const start = tzLib.zonedToUtc(p.y, p.m, p.d, 0, 0, tz);
    const n = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
    const end = tzLib.zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), 0, 0, tz);
    return { date: tzLib.dayKey(start, tz), start, end };
  };
  const first = dayAt(a);
  const last = dayAt(b);
  if (!(first.start <= last.start)) return null;
  const days = [];
  let cursor = a;
  for (let i = 0; i < 366; i += 1) {
    const day = dayAt(cursor);
    days.push(day);
    if (day.date >= last.date) break;
    const n = new Date(Date.UTC(cursor.y, cursor.m - 1, cursor.d + 1));
    cursor = { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
  }
  const today = tzLib.zonedParts(now, tz);
  const back = new Date(Date.UTC(today.year, today.month - 1, today.day - (LIVE_DAYS - 1)));
  const liveStart = tzLib.zonedToUtc(back.getUTCFullYear(), back.getUTCMonth() + 1, back.getUTCDate(), 0, 0, tz);
  return {
    days,
    from: days[0].date,
    to: days[days.length - 1].date,
    start: days[0].start,
    end: days[days.length - 1].end,
    liveStart,
  };
}

/** قراءة مستندات لقطات على دفعات صغيرة متوازية */
async function readSnapshots(db, shopId, dates) {
  const out = new Map();
  for (let i = 0; i < dates.length; i += READ_CONCURRENCY) {
    const chunk = dates.slice(i, i + READ_CONCURRENCY);
    const docs = await Promise.all(chunk.map((date) => db.get(COLLECTION, dayId(shopId, date)).catch(() => null)));
    chunk.forEach((date, idx) => out.set(date, docs[idx]));
  }
  return out;
}

/** توزيع طلبات على أيامها بتوقيت المحل */
function groupByDay(rows, tz) {
  const map = new Map();
  for (const o of rows) {
    const key = tzLib.dayKey(o.created_at, tz);
    let day = map.get(key);
    if (!day) {
      day = emptyDay();
      map.set(key, day);
    }
    accumulate(day, o, tz);
  }
  return map;
}

/** تعليم يوم بأنه متغيّر: لقطته هتُعاد من طلباته في أول قراءة تحليلات (بلا قراءة إضافية) */
async function markDayDirty(db, shopId, at, tz = tzLib.DEFAULT_TZ) {
  const date = tzLib.dayKey(at, tz);
  await db.update(COLLECTION, dayId(shopId, date), { dirty: true }).catch(() => {});
}

/** كتابة لقطات الأيام المبنية (بلا انتظار عند الفشل: التحليلات تفضل صح من الذاكرة) */
async function writeSnapshots(db, shopId, tz, built, now = Date.now()) {
  const entries = [...built.entries()];
  for (let i = 0; i < entries.length; i += READ_CONCURRENCY) {
    const chunk = entries.slice(i, i + READ_CONCURRENCY);
    await Promise.all(
      chunk.map(([date, day]) => db.set(COLLECTION, dayId(shopId, date), toSnapshot(shopId, date, tz, day, now)).catch(() => {}))
    );
  }
}

module.exports = {
  COLLECTION,
  LIVE_DAYS,
  DAY,
  dayId,
  emptyDay,
  accumulate,
  mergeDay,
  toSnapshot,
  fromSnapshot,
  buildCalendar,
  buildRange,
  readSnapshots,
  groupByDay,
  writeSnapshots,
  markDayDirty,
};
