'use strict';

/**
 * وحدة أرقام الهاتف فقط.
 * قناة SMS ملغاة بقرار المالك؛ createSms يبقى كواجهة توافقية خاملة
 * حتى لا تكسر الوحدات القديمة، ولا يقرأ أي مفاتيح ولا ينفذ أي اتصال خارجي.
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

function createSms() {
  return {
    provider: null,
    async send() {
      return { sent: false, provider: null, reason: 'DISABLED' };
    },
  };
}

module.exports = { createSms, normalizePhone, toE164 };
