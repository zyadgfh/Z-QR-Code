'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');

const LINK_LIFETIME_MS = 10 * 60 * 1000;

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
  return { code, expires_at: expiresAt };
}

async function consume(db, code, chatId) {
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  const matches = await db.query('shops', [{ field: 'telegram_link_hash', value: hash }]);
  if (matches.length !== 1) return null;
  return db.consumeTelegramLink(matches[0].id, hash, chatId, Date.now());
}

module.exports = { configured, issue, consume };
