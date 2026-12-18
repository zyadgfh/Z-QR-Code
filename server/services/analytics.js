'use strict';

/**
 * تحليلات المحل والمنصة (D6) — تُحسب خادميًا من وثائق الطلبات والمحلات الحقيقية
 * في النافذة المطلوبة. لا أرقام مقدّرة: كل مقياس مشتق مباشرة من مجموعات orders.
 * إضافة جولة لوحات القيادة (2026-12-02): سلاسل يومية + مقارنة الفترة السابقة
 * + تحليلات المنصة للوح الأدمن.
 */

const DAY = 24 * 60 * 60 * 1000;

const money = require('../lib/money');
const { withMoneyStore } = require('../db/moneyStore');
const moneyView = require('../lib/moneyView');

const tzLib = require('../lib/tz');
const shopsSvc = require('./shops');
const branchPlans = require('../lib/branchPlans');
const { memo } = require('../lib/memo');
const analyticsDays = require('./analyticsDays');

function dayKey(ts, tz = tzLib.DEFAULT_TZ) {
  return tzLib.dayKey(ts, tz);
}

/**
 * ملخص تحليلي كامل للمحل ضمن آخر `days` يومًا (أيام كاملة بتوقيت المحل).
 * يشمل: series (سلسلة يومية للإيراد والطلبات)، prev (إجمالي النافذة السابقة للمقارنة).
 *
 * المصدر: لقطات يومية (`analytics_daily`) للأيام المقفولة + حساب حيّ لليوم وأمس.
 * قبل كده كانت كل فتحة صفحة تقرا كل طلبات نافذتين كاملتين (D3 في التدقيق).
 */
async function computeShopAnalytics(rawDb, shopId, days, branchId = null) {
  // التحليلات بتقرأ تخزينًا خامًّا ممكن يكون محوّل قروش أو لسه بالجنيه:
  // withMoneyStore بترجع نفس المحوّل لو مغلّف أصلًا، وبتحوّل غيره — فالوحدات
  // مضمونة هنا مهما كان الشكل اللي وصل.
  const db = withMoneyStore(rawDb);
  const windowDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const now = Date.now();
  const shopDoc = await db.get('shops', shopId);
  const tz = tzLib.shopTz(shopDoc);
  const calendar = analyticsDays.buildCalendar(now, tz, windowDays);

  // لقطة اليوم مقسومة بالمحل فقط: تصفية الفرع مش مخزّنة في اللقطة، فبنتحسب حيّة
  if (branchId) {
    const rows = await db.queryOrdered('orders', [
      { field: 'shop_id', value: shopId },
      { field: 'created_at', op: '>=', value: calendar.prevSince },
    ], {});
    const branchRows = rows.filter((o) => o.branch_id === branchId);
    return presentWindow({
      windowDays,
      calendar,
      now,
      current: aggregateRows(branchRows, tz, calendar.current),
      previous: aggregateRows(branchRows, tz, calendar.previous),
      perDay: analyticsDays.groupByDay(branchRows, tz),
    });
  }

  const snapshotDays = [...calendar.previous, ...calendar.current].filter((d) => d.start < calendar.liveStart);
  const snapshots = await analyticsDays.readSnapshots(db, shopId, [...new Set(snapshotDays.map((d) => d.date))]);

  // الأيام اللي لقطتها ناقصة أو معلّمة متغيّرة: تُبنى من طلباتها — استعلام واحد للنطاق كله
  const missing = snapshotDays.filter((d) => !analyticsDays.fromSnapshot(snapshots.get(d.date), tz));
  const built = new Map();
  if (missing.length) {
    const rows = await db.queryOrdered('orders', [
      { field: 'shop_id', value: shopId },
      { field: 'created_at', op: '>=', value: calendar.prevSince },
      { field: 'created_at', op: '<', value: calendar.liveStart },
    ], {});
    const byDay = analyticsDays.groupByDay(rows, tz);
    for (const day of missing) built.set(day.date, byDay.get(day.date) || analyticsDays.emptyDay());
    await analyticsDays.writeSnapshots(db, shopId, tz, built, now);
  }

  // الأيام الحيّة (اليوم وأمس): استعلام واحد محدود، مش لقطة — أي طلب جديد بيظهر فورًا
  const liveRows = await db.queryOrdered('orders', [
    { field: 'shop_id', value: shopId },
    { field: 'created_at', op: '>=', value: calendar.liveStart },
  ], {});
  const liveByDay = analyticsDays.groupByDay(liveRows, tz);

  const dayFor = (d) => {
    if (d.start >= calendar.liveStart) return liveByDay.get(d.date) || analyticsDays.emptyDay();
    return built.get(d.date) || analyticsDays.fromSnapshot(snapshots.get(d.date), tz) || analyticsDays.emptyDay();
  };

  const current = analyticsDays.emptyDay();
  const perDay = new Map();
  for (const d of calendar.current) {
    const day = dayFor(d);
    perDay.set(d.date, day);
    analyticsDays.mergeDay(current, day);
  }
  const previous = analyticsDays.emptyDay();
  for (const d of calendar.previous) analyticsDays.mergeDay(previous, dayFor(d));

  return presentWindow({ windowDays, calendar, now, current, previous, perDay });
}

