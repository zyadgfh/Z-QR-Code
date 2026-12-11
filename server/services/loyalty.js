'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asMoney } = require('../lib/validate');
const { normalizePhone, toE164 } = require('../lib/sms');
const totp = require('../lib/totp');
const { mfaPepper } = require('../lib/secrets');
const audit = require('./audit');

// ---------- الولاء بالنقاط (F-17) — كل الحسابات خادمية ودورة كاملة مضادة للتلاعب ----------
// هوية الزبون برقم الموبايل الموحد (E.164)؛ الحساب لكل (shop_id, phone).
// الكسب: عند إنشاء الطلب بنقاط floor(الإجمالي النهائي × points_per_unit) مرة واحدة لكل طلب.
// الاسترداد: يتطلب تحققًا من ملكية الرقم عبر إما بوت تيليجرام أو Google Authenticator (TOTP) باختيار العميل.

const DEFAULTS = { enabled: false, points_per_unit: 0.5, redeem_value: 1, max_percent: 50, reward_threshold: 30 };
const SESSION_TTL_MS = 15 * 60 * 1000; // جلسة استرداد موثقة صالحة 15 دقيقة
const OTP_TTL_MS = 5 * 60 * 1000; // رمز تيليجرام صالح 5 دقائق
const TG_LINK_TTL_MS = 10 * 60 * 1000; // رمز ربط تيليجرام صالح 10 دقائق
const LOCKOUT_MS = 5 * 60 * 1000; // قفل مؤقت بعد 5 محاولات خاطئة
const MAX_FAILED_ATTEMPTS = 5;
// SEC-09: توكن إعداد Google Authenticator قصير العمر ويُستعمل مرة واحدة فقط
const TOTP_SETUP_TTL_MS = 5 * 60 * 1000;

function pepperOf(env) {
  return mfaPepper(env || process.env);
}

function validPhoneOrThrow(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || !/^[+\d][\d\s()-]{5,19}$/.test(s)) {
    throw new HttpError(400, 'PHONE_INVALID', 'رقم الهاتف غير صحيح');
  }
  return s;
}

function phoneKey(raw, env) {
  const cc = (env && env.DEFAULT_COUNTRY_CODE) || process.env.DEFAULT_COUNTRY_CODE || '20';
  return toE164(raw, cc);
}

function identityId(e164) {
  return `lid_${crypto.createHash('sha256').update(String(e164)).digest('hex').slice(0, 24)}`;
}

function sessionDocId(rawToken) {
  return `lss_${crypto.createHash('sha256').update(String(rawToken)).digest('hex').slice(0, 32)}`;
}

/** بصمة توكن الإعداد: يُخزَّن الهاش فقط، ولا يعود التوكن نفسه في أي رد غير رد الإعداد */
function tokenHash(raw, env) {
  return totp.hashWithPepper(String(raw), pepperOf(env));
}

