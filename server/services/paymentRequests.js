'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');
const adminService = require('./admin');
const paymentMethods = require('./paymentMethods');
const branchPlans = require('../lib/branchPlans');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const { withMoneyStore } = require('../db/moneyStore');

// سقف تخزين الإثباتات: تخزن داخل وثيقة Firestore (بديل Storage المفتوح) —
// حد الوثيقة 1MiB فالخام الآمن ~700KB قبل تضخيم base64 (4/3)
const MAX_PROOF_BYTES = 700_000;
const ALLOWED = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

// توقيعات حاويات (ZIP/RAR/7z) تُفحص في أول بايتات الملف لرفض ملفات polyglot
// (مثل GIFAR: صورة سليمة الheader مدمج بها أرشيف). التنفيذي بلا فائدة: MZ/ELF
// يجب أن يبدآ من offset 0 ليعملا، وoffset 0 يفشل في فحص magic bytes أصلًا.
const POLYGLOT_SCAN_BYTES = 2048;
const DANGEROUS_SIGNATURES = [
  Buffer.from('PK\x03\x04', 'ascii'), // ZIP
  Buffer.from('PK\x05\x06', 'ascii'), // ZIP فارغ
  Buffer.from('PK\x07\x08', 'ascii'), // ZIP spanned
  Buffer.from('Rar!\x1a\x07', 'ascii'), // RAR
  Buffer.from('7z\xbc\xaf\x27\x1c', 'ascii'), // 7z
];

function hasDangerousSignature(buffer) {
  const head = buffer.subarray(0, Math.min(buffer.length, POLYGLOT_SCAN_BYTES));
  return DANGEROUS_SIGNATURES.some((sig) => head.includes(sig));
}

function asBuffer(proof) {
  if (!proof || !Buffer.isBuffer(proof.buffer)) throw new HttpError(400, 'PROOF_REQUIRED', 'إثبات الدفع مطلوب');
  return proof.buffer;
}

function validateProof(proof) {
  const buffer = asBuffer(proof);
  if (!ALLOWED.has(proof.mime)) throw new HttpError(400, 'PROOF_MIME_NOT_ALLOWED', 'نوع إثبات الدفع غير مسموح');
  if (buffer.length === 0 || buffer.length > MAX_PROOF_BYTES) {
    throw new HttpError(413, 'PROOF_TOO_LARGE', 'حجم إثبات الدفع يجب ألا يتجاوز الحد المسموح (700KB)');
  }
  const magic = proof.mime === 'application/pdf'
    ? buffer.subarray(0, 5).toString('ascii') === '%PDF-'
    : proof.mime === 'image/png'
      ? buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : proof.mime === 'image/jpeg'
        ? buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        : proof.mime === 'image/gif'
          ? ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))
          : buffer.subarray(0, 12).equals(Buffer.from('52494646', 'hex')) && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!magic) throw new HttpError(400, 'PROOF_MIME_SPOOFED', 'محتوى الملف لا يطابق نوعه المعلن');
  if (hasDangerousSignature(buffer)) {
    throw new HttpError(400, 'PROOF_DANGEROUS_CONTENT', 'محتوى الملف يحمل توقيع حاوية أرشيف — مرفوض كملف polyglot');
  }
  return { ...proof, filename: String(proof.filename || 'proof').slice(0, 160), buffer };
}

