'use strict';

/**
 * عدّاد فتحات منيو الزبون: كل فتحة بتتعد، لكل محل ولكل يوم بتوقيت المحل.
 *
 * التكلفة هي أساس التصميم (حصة Firestore 50 ألف قراءة و20 ألف كتابة في اليوم):
 *   - **صفر قراءات لكل فتحة.** العدّ في ذاكرة النسخة، والكتابة `increment` ذرّية من غير
 *     ما نقرا المستند الأول، وبيانات المحل نفسها (المعرّف والتوقيت) في كاش قصير.
 *   - **كتابة واحدة كحد أقصى كل دقيقة لكل محل** لكل نسخة من الخادم. أول فتحة بتتكتب
 *     فورًا، واللي بعدها بيتجمّع لحد ما الدقيقة تعدّي، وبعدين يتكتب بمؤقت أو مع أول
 *     فتحة تيجي بعدها — الأسبق.
 *   - مستند واحد لكل محل في الشهر (`menu_views/<shopId>__<YYYY-MM>`) جواه خريطة أيام،
 *     فقراءة 30 يومًا = مستندين بدل 30.
 *
 * حدود معروفة: على Vercel النسخة ممكن تتجمّد بين الطلبات فالمؤقت مايشتغلش. الباقي
 * بيتكتب مع أول طلب جديد على نفس النسخة أو عند SIGTERM؛ لو النسخة ماتت فجأة قبلهم،
 * اللي اتجمّع في أقل من دقيقة هو اللي بيضيع.
 */

const tzLib = require('../lib/tz');
const { publicShop } = require('../lib/publicShop');
const analyticsDays = require('./analyticsDays');

const COLLECTION = 'menu_views';
const DEFAULT_FLUSH_MS = 60_000;
const SUMMARY_DAYS = 30;

let flushMs = DEFAULT_FLUSH_MS;
const states = new WeakMap(); // db -> { pending: Map<shopId, Map<date, counts>>, lastFlush: Map<shopId, ts>, timer }
const live = new Set(); // قواعد عليها عدّ معلّق — عشان flushAll عند الإغلاق

function configure({ flushMs: next } = {}) {
  const n = Number(next);
  flushMs = next !== undefined && next !== null && next !== '' && Number.isFinite(n) && n > 0 ? n : DEFAULT_FLUSH_MS;
}

function stateFor(db) {
  let s = states.get(db);
  if (!s) {
    s = { pending: new Map(), lastFlush: new Map(), timer: null };
    states.set(db, s);
  }
  return s;
}

const docId = (shopId, month) => `${shopId}__${month}`;

function addPending(state, shopId, date, views, scans) {
  let days = state.pending.get(shopId);
  if (!days) {
    days = new Map();
    state.pending.set(shopId, days);
  }
  const day = days.get(date) || { views: 0, scans: 0 };
  day.views += views;
  day.scans += scans;
  days.set(date, day);
}

/** كتابة المتجمّع لمحل واحد. الفشل بيرجّع العدّ للذاكرة ويتجرّب تاني الدقيقة الجاية. */
async function flushShop(db, shopId, now = Date.now()) {
  const state = stateFor(db);
  const days = state.pending.get(shopId);
  if (!days) return;
  // قبل أي await: فتحة متزامنة لازم تشوف إن الدقيقة بدأت، وإلا هنكتب مرتين
  state.pending.delete(shopId);
  state.lastFlush.set(shopId, now);
  const months = new Map();
  for (const [date, counts] of days) {
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push([date, counts]);
  }
  for (const [month, entries] of months) {
    const counters = {};
    for (const [date, counts] of entries) {
      const day = date.slice(8, 10);
      if (counts.views) counters[`days.${day}.views`] = counts.views;
      if (counts.scans) counters[`days.${day}.scans`] = counts.scans;
    }
    try {
      await db.increment(COLLECTION, docId(shopId, month), counters, { shop_id: shopId, month, updated_at: now });
    } catch (err) {
      for (const [date, counts] of entries) addPending(state, shopId, date, counts.views, counts.scans);
      console.warn('[menu-views] flush failed, will retry:', String((err && err.message) || err).slice(0, 160));
    }
  }
}

