'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');
const { hashPassword } = require('../lib/auth');
const { asStr, asInt, parseUserIdentifier, isSlug } = require('../lib/validate');
const { toE164 } = require('../lib/sms');
const shops = require('./shops');
const adminService = require('./admin');

/** اشتقاق رابط مختصر آمن من اسم المحل أو اسم المستخدم مع ضمان التفرّد عند التفعيل */
function buildSuggestedSlug(shopName, usernameValue) {
  const fromName = String(shopName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 26);
  const suffix = crypto.randomBytes(2).toString('hex');
  if (fromName.length >= 3) {
    const candidate = `${fromName}-${suffix}`.slice(0, 38);
    if (isSlug(candidate)) return candidate;
  }
  const fromUser = String(usernameValue || '')
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  if (fromUser.length >= 3) {
    const candidate = `cafe-${fromUser}-${suffix}`.slice(0, 38);
    if (isSlug(candidate)) return candidate;
  }
  return `cafe-${crypto.randomBytes(4).toString('hex')}`;
}

function publicView(doc) {
  if (!doc) return null;
  const { password_hash, ...safe } = doc;
  return safe;
}

async function submitRequest(db, input = {}, { env = {}, platformNotifications = null } = {}) {
  const settings = await adminService.getSettings(db);
  if (settings.shop_creation_enabled === false) {
    throw new HttpError(403, 'SHOP_CREATION_DISABLED', 'استقبال طلبات الحسابات الجديدة متوقف مؤقتًا من إدارة المنصة');
  }

  const rawUsername = asStr(input.username ?? input.identifier ?? input.email, { min: 3, max: 160 });
  const fallbackCountry = env.DEFAULT_PHONE_COUNTRY_CODE || '20';
  const parsed = parseUserIdentifier(rawUsername || '', fallbackCountry);
  if (!parsed) {
    throw new HttpError(400, 'INVALID_USERNAME', 'أدخل بريدًا إلكترونيًا صحيحًا أو رقم هاتف صحيحًا ليكون اسم المستخدم');
  }

  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < 8 || password.length > 200) {
    throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة المرور يجب أن تكون 8 أحرف على الأقل');
  }

  const rawShopName = asStr(input.shop_name ?? input.name, { min: 2, max: 60 });
  const shopName = rawShopName || (parsed.kind === 'email' ? `كافيه ${parsed.value.split('@')[0].slice(0, 24)}` : `كافيه ${parsed.value.slice(-4)}`);

  const rawContactPhone = asStr(input.phone, { min: 6, max: 20 });
  const contactPhone = parsed.phone || (rawContactPhone ? toE164(rawContactPhone, fallbackCountry) : '');
  const note = asStr(input.note, { min: 0, max: 300 }) || '';

  if (await shops.emailTaken(db, parsed.value, fallbackCountry)) {
    throw new HttpError(409, 'ACCOUNT_EXISTS', 'هذا البريد الإلكتروني أو رقم الهاتف مسجّل بالفعل — يمكنك تسجيل الدخول مباشرة');
  }

  const existingReqs = await db.query('signup_requests', [{ field: 'username_normalized', value: parsed.value }]);
  if (existingReqs.some((r) => r.status === 'pending')) {
    throw new HttpError(409, 'REQUEST_PENDING', 'لديك طلب تسجيل حساب قيد المراجعة بالفعل لدى إدارة المنصة');
  }

  const now = Date.now();
  const id = `sreq_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const doc = {
    id,
    shop_name: shopName,
    suggested_slug: buildSuggestedSlug(shopName, parsed.value),
    username_raw: rawUsername.trim(),
    username_normalized: parsed.value,
    identifier_kind: parsed.kind,
    phone_e164: contactPhone || null,
    note,
    password_hash: hashPassword(password),
    status: 'pending',
    created_at: now,
    reviewed_at: null,
    reviewed_by: null,
    rejection_reason: null,
    created_shop_id: null,
    created_slug: null,
  };

  await db.set('signup_requests', id, doc);

  if (platformNotifications && typeof platformNotifications.notifyAdmins === 'function') {
    await platformNotifications.notifyAdmins('signup_created', doc).catch(() => {});
  }

  return publicView(doc);
}

async function listRequests(db, { status = null } = {}) {
  const filters = status ? [{ field: 'status', value: String(status) }] : [];
  const rows = await db.query('signup_requests', filters);
  return rows
    .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0))
    .map(publicView);
}

async function ensureUniqueSlug(db, baseSlug) {
  let candidate = String(baseSlug || '').toLowerCase().trim();
  if (!isSlug(candidate)) {
    candidate = `cafe-${crypto.randomBytes(3).toString('hex')}`;
  }
  if (!(await shops.slugTaken(db, candidate))) return candidate;
  for (let i = 2; i <= 15; i += 1) {
    const next = `${candidate.slice(0, 34)}-${i}`;
    if (isSlug(next) && !(await shops.slugTaken(db, next))) return next;
  }
  return `cafe-${crypto.randomBytes(4).toString('hex')}`;
}

const APPROVING_STALE_MS = 5 * 60 * 1000;

/** يحجز الطلب ذريًا (pending → approving) حتى لا تُنشئ نقرتان متزامنتان محلين (FUNC-06) */
async function claimForApproval(db, id, reviewerId) {
  return db.runTransaction(async (tx) => {
    const doc = await tx.get('signup_requests', id);
    if (!doc) throw new HttpError(404, 'NOT_FOUND', 'طلب التسجيل غير موجود');
    const stale = doc.status === 'approving' && Date.now() - (doc.approving_at || 0) > APPROVING_STALE_MS;
    if (doc.status !== 'pending' && !stale) throw new HttpError(409, 'ALREADY_REVIEWED', 'تمت مراجعة طلب التسجيل هذا مسبقًا أو جارٍ اعتماده');
    tx.update('signup_requests', id, { status: 'approving', approving_at: Date.now(), approving_by: reviewerId || null });
    return doc;
  });
}

async function reviewRequest(db, id, { decision, reviewerId, slug, name, table_count, phone, reason, env = {}, platformNotifications = null, published = undefined } = {}) {
  if (!['approved', 'rejected'].includes(decision)) {
    throw new HttpError(400, 'INVALID_DECISION', 'القرار يجب أن يكون approved أو rejected');
  }

  const reqDoc = await db.get('signup_requests', id);
  if (!reqDoc) throw new HttpError(404, 'NOT_FOUND', 'طلب التسجيل غير موجود');
  if (reqDoc.status !== 'pending') {
    throw new HttpError(409, 'ALREADY_REVIEWED', 'تمت مراجعة طلب التسجيل هذا مسبقًا');
  }

  const now = Date.now();
  const fallbackCountry = env.DEFAULT_PHONE_COUNTRY_CODE || '20';

  if (decision === 'rejected') {
    const cleanReason = asStr(reason, { min: 0, max: 240 }) || null;
    // الرفض ذري أيضًا: لا يكتب فوق طلب أصبح approving/approved بين القراءة والكتابة (اعتماد متزامن)
    const updated = await db.runTransaction(async (tx) => {
      const cur = await tx.get('signup_requests', id);
      if (!cur) throw new HttpError(404, 'NOT_FOUND', 'طلب التسجيل غير موجود');
      if (cur.status !== 'pending') throw new HttpError(409, 'ALREADY_REVIEWED', 'تمت مراجعة طلب التسجيل هذا مسبقًا أو جارٍ اعتماده');
      // SEC-15: بعد المراجعة لا يبقى أي hash لكلمة مرور في طلب مرفوض
      const patch = { status: 'rejected', reviewed_at: now, reviewed_by: reviewerId || null, rejection_reason: cleanReason, password_hash: null };
      tx.update('signup_requests', id, patch);
      return { ...cur, ...patch };
    });
    if (platformNotifications && typeof platformNotifications.notifyAdmins === 'function') {
      await platformNotifications.notifyAdmins('signup_reviewed', updated).catch(() => {});
    }
    return { request: publicView(updated), shop: null };
  }

  // موافقة وتفعيل فوري للحساب والمحل بنفس اسم المستخدم وكلمة المرور المشفرة التي اختارها العميل
  const finalName = asStr(name, { min: 2, max: 60 }) || reqDoc.shop_name;
  const requestedSlug = slug ? String(slug).toLowerCase().trim() : reqDoc.suggested_slug;
  if (slug && !isSlug(requestedSlug)) {
    throw new HttpError(400, 'INVALID_SLUG', 'الرابط المختصر يجب أن يكون حروفًا إنجليزية صغيرة وأرقامًا وشرطات (3-40)');
  }
  const finalSlug = slug ? requestedSlug : await ensureUniqueSlug(db, requestedSlug);
  const finalTables = table_count !== undefined ? (asInt(table_count, { min: 1, max: 100 }) || 10) : 10;
  // لا رقم وهمي مشترك بين المحلات بعد الآن (FUNC-06): رقم الطلب، أو رقم يكتبه الأدمن،
  // أو رقم اسم المستخدم إن كان هاتفًا — وإلا ترفض createShop بـ INVALID_PHONE.
  const adminPhone = asStr(phone, { min: 6, max: 20 });
  const finalPhone = reqDoc.phone_e164 || (adminPhone ? toE164(adminPhone, fallbackCountry) : null);
  if (!finalPhone && reqDoc.identifier_kind !== 'phone')
    throw new HttpError(400, 'PHONE_REQUIRED', 'طلب التسجيل بلا رقم هاتف — اكتب رقم المحل قبل الاعتماد');

  await claimForApproval(db, id, reviewerId);
  let createdShop;
  try {
    createdShop = await shops.createShop(db, {
      name: finalName,
      slug: finalSlug,
      phone: finalPhone,
      table_count: finalTables,
      owner_email: reqDoc.username_normalized,
      owner_password_hash: reqDoc.password_hash,
      fallbackCountry,
      published,
    });
  } catch (err) {
    // فشل الإنشاء (slug محجوز مثلًا) يعيد الطلب للمراجعة بدل تركه عالقًا
    await db.update('signup_requests', id, { status: 'pending', approving_at: null, approving_by: null }).catch(() => {});
    throw err;
  }

  const updated = await db.update('signup_requests', id, {
    status: 'approved',
    reviewed_at: now,
    reviewed_by: reviewerId || null,
    created_shop_id: createdShop.id,
    created_slug: createdShop.slug,
    // SEC-15: المحل أخد الـhash بالفعل — لا داعي لبقائه في طلب التسجيل
    password_hash: null,
  });

  return { request: publicView(updated), shop: createdShop };
}

/**
 * تسجيل فوري بلا مراجعة مؤسس (البند 3 — تدفق المقهى الأربعي):
 * ينشئ الطلب بنفس تحقق submitRequest ثم يعتمده في نفس اللحظة عبر reviewRequest —
 * بلا تكرار للتحقق، ويبقى سجل الطلب في signup_requests أثرًا لإشعارات المنصة
 * ولوحة المراجعة القديمة. المحل يُنشأ مسودة (published:false) حتى يكمل المالك
 * الإعداد وينشر المنيو.
 */
async function instantSignup(db, input = {}, opts = {}) {
  // تحقق الـslug قبل إنشاء أي طلب: خطأ هنا ما يتركش طلبًا معلقًا يحجب إعادة المحاولة
  if (typeof input.slug === 'string' && input.slug && !isSlug(String(input.slug).toLowerCase().trim())) {
    throw new HttpError(400, 'INVALID_SLUG', 'الرابط المختصر يجب أن يكون حروفًا إنجليزية صغيرة وأرقام وشرطات (3-40)');
  }
  const request = await submitRequest(db, input, opts);
  return reviewRequest(db, request.id, {
    ...opts,
    decision: 'approved',
    reviewerId: null,
    slug: typeof input.slug === 'string' && input.slug ? input.slug : undefined,
    published: false, // مسودة: تُنشر من خطوات الإعداد لا من التسجيل
  });
}

module.exports = { submitRequest, listRequests, reviewRequest, instantSignup };
