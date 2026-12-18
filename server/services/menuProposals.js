'use strict';

/**
 * تعديلات المنيو بالذكاء الاصطناعي — **مقترحات بانتظار موافقة بشرية**.
 *
 * القاعدة اللي الملف ده بيحرسها: أي تغيير مقترح (سعر، وصف، اسم إنجليزي، تصنيف، صورة)
 * بيتكتب في `menu_proposals` بحالة `pending`، ومش بيلمس `items` خالص. المنيو الحقيقي
 * بيتغيّر في لحظة الموافقة بس، وفي نفس المعاملة بتتكتب صف في `approval_log` فيه
 * مين وافق/رفض، إمتى، والقيمة قبل وبعد. فمفيش أي طريق يخلّي اقتراح AI يوصل للمنيو
 * الحقيقي بلا صف موافقة.
 *
 * رفض الموافقة على اقتراح «بايت» (الصنف اتغيّر بعد الاقتراح) بيمنع الكتابة فوق
 * تعديل أحدث عمله المالك أو وكيل تاني.
 */

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { asStr, asMinor, asImageUrl } = require('../lib/validate');
const money = require('../lib/money');
const menuCache = require('../lib/menuCache');

const PROPOSALS = 'menu_proposals';
const APPROVALS = 'approval_log';

/** أنواع الاقتراح المدعومة وحقل الصنف اللي كل نوع بيغيّره */
const KINDS = {
  price: 'price',
  description: 'description',
  name_en: 'name_en',
  category: 'category_id',
  image: 'photo_url',
};

const MAX_PENDING = 50;

function newId(prefix) {
  return prefix + crypto.randomBytes(9).toString('hex');
}

/**
 * الحقول المالية داخل الاقتراح: بتتخزن قروش صحيحة زي أي مال في المنتج،
 * وبتتحوّل لجنيه على الحدود بس (`present`) — نفس قاعدة moneyView.
 * سعر مقترح بيطلع للوحة 15 و18 مش 1500 و1800.
 */
const MONEY_FIELDS = ['price'];

function presentValues(values) {
  if (!values || typeof values !== 'object') return values;
  const out = { ...values };
  for (const field of MONEY_FIELDS) {
    if (money.isMinor(out[field])) out[field] = money.toMajor(out[field]);
  }
  return out;
}

/** وثيقة اقتراح ← شكل الحدود (قبل/بعد بالجنيه، والباقي زي ما هو) */
function present(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  return { ...doc, before: presentValues(doc.before), after: presentValues(doc.after) };
}

/** قيمة الحقل الحالية على الصنف (لقطة «قبل») */
function currentValue(item, kind) {
  if (kind === 'category') return { category_id: item.category_id || null };
  return { [KINDS[kind]]: item[KINDS[kind]] === undefined ? null : item[KINDS[kind]] };
}

/**
 * تطبيع القيمة المقترحة — بنفس صرامة تعديل المنيو العادي، فالاقتراح ما يقدرش
 * يحمل قيمة المنيو العادي كان هيرفضها.
 */
