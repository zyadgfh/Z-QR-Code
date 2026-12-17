'use strict';

/**
 * مؤشرات الصفحات (cursors) بدل offset.
 *
 * `offset` في Firestore بيتحسب قراءات: صفحة 2 من 500 طلب بتقرا 100 وثيقة
 * عشان ترمي أول 50. المؤشر هنا موقع حقيقي في الفهرس (قيمة الترتيب + معرّف
 * المستند)، فالصفحة التانية بتقرا 50 بس — والترتيب ثابت حتى لو اتساوت
 * قيم created_at، لأن معرّف المستند بيكسر التعادل (زي ما Firestore بيعمل).
 */

const { HttpError } = require('./errors');

const MAX_CURSOR_LENGTH = 200;

function encodeCursor(value, id) {
  if (id === undefined || id === null) return null;
  const num = Number(value);
  const payload = JSON.stringify({ v: Number.isFinite(num) ? num : 0, i: String(id) });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/** مؤشر من العميل → {value, id}؛ أي شكل غير مفهوم = 400 صريح مش صفحة أولى بصمت */
function decodeCursor(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const text = String(raw);
  if (text.length > MAX_CURSOR_LENGTH) throw new HttpError(400, 'INVALID_CURSOR', 'مؤشر الصفحة غير صالح — ابدأ من أول صفحة');
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_CURSOR', 'مؤشر الصفحة غير صالح — ابدأ من أول صفحة');
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.i !== 'string' || !parsed.i) {
    throw new HttpError(400, 'INVALID_CURSOR', 'مؤشر الصفحة غير صالح — ابدأ من أول صفحة');
  }
  const value = Number(parsed.v);
  return { value: Number.isFinite(value) ? value : 0, id: parsed.i };
}

/** آخر صف في الصفحة → مؤشر الصفحة اللي بعدها، أو null لو الصفحة الأخيرة */
function cursorFromRows(rows, orderBy, limit) {
  if (!Array.isArray(rows) || rows.length < limit) return null;
  const last = rows[limit - 1] || rows[rows.length - 1];
  if (!last) return null;
  return encodeCursor(last[orderBy], last.id);
}

/** يقبل مؤشرًا مشفّرًا أو {value, id} جاهزًا — المحوّلان بيتعاملوا مع الاتنين */
function normalizeCursor(after) {
  if (!after) return null;
  if (typeof after === 'string') return decodeCursor(after);
  if (typeof after === 'object' && typeof after.id === 'string' && after.id) {
    const value = Number(after.value);
    return { value: Number.isFinite(value) ? value : 0, id: after.id };
  }
  return null;
}

module.exports = { encodeCursor, decodeCursor, cursorFromRows, normalizeCursor };
