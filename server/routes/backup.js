'use strict';

/**
 * مسارات النسخ الاحتياطي على درايف.
 *
 * - /api/backup/drive/callback عام: جوجل بيرجع هنا بعد الموافقة. الأمان من
 *   state موقّع بـJWT_SECRET (محل + مستخدم + صلاحية 15 دقيقة)، مش من الجلسة.
 * - باقي المسارات تحت جلسة المالك.
 * - /api/backup/cron/run بيتنادى من Vercel Cron، ومقفول ورا BACKUP_ENABLED=1
 *   + CRON_SECRET، عشان مايستهلكش حصة من غير قرار صريح.
 */

const express = require('express');
const crypto = require('node:crypto');
const { h, HttpError } = require('../lib/errors');
const { authenticate } = require('../lib/session');
const authCache = require('../lib/authCache');
const shopContext = require('../lib/shopContext');
const { rateLimit } = require('../lib/ratelimit');
const { asStr, isSlug } = require('../lib/validate');
const { hashPasswordAsync } = require('../lib/auth');
const tokenVault = require('../lib/tokenVault');
const drive = require('../services/googleDrive');
const backup = require('../services/backup');
const audit = require('../services/audit');
const backupConfig = require('../services/backupConfig');

const STATE_TTL_MS = 15 * 60 * 1000;
// SEC-18: رسالة الفشل اللي بتوصل للعميل وبتتخزن في حالة الاتصال — بلا نص المزوّد
const SAFE_BACKUP_ERROR = 'فشل النسخ الاحتياطي — جرّب تاني أو راجع اتصال درايف';

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function signState(env, payload) {
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', String(env.JWT_SECRET || '')).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyState(env, state) {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', String(env.JWT_SECRET || '')).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || !payload.shop_id || !payload.exp || payload.exp < Date.now()) return null;
  return payload;
}

