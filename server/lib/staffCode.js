'use strict';

/**
 * كود الحضور القصير لكل موظف: 8 خانات يُطبع كـQR ويُكتب يدويًا على الكاشير.
 *
 * الحروف المستخدمة بلا ما يتلخبط مع بعضه: مفيش 0/O ولا 1/I/L ولا حروف صغيرة.
 * الموظف بيقرا الكود من بطاقته أو بيمسحه، والقراءة بتقبل الشكل المطبوع
 * (`ZQR-ABCD2345`) أو الكود لوحده، بمسافات أو بدون، وبحروف صغيرة أو كبيرة.
 */

const crypto = require('crypto');

/** 31 خانة: 2-9 وكل الحروف ما عدا I وL وO */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
const PREFIX = 'ZQR-';

/** كود عشوائي آمن (crypto) بطول 8 — بلا حروف متشابهة */
function generate() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** الكود كما يُطبع ويُمسح */
function display(code) {
  return typeof code === 'string' && code ? `${PREFIX}${code}` : null;
}

/**
 * نص الماسح أو اللي الموظف كتبه ← الكود النظيف، أو `null` لو مش كود صالح.
 * بيقبل: `ZQR-ABCD2345`، `zqr abcd2345`، `ABCD2345`، وبمسافات حوالين.
 */
function parse(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return null;
  if (s.startsWith(PREFIX)) s = s.slice(PREFIX.length);
  else if (s.startsWith('ZQR')) s = s.slice(3).replace(/^-/, '');
  if (s.length !== CODE_LENGTH) return null;
  for (const ch of s) if (!ALPHABET.includes(ch)) return null;
  return s;
}

/** مفتاح وثيقة الفهرس: كود داخل محل واحد — قراءة واحدة بلا استعلام */
function docId(shopId, code) {
  return `code_${shopId}_${code}`;
}

module.exports = { ALPHABET, CODE_LENGTH, PREFIX, generate, display, parse, docId };
