'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');

const LINK_LIFETIME_MS = 10 * 60 * 1000;

/** اسم البوت بدون @ — لبناء رابط فتح تيليجرام مباشرة (نقرة واحدة بدل نسخ أمر) */
function botUsername(env) {
  const u = String((env && env.TELEGRAM_BOT_USERNAME) || '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9_]{4,64}$/.test(u) ? u : null;
}

/** رابط يفتح البوت بنفس الرمز: الضغط على Start يرسل /start <code> تلقائيًا */
function deepLink(env, code) {
  const u = botUsername(env);
  return u ? `https://t.me/${u}?start=${encodeURIComponent(code)}` : null;
}

function configured(env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET);
}

async function issue(db, env, shopId) {
  if (!configured(env)) throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'إشعارات تيليجرام غير مهيأة بعد');
  const shop = await db.get('shops', shopId);
  if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const code = crypto.randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + LINK_LIFETIME_MS;
  await db.update('shops', shopId, {
    telegram_link_hash: crypto.createHash('sha256').update(code).digest('hex'),
    telegram_link_expires_at: expiresAt,
  });
  return { code, expires_at: expiresAt, bot_username: botUsername(env), deep_link: deepLink(env, code) };
}

async function consume(db, code, chatId) {
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  const matches = await db.query('shops', [{ field: 'telegram_link_hash', value: hash }]);
  if (matches.length === 1) return db.consumeTelegramLink(matches[0].id, hash, chatId, Date.now());
  // رمز ربط عضو فريق (كاشير/مالك) — محادثته الشخصية تستقبل إشعارات نقاط الولاء
  const staff = await db.query('memberships', [{ field: 'telegram_link_hash', value: hash }]);
  if (staff.length !== 1) return null;
  const member = staff[0];
  if (!Number.isFinite(member.telegram_link_expires_at) || member.telegram_link_expires_at <= Date.now()) return null;
  await db.update('memberships', member.id, {
    telegram_chat_id: chatId,
    telegram_verified: true,
    telegram_linked_at: Date.now(),
    telegram_link_hash: null,
    telegram_link_expires_at: null,
    updated_at: Date.now(),
  });
  const shop = await db.get('shops', member.shop_id);
  return shop ? { ...shop, staff_link: true, member_role: member.role } : null;
}

/** رمز ربط لمحادثة عضو فريق بحسابه (كل عضو يربط محادثته بنفسه من لوحة التحكم) */
async function issueForMember(db, env, shopId, userId) {
  if (!configured(env)) throw new HttpError(503, 'TELEGRAM_NOT_CONFIGURED', 'إشعارات تيليجرام غير مهيأة بعد');
  const membershipId = `mem_${shopId}_${userId}`;
  const membership = await db.get('memberships', membershipId);
  if (!membership || membership.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'العضوية غير موجودة');
  const code = crypto.randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + LINK_LIFETIME_MS;
  await db.update('memberships', membershipId, {
    telegram_link_hash: crypto.createHash('sha256').update(code).digest('hex'),
    telegram_link_expires_at: expiresAt,
    updated_at: Date.now(),
  });
  return { code, expires_at: expiresAt, bot_username: botUsername(env), deep_link: deepLink(env, code) };
}

module.exports = { configured, issue, issueForMember, consume, botUsername, deepLink };
