'use strict';

/**
 * تصدير الطلبات CSV (ECO-02) — ترميز UTF-8 مع BOM ليفتح Excel عربيًا مباشرة،
 * حقول مقتبسة مع تهريب الاقتباس المزدوج.
 */
const HEADER = ['رقم الطلب', 'التاريخ', 'النوع', 'الهاتف', 'الأصناف', 'الخصم', 'رسوم التوصيل', 'الإجمالي', 'الحالة'];

// cells that start with = + - @ are formulas in Excel/Sheets: prefix them so a
// customer-typed value can never run as a formula when the owner opens the file
function cell(v) {
  let str = String(v === null || v === undefined ? '' : v);
  // plain numbers such as +201221194577 or -5 are left alone
  if (/^[=+\-@\t\r]/.test(str) && !/^[+-]?[\d\s.]+$/.test(str)) str = `'${str}`;
  return `"${str.replace(/"/g, '""')}"`;
}

/** أول سطر في الملف (مع BOM ليفتح Excel العربي صح) */
function ordersCsvHeader() {
  return '\uFEFF' + HEADER.map(cell).join(',');
}

/**
 * سطور CSV لدفعة طلبات — بلا BOM وبلا سطر العناوين، عشان التصدير يتكتب
 * دفعة بدفعة على الرد بدل ما يتحمّل كله في الذاكرة.
 */
function ordersCsvRows(orders, { timeZone = 'Africa/Cairo' } = {}) {
  const q = cell;
  const serviceLabel = (o) =>
    o.service === 'takeaway' ? 'تيك أواي' : o.service === 'delivery' ? 'توصيل' : o.table_number || '—';
  const statusLabel = { pending: 'بانتظار القبول', preparing: 'قيد التحضير', ready: 'جاهز', done: 'تم', cancelled: 'ملغى' };
  const lines = [];
  for (const o of orders) {
    const items = (o.items || [])
      .map((i) => `${i.qty}× ${i.name}${(i.options || []).length ? ` (${i.options.map((x) => x.option_name).join('، ')})` : ''}`)
      .join(' | ');
    lines.push(
      [
        (o.id || '').slice(-8),
        new Date(o.created_at).toLocaleString('ar-EG', { timeZone }),
        serviceLabel(o),
        o.customer_phone || '',
        items,
        o.discount_code ? `${o.discount_code} (${o.discount_amount || 0})` : '',
        o.delivery_fee || 0,
        o.total,
        statusLabel[o.status] || o.status,
      ]
        .map(q)
        .join(',')
    );
  }
  return lines;
}

/** الملف كامل في نص واحد — للمسارات والاختبارات اللي بتتعامل مع نص */
function ordersCsv(orders, opts = {}) {
  return [ordersCsvHeader(), ...ordersCsvRows(orders, opts)].join('\r\n');
}

/** محلل CSV بسيط يدعم الاقتباسات والفواصل داخل الحقول — للتنسيق والاستيراد */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
    else if (ch === '\r') { /* تجاهل */ }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] && r[0].length));
}

module.exports = { cell, ordersCsv, ordersCsvHeader, ordersCsvRows, parseCsv };