async function createPaymentRequest(rawDb, shopId, input = {}) {
  const db = withMoneyStore(rawDb);
  const shop = await db.get('shops', shopId);
  if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const proof = validateProof(input.proof);
  const settings = await adminService.getSettings(db);
  // which branch package the owner is paying for (1, 2 or 3); default: the current one.
  // More than 3 branches is arranged with support and keeps the agreed custom price.
  const current = branchPlans.branchLimit(shop);
  let tier = input.branch_limit === undefined || input.branch_limit === null ? current : Math.floor(Number(input.branch_limit));
  if (!Number.isInteger(tier) || tier < 1) throw new HttpError(400, 'INVALID_BRANCH_LIMIT', 'اختار باقة الفروع');
  if (tier > branchPlans.SELF_SERVE_MAX && tier !== current)
    throw new HttpError(400, 'CONTACT_SUPPORT', 'لأكتر من 3 فروع كلمنا على واتساب ونظبطلك الباقة');
  // السعر من إعدادات المنصة بس. لو مش محدد، بنرفض بدل ما ناخد رقم من الكود.
  const amount = tier === current ? branchPlans.shopMonthlyPrice(shop, settings) : branchPlans.priceForBranches(settings, tier);
  if (!amount) throw new HttpError(409, 'PRICE_NOT_SET', 'سعر الباقة لسه متحددش من إدارة المنصة — تواصل مع الدعم');
  // أي مبلغ جاي من العميل لازم يطابق المحسوب خادميًا؛ مفيش «ثقة في الواجهة»
  const requestedMinor = input.amount === undefined || input.amount === null ? null : money.parse(input.amount);
  if (requestedMinor !== null && requestedMinor !== amount) {
    throw new HttpError(400, 'AMOUNT_MISMATCH', 'المبلغ المطلوب مش مطابق لسعر الباقة الحالي');
  }

  // طريقة الدفع: لازم تكون من قائمة السوبر أدمن، وبنخزّن لقطة منها
  const methods = paymentMethods.platformEnabledMethods(settings);
  if (!methods.length) throw new HttpError(409, 'NO_PAYMENT_METHODS', 'إدارة المنصة لسه مضافتش طرق دفع');
  let method = null;
  if (input.method_id) method = paymentMethods.platformFind(settings, input.method_id);
  else if (methods.length === 1) method = methods[0];
  if (!method) throw new HttpError(400, 'METHOD_REQUIRED', 'اختار طريقة الدفع اللي حوّلت عليها');

  // نفس صورة التحويل ما تتحسبش مرتين (ولا على محل تاني)
  const proofSha = crypto.createHash('sha256').update(proof.buffer).digest('hex');
  const reused = await db.query('payment_requests', [{ field: 'proof_sha256', value: proofSha }]);
  if (reused.length) throw new HttpError(409, 'PROOF_REUSED', 'صورة التحويل دي مستخدمة قبل كده في طلب دفع تاني');

  const id = crypto.randomUUID();
  const key = `${id}-${crypto.randomBytes(12).toString('hex')}`;
  await db.savePrivateProof(key, proof.buffer, proof.mime, proof.filename);
  const now = Date.now();
  const doc = {
    id,
    shop_id: shopId,
    status: 'pending',
    amount: Math.round(Number(amount)),
    branch_limit: tier,
    currency: 'EGP',
    // لقطة ثابتة: تعديل الطريقة أو السعر بعد كده مش بيعيد كتابة تاريخ الطلب
    method_id: method.id,
    method_snapshot: {
      id: method.id,
      kind: method.kind,
      label_ar: method.label_ar,
      label_en: method.label_en,
      values: (method.values || []).slice(0, paymentMethods.MAX_VALUES),
    },
    settings_rev: Number(settings.settings_rev) || 0,
    proof_sha256: proofSha,
    proof_storage_key: key,
    proof_filename: proof.filename,
    proof_mime: proof.mime,
    created_at: now,
    reviewed_at: null,
    reviewed_by: null,
    rejection_reason: null,
  };
  await db.set('payment_requests', id, doc);
  return moneyView.of('payment_requests', { ...doc, proof_storage_key: undefined });
}

async function listPaymentRequests(rawDb, filters = {}, paging = {}) {
  const db = withMoneyStore(rawDb);
  const where = [];
  if (filters.status) where.push({ field: 'status', value: filters.status });
  if (filters.shop_id) where.push({ field: 'shop_id', value: filters.shop_id });
  const out = await db.queryPaged('payment_requests', where, { limit: paging.limit || 50, offset: paging.offset || 0, orderBy: 'created_at' });
  return { ...out, items: moneyView.list('payment_requests', out.items.map(({ proof_storage_key, ...item }) => item)) };
}

async function reviewPaymentRequest(rawDb, id, decision, adminId, reason = null) {
  const db = withMoneyStore(rawDb);
  if (!['approved', 'rejected'].includes(decision)) throw new HttpError(400, 'INVALID_DECISION', 'قرار المراجعة غير صالح');
  // فحص «pending» والكتابة في معاملة واحدة: نقرتا «اعتماد» متزامنتان → واحدة فقط تنجح،
  // فلا يُمدّ الاشتراك مرتين بـ markPaid (FUNC-05)
  return db.runTransaction(async (tx) => {
    const current = await tx.get('payment_requests', id);
    if (!current) throw new HttpError(404, 'NOT_FOUND', 'طلب الدفع غير موجود');
    if (current.status !== 'pending') throw new HttpError(409, 'PAYMENT_REQUEST_TERMINAL', 'طلب الدفع تمت مراجعته نهائيًا');
    const patch = { status: decision, reviewed_at: Date.now(), reviewed_by: adminId };
    if (decision === 'rejected') patch.rejection_reason = String(reason || 'لم يجتز المراجعة').slice(0, 500);
    tx.update('payment_requests', id, patch);
    return moneyView.of('payment_requests', { ...current, ...patch });
  });
}

module.exports = { MAX_PROOF_BYTES, validateProof, createPaymentRequest, listPaymentRequests, reviewPaymentRequest };
