'use strict';

/**
 * Branch packages. The monthly price depends on how many branches a cafe may run:
 *   1 branch  = settings.monthly_price (399 by default)
 *   2 branches = settings.price_2_branches (599)
 *   3 branches = settings.price_3_branches (799)
 *   more than 3: arranged with support; the platform admin sets the limit and
 *   a custom price on the cafe.
 * A cafe starts (and stays during the free trial) on 1 branch.
 */

const DEFAULT_PRICE_2 = 599;
const DEFAULT_PRICE_3 = 799;
const SELF_SERVE_MAX = 3;
const HARD_MAX = 50;
const SUPPORT_WHATSAPP = '201221194577';

function branchPrices(settings = {}) {
  return {
    1: Math.round(Number(settings.monthly_price) || 399),
    2: Math.round(Number(settings.price_2_branches) || DEFAULT_PRICE_2),
    3: Math.round(Number(settings.price_3_branches) || DEFAULT_PRICE_3),
  };
}

function branchLimit(shop) {
  const n = Math.floor(Number(shop && shop.branch_limit));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, HARD_MAX) : 1;
}

/** what this cafe pays per month for its current package (null = ask support) */
function shopMonthlyPrice(shop, settings) {
  const custom = Number(shop && shop.custom_price);
  if (Number.isFinite(custom) && custom > 0) return Math.round(custom);
  return branchPrices(settings)[branchLimit(shop)] || null;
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
    support_whatsapp: SUPPORT_WHATSAPP,
  };
}

module.exports = {
  DEFAULT_PRICE_2,
  DEFAULT_PRICE_3,
  SELF_SERVE_MAX,
  HARD_MAX,
  SUPPORT_WHATSAPP,
  branchPrices,
  branchLimit,
  shopMonthlyPrice,
  planInfo,
};