/** مقارنة بزمن ثابت لبصمتين نصيتين */
function sameHash(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

function tgLinkDocId(code) {
  return `ltg_${crypto.createHash('sha256').update(String(code)).digest('hex').slice(0, 32)}`;
}

function canonicalAccountId(shopId, phone, env) {
  return `loy_${crypto.createHash('sha1').update(`${shopId}:${phoneKey(phone, env)}`).digest('hex').slice(0, 16)}`;
}

function legacyAccountId(shopId, phone) {
  return `loy_${crypto.createHash('sha1').update(`${shopId}:${String(phone || '').trim()}`).digest('hex').slice(0, 16)}`;
}

function normalizeConfig(patch) {
  const out = { ...DEFAULTS };
  if (!patch || typeof patch !== 'object') return out;
  if (patch.enabled !== undefined) out.enabled = patch.enabled === true;
  let legacy = null;
  if (patch.earn_per !== undefined) {
    const v = asMoney(patch.earn_per);
    if (v === null || v < 1 || v > 10000) throw new HttpError(400, 'INVALID_LOYALTY', 'نقاط الكسب: جنيه لكل نقطة بين 1 و10000');
    legacy = Math.round((1 / v) * 100) / 100;
  }
  if (patch.points_per_unit !== undefined) {
    const v = asMoney(patch.points_per_unit);
    if (v === null || v < 0.01 || v > 100) throw new HttpError(400, 'INVALID_LOYALTY', 'نقاط الكسب: بين 0.01 و100 نقطة لكل وحدة عملة');
    out.points_per_unit = v;
  } else if (legacy !== null) {
    out.points_per_unit = legacy;
  }
  if (patch.redeem_value !== undefined) {
    const v = asMoney(patch.redeem_value);
    if (v === null || v <= 0 || v > 100) throw new HttpError(400, 'INVALID_LOYALTY', 'قيمة النقطة بين 0.1 و100 جنيه');
    out.redeem_value = v;
  }
  if (patch.max_percent !== undefined) {
    const v = Number(patch.max_percent);
    if (!Number.isFinite(v) || v < 5 || v > 100) throw new HttpError(400, 'INVALID_LOYALTY', 'أقصى نسبة استرداد بين 5% و100%');
    out.max_percent = Math.round(v);
  }
  // حد المكافأة: عند وصول رصيد الزبون لهذا الرقم يُنبَّه المالك والكاشير على تيليجرام (0 = بلا تنبيه)
  if (patch.reward_threshold !== undefined) {
    const v = Math.floor(Number(patch.reward_threshold));
    if (!Number.isFinite(v) || v < 0 || v > 100000) throw new HttpError(400, 'INVALID_LOYALTY', 'حد نقاط المكافأة بين 0 و100000 نقطة');
    out.reward_threshold = v;
  }
  return out;
}

async function getConfig(db, shop) {
  const cfg = (shop && shop.loyalty) || {};
  let ppu = cfg.points_per_unit;
  if (ppu === undefined && cfg.earn_per) ppu = Math.round((1 / cfg.earn_per) * 100) / 100;
  return {
    enabled: cfg.enabled === true,
    points_per_unit: ppu ?? DEFAULTS.points_per_unit,
    redeem_value: cfg.redeem_value ?? DEFAULTS.redeem_value,
    max_percent: cfg.max_percent ?? DEFAULTS.max_percent,
    reward_threshold: cfg.reward_threshold ?? DEFAULTS.reward_threshold,
  };
}

async function getAccount(db, shopId, phone, env) {
  const cid = canonicalAccountId(shopId, phone, env);
  const row = await db.get('loyalty_accounts', cid);
  if (row) return row;
  const lid = legacyAccountId(shopId, phone);
  if (lid !== cid) {
    const legacy = await db.get('loyalty_accounts', lid);
    if (legacy) return legacy;
  }
  return { id: cid, shop_id: shopId, phone: normalizePhone(phone), points: 0, earned_total: 0, redeemed_total: 0, updated_at: 0 };
}

/** قراءة الحساب داخل معاملة ذرية (مع توافق المعرف القديم) */
async function readAccountTx(tx, shopId, phone, env) {
  const cid = canonicalAccountId(shopId, phone, env);
  const lid = legacyAccountId(shopId, phone);
  const primary = await tx.get('loyalty_accounts', cid);
  const legacy = !primary && lid !== cid ? await tx.get('loyalty_accounts', lid) : null;
  const current = primary || legacy;
  return {
    canonicalId: cid,
    legacyToDelete: legacy ? lid : null,
    exists: Boolean(current),
    doc: current || {
      id: cid,
      shop_id: shopId,
      phone: normalizePhone(phone),
      points: 0,
      earned_total: 0,
      redeemed_total: 0,
      created_at: Date.now(),
      updated_at: 0,
    },
  };
}

/** حساب الاسترداد النقي بلا آثار جانبية — يُستعمل داخل المعاملة الذرية */
function computeRedeem(cfg, currentPoints, phone, pointsRequested, totalAfterDiscount) {
  if (!cfg.enabled) throw new HttpError(400, 'LOYALTY_OFF', 'برنامج الولاء غير مفعل في هذا المحل');
  if (!phone) throw new HttpError(400, 'PHONE_REQUIRED', 'الاسترداد يحتاج رقم الهاتف');
  const pts = Math.floor(Number(pointsRequested));
  if (!Number.isFinite(pts) || pts <= 0) throw new HttpError(400, 'INVALID_REDEEM', 'عدد النقاط غير صحيح');
  if ((currentPoints || 0) < pts) throw new HttpError(400, 'NO_POINTS', `رصيدك ${currentPoints || 0} نقطة فقط`);
  const cap = Math.round(totalAfterDiscount * (cfg.max_percent / 100) * 100) / 100;
  const discount = Math.min(Math.round(pts * cfg.redeem_value * 100) / 100, cap, totalAfterDiscount);
  const used = Math.ceil(discount / cfg.redeem_value);
  if (used <= 0) throw new HttpError(400, 'INVALID_REDEEM', 'عدد النقاط غير صحيح');
  return { points_used: used, discount };
}

/** كتابة محصلة الخصم والكسب معًا في خطوة واحدة داخل المعاملة الذرية */
function writeAccountDeltaTx(tx, shopId, phone, accState, { pointsUsed = 0, pointsEarned = 0 }, now = Date.now()) {
  if (pointsUsed <= 0 && pointsEarned <= 0) return;
  const base = accState.doc;
  const nextPoints = Math.max(0, (base.points || 0) - pointsUsed + pointsEarned);
  const nextDoc = {
    id: accState.canonicalId,
    shop_id: shopId,
    phone: base.phone || normalizePhone(phone),
    points: nextPoints,
    earned_total: (base.earned_total || 0) + pointsEarned,
    redeemed_total: (base.redeemed_total || 0) + pointsUsed,
    // علامة تنبيه حد المكافأة تبقى مع الرصيد، وتُصفّر عند الاستبدال (رصيد جديد = وصول جديد)
    reward_alerted: pointsUsed > 0 ? false : base.reward_alerted === true,
    reward_threshold_sent: pointsUsed > 0 ? null : base.reward_threshold_sent ?? null,
    reward_alerted_at: base.reward_alerted_at || null,
    created_at: base.created_at || now,
    updated_at: now,
  };
  tx.set('loyalty_accounts', accState.canonicalId, nextDoc);
  if (accState.legacyToDelete) {
    tx.delete('loyalty_accounts', accState.legacyToDelete);
  }
}

/**
 * عكس أثر طلب ملغى/مسترد على الرصيد (FUNC-03): خصم النقاط المكتسبة وإعادة المستبدلة.
 * الرصيد لا ينزل تحت الصفر (قد يكون الزبون صرف النقاط المكتسبة بالفعل).
 */
function writeAccountReversalTx(tx, shopId, phone, accState, { pointsEarned = 0, pointsUsed = 0 }, now = Date.now()) {
  if (!accState.exists || (pointsEarned <= 0 && pointsUsed <= 0)) return;
  const base = accState.doc;
  const nextPoints = Math.max(0, (base.points || 0) - pointsEarned + pointsUsed);
  // إلغاء الطلب بيرجّع الرصيد تحت حد المكافأة: لازم علامة التنبيه تتصفّر عشان لو الزبون عدّى الحد تاني يتنبّه من جديد
  const sentThreshold = Number(base.reward_threshold_sent) || 0;
  const clearAlert = sentThreshold > 0 && nextPoints < sentThreshold;
  tx.set('loyalty_accounts', accState.canonicalId, {
    id: accState.canonicalId,
    shop_id: shopId,
    phone: base.phone || normalizePhone(phone),
    points: nextPoints,
    earned_total: Math.max(0, (base.earned_total || 0) - pointsEarned),
    redeemed_total: Math.max(0, (base.redeemed_total || 0) - pointsUsed),
    reward_alerted: clearAlert ? false : base.reward_alerted === true,
    reward_threshold_sent: clearAlert ? null : base.reward_threshold_sent ?? null,
    reward_alerted_at: base.reward_alerted_at || null,
    created_at: base.created_at || now,
    updated_at: now,
  });
  if (accState.legacyToDelete) tx.delete('loyalty_accounts', accState.legacyToDelete);
}

/**
 * محادثة تيليجرام الموثقة لرقم الزبون (ربطها الزبون بنفسه عبر مشاركة جهة الاتصال مع البوت).
 * البوت لا يستطيع مراسلة من لم يبدأ محادثة معه، لذا هذا هو المسار الوحيد للوصول للزبون.
 */
async function telegramChatForPhone(db, phone, env) {
  if (!phone) return null;
  const e164 = phoneKey(phone, env);
  if (!e164) return null;
  const identity = await db.get('loyalty_identities', identityId(e164));
  return identity && identity.telegram_verified === true && identity.telegram_chat_id ? String(identity.telegram_chat_id) : null;
}

// ---------- التحقق من ملكية الرقم (Telegram Bot أو Google Authenticator TOTP) ----------

async function isSessionValid(db, phone, loyaltyToken, env) {
  if (typeof loyaltyToken !== 'string' || loyaltyToken.length < 16) return false;
  const sess = await db.get('loyalty_sessions', sessionDocId(loyaltyToken));
  if (!sess || !Number.isFinite(sess.expires_at) || sess.expires_at <= Date.now()) return false;
  return sess.phone_e164 === phoneKey(phone, env);
}

async function requireVerifiedSession(db, phone, loyaltyToken, env) {
  if (!phone) throw new HttpError(400, 'PHONE_REQUIRED', 'الاسترداد يحتاج رقم الهاتف');
  const ok = await isSessionValid(db, phone, loyaltyToken, env);
  if (!ok) {
    throw new HttpError(
      401,
      'LOYALTY_AUTH_REQUIRED',
      'يرجى تأكيد رقم الهاتف عبر بوت تيليجرام أو Google Authenticator قبل استرداد النقاط'
    );
  }
}

async function issueSession(db, phone, method = 'totp', env) {
  const e164 = phoneKey(phone, env);
  const rawToken = `ls_${crypto.randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  const expires_at = now + SESSION_TTL_MS;
  await db.set('loyalty_sessions', sessionDocId(rawToken), {
    phone_e164: e164,
    method,
    created_at: now,
    expires_at,
  });
  return { loyalty_token: rawToken, expires_at, method };
}

/** رصيد الزبون وحالة وسائل التحقق المتاحة للرقم */
async function publicBalance(db, shop, phone, { env = process.env, loyaltyToken = null } = {}) {
  validPhoneOrThrow(phone);
  const cfg = await getConfig(db, shop);
  const acc = await getAccount(db, shop.id, phone, env);
  const e164 = phoneKey(phone, env);
  const identity = await db.get('loyalty_identities', identityId(e164));
  const verified = await isSessionValid(db, phone, loyaltyToken, env);
  const botUsername = String((env && env.TELEGRAM_BOT_USERNAME) || '').trim().replace(/^@/, '') || null;
  const telegramConfigured = Boolean(env && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET);
  return {
    enabled: cfg.enabled,
    // SEC-09: الرصيد لا يُعاد لطالب غير موثق. معرفة رقم الهاتف وحدها ما كانتش تكشف نقاط العميل
    // قبل الإصلاح؛ دلوقتي الرصيد يظهر فقط مع جلسة موثقة (تيليجرام أو Google Authenticator).
    points: verified ? acc.points : null,
    points_visible: verified,
    points_per_unit: cfg.points_per_unit,
    redeem_value: cfg.redeem_value,
    max_percent: cfg.max_percent,
    reward_threshold: cfg.reward_threshold,
    verified,
    auth: {
      totp_enabled: Boolean(identity && identity.totp_enabled),
      telegram_linked: Boolean(identity && identity.telegram_verified && identity.telegram_chat_id),
      telegram_available: telegramConfigured,
      bot_username: botUsername,
    },
  };
}

/**
 * تسجيل الزبون في ولاء المحل من شاشة الترحيب عند مسح QR:
 * ينشئ حساب نقاط صفريًا إن لم يوجد (لا يمنح ولا يمس أي نقاط موجودة)، ويعيد حالة الحماية
 * ليعرض العميل خطوتي ربط Telegram وتفعيل Google Authenticator.
 */
async function registerCustomer(db, shop, rawPhone, { env = process.env, loyaltyToken = null } = {}) {
  const phone = validPhoneOrThrow(rawPhone);
  let created = false;
  await db.runTransaction(async (tx) => {
    const accState = await readAccountTx(tx, shop.id, phone, env);
    if (accState.exists) return;
    created = true;
    const now = Date.now();
    tx.set('loyalty_accounts', accState.canonicalId, { ...accState.doc, created_at: now, updated_at: now, source: 'welcome' });
  });
  const balance = await publicBalance(db, shop, phone, { env, loyaltyToken });
  return { ...balance, registered: true, created };
}

/**
 * بدء إعداد Google Authenticator (TOTP) لرقم هاتف.
 * SEC-09: إثبات ملكية الرقم إلزامي دائمًا قبل تسليم أي سرّ — جلسة ولاء موثقة
 * (من تيليجرام أو من تطبيق Authenticator نفسه). رقم غير محمي ما بقاش يتفعّل
 * بمجرد معرفة رقمه: لازم صاحبه يثبت ملكيته خادميًا الأول (تيليجرام أولًا).
 * ويُصدر مع السرّ توكن إعداد قصير العمر لمرة واحدة يلزم لإتمام التفعيل.
 */
async function setupTotp(db, env, rawPhone, loyaltyToken = null, ctx = {}) {
  const phone = validPhoneOrThrow(rawPhone);
  const e164 = phoneKey(phone, env);
  const id = identityId(e164);
  const existing = await db.get('loyalty_identities', id);
  const totpEnabled = Boolean(existing && existing.totp_enabled === true);
  const hasSession = await isSessionValid(db, phone, loyaltyToken, env);
  if (!hasSession) {
    throw new HttpError(
      401,
      'LOYALTY_AUTH_REQUIRED',
      totpEnabled
        ? 'لإعادة إعداد Google Authenticator لازم جلسة موثقة: أكد الرقم عبر بوت تيليجرام أو أدخل كودًا من تطبيقك الحالي'
        : 'قبل تفعيل Google Authenticator لازم تثبت إن الرقم رقمك: اربط رقمك ببوت تيليجرام واضغط مشاركة رقم الهاتف، وأدخل الكود اللي وصلك'
    );
  }
  const secret = totp.generateSecret();
  const otpauth = totp.otpauthUri(e164, secret);
  const setupToken = `lts_${crypto.randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  await db.set('loyalty_identities', id, {
    ...(existing || { phone_e164: e164, totp_enabled: false, telegram_verified: false, failed_attempts: 0, created_at: now }),
    phone_e164: e164,
    totp_pending_secret: secret,
    totp_setup_hash: tokenHash(setupToken, env),
    totp_setup_expires_at: now + TOTP_SETUP_TTL_MS,
    updated_at: now,
  });
  return {
    secret,
    otpauth,
    otpauth_url: otpauth,
    setup_token: setupToken,
    setup_expires_at: now + TOTP_SETUP_TTL_MS,
    phone: e164,
  };
}

/**
 * بدء ربط رقم الهاتف ببوت تيليجرام: يصدر أمر /start loy_... صالح لمدة 10 دقائق.
 */
async function startTelegramLink(db, env, rawPhone) {
  const phone = validPhoneOrThrow(rawPhone);
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'التحقق عبر تيليجرام غير مهيأ حاليًا — يمكنك استخدام Google Authenticator');
  }
  const e164 = phoneKey(phone, env);
  const identity = await db.get('loyalty_identities', identityId(e164));
  const code = `loy_${crypto.randomBytes(18).toString('base64url')}`;
  const now = Date.now();
  const expires_at = now + TG_LINK_TTL_MS;
  await db.set('loyalty_tg_links', tgLinkDocId(code), {
    phone_e164: e164,
    created_at: now,
    expires_at,
  });
  const botUsername = String(env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '') || null;
  const botUrl = botUsername ? `https://t.me/${botUsername}?start=${code}` : null;
  return {
    code,
    command: `/start ${code}`,
    bot_url: botUrl,
    deep_link: botUrl,
    telegram_linked: Boolean(identity && identity.telegram_verified && identity.telegram_chat_id),
    expires_at,
  };
}

