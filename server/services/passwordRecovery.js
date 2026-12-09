'use strict';

/**
 * استعادة كلمة المرور (DEAD-04 / INC-01) — بطريقتين فقط يختار المستخدم بينهما:
 *  1) بوت تيليجرام: رمز من 6 أرقام يصل لمحادثة تيليجرام المربوطة مسبقًا بالحساب.
 *  2) Google Authenticator: رمز التحقق بخطوتين الحالي (للحسابات المفعّل فيها 2FA).
 * لا بريد ولا SMS.
 *
 * ضمانات:
 * - لا كشف لوجود الحساب: نفس الرد لكل المعرّفات، ونفس رسالة الفشل لكل الأسباب.
 * - الرمز مخزن مجزأ بـ pepper، صالح 10 دقائق، ويُستهلك مرة واحدة؛ رمز المصادق لا يُعاد استخدامه.
 * - 5 محاولات خاطئة تقفل الاستعادة 15 دقيقة للحساب (فوق حدود الطلبات لكل IP ولكل معرّف).
 * - النجاح يرفع token_version (يبطل كل الجلسات) ولا يسجل الدخول تلقائيًا، فالتحقق بخطوتين
 *   يبقى مطلوبًا عند الدخول التالي.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { parseUserIdentifier } = require('../lib/validate');
const { hashPasswordAsync } = require('../lib/auth');
const totp = require('../lib/totp');

const LINK_TTL_MS = 10 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_GAP_MS = 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const TOTP_REUSE_MS = 2 * 60 * 1000;
const METHODS = ['telegram', 'totp'];

const GENERIC_FAIL = 'تعذر التحقق: الرمز غير صحيح أو منتهي، أو هذه الطريقة غير مفعّلة لهذا الحساب.';

const { mfaPepper } = require('../lib/secrets');
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const pepperOf = (env = {}) => mfaPepper(env);
const botConfigured = (env = {}) => Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET);

async function findUser(db, env, identifier) {
  const parsed = parseUserIdentifier(String(identifier || '').trim().slice(0, 160), env.DEFAULT_PHONE_COUNTRY_CODE || '20');
  if (!parsed) return null;
  let rows = await db.query('users', [{ field: 'email', value: parsed.value }]);
  if (!rows[0] && parsed.phone) rows = await db.query('users', [{ field: 'phone_login', value: parsed.phone }]);
  const user = rows[0];
  return user && user.active !== false ? user : null;
}

// ---------- ربط تيليجرام بالحساب (من داخل اللوحة، والمستخدم مسجل الدخول) ----------

async function issueTelegramLink(db, env, userId) {
  if (!botConfigured(env)) throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'بوت تيليجرام غير مهيأ بعد');
  const code = `usr_${crypto.randomBytes(24).toString('base64url')}`;
  const expiresAt = Date.now() + LINK_TTL_MS;
  await db.update('users', userId, { tg_recovery_link_hash: sha(code), tg_recovery_link_expires_at: expiresAt });
  const bot = String(env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '');
  return { code, expires_at: expiresAt, bot_url: bot ? `https://t.me/${bot}?start=${code}` : null, bot_username: bot || null };
}

/** يستدعيه ويب هوك تيليجرام عند /start usr_… — يعيد المستخدم المربوط أو null */
async function consumeTelegramLink(db, code, chatId) {
  if (!/^usr_[A-Za-z0-9_-]{32}$/.test(String(code || ''))) return null;
  const hash = sha(code);
  const rows = await db.query('users', [{ field: 'tg_recovery_link_hash', value: hash }]);
  if (rows.length !== 1) return null;
  const user = rows[0];
  const now = Date.now();
  if (!Number.isFinite(user.tg_recovery_link_expires_at) || user.tg_recovery_link_expires_at <= now || user.active === false) return null;
  return db.runTransaction(async (tx) => {
    const cur = await tx.get('users', user.id);
    if (!cur || cur.tg_recovery_link_hash !== hash) return null; // استُهلك بالتوازي
    const patch = {
      tg_recovery_link_hash: null,
      tg_recovery_link_expires_at: null,
      telegram_recovery_chat_id: String(chatId),
      telegram_recovery_linked_at: now,
    };
    tx.update('users', user.id, patch);
    return { ...cur, ...patch };
  });
}

async function unlinkTelegram(db, userId) {
  await db.update('users', userId, {
    telegram_recovery_chat_id: null,
    telegram_recovery_linked_at: null,
    tg_recovery_link_hash: null,
    tg_recovery_link_expires_at: null,
    recovery_otp_hash: null,
    recovery_otp_expires_at: null,
  });
  return { ok: true };
}

// ---------- الاستعادة (عامة، بلا تسجيل دخول) ----------

function locked(user, now) {
  return Number.isFinite(user.recovery_locked_until) && user.recovery_locked_until > now;
}

