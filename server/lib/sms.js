'use strict';

/**
 * وحدة أرقام الهاتف فقط. قناة SMS ملغاة بقرار المالك وحُذفت واجهتها الخاملة (DEAD-08).
 */

function normalizePhone(raw) {
  return String(raw || '').replace(/[\s\-()]/g, '');
}

function toE164(raw, fallbackCountry = '20') {
  const d = normalizePhone(raw);
  if (!d) return '';
  if (d.startsWith('+')) return d;
  if (d.startsWith('00')) return '+' + d.slice(2);
  if (d.startsWith('0')) return '+' + String(fallbackCountry || '20').replace(/^\+/, '') + d.slice(1);
  return '+' + d;
}

module.exports = { normalizePhone, toE164 };