/**
 * إرسال رمز تحقق مكون من 6 أرقام عبر بوت تيليجرام للرقم المربوط مسبقًا.
 */
async function sendTelegramOtp(db, env, notifier, rawPhone) {
  const phone = validPhoneOrThrow(rawPhone);
  if (!env || !env.TELEGRAM_BOT_TOKEN) {
    throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'التحقق عبر تيليجرام غير مهيأ حاليًا — يمكنك استخدام Google Authenticator');
  }
  const e164 = phoneKey(phone, env);
  const id = identityId(e164);
  const identity = await db.get('loyalty_identities', id);
  if (!identity || !identity.telegram_verified || !identity.telegram_chat_id) {
    throw new HttpError(400, 'TELEGRAM_NOT_LINKED', 'اربط رقم هاتفك ببوت تيليجرام أولًا ثم اطلب رمز التحقق');
  }
  const otp = String(crypto.randomInt(100000, 1000000));
  const now = Date.now();
  const expires_at = now + OTP_TTL_MS;
  await db.update('loyalty_identities', id, {
    otp_hash: totp.hashWithPepper(otp, pepperOf(env)),
    otp_expires_at: expires_at,
    updated_at: now,
  });
  await notifier.sendTelegram(
    String(identity.telegram_chat_id),
    `رمز التحقق لاسترداد نقاط الولاء هو: ${otp}\nصالح لمدة 5 دقائق ولا تشاركه مع أحد.`
  );
  return { ok: true, sent: true, expires_at };
}

