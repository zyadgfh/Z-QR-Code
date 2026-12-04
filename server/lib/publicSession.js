'use strict';

const crypto = require('crypto');
const { HttpError } = require('./errors');

const TOKEN_BYTES = 32;

function issue() {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

function digest(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function matches(token, storedHash) {
  const actual = digest(token);
  if (!actual || typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) return false;
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(storedHash, 'hex'));
}

function requireMatch(token, storedHash, message = 'جلسة العميل غير صالحة') {
  if (!matches(token, storedHash)) throw new HttpError(403, 'CLIENT_SESSION_REQUIRED', message);
}

module.exports = { issue, digest, matches, requireMatch };