/** يكتب كل محل عدّت عليه الدقيقة، ويظبط المؤقت على أقرب محل لسه مستني */
async function sweep(db, now = Date.now()) {
  const state = stateFor(db);
  const due = [...state.pending.keys()].filter((id) => now - (state.lastFlush.get(id) || 0) >= flushMs);
  await Promise.all(due.map((id) => flushShop(db, id, now)));
  for (const [id, at] of state.lastFlush) {
    if (!state.pending.has(id) && now - at >= flushMs) state.lastFlush.delete(id);
  }
  arm(db, state);
}

function arm(db, state) {
  if (!state.pending.size) {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    live.delete(db);
    return;
  }
  live.add(db);
  if (state.timer) return;
  const next = Math.min(...[...state.pending.keys()].map((id) => (state.lastFlush.get(id) || 0) + flushMs));
  state.timer = setTimeout(() => {
    state.timer = null;
    void sweep(db).catch(() => {});
  }, Math.max(1, next - Date.now()));
  state.timer.unref?.();
}

/**
 * يعدّ فتحة منيو. `scan` = الفتحة من رابط ترابيزة (كود QR) مش من رابط المنيو العام.
 * الوعد بيخلص بعد أي كتابة مستحقة، فالمسار بيستناه قبل الرد (نسخة Vercel بتتجمّد بعده).
 */
async function record(db, slug, { scan = false, now = Date.now() } = {}) {
  const shop = await publicShop(db, slug);
  if (!shop) return false;
  addPending(stateFor(db), shop.id, tzLib.dayKey(now, shop.tz), 1, scan ? 1 : 0);
  await sweep(db, now);
  return true;
}

/** كتابة كل المتجمّع حالًا، بصرف النظر عن الدقيقة — عند إيقاف الخادم بس */
async function flushAll() {
  await Promise.all([...live].map(async (db) => {
    await Promise.all([...stateFor(db).pending.keys()].map((id) => flushShop(db, id)));
  }));
}

/**
 * أرقام صفحة التحليلات: النهارده، وآخر 30 يومًا دايمًا، وسلسلة يومية بطول النافذة المختارة.
 * المتجمّع في ذاكرة النسخة بيتضاف على المقروء، فالرقم مايستناش الكتابة الجاية.
 */
async function summary(db, shopId, { days = SUMMARY_DAYS, tz, now = Date.now() } = {}) {
  const windowDays = Math.max(1, Math.min(365, Math.floor(Number(days) || SUMMARY_DAYS)));
  const dates = analyticsDays.buildCalendar(now, tz, Math.max(windowDays, SUMMARY_DAYS)).current.map((d) => d.date);
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const docs = new Map(await Promise.all(months.map(async (m) => [m, await db.get(COLLECTION, docId(shopId, m))])));
  const pending = stateFor(db).pending.get(shopId);
  const series = dates.map((date) => {
    const doc = docs.get(date.slice(0, 7));
    const saved = (doc && doc.days && doc.days[date.slice(8, 10)]) || {};
    const extra = (pending && pending.get(date)) || {};
    return {
      date,
      views: (Number(saved.views) || 0) + (extra.views || 0),
      scans: (Number(saved.scans) || 0) + (extra.scans || 0),
    };
  });
  const total = (rows) => rows.reduce((a, d) => ({ views: a.views + d.views, scans: a.scans + d.scans }), { views: 0, scans: 0 });
  return {
    today: total(series.slice(-1)),
    last_30_days: total(series.slice(-SUMMARY_DAYS)),
    window: total(series.slice(-windowDays)),
    series: series.slice(-windowDays),
  };
}

module.exports = { COLLECTION, configure, docId, record, sweep, flushAll, summary };
