'use strict';

/**
 * خزنة أسرار صغيرة للتوكينات اللي لازم تتحفظ وتُستخدم تاني (توكن تحديث Google Drive).
 *
 * السبب: توكن التحديث credential طويل العمر على درايف الكافيه نفسه. تخزينه نص صريح
 * في Firestore معناه إن أي قراءة للمجموعة (نسخة، تصدير، صلاحية غلط) تسرّبه.
 *
 * الشكل: v1:<iv>:<tag>:<ciphertext> — كله base64. AES-256-GCM بمفتاح مشتق من
 * BACKUP_TOKEN_KEY (سر مستقل، مش JWT_SECRET: تدوير سر الجلسات مايقفلش النسخ).
 */

const crypto = require('node:crypto');

const VERSION = 'v1';
const MIN_SECRET = 32;

function keyFrom(secret) {
  const s = String(secret || '');
  if (s.length < MIN_SECRET) return null;
  return crypto.createHash('sha256').update(s).digest();
}

/** التشفير متاح؟ (المفتاح مضبوط وطويل كفاية) */
function available(env = {}) {
  return keyFrom(env.BACKUP_TOKEN_KEY) !== null;
}

function encrypt(env, plaintext) {
  const key = keyFrom(env.BACKUP_TOKEN_KEY);
  if (!key) throw new Error('BACKUP_TOKEN_KEY غير مضبوط أو أقصر من 32 حرف');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

function decrypt(env, blob) {
  const key = keyFrom(env.BACKUP_TOKEN_KEY);
  if (!key) throw new Error('BACKUP_TOKEN_KEY غير مضبوط أو أقصر من 32 حرف');
  const parts = String(blob || '').split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('صيغة التوكن المشفّر غير معروفة');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ct = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** بصمة قصيرة للعرض فقط (لو حبينا نطابق توكن من غير ما نفكّه) */
function fingerprint(env, plaintext) {
  const key = keyFrom(env.BACKUP_TOKEN_KEY);
  if (!key) return null;
  return crypto.createHmac('sha256', key).update(String(plaintext || '')).digest('hex').slice(0, 12);
}

module.exports = { available, encrypt, decrypt, fingerprint, MIN_SECRET };