/**
 * معالجة رسائل ويب هوك تيليجرام الخاصة بتأكيد أرقام ولاء العملاء:
 * 1) /start loy_... → يطلب من المستخدم مشاركة جهة اتصاله الأصلية في تيليجرام (request_contact)
 *    أو يرسل الرمز فورًا إن كانت نفس المحادثة موثقة لهذا الرقم بالفعل.
 * 2) message.contact → يتحقق خادميًا أن contact.user_id === from.id وأن الرقم يطابق المطلوب،
 *    ثم يوثق الربط ويرسل رمز التحقق المكون من 6 أرقام فورًا.
 */
async function handleTelegramWebhook(db, env, notifier, msg) {
  const chat = msg && msg.chat;
  if (!chat || chat.type !== 'private' || !Number.isSafeInteger(chat.id)) return false;
  const chatId = String(chat.id);
  const text = String((msg && msg.text) || '').trim();

  const startMatch = text.match(/^\/start\s+(loy_[A-Za-z0-9_-]{16,48})$/);
  if (startMatch) {
    const code = startMatch[1];
    const linkId = tgLinkDocId(code);
    const link = await db.get('loyalty_tg_links', linkId);
    const now = Date.now();
    if (!link || !Number.isFinite(link.expires_at) || link.expires_at <= now) {
      await notifier.sendTelegram(chatId, 'انتهت صلاحية رابط التحقق. اطلب رمز ربط جديدًا من صفحة السلة.');
      return true;
    }
    await db.delete('loyalty_tg_links', linkId).catch(() => {});
    const id = identityId(link.phone_e164);
    const existing = await db.get('loyalty_identities', id);
    if (existing && existing.telegram_verified && String(existing.telegram_chat_id) === chatId) {
      const otp = String(crypto.randomInt(100000, 1000000));
      await db.update('loyalty_identities', id, {
        otp_hash: totp.hashWithPepper(otp, pepperOf(env)),
        otp_expires_at: now + OTP_TTL_MS,
        updated_at: now,
      });
      await notifier.sendTelegram(
        chatId,
        `رمز التحقق لاسترداد نقاط الولاء هو: ${otp}\nصالح لمدة 5 دقائق.`
      );
      return true;
    }

    await db.set('loyalty_tg_chats', chatId, {
      pending_phone_e164: link.phone_e164,
      created_at: now,
      expires_at: now + TG_LINK_TTL_MS,
    });
    await notifier.sendTelegram(
      chatId,
      `لتأكيد ملكيتك للرقم ${link.phone_e164} واستلام رمز نقاط الولاء، اضغط زر مشاركة رقم هاتفك بالأسفل:`,
      {
        reply_markup: {
          keyboard: [[{ text: 'مشاركة رقم هاتفي للتأكيد', request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      }
    );
    return true;
  }

  if (msg && msg.contact) {
    const contact = msg.contact;
    const fromId = msg.from && msg.from.id;
    if (!Number.isSafeInteger(fromId) || contact.user_id !== fromId || !contact.phone_number) {
      await notifier.sendTelegram(
        chatId,
        'يرجى مشاركة رقم هاتفك الشخصي المسجل في تيليجرام عبر الزر المخصص فقط.',
        { reply_markup: { remove_keyboard: true } }
      );
      return true;
    }
    const contactE164 = phoneKey(contact.phone_number, env);
    const pendingChat = await db.get('loyalty_tg_chats', chatId);
    const now = Date.now();
    if (pendingChat && Number.isFinite(pendingChat.expires_at) && pendingChat.expires_at > now) {
      if (pendingChat.pending_phone_e164 !== contactE164) {
        await notifier.sendTelegram(
          chatId,
          'رقم الهاتف في حساب تيليجرام لا يطابق الرقم المدخل في الطلب. تأكد من إدخال نفس رقمك.',
          { reply_markup: { remove_keyboard: true } }
        );
        return true;
      }
    }
    if (pendingChat) await db.delete('loyalty_tg_chats', chatId).catch(() => {});

    const id = identityId(contactE164);
    const existing = await db.get('loyalty_identities', id);
    const otp = String(crypto.randomInt(100000, 1000000));
    await db.set('loyalty_identities', id, {
      ...(existing || { totp_enabled: false, failed_attempts: 0, created_at: now }),
      phone_e164: contactE164,
      telegram_verified: true,
      telegram_chat_id: chatId,
      telegram_verified_at: now,
      otp_hash: totp.hashWithPepper(otp, pepperOf(env)),
      otp_expires_at: now + OTP_TTL_MS,
      updated_at: now,
    });
    await notifier.sendTelegram(
      chatId,
      `تم توثيق رقمك بنجاح. رمز التحقق لاسترداد نقاط الولاء هو: ${otp}\nأدخله في صفحة الطلب خلال 5 دقائق.`,
      { reply_markup: { remove_keyboard: true } }
    );
    return true;
  }

  return false;
}

/**
 * التحقق من رمز الـ 6 أرقام (إما عبر Google Authenticator TOTP أو عبر بوت تيليجرام)
 * وإصدار توكن جلسة استرداد موثقة مرتبطة بالرقم.
 */
async function verifyCode(db, env, rawPhone, body = {}, ctx = {}) {
  const phone = validPhoneOrThrow(rawPhone);
  const method = body.method === 'telegram' ? 'telegram' : body.method === 'totp' ? 'totp' : null;
  if (!method) throw new HttpError(400, 'INVALID_METHOD', 'اختر وسيلة التحقق: تيليجرام أو Google Authenticator');
  const code = typeof body.code === 'string' ? body.code.trim() : String(body.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    throw new HttpError(400, 'INVALID_CODE', 'رمز التحقق يجب أن يكون 6 أرقام');
  }

  const e164 = phoneKey(phone, env);
  const id = identityId(e164);
  const now = Date.now();

  const checkResult = await db.runTransaction(async (tx) => {
    const identity = await tx.get('loyalty_identities', id);
    if (!identity) {
      return { status: 'NOT_SETUP' };
    }
    if (identity.locked_until && identity.locked_until > now) {
      return { status: 'LOCKED' };
    }

    if (method === 'totp') {
      // SEC-09: أول تفعيل يحتاج توكن الإعداد اللي إصدره setupTotp بعد إثبات الملكية،
      // قصير العمر ولمرة واحدة — عشان طرف تالت ما يقدرش يبدأ إعداد ويبطل تفعيل العميل.
      const enrolling = identity.totp_enabled !== true;
      if (enrolling) {
        const setupToken = typeof body.setup_token === 'string' ? body.setup_token.trim() : '';
        if (!identity.totp_setup_hash) return { status: 'SETUP_REQUIRED' };
        if (!Number.isFinite(identity.totp_setup_expires_at) || identity.totp_setup_expires_at <= now) {
          return { status: 'SETUP_EXPIRED' };
        }
        if (!setupToken || !sameHash(tokenHash(setupToken, env), identity.totp_setup_hash)) {
          return { status: 'SETUP_REQUIRED' };
        }
      }
      const secret = enrolling ? identity.totp_pending_secret : identity.totp_secret;
      if (!secret) return { status: 'NOT_SETUP' };

      const stepSize = 30000;
      const curStep = Math.floor(now / stepSize);
      const secretBuf = totp.base32Decode(secret);
      let matchedStep = null;
      for (let i = -1; i <= 1; i++) {
        const candidateStep = curStep + i;
        const expected = totp.totpCodeAtStep(secretBuf, candidateStep);
        const a = Buffer.from(code);
        const b = Buffer.from(expected);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          matchedStep = candidateStep;
          break;
        }
      }
      if (matchedStep === null || (Number.isFinite(identity.last_totp_step) && matchedStep <= identity.last_totp_step)) {
        const fails = (identity.failed_attempts || 0) + 1;
        tx.update('loyalty_identities', id, {
          failed_attempts: fails >= MAX_FAILED_ATTEMPTS ? 0 : fails,
          locked_until: fails >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : null,
          updated_at: now,
        });
        return { status: fails >= MAX_FAILED_ATTEMPTS ? 'LOCKED' : 'BAD_CODE' };
      }

      tx.set('loyalty_identities', id, {
        ...identity,
        totp_enabled: true,
        totp_secret: secret,
        totp_pending_secret: null,
        totp_setup_hash: null,
        totp_setup_expires_at: null,
        last_totp_step: matchedStep,
        failed_attempts: 0,
        locked_until: null,
        updated_at: now,
      });
      return { status: 'OK', enrolled: enrolling };
    }

    // method === 'telegram'
    if (!identity.telegram_verified || !identity.otp_hash || !identity.otp_expires_at || identity.otp_expires_at <= now) {
      return { status: 'EXPIRED_OR_MISSING_OTP' };
    }
    const candidateHash = totp.hashWithPepper(code, pepperOf(env));
    const a = Buffer.from(candidateHash);
    const b = Buffer.from(String(identity.otp_hash));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const fails = (identity.failed_attempts || 0) + 1;
      tx.update('loyalty_identities', id, {
        failed_attempts: fails >= MAX_FAILED_ATTEMPTS ? 0 : fails,
        locked_until: fails >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : null,
        updated_at: now,
      });
      return { status: fails >= MAX_FAILED_ATTEMPTS ? 'LOCKED' : 'BAD_CODE' };
    }

    tx.update('loyalty_identities', id, {
      otp_hash: null,
      otp_expires_at: null,
      failed_attempts: 0,
      locked_until: null,
      updated_at: now,
    });
    return { status: 'OK' };
  });

  if (checkResult.status === 'LOCKED') {
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'محاولات خاطئة متكررة — انتظر 5 دقائق ثم حاول مرة أخرى');
  }
  if (checkResult.status === 'NOT_SETUP') {
    throw new HttpError(400, 'LOYALTY_AUTH_NOT_SETUP', 'فعّل وسيلة التحقق لهذا الرقم أولًا ثم أدخل الرمز');
  }
  if (checkResult.status === 'SETUP_REQUIRED') {
    throw new HttpError(401, 'LOYALTY_SETUP_TOKEN_REQUIRED', 'ابدأ إعداد Google Authenticator من الصفحة من جديد — توكن الإعداد غير صالح أو مستعمل');
  }
  if (checkResult.status === 'SETUP_EXPIRED') {
    throw new HttpError(400, 'LOYALTY_SETUP_TOKEN_EXPIRED', 'انتهت صلاحية جلسة الإعداد (٥ دقائق) — ابدأ الإعداد من جديد');
  }
  if (checkResult.status === 'EXPIRED_OR_MISSING_OTP') {
    throw new HttpError(400, 'OTP_EXPIRED', 'انتهت صلاحية رمز تيليجرام أو لم يُطلب بعد — اطلب رمزًا جديدًا');
  }
  if (checkResult.status !== 'OK') {
    throw new HttpError(401, 'INVALID_LOYALTY_CODE', 'رمز التحقق غير صحيح');
  }

  const sess = await issueSession(db, phone, method, env);
  // سجل تدقيق للمالك: تفعيل Authenticator لرقم جديد لازم يبان في GET /api/shop/audit
  if (method === 'totp' && checkResult.enrolled === true) {
    await audit.log(
      db,
      { shop_id: (ctx && ctx.shopId) || null },
      'loyalty.totp_enrolled',
      `${e164} · ip ${(ctx && ctx.ip) || '-'}`
    );
  }
  return { ok: true, ...sess };
}

async function credit(db, shop, phone, finalTotal, env) {
  const cfg = await getConfig(db, shop);
  if (!cfg.enabled || !phone) return 0;
  const pts = Math.floor(finalTotal * cfg.points_per_unit);
  if (pts <= 0) return 0;
  await db.runTransaction(async (tx) => {
    const accState = await readAccountTx(tx, shop.id, phone, env);
    writeAccountDeltaTx(tx, shop.id, phone, accState, { pointsUsed: 0, pointsEarned: pts });
  });
  return pts;
}

/** قائمة الحسابات الأعلى رصيدًا للمالك */
async function listAccounts(db, shopId, limit = 50) {
  const rows = await db.query('loyalty_accounts', [{ field: 'shop_id', value: shopId }]);
  return rows.sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, Math.max(1, Math.min(200, limit)));
}

module.exports = {
  DEFAULTS,
  registerCustomer,
  normalizeConfig,
  getConfig,
  getAccount,
  readAccountTx,
  computeRedeem,
  writeAccountDeltaTx,
  writeAccountReversalTx,
  publicBalance,
  setupTotp,
  startTelegramLink,
  sendTelegramOtp,
  handleTelegramWebhook,
  verifyCode,
  issueSession,
  requireVerifiedSession,
  isSessionValid,
  credit,
  listAccounts,
  phoneKey,
  telegramChatForPhone,
};

