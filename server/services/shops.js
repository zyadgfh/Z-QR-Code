'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { hashPassword } = require('../lib/auth');
const { asStr, asInt, asMinor, isEmail, parseUserIdentifier, isSlug } = require('../lib/validate');

const TRIAL_DAYS = 7;
const PAID_DAYS = 30;
const MENU_LANGS = ['ar', 'en'];
// العملات المدعومة (عملة العرض لكل محل — المبالغ نفسها أرقام لا تتغير)
const CURRENCIES = ['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'USD', 'EUR'];
// روابط الحضور الرقمي — صاحب المحل يضيفها ويعدلها بنفسه (كل محل بحضوره الخاص)
const SOCIAL_FIELDS = ['facebook', 'instagram', 'tiktok', 'twitter', 'youtube', 'snapchat', 'whatsapp', 'website', 'google_maps'];

// حالة الاشتراك في lib/subscriptionState — مصدر واحد للخادم واللوحة وبوابة «قراءة فقط»
const subscriptionState = require('../lib/subscriptionState');
const plans = require('../lib/plans');

const statusOf = subscriptionState.statusOf;
const daysLeft = subscriptionState.daysLeft;

function isOpen(shop, now = Date.now()) {
  return !subscriptionState.isBlocked(statusOf(shop, now));
}

async function byId(db, id) {
  return db.get('shops', id);
}

async function findBySlug(db, slug) {
  const rows = await db.query('shops', [{ field: 'slug', value: slug }]);
  return rows[0] || null;
}

async function slugTaken(db, slug) {
  return Boolean(await findBySlug(db, slug));
}

async function emailTaken(db, email, fallbackCountry = '20') {
  const parsed = parseUserIdentifier(email, fallbackCountry);
  const key = parsed ? parsed.value : String(email || '').trim().toLowerCase();
  if (!key) return null;
  const rows = await db.query('users', [{ field: 'email', value: key }]);
  if (rows[0]) return rows[0];
  if (parsed && parsed.phone) {
    const byPhone = await db.query('users', [{ field: 'phone_login', value: parsed.phone }]);
    if (byPhone[0]) return byPhone[0];
  }
  return null;
}

/**
 * إنشاء محل + حساب المالك (يقبل بريدًا إلكترونيًا أو رقم هاتف كاسم مستخدم للمالك).
 */
function isAlreadyExists(err) {
  // الذاكرة: code='ALREADY_EXISTS'؛ Firestore (gRPC): code=6
  return Boolean(err) && (err.code === 'ALREADY_EXISTS' || err.code === 6 || /already exists/i.test(String(err.message || '')));
}

async function createShop(
  db,
  { name, slug, phone, menu_language = 'ar', table_count = 5, owner_email, owner_password, owner_password_hash = null, currency = 'EGP', fallbackCountry = '20', published = undefined }
) {
  const sName = asStr(name, { max: 60, min: 2 });
  const sSlug = (asStr(slug, { max: 40, min: 3 }) || '').toLowerCase();
  const parsedOwner = parseUserIdentifier(asStr(owner_email, { max: 160, min: 3 }) || '', fallbackCountry);
  const sPhone = asStr(phone, { max: 20, min: 6 }) || (parsedOwner && parsedOwner.phone ? parsedOwner.phone : null);
  if (!sName) throw new HttpError(400, 'INVALID_NAME', 'اسم المحل مطلوب (2-60 حرف)');
  if (!sSlug || !isSlug(sSlug)) throw new HttpError(400, 'INVALID_SLUG', 'الرابط المختصر يجب أن يكون حروفًا إنجليزية صغيرة وأرقامًا وشرطات (3-40)');
  if (!sPhone) throw new HttpError(400, 'INVALID_PHONE', 'رقم تليفون المحل مطلوب');
  if (!MENU_LANGS.includes(menu_language)) throw new HttpError(400, 'INVALID_LANG', 'اللغة غير مدعومة');
  const tables = asInt(table_count, { min: 1, max: 100 });
  if (!tables) throw new HttpError(400, 'INVALID_TABLES', 'عدد الترابيزات بين 1 و100');
  if (!parsedOwner) throw new HttpError(400, 'INVALID_EMAIL', 'بريد المالك أو رقم هاتفه غير صحيح');
  const sEmail = parsedOwner.value;
  let finalPasswordHash = null;
  if (typeof owner_password_hash === 'string' && owner_password_hash.includes(':')) {
    finalPasswordHash = owner_password_hash;
  } else {
    if (typeof owner_password !== 'string' || owner_password.length < 8)
      throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة سر صاحب الكافيه لازم تكون 8 حروف أو أكتر');
    finalPasswordHash = hashPassword(owner_password);
  }

  if (await slugTaken(db, sSlug)) throw new HttpError(400, 'SLUG_TAKEN', 'هذا الرابط مستخدم بالفعل، اختر رابطًا آخر');
  if (await emailTaken(db, sEmail, fallbackCountry)) throw new HttpError(400, 'EMAIL_TAKEN', 'هذا البريد أو رقم الهاتف مستخدم بالفعل');

  const now = Date.now();
  const shopId = `shop_${sSlug.replace(/-/g, '_')}`;
  const userId = `user_${sSlug.replace(/-/g, '_')}_owner`;

  const shopDoc = {
    slug: sSlug,
    name: sName,
    phone: sPhone,
    menu_language,
    table_count: tables,
    logo_url: null,
    owner_email: sEmail,
    plan: 'free',
    currency: currency && CURRENCIES.includes(currency) ? currency : 'EGP',
    created_at: now,
    trial_ends_at: now + TRIAL_DAYS * 86400000,
    paid_until: null,
    locked: false,
    // مسودة إعداد (البند 3): المحل الجديد لا يظهر للجمهور حتى ينشره المالك —
    // غياب الحقل يعني «منشور» فلا يتغيّر سلوك أي محل قائم أو بيانات تجريبية
    ...(published === false ? { published: false } : {}),
  };
  const userDoc = {
    email: sEmail,
    phone_login: parsedOwner.phone || null,
    password_hash: finalPasswordHash,
    role: 'owner',
    created_at: now,
  };
  const memDoc = {
    shop_id: shopId,
    user_id: userId,
    role: 'owner',
    created_at: now,
  };
  // معرّف المحل مشتق من الـ slug، فـ create (يفشل عند الوجود) يجعل تفرد الـ slug ذريًا،
  // والوثائق الثلاث تُكتب معًا أو لا تُكتب (FUNC-12) — بدل set الذي كان يكتب فوق محل قائم.
  try {
    await db.runTransaction(async (tx) => {
      tx.create('shops', shopId, shopDoc);
      tx.create('users', userId, userDoc);
      tx.create('memberships', `mem_${shopId}_${userId}`, memDoc);
    });
  } catch (err) {
    if (isAlreadyExists(err)) throw new HttpError(400, 'SLUG_TAKEN', 'هذا الرابط مستخدم بالفعل، اختر رابطًا آخر');
    throw err;
  }
  return db.get('shops', shopId);
}

/** تحديث إعدادات المحل (المالك فقط) */
/** طرق الدفع عند الكاشير: القائمة جاهزة ومطبّعة من الخدمة (المالك/الكاشير بصلاحية payments) */
async function setPaymentMethods(db, shopId, methods) {
  const shop = await byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  await db.update('shops', shopId, { payment_methods: methods, payment_methods_updated_at: Date.now() });
  return methods;
}

async function updateSettings(db, shopId, patch) {
  const shop = await byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const out = {};
  if (patch.name !== undefined) {
    const v = asStr(patch.name, { max: 60, min: 2 });
    if (!v) throw new HttpError(400, 'INVALID_NAME', 'اسم المحل مطلوب (2-60 حرف)');
    out.name = v;
  }
  if (patch.phone !== undefined) {
    const v = asStr(patch.phone, { max: 20, min: 6 });
    if (!v) throw new HttpError(400, 'INVALID_PHONE', 'رقم التليفون مطلوب (حقل إجباري)');
    out.phone = v;
  }
  if (patch.menu_language !== undefined) {
    if (!MENU_LANGS.includes(patch.menu_language))
      throw new HttpError(400, 'INVALID_LANG', 'اللغة غير مدعومة');
    out.menu_language = patch.menu_language;
  }
  if (patch.table_count !== undefined) {
    const v = asInt(patch.table_count, { min: 1, max: 100 });
    if (!v) throw new HttpError(400, 'INVALID_TABLES', 'عدد الترابيزات بين 1 و100');
    out.table_count = v;
  }
  if (patch.logo_url !== undefined) {
    out.logo_url = patch.logo_url === null || patch.logo_url === '' ? null : require('../lib/validate').asImageUrl(patch.logo_url);
    if (patch.logo_url && !out.logo_url) throw new HttpError(400, 'INVALID_LOGO_URL', 'رابط اللوجو لازم يبدأ بـ https');
  }
  if (patch.cover_url !== undefined) {
    out.cover_url = patch.cover_url === null || patch.cover_url === '' ? null : require('../lib/validate').asImageUrl(patch.cover_url);
    if (patch.cover_url && !out.cover_url) throw new HttpError(400, 'INVALID_COVER_URL', 'رابط صورة الغلاف لازم يبدأ بـ https');
  }
  if (patch.tagline !== undefined) {
    if (patch.tagline === null || String(patch.tagline).trim() === '') {
      out.tagline = null;
    } else {
      const v = asStr(patch.tagline, { max: 140, min: 2 });
      if (!v) throw new HttpError(400, 'INVALID_TAGLINE', 'النبذة الترحيبية بين 2 و140 حرفًا');
      out.tagline = v;
    }
  }
  if (patch.default_eta_minutes !== undefined) {
    const v = asInt(patch.default_eta_minutes, { min: 1, max: 300 });
    if (!v) throw new HttpError(400, 'INVALID_ETA', 'الوقت الافتراضي بين 1 و300 دقيقة');
    out.default_eta_minutes = v;
  }
  // رسوم التوصيل (F-11): اختيارية ≥0 — تُطبق على طلبات التوصيل فقط
  if (patch.delivery_fee !== undefined) {
    if (patch.delivery_fee === null || patch.delivery_fee === '') out.delivery_fee = 0;
    else {
      const v = asMinor(patch.delivery_fee);
      if (v === null || v < 0 || v > 1000 * 100) throw new HttpError(400, 'INVALID_FEE', 'رسوم التوصيل بين 0 و1000');
      out.delivery_fee = v;
    }
  }
  // مواعيد العمل الأسبوعية (F-05): مصفوفة 7 عناصر (0=الأحد) — كل عنصر null (مغلق) أو {open,close}
  if (patch.hours !== undefined) {
    if (patch.hours === null) {
      out.hours = null;
    } else if (!Array.isArray(patch.hours) || patch.hours.length !== 7) {
      throw new HttpError(400, 'INVALID_HOURS', 'مواعيد العمل: مصفوفة من 7 أيام');
    } else {
      const days = patch.hours.map((d) => {
        if (d === null || d === undefined) return null;
        if (typeof d !== 'object' || !/^\d{2}:\d{2}$/.test(String(d.open)) || !/^\d{2}:\d{2}$/.test(String(d.close)))
          throw new HttpError(400, 'INVALID_HOURS', 'صيغة الوقت يجب أن تكون HH:MM');
        return { open: String(d.open), close: String(d.close) };
      });
      out.hours = days;
    }
  }
  // ثيم المنيو (MKT-03)
  if (patch.theme !== undefined) {
    if (patch.theme === null || patch.theme === '') out.theme = null;
    else if (!['dark', 'neon', 'sunset', 'mono'].includes(patch.theme))
      throw new HttpError(400, 'INVALID_THEME', 'ثيم غير معروف');
    else out.theme = patch.theme;
  }
  // ملاحظة الإيصال (الطور 5): نص ختامي يظهر بطباعة الإيصال
  if (patch.receipt_note !== undefined) {
    if (patch.receipt_note === null || patch.receipt_note === '') out.receipt_note = '';
    else {
      const v = asStr(patch.receipt_note, { max: 300 });
      if (v === null || !v) throw new HttpError(400, 'INVALID_NOTE', 'ملاحظة الإيصال حتى 300 حرف');
      out.receipt_note = v;
    }
  }
  // عملة العرض (عملات متعددة): من القائمة المدعومة — المبالغ أرقام والرمز للعرض فقط
  if (patch.currency !== undefined) {
    const v = String(patch.currency || '').toUpperCase();
    if (!CURRENCIES.includes(v)) throw new HttpError(400, 'INVALID_CURRENCY', 'العملة غير مدعومة');
    out.currency = v;
  }
  // روابط التواصل الاجتماعي (الحضور الرقمي): روابط http/https فقط — '' يحذف الحقل
  if (patch.social !== undefined) {
    if (patch.social === null) {
      out.social = null;
    } else {
      if (typeof patch.social !== 'object' || Array.isArray(patch.social)) throw new HttpError(400, 'INVALID_SOCIAL', 'الروابط غير صالحة');
      const clean = {};
      for (const [k, v] of Object.entries(patch.social)) {
        if (!SOCIAL_FIELDS.includes(k)) throw new HttpError(400, 'INVALID_SOCIAL', `حقل غير معروف: ${k}`);
        if (v === null || v === '') continue; // حذف الحقل
        const s = String(v).trim();
        if (s.length > 300 || !/^https?:\/\/.+/i.test(s)) throw new HttpError(400, 'INVALID_SOCIAL', `رابط غير صالح: ${k}`);
        clean[k] = s;
      }
      out.social = Object.keys(clean).length ? clean : null;
    }
  }
  // الضريبة (D8): نسبة 0..30% تُطبق خادميًا على القيمة الخاضعة للضريبة
  if (patch.tax_percent !== undefined) {
    const v = Number(patch.tax_percent);
    if (!Number.isFinite(v) || v < 0 || v > 30)
      throw new HttpError(400, 'INVALID_TAX', 'نسبة الضريبة بين 0 و30');
    out.tax_percent = Math.round(v * 100) / 100;
  }
  // لون الهوية للـ QR والثيمات
  if (patch.brand_color !== undefined) {
    if (patch.brand_color === null || patch.brand_color === '') out.brand_color = null;
    else if (!/^#[0-9a-fA-F]{6}$/.test(String(patch.brand_color)))
      throw new HttpError(400, 'INVALID_COLOR', 'لون الهوية يجب أن يكون بصيغة #RRGGBB');
    else out.brand_color = patch.brand_color.toLowerCase();
  }
  // عرض «قريب منك» (القرب الجغرافي): إعداد المحل — موقع الزبون لا يوصل للسيرفر أبدًا
  if (patch.proximity !== undefined) {
    if (patch.proximity === null) out.proximity = null;
    else if (typeof patch.proximity !== 'object' || Array.isArray(patch.proximity))
      throw new HttpError(400, 'INVALID_PROXIMITY', 'إعدادات القرب غير صالحة');
    else out.proximity = await require('./proximity').normalizeConfig(db, shopId, patch.proximity, shop.proximity);
  }
  // مناطق التوصيل (بعد القرب عشان مركز نصف القطر يبقى معروف في نفس الطلب): المالك بيديرها
  // من الإعدادات؛ مصفوفة فاضية أو `null` = رجوع للرسوم المسطحة القديمة
  if (patch.delivery_zones !== undefined) {
    const zones = require('./deliveryZones').normalizeZones({ ...shop, ...out }, patch.delivery_zones);
    out.delivery_zones = zones && zones.length ? zones : null;
  }
  // برنامج الولاء (F-17): إعداد المحل — التحقق والاحتساب خادمي حصريًا
  if (patch.loyalty !== undefined) {
    const loyalty = require('./loyalty');
    // الدمج بوحدات الواجهة (جنيه): الإعداد المحفوظ بالقروش بيتحوّل قبل ما يتحط مع تعديل العميل
    const cur = loyalty.presentConfig(await loyalty.getConfig(db, shop));
    const merged = { ...cur, ...patch.loyalty };
    // الصيغة القديمة (earn_per) الصريحة تُحترم فوق القيمة المخزونة المحوَّلة — إلا إن أرسل الطلب points_per_unit صراحة
    if (patch.loyalty.earn_per !== undefined && patch.loyalty.points_per_unit === undefined) {
      merged.earn_per = patch.loyalty.earn_per;
      delete merged.points_per_unit;
    }
    out.loyalty = loyalty.normalizeConfig(merged);
  }
  const updated = await db.update('shops', shopId, out);
  // الإعدادات بتظهر في المنيو العام (الاسم، اللوجو، المواعيد، العملة، الولاء): الكاش يتلغي
  require('../lib/menuCache').invalidate(db, shopId);
  require('../lib/shopStatus').invalidate(shopId);
  return updated;
}

/**
 * هل المحل مفتوح الآن حسب مواعيد العمل الأسبوعية؟ (F-05)
 * hours = مصفوفة 7 (0=الأحد) من null (مغلق) أو {open:"HH:MM", close:"HH:MM"}.
 * بلا hours → مفتوح دائمًا. نافذة تعبر منتصف الليل (close < open) مدعومة.
 */
function isOpenNow(shop, now = Date.now()) {
  const hours = shop && shop.hours;
  if (!Array.isArray(hours) || hours.length !== 7) return true;
  // wall clock in the cafe's time zone (the server runs in UTC on Vercel)
  const d = require('../lib/tz').zonedParts(now, require('../lib/tz').shopTz(shop));
  const toMin = (s) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  // نافذة اليوم: إن كانت تعبر منتصف الليل (open>close) فالبداية تكفي اليوم
  // ونافذة الأمس العابرة لمنتصف الليل تغطي ساعات الصباح الباكر
  const inWin = (e, cur, part) => {
    const openM = toMin(e.open);
    const closeM = toMin(e.close);
    if (openM === null || closeM === null) return true; // قيمة تالفة → فتح بأمان
    if (openM === closeM) return part === 'start'; // 24 ساعة تخص اليوم نفسه فقط
    if (openM < closeM) return part === 'start' && cur >= openM && cur < closeM;
    return part === 'start' ? cur >= openM : cur < closeM;
  };
  const cur = d.hour * 60 + d.minute;
  const today = hours[d.weekday];
  const yest = hours[(d.weekday + 6) % 7];
  if (today && inWin(today, cur, 'start')) return true;
  if (yest && inWin(yest, cur, 'end')) return true;
  return false;
}

// ---------- حسابات الموظفين (المالك فقط) ----------

const OPERATIONAL_ROLES = ['cashier', 'barista', 'waiter'];
const DEFAULT_STAFF_PERMS = { orders: true, menu: false, settings: false, prices: false, payments: false };

// أي دور غير معروف يصبح كاشير (DEAD-10: كان فرعًا ثلاثيًا بنتيجتين متطابقتين)
function normalizeStaffRole(role) {
  if (role === 'owner') return 'owner';
  if (OPERATIONAL_ROLES.includes(role)) return role;
  return 'cashier';
}

function safeStaff(user, membership) {
  return {
    id: user.id,
    email: user.email,
    phone: membership.phone || null,
    display_name: membership.display_name || null,
    role: normalizeStaffRole(membership.role, membership.perms),
    active: membership.active !== false && user.active !== false,
    must_change_password: membership.must_change_password === true || user.must_change_password === true,
    created_at: membership.created_at,
    perms: membership.perms || DEFAULT_STAFF_PERMS,
    branch_id: membership.branch_id || null,
  };
}

async function addStaff(db, shopId, { email, password, phone, display_name, role = 'cashier', branch_id = null }) {
  const sEmail = (asStr(email, { max: 120, min: 5 }) || '').toLowerCase();
  if (!sEmail || !isEmail(sEmail)) throw new HttpError(400, 'INVALID_EMAIL', 'بريد الموظف غير صحيح');
  if (typeof password !== 'string' || password.length < 8)
    throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة سر الموظف لازم تكون 8 حروف أو أكتر');
  if (!OPERATIONAL_ROLES.includes(role)) throw new HttpError(400, 'INVALID_ROLE', 'دور الموظف غير صحيح');
  const shop = await byId(db, shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (branch_id) {
    const branch = await db.get('branches', branch_id);
    if (!branch || branch.shop_id !== shopId) throw new HttpError(400, 'INVALID_BRANCH', 'الفرع غير تابع للمحل');
  }
  if (await emailTaken(db, sEmail)) throw new HttpError(400, 'EMAIL_TAKEN', 'هذا البريد مستخدم بالفعل');
  // حد حسابات الموظفين من الخطة (الحدود كلها في lib/plans.js ومفروضة هنا لا في الواجهة)
  const staffLimit = plans.limits(shop).staff;
  if (staffLimit !== null) {
    const existing = (await db.query('memberships', [{ field: 'shop_id', value: shopId }]))
      .filter((m) => m.role !== 'owner' && m.active !== false);
    if (existing.length >= staffLimit) {
      throw plans.upgradeError(
        'STAFF_LIMIT',
        `وصلت حد حسابات الموظفين في ${plans.limits(shop).plan_name_ar} (${staffLimit}) — ترقّي الخطة عشان تضيف موظف`,
        { limit: 'staff', max: staffLimit, used: existing.length, plan: plans.limits(shop).plan }
      );
    }
  }
  const cleanPhone = phone === undefined || phone === null || phone === '' ? null : asStr(phone, { max: 20, min: 6 });
  if (phone !== undefined && phone !== null && phone !== '' && !cleanPhone)
    throw new HttpError(400, 'INVALID_PHONE', 'رقم الموظف غير صحيح');
  const now = Date.now();
  const userId = `user_${crypto.randomUUID().slice(0, 8)}`;
  await db.set('users', userId, {
    email: sEmail,
    password_hash: hashPassword(password),
    role,
    active: true,
    must_change_password: true,
    created_at: now,
  });
  await db.set('memberships', `mem_${shopId}_${userId}`, {
    shop_id: shopId,
    user_id: userId,
    role,
    branch_id: branch_id || null,
    phone: cleanPhone,
    display_name: display_name ? asStr(display_name, { max: 80, min: 1 }) : null,
    active: true,
    must_change_password: true,
    perms: { ...DEFAULT_STAFF_PERMS },
    created_at: now,
  });
  return safeStaff(await db.get('users', userId), await db.get('memberships', `mem_${shopId}_${userId}`));
}

async function listStaff(db, shopId) {
  const mems = await db.query('memberships', [{ field: 'shop_id', value: shopId }]);
  const users = await Promise.all(mems.map((m) => db.get('users', m.user_id)));
  return mems
    .map((m, i) => users[i] && m.role !== 'owner' ? safeStaff(users[i], m) : null)
    .filter(Boolean)
    .sort((a, b) => a.created_at - b.created_at);
}

async function staffMembership(db, shopId, userId) {
  const rows = await db.query('memberships', [{ field: 'shop_id', value: shopId }, { field: 'user_id', value: userId }]);
  const membership = rows[0];
  if (!membership || membership.role === 'owner') throw new HttpError(404, 'NOT_FOUND', 'الموظف غير موجود');
  const user = await db.get('users', userId);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'الموظف غير موجود');
  return { membership, user };
}

async function updateStaff(db, shopId, userId, patch = {}) {
  const { membership, user } = await staffMembership(db, shopId, userId);
  if (patch.active === false && await require('./finance').activeShift(db, shopId, { user_id: userId }))
    throw new HttpError(409, 'SHIFT_OPEN', 'أغلق وردية الموظف قبل تعطيل حسابه');
  const memberPatch = {};
  const userPatch = {};
  if (patch.role !== undefined) {
    if (!OPERATIONAL_ROLES.includes(patch.role)) throw new HttpError(400, 'INVALID_ROLE', 'دور الموظف غير صحيح');
    memberPatch.role = patch.role;
    userPatch.role = patch.role;
  }
  if (patch.phone !== undefined) {
    if (patch.phone === null || patch.phone === '') memberPatch.phone = null;
    else {
      const v = asStr(patch.phone, { max: 20, min: 6 });
      if (!v) throw new HttpError(400, 'INVALID_PHONE', 'رقم الموظف غير صحيح');
      memberPatch.phone = v;
    }
  }
  if (patch.display_name !== undefined) memberPatch.display_name = patch.display_name ? asStr(patch.display_name, { max: 80, min: 1 }) : null;
  if (patch.branch_id !== undefined) {
    if (patch.branch_id === null || patch.branch_id === '') memberPatch.branch_id = null;
    else {
      const branch = await db.get('branches', patch.branch_id);
      if (!branch || branch.shop_id !== shopId) throw new HttpError(400, 'INVALID_BRANCH', 'الفرع غير تابع للمحل');
      memberPatch.branch_id = patch.branch_id;
    }
  }
  if (patch.active !== undefined) {
    memberPatch.active = patch.active === true;
    userPatch.active = patch.active === true;
  }
  if (Object.keys(memberPatch).length) await db.update('memberships', membership.id, { ...memberPatch, updated_at: Date.now() });
  if (Object.keys(userPatch).length) await db.update('users', userId, { ...userPatch, updated_at: Date.now(), token_version: (user.token_version || 0) + 1 });
  return safeStaff(await db.get('users', userId), await db.get('memberships', membership.id));
}

async function resetStaffPassword(db, shopId, userId, password) {
  const { membership, user } = await staffMembership(db, shopId, userId);
  if (typeof password !== 'string' || password.length < 8)
    throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة سر الموظف لازم تكون 8 حروف أو أكتر');
  const now = Date.now();
  await db.update('users', userId, { password_hash: hashPassword(password), must_change_password: true, token_version: (user.token_version || 0) + 1, updated_at: now });
  await db.update('memberships', membership.id, { must_change_password: true, updated_at: now });
  return safeStaff(await db.get('users', userId), await db.get('memberships', membership.id));
}

/** تحديث مصفوفة صلاحيات موظف (F-12) — مفاتيح محصورة، الفرض في مسارات الخادم */
const STAFF_PERMS = ['orders', 'menu', 'settings', 'prices', 'payments', 'finance_read', 'finance_manage'];
async function setStaffPerms(db, shopId, userId, patch) {
  const mems = await db.query('memberships', [
    { field: 'shop_id', value: shopId },
    { field: 'user_id', value: userId },
  ]);
  if (!mems.length || mems[0].role === 'owner') throw new HttpError(404, 'NOT_FOUND', 'الموظف غير موجود');
  if (patch?.orders === false && await require('./finance').activeShift(db, shopId, { user_id: userId }))
    throw new HttpError(409, 'SHIFT_OPEN', 'أغلق وردية الموظف قبل سحب صلاحية الطلبات');
  const unknown = Object.keys(patch || {}).filter((key) => !STAFF_PERMS.includes(key));
  if (unknown.length) throw new HttpError(400, 'UNKNOWN_PERMISSION', `صلاحية غير مسموحة: ${unknown[0]}`);
  const cur = mems[0].perms || { ...DEFAULT_STAFF_PERMS };
  const out = Object.fromEntries(STAFF_PERMS.map((key) => [key, cur[key] === true]));
  for (const k of STAFF_PERMS) {
    if (patch && patch[k] !== undefined) out[k] = patch[k] === true;
  }
  return db.update('memberships', mems[0].id, { perms: out });
}

async function removeStaff(db, shopId, userId) {
  const mems = await db.query('memberships', [
    { field: 'shop_id', value: shopId },
    { field: 'user_id', value: userId },
  ]);
  if (!mems.length || mems[0].role === 'owner') throw new HttpError(404, 'NOT_FOUND', 'الموظف غير موجود');
  if (await require('./finance').activeShift(db, shopId, { user_id: userId }))
    throw new HttpError(409, 'SHIFT_OPEN', 'أغلق وردية الموظف قبل حذف حسابه');
  await db.delete('memberships', mems[0].id);
  await db.delete('users', userId);
  // FUNC-11: الجهاز لا يستمر يستقبل إشعارات طلبات المحل، والجلسات تُبطل صراحةً
  const [subs, sessions] = await Promise.all([
    db.query('push_subscriptions', [{ field: 'shop_id', value: shopId }, { field: 'user_id', value: userId }]),
    db.query('user_sessions', [{ field: 'user_id', value: userId }]),
  ]);
  const now = Date.now();
  await Promise.all([
    ...subs.map((sub) => db.delete('push_subscriptions', sub.id).catch(() => {})),
    ...sessions.filter((row) => !row.revoked_at).map((row) => db.update('user_sessions', row.id, { revoked_at: now }).catch(() => {})),
  ]);
}

/** نسخة احتياطية JSON كاملة للمحل (D6) — مالك فقط؛ الاستعادة بقرار تعارض لاحقًا */
async function exportShop(db, shopId) {
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const [categories, items, option_groups, options, branches, discounts, orders, loyalty_accounts, finance_events, finance_shifts] = await Promise.all([
    db.query('categories', [{ field: 'shop_id', value: shopId }]),
    db.query('items', [{ field: 'shop_id', value: shopId }]),
    db.query('option_groups', [{ field: 'shop_id', value: shopId }]),
    db.query('options', [{ field: 'shop_id', value: shopId }]),
    db.query('branches', [{ field: 'shop_id', value: shopId }]),
    db.query('discounts', [{ field: 'shop_id', value: shopId }]),
    db.query('orders', [{ field: 'shop_id', value: shopId }]),
    db.query('loyalty_accounts', [{ field: 'shop_id', value: shopId }]),
    db.query('finance_events', [{ field: 'shop_id', value: shopId }]),
    db.query('finance_shifts', [{ field: 'shop_id', value: shopId }]),
  ]);
  orders.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  return {
    schema: 'z-qr-code-export-1',
    exported_at: Date.now(),
    shop,
    categories,
    items,
    option_groups,
    options,
    branches,
    discounts,
    orders: orders.slice(0, 2000),
    loyalty_accounts,
    finance_events,
    finance_shifts,
  };
}

module.exports = {
  TRIAL_DAYS,
  subscriptionState,
  PAID_DAYS,
  MENU_LANGS,
  CURRENCIES,
  SOCIAL_FIELDS,
  statusOf,
  isOpen,
  isOpenNow,
  daysLeft,
  byId,
  findBySlug,
  slugTaken,
  emailTaken,
  createShop,
  updateSettings,
  setPaymentMethods,
  addStaff,
  listStaff, setStaffPerms, exportShop,
  updateStaff,
  resetStaffPassword,
  normalizeStaffRole,
  OPERATIONAL_ROLES,
  removeStaff,
};
