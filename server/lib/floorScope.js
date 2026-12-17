'use strict';

const crypto = require('node:crypto');

const PLANS = 'floor_plans';
const GATES = 'floor_gates';
const scopeKey = (shopId, branchId) => crypto.createHash('sha256')
  .update(JSON.stringify([shopId, branchId || null])).digest('hex');
const sameBranch = (row, branchId) => (row.branch_id || null) === (branchId || null);

// A shared per-location document makes concurrent changes safe even when a
// query returns no rows (e.g. two devices opening the same empty table).
async function readGate(tx, shopId, branchId) {
  const key = scopeKey(shopId, branchId);
  return { key, doc: await tx.get(GATES, key) };
}
function bumpGate(tx, gate, shopId, branchId, hasGroups = gate.doc?.has_groups || false) {
  tx.set(GATES, gate.key, {
    shop_id: shopId, branch_id: branchId || null,
    revision: (gate.doc?.revision || 0) + 1, has_groups: hasGroups,
  });
}

module.exports = { PLANS, scopeKey, sameBranch, readGate, bumpGate };