/** تجميع صفوف طلبات على أيام النافذة (مسار الفرع الواحد) */
function aggregateRows(rows, tz, dayList) {
  const byDay = analyticsDays.groupByDay(rows, tz);
  const total = analyticsDays.emptyDay();
  for (const d of dayList) analyticsDays.mergeDay(total, byDay.get(d.date) || analyticsDays.emptyDay());
  return total;
}

/** شكل الرد كما هو (نفس مفاتيح الرد القديم) */
function presentWindow({ windowDays, calendar, now, current, previous, perDay = new Map() }) {
  const ordersCount = current.orders;
  return {
    days: windowDays,
    orders_count: ordersCount,
    revenue: moneyView.amount(current.revenue),
    avg_basket: ordersCount ? moneyView.amount(money.divRound(current.revenue, ordersCount)) : 0,
    tips_total: moneyView.amount(current.tips),
    discount_total: moneyView.amount(current.discount),
    tax_total: moneyView.amount(current.tax),
    loyalty_discount_total: moneyView.amount(current.loyalty_discount),
    points_earned_total: current.points,
    status_counts: { ...current.status, cancelled: current.cancelled },
    top_items: Object.values(current.items)
      .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
      .slice(0, 8)
      .map((it) => ({ ...it, revenue: moneyView.amount(it.revenue) })),
    hourly: current.hourly,
    branches: Object.entries(current.branches)
      .map(([name, b]) => ({ name: name || null, orders: b.orders, revenue: b.revenue }))
      .sort((a, b) => b.revenue - a.revenue)
      .map((b) => ({ ...b, revenue: moneyView.amount(b.revenue) })),
    ratings: {
      count: current.ratings.count,
      avg: current.ratings.count ? Math.round((current.ratings.sum / current.ratings.count) * 10) / 10 : null,
      dist: current.ratings.dist,
    },
    // إضافات لوحات القيادة: سلسلة يومية + مقارنة الفترة السابقة
    series: calendar.current.map((d) => {
      const day = perDay.get(d.date) || analyticsDays.emptyDay();
      return { date: d.date, ts: d.start, revenue: moneyView.amount(day.revenue), orders: day.orders };
    }),
    prev: {
      days: windowDays,
      orders_count: previous.orders,
      revenue: moneyView.amount(previous.revenue),
      avg_basket: previous.orders ? moneyView.amount(money.divRound(previous.revenue, previous.orders)) : 0,
    },
    generated_at: now,
  };
}

/**
 * ملخص المنصة للوح أدمن المنصة: المحلات بالحالة، سلسلة الإنشاء اليومية،
 * حركة الطلبات على مستوى المنصة، حالة طلبات الاشتراك اليدوية، وMRR تقديري
 * (المحلات النشطة المدفوعة × السعر الشهري الحالي — موسوم كتقدير).
 */