/** يرسل رمزًا لتيليجرام إن كان الحساب مربوطًا — الرد نفسه دائمًا */
async function sendTelegramCode(db, env, notifier, identifier) {
  const user = await findUser(db, env, identifier);
  const now = Date.now();
  if (user && user.telegram_recovery_chat_id && botConfigured(env) && !locked(user, now)) {
    const recent = Number.isFinite(user.recovery_otp_sent_at) && now - user.recovery_otp_sent_at < RESEND_GAP_MS;
    if (!recent) {
      const otp = String(crypto.randomInt(100000, 1000000));
      await db.update('users', user.id, {
        recovery_otp_hash: totp.hashWithPepper(otp, pepperOf(env)),
        recovery_otp_expires_at: now + OTP_TTL_MS,
        recovery_otp_sent_at: now,
      });
      if (notifier && typeof notifier.sendTelegram === 'function') {
        await notifier.sendTelegram(
          String(user.telegram_recovery_chat_id),
          `رمز استعادة كلمة مرور QR Menu: ${otp}\nصالح 10 دقائق ولمرة واحدة. لو لم تطلبه تجاهل الرسالة ولا تشاركه مع أحد.`
        ).catch(() => {});
      }
    }
  }
  return { ok: true, message: 'لو الحساب مربوط ببوت تيليجرام، هيوصلك رمز من 6 أرقام خلال ثوانٍ.' };
}

async function fail(db, user, now) {
  if (user) {
    const failures = (user.recovery_failures || 0) + 1;
    const patch = { recovery_failures: failures };
    if (failures >= MAX_FAILURES) {
      patch.recovery_failures = 0;
      patch.recovery_locked_until = now + LOCK_MS;
      patch.recovery_otp_hash = null; // الرمز الحالي يسقط مع القفل
      patch.recovery_otp_expires_at = null;
    }
    await db.update('users', user.id, patch).catch(() => {});
  }
  throw new HttpError(400, 'RECOVERY_FAILED', GENERIC_FAIL);
}

/**
 * يتحقق من الرمز بالطريقة المختارة ثم يعيّن كلمة المرور الجديدة.
 * يعيد المستخدم بعد التحديث (المسار يبطل الجلسات ويرسل تنبيهًا).
 */
async function resetPassword(db, env, { identifier, method, code, new_password: next } = {}) {
  if (!METHODS.includes(method)) throw new HttpError(400, 'INVALID_METHOD', 'اختر طريقة الاستعادة: تيليجرام أو Google Authenticator');
  const password = typeof next === 'string' ? next : '';
  if (password.length < 8) throw new HttpError(400, 'WEAK_PASSWORD', 'كلمة السر الجديدة لازم تكون 8 حروف أو أكتر');
  if (password.length > 200) throw new HttpError(400, 'WEAK_PASSWORD', 'كلمة السر طويلة جدًا');
  const clean = String(code || '').replace(/\s+/g, '');
  const now = Date.now();
  const user = await findUser(db, env, identifier);
  if (!user || locked(user, now) || !/^\d{6}$/.test(clean)) return fail(db, user && !locked(user, now) ? user : null, now);

  const patch = {};
  if (method === 'telegram') {
    const ok = Boolean(user.telegram_recovery_chat_id) &&
      Number.isFinite(user.recovery_otp_expires_at) && user.recovery_otp_expires_at > now &&
      typeof user.recovery_otp_hash === 'string' &&
      totp.hashWithPepper(clean, pepperOf(env)) === user.recovery_otp_hash;
    if (!ok) return fail(db, user, now);
  } else {
    const codeHash = totp.hashWithPepper(`recovery-totp:${clean}`, pepperOf(env));
    const reused = user.recovery_totp_used_hash === codeHash && Number.isFinite(user.recovery_totp_used_at) && now - user.recovery_totp_used_at < TOTP_REUSE_MS;
    const ok = user.mfa_enabled === true && typeof user.mfa_secret === 'string' && !reused && totp.verifyTotp(user.mfa_secret, clean);
    if (!ok) return fail(db, user, now);
    patch.recovery_totp_used_hash = codeHash;
    patch.recovery_totp_used_at = now;
  }

  Object.assign(patch, {
    password_hash: await hashPasswordAsync(password),
    token_version: (user.token_version || 0) + 1,
    must_change_password: false,
    recovery_otp_hash: null,
    recovery_otp_expires_at: null,
    recovery_failures: 0,
    recovery_locked_until: null,
    password_recovered_at: now,
    password_recovered_via: method,
  });
  // الرمز يُستهلك ذريًا: طلبان متزامنان بنفس الرمز → واحد فقط ينجح
  const updated = await db.runTransaction(async (tx) => {
    const cur = await tx.get('users', user.id);
    if (!cur) return null;
    if (method === 'telegram' && cur.recovery_otp_hash !== user.recovery_otp_hash) return null;
    if (method === 'totp' && cur.recovery_totp_used_hash === patch.recovery_totp_used_hash && Number.isFinite(cur.recovery_totp_used_at) && now - cur.recovery_totp_used_at < TOTP_REUSE_MS) return null;
    tx.update('users', user.id, patch);
    return { ...cur, ...patch };
  });
  if (!updated) throw new HttpError(400, 'RECOVERY_FAILED', GENERIC_FAIL);
  return updated;
}

module.exports = {
  METHODS,
  findUser,
  issueTelegramLink,
  consumeTelegramLink,
  unlinkTelegram,
  sendTelegramCode,
  resetPassword,
  _const: { LINK_TTL_MS, OTP_TTL_MS, MAX_FAILURES, LOCK_MS },
};
