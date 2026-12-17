'use strict';

/**
 * تقرير الفترة: مبيعات + استهلاك المخزون + ربحية الأطباق، على لقطات يومية.
 *
 * المصدر:
 *   - المبيعات: لقطات `analytics_daily` للأيام المقفولة، واليوم وأمس حيّان من
 *     طلباتهما (نفس قاعدة `analyticsDays`: اليوم اللي ممكن يتغيّر مايتقراش من لقطة).
 *     فالفتحة الواحدة بتقرا مستند لكل يوم، مش كل طلبات الفترة.
 *   - استهلاك المخزون: `stock_moves` جوه الفترة (حركة الطلب ناقص الاسترجاع،
 *     والهالك منفصل)، ومقيَّم بتكلفة الوحدة الحالية — يعني «بقيمة النهارده»،
 *     ومكتوب كده صراحة في الرد (`value_basis`).
 *   - ربحية الأطباق: كمية وإيراد كل صنف من نفس اللقطات، والتكلفة من الوصفة ×
 *     تكلفة المواد الحالية. الصنف اللي مالوش وصفة بيطلع `has_recipe: false`
 *     و`margin: null` مع سبب واضح — مش صفر يتحسب كأنه ربح كامل.
 *
 * كل الأرقام قروش صحيحة جوّه، والجنيه على الحدود فقط (`moneyView`).
 */

const { HttpError } = require('../lib/errors');
const plans = require('../lib/plans');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const tzLib = require('../lib/tz');
const analyticsDays = require('./analyticsDays');

const MAX_DAYS = 366;

function parseDay(s, label) {
  const text = typeof s === 'string' ? s.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new HttpError(400, 'INVALID_DATE', `${label} غير صحيح (YYYY-MM-DD)`);
  return text;
}

function today(tz, now = Date.now()) {
  return tzLib.dayKey(now, tz);
}

function shiftDay(date, delta) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10)) + delta;
  const n = new Date(Date.UTC(y, m - 1, d));
  return `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}-${String(n.getUTCDate()).padStart(2, '0')}`;
}

/** تكلفة وصفة الصنف من تكلفة موادها الحالية (قروش لكل وحدة) */
function recipeUnitCost(recipe, ingredientById) {
  let total = 0;
  for (const line of (recipe && recipe.lines) || []) {
    const ing = ingredientById.get(line.ingredient_id);
    if (!ing) continue; // مادة محذوفة = تكلفة ناقصة، بنحسب الموجود
    total = money.sum([total, money.mulQty(money.orZero(ing.unit_cost), Number(line.qty) || 0)]);
  }
  return total;
}

/**
 * تقرير فترة كاملة.
 * `from`/`to` يومان بتوقيت المحل (شاملين)، ولو مفيش `to` فالنهاية النهارده.
 */