async function computePlatformAnalytics(rawDb, days) {
  const db = withMoneyStore(rawDb);
  const windowDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const now = Date.now();
  const since = now - windowDays * DAY;

  // طلبات الاشتراك: نقرأ المعلّقة فقط (قليلة) ونعدّ الباقي بـ count() بدل قراءة كل الوثائق (PERF-02)
  const countOf = (c, filters) => (typeof db.count === 'function' ? db.count(c, filters) : db.query(c, filters).then((r) => r.length));
  const [shops, orders, pending, approvedCount, rejectedCount, settings] = await Promise.all([
    db.query('shops', []),
    // single-field range filter: served by Firestore's automatic index
    db.query('orders', [{ field: 'created_at', op: '>=', value: since }]),
    db.query('payment_requests', [{ field: 'status', value: 'pending' }]),
    countOf('payment_requests', [{ field: 'status', value: 'approved' }]),
    countOf('payment_requests', [{ field: 'status', value: 'rejected' }]),
    db.get('platform_settings', 'default'),
  ]);

  const monthlyPriceMinor = money.orZero((settings && settings.monthly_price) || 39900);
  const live = shops.filter((s) => s.archived !== true);
  // BUG-05: نفس مصدر الحالة اللي شاشة الأدمن بتستخدمه (shops.statusOf) بدل نسخة تانية هنا
  const statusOf = (s) => shopsSvc.statusOf(s, now);

  // الحالات بقت أربعة (trial/active/grace/suspended)؛ `locked` بيفضل في الرد
  // كاسم قديم لنفس رقم الموقوفين حتى لا تنكسر لوحة قديمة.
  const counts = { total: live.length, active: 0, trial: 0, grace: 0, suspended: 0, locked: 0 };
  const createdSeries = new Map();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    createdSeries.set(dayKey(ts), { date: dayKey(ts), ts, shops: 0 });
  }
  for (const s of live) {
    const st = statusOf(s);
    if (st === 'suspended') counts.suspended += 1;
    else if (st === 'grace') counts.grace += 1;
    else counts[st] = (counts[st] || 0) + 1;
    if (s.created_at) {
      const dk = createdSeries.get(dayKey(s.created_at));
      if (dk) dk.shops += 1;
    }
  }

  counts.locked = counts.suspended; // اسم قديم لنفس الرقم
  const windowOrders = orders.filter((o) => o.created_at >= since && o.status !== 'cancelled');
  let revenue = 0;
  const orderSeries = new Map();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    orderSeries.set(dayKey(ts), { date: dayKey(ts), ts, orders: 0, revenue: 0 });
  }
  for (const o of windowOrders) {
    revenue += o.total || 0;
    const dk = orderSeries.get(dayKey(o.created_at));
    if (dk) {
      dk.orders += 1;
      dk.revenue += o.total || 0;
    }
  }

  const stale24h = pending.filter((p) => now - Number(p.created_at || 0) >= DAY);

  return {
    days: windowDays,
    shops: counts,
    // BUG-05: نفس معادلة الأدمن — مجموع سعر باقة كل فرع للمحلات pro، مش عدد النشطين × سعر واحد
    estimated_mrr: moneyView.amount(
      live.filter((s) => s.plan === 'pro').reduce((sum, s) => sum + (branchPlans.shopMonthlyPrice(s, settings) || 0), 0)
    ),
    monthly_price: moneyView.amount(monthlyPriceMinor),
    shops_created_series: [...createdSeries.values()],
    orders: {
      count: windowOrders.length,
      revenue: moneyView.amount(revenue),
      series: [...orderSeries.values()].map((d) => ({ ...d, revenue: moneyView.amount(d.revenue) })),
    },
    payments: {
      pending: pending.length,
      stale_24h: stale24h.length,
      approved: approvedCount,
      rejected: rejectedCount,
    },
  };
}

/**
 * نسخ مخزنة مؤقتًا (PERF-02 / ARCH-04):
 * - المحل: المفتاح يشمل مؤشر تغيّر طلبات المحل (orders:<shopId>) والدقيقة الحالية، فالنتيجة طازجة دائمًا
 *   ولا يُعاد مسح الطلبات إلا عند تغيّرها فعلًا (قراءة واحدة بدل مئات عند كل فتح/تحديث للوحة).
 * - المنصة: لوحة الأدمن وحده — صلاحية 5 دقائق تكفي وتمنع مسح طلبات كل المنصة مع كل تحديث.
 */
const SHOP_TTL_MS = 60_000;
const PLATFORM_TTL_MS = 5 * 60_000;

async function shopAnalytics(db, shopId, days, branchId = null) {
  const rev = typeof db.getRev === 'function' ? await db.getRev(`orders:${shopId}`).catch(() => null) : null;
  if (!rev) return computeShopAnalytics(db, shopId, days, branchId);
  const minute = Math.floor(Date.now() / 60_000);
  return memo(db, `shop:${shopId}:${days}:${branchId || ''}:${rev}:${minute}`, SHOP_TTL_MS, () => computeShopAnalytics(db, shopId, days, branchId));
}

async function platformAnalytics(db, days) {
  return memo(db, `platform:${days}`, PLATFORM_TTL_MS, () => computePlatformAnalytics(db, days));
}

module.exports = { shopAnalytics, platformAnalytics, computeShopAnalytics, computePlatformAnalytics };