function normalizeAfter(db, shopId, kind, raw) {
  if (kind === 'price') {
    const v = asMinor(raw);
    if (v === null || v < 0 || v > money.MAX_MINOR)
      throw new HttpError(400, 'INVALID_PRICE', 'السعر المقترح غير صحيح');
    return { price: v };
  }
  if (kind === 'description') {
    if (raw === null || raw === '') return { description: null };
    const v = asStr(raw, { max: 400 });
    if (!v) throw new HttpError(400, 'INVALID_DESCRIPTION', 'الوصف المقترح غير صحيح (حتى 400 حرف)');
    return { description: v };
  }
  if (kind === 'name_en') {
    if (raw === null || raw === '') return { name_en: null };
    const v = asStr(raw, { max: 80 });
    if (!v) throw new HttpError(400, 'INVALID_NAME', 'الاسم الإنجليزي المقترح غير صحيح (حتى 80 حرف)');
    return { name_en: v };
  }
  if (kind === 'image') {
    const v = asImageUrl(raw);
    if (!v) throw new HttpError(400, 'INVALID_IMAGE', 'رابط الصورة المقترح لازم يبدأ بـ https');
    return { photo_url: v };
  }
  if (kind === 'category') {
    if (typeof raw !== 'string' || !raw) throw new HttpError(400, 'INVALID_CATEGORY', 'التصنيف المقترح غير صحيح');
    return { category_id: raw };
  }
  throw new HttpError(400, 'INVALID_KIND', 'نوع الاقتراح غير مدعوم');
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * إنشاء اقتراح بانتظار الموافقة. لا يكتب في `items` أبدًا.
 * `source`: 'ai' أو 'manual' (الاتنين بيمشوا على نفس بوابة الموافقة).
 */
async function propose(db, shopId, input = {}, { actor = null, source = 'ai', note = null } = {}) {
  const kind = String(input.kind || '');
  if (!KINDS[kind]) throw new HttpError(400, 'INVALID_KIND', 'نوع الاقتراح غير مدعوم');
  const itemId = typeof input.item_id === 'string' ? input.item_id : '';
  const item = itemId ? await db.get('items', itemId) : null;
  if (!item || item.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود');

  const after = normalizeAfter(db, shopId, kind, input.after);
  // أسماء للعرض بس: الفرق لازم يتقرا «مشروبات ساخنة ← مشروبات باردة» مش معرّفات داخلية
  let display = null;
  if (kind === 'category') {
    const category = await db.get('categories', after.category_id);
    if (!category || category.shop_id !== shopId) throw new HttpError(400, 'INVALID_CATEGORY', 'التصنيف لا يخص هذا المحل');
    after.category_id = category.id;
    const beforeCat = item.category_id ? await db.get('categories', item.category_id) : null;
    display = { before: beforeCat ? beforeCat.name : null, after: category.name };
  }

  const before = currentValue(item, kind);
  if (sameValue(before, after))
    throw new HttpError(400, 'NO_CHANGE', 'الاقتراح مطابق للقيمة الحالية — مفيش حاجة تتوافق عليها');

  // اقتراح معلّق واحد لكل صنف/نوع: الجديد بيستبدل القديم بدل ما يتكدسوا
  const pending = await db.query(PROPOSALS, [
    { field: 'shop_id', value: shopId },
    { field: 'item_id', value: item.id },
    { field: 'kind', value: kind },
    { field: 'status', value: 'pending' },
  ]);
  const now = Date.now();
  for (const old of pending) {
    await db.update(PROPOSALS, old.id, {
      shop_id: shopId,
      status: 'superseded',
      decided_at: now,
      decided_by: actor ? actor.user_id : null,
      decision_note: 'استُبدل باقتراح أحدث',
    });
  }

  const doc = {
    shop_id: shopId,
    item_id: item.id,
    item_name: item.name || null,
    kind,
    before,
    after,
    display,
    status: 'pending',
    source,
    note: note ? String(note).slice(0, 200) : null,
    created_at: now,
    created_by: actor ? actor.user_id || null : null,
    created_by_name: actor ? actor.user_name || actor.email || null : null,
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    decision_note: null,
  };
  const id = newId('mpr_');
  await db.set(PROPOSALS, id, doc);
  return present({ ...doc, id });
}

/** قائمة الاقتراحات (الافتراضي: المعلّقة) */
async function list(db, shopId, { status = 'pending', limit = 50 } = {}) {
  const filters = [{ field: 'shop_id', value: shopId }];
  if (status && status !== 'all') filters.push({ field: 'status', value: status });
  const rows = await db.queryOrdered(PROPOSALS, filters, { orderBy: 'created_at', direction: 'desc', limit: Math.min(100, Math.max(1, limit)) });
  return rows.map((row) => present({ ...row, changed_fields: Object.keys(row.after || {}) }));
}

/** سجل الموافقات والرفض — كل قرار بيتسجل هنا ومالوش حذف */
async function approvals(db, shopId, { limit = 100 } = {}) {
  const rows = await db.queryOrdered(APPROVALS, [{ field: 'shop_id', value: shopId }], {
    orderBy: 'at',
    direction: 'desc',
    limit: Math.min(200, Math.max(1, limit)),
  });
  return rows.map((row) => present(row));
}

/**
 * الموافقة أو الرفض. الموافقة بتطبّق التغيير وتكتب صف الموافقة في نفس المعاملة،
 * فمستحيل يحصل تغيير حقيقي بلا أثر في السجل.
 */
async function decide(db, shopId, proposalId, action, actor = null, { note = null } = {}) {
  if (action !== 'approve' && action !== 'reject')
    throw new HttpError(400, 'INVALID_ACTION', 'القرار لازم يكون موافقة أو رفض');

  const now = Date.now();
  let outcome = null;

  await db.runTransaction(async (tx) => {
    const proposal = await tx.get(PROPOSALS, proposalId);
    if (!proposal || proposal.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الاقتراح غير موجود');
    if (proposal.status !== 'pending')
      throw new HttpError(409, 'ALREADY_DECIDED', 'الاقتراح ده اتحسم قبل كده');

    const item = await tx.get('items', proposal.item_id);
    if (!item || item.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود');

    const log = (row) => {
      tx.set(APPROVALS, newId('apl_'), {
        shop_id: shopId,
        proposal_id: proposal.id,
        item_id: proposal.item_id,
        item_name: proposal.item_name || item.name || null,
        kind: proposal.kind,
        source: proposal.source || 'ai',
        before: proposal.before || {},
        after: proposal.after || {},
        actor_user_id: actor ? actor.user_id || null : null,
        actor_name: actor ? actor.user_name || actor.email || null : null,
        note: note ? String(note).slice(0, 300) : null,
        at: now,
        ...row,
      });
    };

    if (action === 'reject') {
      tx.update(PROPOSALS, proposalId, {
        shop_id: shopId,
        status: 'rejected',
        decided_at: now,
        decided_by: actor ? actor.user_id || null : null,
        decided_by_name: actor ? actor.user_name || actor.email || null : null,
        decision_note: note ? String(note).slice(0, 300) : null,
      });
      log({ action: 'reject' });
      outcome = { id: proposalId, status: 'rejected', applied: false };
      return;
    }

    // الموافقة على اقتراح بايت: الصنف اتغيّر بعد الاقتراح — ما بنكتبش فوق الأحدث
    const nowValue = currentValue(item, proposal.kind);
    if (!sameValue(nowValue, proposal.before || {})) {
      tx.update(PROPOSALS, proposalId, {
        shop_id: shopId,
        status: 'stale',
        decided_at: now,
        decided_by: actor ? actor.user_id || null : null,
        decided_by_name: actor ? actor.user_name || actor.email || null : null,
        decision_note: 'الصنف اتغيّر بعد الاقتراح',
      });
      log({ action: 'blocked_stale', blocked_reason: 'ITEM_CHANGED' });
      outcome = { stale: true };
      return;
    }

    const patch = { ...(proposal.after || {}), updated_at: now };
    tx.update('items', proposal.item_id, patch);
    tx.update(PROPOSALS, proposalId, {
      shop_id: shopId,
      status: 'approved',
      decided_at: now,
      decided_by: actor ? actor.user_id || null : null,
      decided_by_name: actor ? actor.user_name || actor.email || null : null,
      decision_note: note ? String(note).slice(0, 300) : null,
      applied_at: now,
    });
    log({ action: 'approve' });
    outcome = { id: proposalId, status: 'approved', applied: true, after: presentValues(proposal.after || {}) };
  });

  if (outcome && outcome.stale) {
    throw new HttpError(409, 'PROPOSAL_STALE', 'الصنف اتغيّر بعد الاقتراح — اعمل اقتراح جديد بدل ما نكتب فوق تعديل أحدث');
  }
  menuCache.invalidate(db, shopId);
  return outcome;
}

module.exports = {
  PROPOSALS,
  APPROVALS,
  KINDS,
  MAX_PENDING,
  propose,
  list,
  approvals,
  decide,
  currentValue,
  normalizeAfter,
  present,
};