async function periodReport(db, shopId, { from, to, branchId = null, now = Date.now() } = {}) {
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  plans.assertModule(shop, 'reports');
  const tz = tzLib.shopTz(shop);
  const toDay = to ? parseDay(to, 'تاريخ النهاية') : today(tz, now);
  const fromDay = from ? parseDay(from, 'تاريخ البداية') : shiftDay(toDay, -29);
  const range = analyticsDays.buildRange(now, tz, fromDay, toDay);
  if (!range) throw new HttpError(400, 'INVALID_PERIOD', 'تاريخ البداية بعد النهاية');
  if (range.days.length > MAX_DAYS) throw new HttpError(400, 'PERIOD_TOO_LONG', 'المدة أكبر من سنة');

  // ---------- المبيعات ----------
  let current = analyticsDays.emptyDay();
  const perDay = new Map();
  const series = [];
  let liveRows = [];
  if (branchId) {
    // اللقطة مقسومة بالمحل فقط، ففرع واحد بيتحسب حيّ من طلباته (زي صفحة التحليلات)
    liveRows = await db.queryOrdered('orders', [
      { field: 'shop_id', value: shopId },
      { field: 'created_at', op: '>=', value: range.start },
      { field: 'created_at', op: '<', value: range.end },
    ], {});
    liveRows = liveRows.filter((o) => o.branch_id === branchId);
  } else {
    const closedDays = range.days.filter((d) => d.start < range.liveStart);
    const snapshots = closedDays.length
      ? await analyticsDays.readSnapshots(db, shopId, closedDays.map((d) => d.date))
      : new Map();
    const missing = closedDays.filter((d) => !analyticsDays.fromSnapshot(snapshots.get(d.date), tz));
    const built = new Map();
    if (missing.length) {
      const rows = await db.queryOrdered('orders', [
        { field: 'shop_id', value: shopId },
        { field: 'created_at', op: '>=', value: range.start },
        { field: 'created_at', op: '<', value: range.liveStart },
      ], {});
      const byDay = analyticsDays.groupByDay(rows, tz);
      for (const day of missing) built.set(day.date, byDay.get(day.date) || analyticsDays.emptyDay());
      await analyticsDays.writeSnapshots(db, shopId, tz, built, now);
    }
    liveRows = await db.queryOrdered('orders', [
      { field: 'shop_id', value: shopId },
      { field: 'created_at', op: '>=', value: Math.max(range.liveStart, range.start) },
      { field: 'created_at', op: '<', value: range.end },
    ], {});
    const liveByDay = analyticsDays.groupByDay(liveRows, tz);
    for (const d of range.days) {
      const day = d.start >= range.liveStart
        ? liveByDay.get(d.date) || analyticsDays.emptyDay()
        : built.get(d.date) || analyticsDays.fromSnapshot(snapshots.get(d.date), tz) || analyticsDays.emptyDay();
      perDay.set(d.date, day);
      analyticsDays.mergeDay(current, day);
    }
  }
  if (branchId) {
    const byDay = analyticsDays.groupByDay(liveRows, tz);
    for (const d of range.days) {
      const day = byDay.get(d.date) || analyticsDays.emptyDay();
      perDay.set(d.date, day);
      analyticsDays.mergeDay(current, day);
    }
  }
  for (const d of range.days) {
    const day = perDay.get(d.date) || analyticsDays.emptyDay();
    series.push({ date: d.date, ts: d.start, revenue: moneyView.amount(day.revenue), orders: day.orders });
  }

  // ---------- استهلاك المخزون ----------
  const ingredients = await db.query('inventory_items', [{ field: 'shop_id', value: shopId }]);
  const ingById = new Map(ingredients.map((i) => [i.id, i]));
  const moves = await db.queryOrdered('stock_moves', [
    { field: 'shop_id', value: shopId },
    { field: 'created_at', op: '>=', value: range.start },
  ], { orderBy: 'created_at' });
  const usage = new Map();
  const waste = new Map();
  const bucket = (map, id, name, unit) => {
    if (!map.has(id)) map.set(id, { ingredient_id: id, name: name || null, unit: unit || null, qty: 0 });
    return map.get(id);
  };
  for (const m of moves) {
    if (m.created_at >= range.end) continue;
    const ing = ingById.get(m.ingredient_id);
    const delta = Number(m.delta) || 0;
    if (m.reason === 'order') {
      const row = bucket(usage, m.ingredient_id, m.ingredient_name, m.unit);
      row.qty += -delta;
    } else if (m.reason === 'cancel') {
      const row = bucket(usage, m.ingredient_id, m.ingredient_name, m.unit);
      row.qty -= delta;
    } else if (m.reason === 'waste') {
      const row = bucket(waste, m.ingredient_id, m.ingredient_name, m.unit);
      row.qty += -delta;
    }
    void ing;
  }
  const priceRows = (map) => {
    const rows = [];
    let total = 0;
    for (const row of map.values()) {
      const qty = Math.round(row.qty * 1000) / 1000;
      if (qty <= 0) continue;
      const ing = ingById.get(row.ingredient_id);
      const unitCost = money.orZero(ing && ing.unit_cost);
      const value = money.mulQty(unitCost, qty);
      total = money.sum([total, value]);
      rows.push({ ingredient_id: row.ingredient_id, name: row.name, unit: row.unit, qty, unit_cost: moneyView.amount(unitCost), value: moneyView.amount(value) });
    }
    return { rows: rows.sort((a, b) => b.value - a.value).slice(0, 100), total };
  };
  const usageOut = priceRows(usage);
  const wasteOut = priceRows(waste);

  // ---------- ربحية الأطباق ----------
  const recipes = await db.query('recipes', [{ field: 'shop_id', value: shopId }]);
  const recipeByItem = new Map(recipes.map((r) => [r.item_id, r]));
  const dishes = [];
  let withoutRecipe = 0;
  for (const row of Object.values(current.items)) {
    const itemId = row.id || null;
    const recipe = itemId ? recipeByItem.get(itemId) : null;
    const hasRecipe = Boolean(recipe && (recipe.lines || []).length);
    const revenue = money.orZero(row.revenue);
    const qty = Number(row.qty) || 0;
    if (!hasRecipe) withoutRecipe += 1;
    const unitCost = hasRecipe ? recipeUnitCost(recipe, ingById) : null;
    const cost = hasRecipe ? money.mul(unitCost, Math.max(0, Math.round(qty))) : null;
    const margin = hasRecipe ? revenue - cost : null;
    dishes.push({
      item_id: itemId,
      name: row.name,
      name_en: row.name_en || null,
      qty,
      revenue: moneyView.amount(revenue),
      has_recipe: hasRecipe,
      unit_cost: unitCost === null ? null : moneyView.amount(unitCost),
      cost: cost === null ? null : moneyView.amount(cost),
      margin: margin === null ? null : moneyView.amount(margin),
      margin_bp: hasRecipe && revenue > 0 ? money.divRound(margin * 10000, revenue) : null,
      note: !hasRecipe ? 'no_recipe' : unitCost === 0 ? 'recipe_has_no_cost' : null,
    });
  }
  dishes.sort((a, b) => b.revenue - a.revenue);

  const salesOut = {
    orders: current.orders,
    cancelled: current.cancelled,
    revenue: moneyView.amount(current.revenue),
    avg_basket: current.orders ? moneyView.amount(money.divRound(current.revenue, current.orders)) : 0,
    tips: moneyView.amount(current.tips),
    tax: moneyView.amount(current.tax),
    discount: moneyView.amount(current.discount),
    series,
  };

  return {
    from: range.from,
    to: range.to,
    days: range.days.length,
    tz,
    currency: shop.currency || 'EGP',
    scope: branchId ? 'branch' : 'shop',
    branch_id: branchId || null,
    has_data: current.orders > 0 || usageOut.rows.length > 0 || dishes.length > 0,
    sales: salesOut,
    inventory: {
      value_basis: 'current_average_cost',
      scope: 'shop',
      usage: usageOut.rows,
      usage_total: moneyView.amount(usageOut.total),
      waste: wasteOut.rows,
      waste_total: moneyView.amount(wasteOut.total),
    },
    dishes: dishes.slice(0, 100),
    dishes_without_recipe: withoutRecipe,
    generated_at: now,
  };
}

module.exports = { periodReport, MAX_DAYS };
