'use strict';

/**
 * باقات الفروع. السعر بييجي من إعدادات المنصة فقط — مفيش أي رقم افتراضي هنا:
 *   1 فرع  = سعر الباقة رقم 1
 *   2 فرع  = سعر الباقة رقم 2
 *   3 فروع = سعر الباقة رقم 3
 *   أكتر من 3: بتُرتّب مع الدعم، والأدمن بيحدد السقف والسعر المخصص للمحل.
 * لو السوبر أدمن لسه محددش سعر باقة، السعر بيرجع null والواجهة بتقول «تواصل مع الدعم»
 * — بدل ما تاخد رقم من الكود. (باقات شهرية فقط، بقرار المالك.)
 */

const plans = require('./plans');

const SELF_SERVE_MAX = 3;
const HARD_MAX = 50;

/** خريطة {branches: price} من إعدادات المنصة — فاضية لو مفيش باقات مسجلة */
function branchPrices(settings = {}) {
  const plans = Array.isArray(settings && settings.plans) ? settings.plans : [];
  const out = {};
  for (const p of plans) {
    const branches = Math.floor(Number(p && p.branches));
    const price = Number(p && p.price);
    if (Number.isInteger(branches) && branches >= 1 && Number.isFinite(price) && price > 0) {
      out[branches] = Math.round(price);
    }
  }
  return out;
}

function priceForBranches(settings, branches) {
  const prices = branchPrices(settings);
  const hit = prices[Math.floor(Number(branches))];
  return hit || null;
}

/**
 * حد الفروع الفعلي: الرقم اللي الأدمن حدده صراحةً (باقة اتعملت لها مراجعة دفع)
 * وإلا عدد فروع الخطة نفسها — من جدول lib/plans.js لا من رقم مكتوب هنا.
 */
function branchLimit(shop) {
  const n = Math.floor(Number(shop && shop.branch_limit));
  if (Number.isInteger(n) && n >= 1) return Math.min(n, HARD_MAX);
  return Math.min(plans.planOf(shop).branches, HARD_MAX);
}

/** اللي الكافيه بيدفعه شهريًا لباقته الحالية (null = السعر مش متحدد، تواصل مع الدعم) */
function shopMonthlyPrice(shop, settings) {
  const custom = Number(shop && shop.custom_price);
  if (Number.isFinite(custom) && custom > 0) return Math.round(custom);
  return priceForBranches(settings, branchLimit(shop));
}

function planInfo(shop, settings, branchesUsed) {
  const limit = branchLimit(shop);
  return {
    branch_limit: limit,
    branches_used: branchesUsed,
    can_add_branch: branchesUsed < limit,
    monthly_price: shopMonthlyPrice(shop, settings),
    prices: branchPrices(settings),
    self_serve_max: SELF_SERVE_MAX,
    support_whatsapp: (settings && settings.support_whatsapp) || null,
  };
}

module.exports = {
  SELF_SERVE_MAX,
  HARD_MAX,
  branchPrices,
  priceForBranches,
  branchLimit,
  shopMonthlyPrice,
  planInfo,
};
