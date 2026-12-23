'use strict';

const crypto = require('crypto');
const { cookieToken } = require('./sessionCookie');

// ---------- كلمات المرور (scrypt مدمج في Node — بدون اعتماديات خارجية) ----------

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const actual = crypto.scryptSync(String(password), salt, 32);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// نسخ غير متزامنة (threadpool) للمسارات الساخنة: scryptSync يحجب الـ event loop
// ~30ms لكل استدعاء، فموجة دخول تجمّد كل الطلبات الأخرى (PERF-01). نفس صيغة التخزين.
function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 32, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPasswordAsync(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt)).toString('hex');
  return `${salt}:${hash}`;
}

async function verifyPasswordAsync(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const actual = await scryptAsync(password, salt);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// ---------- رموز الجلسة (JWT بسيط بـ HMAC-SHA256) ----------

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function signToken(userId, secret, { expiresMs = 14 * 24 * 60 * 60 * 1000, tv = 0, jti, kind, extra } = {}) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Date.now();
  // الحقول الأساسية بتتكتب بعد `extra` دايمًا، فمفيش مطالبة إضافية تقدر
  // تدّعي `sub` أو `exp` أو `kind` تاني (جلسة الانتحال بتستخدم ده لمحل واحد بس)
  const body = {
    ...(extra && typeof extra === 'object' ? extra : {}),
    sub: userId,
    iat: now,
    exp: now + expiresMs,
    tv,
  };
  if (jti) body.jti = jti;
  if (kind) body.kind = kind;
  const payload = b64url(JSON.stringify(body));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.sub !== 'string' || typeof data.exp !== 'number') return null;
    if (Date.now() >= data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * توكن الجلسة: هيدر Authorization لو موجود (بيكسب دايمًا، حتى لو توكنه بايظ)،
 * وإلا كوكي الويب. تاب الدعم وخطوة 2FA بيبعتوا هيدر، فكوكي الأدمن مابيغطيش عليهم.
 */
function bearerToken(req) {
  const h = req.headers.authorization;
  if (h) return h.startsWith('Bearer ') ? h.slice(7) : null;
  return cookieToken(req);
}

module.exports = { hashPassword, verifyPassword, hashPasswordAsync, verifyPasswordAsync, signToken, verifyToken, bearerToken };
