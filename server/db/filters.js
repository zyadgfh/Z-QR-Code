'use strict';

const { normalizeCursor } = require('../lib/cursor');

/**
 * Shared in-memory filtering used by the memory adapter. Supports the same
 * operators the services use: ==, !=, in, <, <=, >, >=, and the same ordering
 * (field, then document id as a tie-break) plus cursor (`after`) paging.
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

/**
 * ترتيب بنفس قواعد Firestore: الحقل المطلوب، ثم معرّف المستند تصاعديًا ككسر تعادل.
 * من غير كسر التعادل، صفحتان متتاليتان ممكن تكرّران صفًا أو تضيّعان صفًا لما
 * يتساوى created_at — وده اللي بيخلي مؤشرات الصفحات آمنة.
 */
function sortRows(rows, orderBy, direction = 'desc') {
  if (!orderBy) return rows;
  const sign = direction === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    const av = Number(a[orderBy]) || 0;
    const bv = Number(b[orderBy]) || 0;
    if (av !== bv) return (av - bv) * sign;
    const ai = String(a.id === undefined || a.id === null ? '' : a.id);
    const bi = String(b.id === undefined || b.id === null ? '' : b.id);
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
}

/** filter + sort + limit on an array of docs; `after` = {value, id} cursor (or its encoded form) */
function applyQuery(rows, filters = [], { orderBy, direction = 'desc', limit, after } = {}) {
  let out = sortRows(rows.filter((d) => matchAll(d, filters)), orderBy, direction);
  const cursor = normalizeCursor(after);
  if (cursor && orderBy) {
    const sign = direction === 'asc' ? 1 : -1;
    const at = Number(cursor.value) || 0;
    const aid = String(cursor.id);
    out = out.filter((row) => {
      const rv = Number(row[orderBy]) || 0;
      if (rv !== at) return (rv - at) * sign > 0;
      const rid = String(row.id === undefined || row.id === null ? '' : row.id);
      return rid > aid;
    });
  }
  return Number.isFinite(limit) && limit > 0 ? out.slice(0, limit) : out;
}

function newRev() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { matchFilter, matchAll, sortRows, applyQuery, newRev };