module.exports = function backupRoutes(ctx) {
  const { db, env } = ctx;
  const fetchImpl = ctx.fetchImpl || null;
  const r = express.Router();

  // إعدادات النسخ الاحتياطي وقت التشغيل: من إعدادات المنصة + مشتقاتها، مش من env الاستضافة
  r.use(
    h(async (req, res, next) => {
      req.backupEnv = await backupConfig.resolve(db, env, req);
      next();
    })
  );

  function featureReady(e) {
    return drive.oauthConfigured(e) && tokenVault.available(e) && Boolean(drive.redirectUri(e));
  }

  function requireOwner(req) {
    if (req.member.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'النسخ الاحتياطي لمالك المحل فقط');
  }

  // ---------- رجوع جوجل (عام) ----------
  r.get(
    '/drive/callback',
    h(async (req, res) => {
      const base = backupConfig.baseUrlFromRequest(req) || String(env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      const back = (flag) => res.redirect(302, `${base}/dash/settings?backup=${flag}`);
      const state = verifyState(env, req.query && req.query.state);
      if (!state) return back('bad_state');
      if (req.query && req.query.error) return back('denied');
      const code = String((req.query && req.query.code) || '');
      if (!code) return back('no_code');
      try {
        const tokens = await drive.exchangeCode({
          code,
          clientId: req.backupEnv.GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: req.backupEnv.GOOGLE_OAUTH_CLIENT_SECRET,
          redirect: drive.redirectUri(req.backupEnv),
          fetchImpl,
        });
        if (!tokens.refresh_token) return back('no_refresh');
        const shop = await db.get('shops', state.shop_id);
        if (!shop) return back('no_shop');
        const accessToken = tokens.access_token;
        const folderId = await drive.ensureFolder({ accessToken, name: backup.FOLDER_NAME, fetchImpl }).catch(() => null);
        await backup.saveConnection(db, state.shop_id, {
          refreshToken: tokens.refresh_token,
          scope: tokens.scope,
          userId: state.user_id,
          folderId,
          env: req.backupEnv,
        });
        audit
          .log(db, { shop_id: state.shop_id, user_id: state.user_id, role: 'owner' }, 'backup.drive_connect', 'Drive connected')
          .catch(() => {});
        return back('connected');
      } catch (err) {
        return back('error');
      }
    })
  );

  // ---------- النسخ التلقائي (Vercel Cron) ----------
  r.get(
    '/cron/run',
    h(async (req, res) => {
      const retention = require('../services/retention');
      if (req.backupEnv.BACKUP_ENABLED !== '1') {
        return res.status(503).json({ error: { code: 'BACKUP_DISABLED', message: 'النسخ التلقائي مقفول (BACKUP_ENABLED=1 عشان يتفتح)' } });
      }
      if (!retention.cronAuthorized(req, env)) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'غير مصرح' } });
      if (!featureReady(req.backupEnv)) {
        return res.status(503).json({ error: { code: 'BACKUP_NOT_CONFIGURED', message: 'النسخ الاحتياطي مش مهيأ على السيرفر' } });
      }
      res.set('cache-control', 'no-store');
      const limit = Math.max(1, Math.min(20, Number(req.backupEnv.BACKUP_CRON_LIMIT) || 5));
      const conns = await db.query(backup.CONNECTIONS, []);
      const due = conns.filter((c) => c.auto !== false).slice(0, limit);
      const results = [];
      for (const conn of due) {
        try {
          const out = await backup.runBackup(db, conn.shop_id, { env: req.backupEnv, fetchImpl, trigger: 'cron' });
          results.push({ shop_id: conn.shop_id, ok: true, bytes: out.bytes });
        } catch (err) {
          // SEC-18: تفاصيل الخطأ (نص جوجل/الشبكة) في السجل فقط، والرد رمز عام
          require('../lib/monitor').logServerError(`backup:cron:${conn.shop_id}`, err, req);
          await db
            .update(backup.CONNECTIONS, conn.shop_id, { last_status: 'error', last_error: SAFE_BACKUP_ERROR })
            .catch(() => {});
          results.push({ shop_id: conn.shop_id, ok: false, error: 'BACKUP_FAILED' });
        }
      }
      res.json({ ok: true, ran: results.length, results });
    })
  );

  // ---------- من هنا: جلسة المالك ----------
  // نفس اختيار المحل بتاع باقي اللوحة (هيدر x-shop-id أو المحل الوحيد)، ومالك فقط:
  // الاسترجاع أخطر عملية في المنتج، فمايصحّش توصل من عضوية موقوفة أو من غير ما نعرف المحل.
  r.use(
    h(async (req, res, next) => {
      const { user } = await authenticate(ctx, req, { enforceMfa: true });
      const member = await shopContext.resolveMember(db, req, user);
      if (member.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'النسخ الاحتياطي لمالك المحل فقط');
      req.user = user;
      req.member = member;
      next();
    })
  );

  r.get(
    '/status',
    h(async (req, res) => {
      const conn = await backup.getConnection(db, req.member.shop_id);
      res.set('cache-control', 'no-store');
      res.json({
        available: featureReady(req.backupEnv),
        reason: featureReady(req.backupEnv) ? null : 'النسخ الاحتياطي مش مهيأ على السيرفر بعد',
        connection: backup.publicConnection(conn),
      });
    })
  );

  r.post(
    '/drive/connect',
    rateLimit({ windowMs: 10 * 60 * 1000, max: 10, keyFn: (req) => `bkconn:${req.member && req.member.shop_id}` }),
    h(async (req, res) => {
      requireOwner(req);
      if (!featureReady(req.backupEnv)) throw new HttpError(503, 'BACKUP_NOT_CONFIGURED', 'النسخ الاحتياطي مش مهيأ على السيرفر بعد');
      const state = signState(env, {
        shop_id: req.member.shop_id,
        user_id: req.user.id,
        exp: Date.now() + STATE_TTL_MS,
        nonce: crypto.randomBytes(8).toString('hex'),
      });
      res.json({
        url: drive.authorizeUrl({
          clientId: req.backupEnv.GOOGLE_OAUTH_CLIENT_ID,
          redirect: drive.redirectUri(req.backupEnv),
          state,
        }),
      });
    })
  );

  r.post(
    '/drive/disconnect',
    h(async (req, res) => {
      requireOwner(req);
      const out = await backup.disconnect(db, req.member.shop_id, { env: req.backupEnv, fetchImpl });
      audit.log(db, { shop_id: req.member.shop_id, user_id: req.user.id, role: 'owner' }, 'backup.drive_disconnect', JSON.stringify(out)).catch(() => {});
      res.json(out);
    })
  );

  r.post(
    '/drive/run',
    rateLimit({ windowMs: 60 * 60 * 1000, max: 6, keyFn: (req) => `bkrun:${req.member && req.member.shop_id}` }),
    h(async (req, res) => {
      requireOwner(req);
      if (!featureReady(req.backupEnv)) throw new HttpError(503, 'BACKUP_NOT_CONFIGURED', 'النسخ الاحتياطي مش مهيأ على السيرفر بعد');
      try {
        const out = await backup.runBackup(db, req.member.shop_id, { env: req.backupEnv, fetchImpl, trigger: 'manual' });
        audit.log(db, { shop_id: req.member.shop_id, user_id: req.user.id, role: 'owner' }, 'backup.run', `${out.bytes} bytes`).catch(() => {});
        res.json(out);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        require('../lib/monitor').logServerError('backup:manual-run', err, req);
        await db
          .update(backup.CONNECTIONS, req.member.shop_id, { last_status: 'error', last_error: SAFE_BACKUP_ERROR })
          .catch(() => {});
        throw new HttpError(502, 'BACKUP_FAILED', SAFE_BACKUP_ERROR);
      }
    })
  );

  r.get(
    '/drive/files',
    h(async (req, res) => {
      requireOwner(req);
      if (!featureReady(req.backupEnv)) throw new HttpError(503, 'BACKUP_NOT_CONFIGURED', 'النسخ الاحتياطي مش مهيأ على السيرفر بعد');
      const files = await backup.listBackups(db, req.member.shop_id, { env: req.backupEnv, fetchImpl });
      res.set('cache-control', 'no-store');
      res.json({ files });
    })
  );

  r.post(
    '/restore/preview',
    h(async (req, res) => {
      requireOwner(req);
      const fileId = asStr(req.body && req.body.file_id, { max: 120 });
      if (!fileId) throw new HttpError(400, 'FILE_REQUIRED', 'اختار نسخة');
      const data = await backup.fetchBackupFile(db, req.member.shop_id, fileId, { env: req.backupEnv, fetchImpl });
      const mode = req.body && req.body.mode === 'same_shop' ? 'same_shop' : 'new_shop';
      const out = await backup.previewRestore(db, data, {
        mode,
        slug: asStr(req.body && req.body.slug, { max: 40 }),
        ownerEmail: asStr(req.body && req.body.owner_email, { max: 160 }),
      });
      res.json(out);
    })
  );

  r.post(
    '/restore',
    rateLimit({ windowMs: 60 * 60 * 1000, max: 3, keyFn: (req) => `bkrestore:${req.member && req.member.shop_id}` }),
    h(async (req, res) => {
      requireOwner(req);
      const body = req.body || {};
      const fileId = asStr(body.file_id, { max: 120 });
      if (!fileId) throw new HttpError(400, 'FILE_REQUIRED', 'اختار نسخة');
      if (body.confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'الاسترجاع محتاج تأكيد صريح');
      const data = await backup.fetchBackupFile(db, req.member.shop_id, fileId, { env: req.backupEnv, fetchImpl });

      if (body.mode === 'same_shop') {
        const out = await backup.restoreCatalog(db, req.member.shop_id, data, { confirmName: asStr(body.confirm_name, { max: 60 }) });
        audit.log(db, { shop_id: req.member.shop_id, user_id: req.user.id, role: 'owner' }, 'backup.restore_same_shop', JSON.stringify(out.counts)).catch(() => {});
        return res.json(out);
      }

      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 8) throw new HttpError(400, 'INVALID_PASSWORD', 'كلمة سر الحساب الجديد 8 أحرف على الأقل');
      const out = await backup.restoreIntoNewShop(db, data, {
        name: asStr(body.name, { max: 60 }),
        slug: asStr(body.slug, { max: 40 }),
        ownerEmail: asStr(body.owner_email, { max: 160 }),
        ownerPasswordHash: await hashPasswordAsync(password),
        phone: asStr(body.phone, { max: 20 }),
      });
      audit
        .log(db, { shop_id: out.shop_id, user_id: req.user.id, role: 'owner' }, 'backup.restore_new_shop', `${out.slug} — ${JSON.stringify(out.counts)}`)
        .catch(() => {});
      res.json(out);
    })
  );

  return r;
};

module.exports.signState = signState;
module.exports.verifyState = verifyState;
