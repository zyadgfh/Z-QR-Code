'use strict';

/**
 * Shared in-memory filtering used by the memory adapter and by the Firestore
 * fallback path (when a composite index is missing). Supports the same
 * operators the services use: ==, !=, in, <, <=, >, >=.
 */
function matchFilter(doc, f) {
  const op = f.op || '==';
  const v = doc[f.field];
  switch (op) {
    case '==': return v === f.value;
    case '!=': return v !== f.value;
    case 'in': return Array.isArray(f.value) && f.value.includes(v);
    case '<': return v !== undefined && v !== null && v < f.value;
    case '<=': return v !== undefined && v !== null && v <= f.value;
    case '>': return v !== undefined && v !== null && v > f.value;
    case '>=': return v !== undefined && v !== null && v >= f.value;
    default: throw new Error(`unsupported filter op: ${op}`);
  }
}

function matchAll(doc, filters = []) {
  for (const f of filters) if (!matchFilter(doc, f)) return false;
  return true;
}

function sortRows(rows, orderBy, direction = 'desc') {
  if (!orderBy) return rows;
  const sign = direction === 'asc' ? 1 : -1;
  return rows.sort((a, b) => ((a[orderBy] || 0) - (b[orderBy] || 0)) * sign);
}

/** filter + sort + limit on an array of docs */
function applyQuery(rows, filters = [], { orderBy, direction = 'desc', limit } = {}) {
  const out = sortRows(rows.filter((d) => matchAll(d, filters)), orderBy, direction);
  return Number.isFinite(limit) && limit > 0 ? out.slice(0, limit) : out;
}

function newRev() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { matchFilter, matchAll, sortRows, applyQuery, newRev };
