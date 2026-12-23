'use strict';

const express = require('express');
const crypto = require('crypto');
const { h, HttpError } = require('../lib/errors');
const { hashPassword, verifyPasswordAsync, hashPasswordAsync, signToken, bearerToken, verifyToken } = require('../lib/auth');
const { asStr, isEmail, parseUserIdentifier } = require('../lib/validate');
const { rateLimit } = require('../lib/ratelimit');
const { sendSession, clearSession } = require('../lib/sessionCookie');
const { loginDelay, resetLogin } = require('../lib/loginThrottle');
const { authenticate, revokeSession } = require('../lib/session');
const totp = require('../lib/totp');
const { jwtSecret, mfaPepper } = require('../lib/secrets');
const { isRecentAuth, DEFAULT_REAUTH_WINDOW_MS } = require('../lib/reauth');
const shops = require('../services/shops');
const signupRequestsService = require('../services/signupRequests');
const impersonation = require('../services/impersonation');

const ACCESS_TTL = 12 * 60 * 60 * 1000; // جلسة لوحة: 12 ساعة مطلقة
// compared against when the email does not exist, so both paths cost the same scrypt time
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
const bearerKey = (prefix) => (req) => prefix + crypto.createHash('sha256').update(String(bearerToken(req) || req.ip || 'x')).digest('hex').slice(0, 32);
const MFA_TTL = 5 * 60 * 1000;

module.exports = function authRoutes(ctx) {
  const { db, env } = ctx;
  const r = express.Router();

  const secret = () => jwtSecret(env);
  // MFA_PEPPER lets JWT_SECRET be rotated without breaking recovery codes.
  // Without it we keep using JWT_SECRET, so codes issued before this change still work.
  const pepper = () => mfaPepper(env);
  const mfaEnforcedEnv = () => (env.MFA_ENFORCED || '1') !== '0';

  async function authUser(req) {
    return (await authenticate(ctx, req)).user;
  }

  /** حجز معرّف لمرة واحدة بشكل ذرّي: true = اتحجز الآن، false = كان محجوز قبل كده */
  async function claimOnce(id, doc) {
    try {
      await db.create('used_mfa_tokens', id, doc);
      return true;
    } catch (e) {
      const code = e && (e.code || e.status);
      if (code === 'ALREADY_EXISTS' || code === 6 || /already exists/i.test(String((e && e.message) || '')))
        return false;
      throw e;
    }
  }

  /** إنشاء جلسة جديدة: توكن + سجل جهاز */
  async function createSession(req, user) {
    const jti = crypto.randomUUID();
    const token = signToken(user.id, secret(), { expiresMs: ACCESS_TTL, tv: user.token_version || 0, jti });
    const row = {
      user_id: user.id,
      ua: String((req && req.headers['user-agent']) || '').slice(0, 180),
      // req.ip honours the trust proxy setting; the raw header is whatever the client sent
      ip: String((req && req.ip) || '').slice(0, 60),
      created_at: Date.now(),
      last_seen: Date.now(),
      revoked_at: null,
    };
    await db.set('user_sessions', jti, row);
    return { token, jti };
  }

  async function revokeAllSessions(userId, exceptJti = null) {
    const rows = await db.query('user_sessions', [{ field: 'user_id', value: userId }]);
    for (const row of rows) {
      if (exceptJti && row.id === exceptJti) continue;
      if (!row.revoked_at) await revokeSession(ctx, row.id, row);
    }
  }

  // ---------- تسجيل الدخول (بريد إلكتروني أو رقم هاتف) ----------
  r.post(
    '/login',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `login:${req.ip || 'x'}` }),
    // per account: تأخير متزايد بمفتاح موحّد بدل قفل صلب (SEC-04) — صيغ الرقم المختلفة مفتاح واحد،
    // ومفيش سقف يقفل صاحب الحساب بره
    loginDelay({
      country: env.DEFAULT_PHONE_COUNTRY_CODE || '20',
      baseMs: Number(env.LOGIN_DELAY_BASE_MS) || 250,
      maxMs: Number(env.LOGIN_DELAY_MAX_MS) || 4000,
    }),
    h(async (req, res) => {
      const rawId = asStr(req.body && (req.body.email ?? req.body.username ?? req.body.identifier), { max: 160, min: 3 });
      const parsed = parseUserIdentifier(rawId || '', env.DEFAULT_PHONE_COUNTRY_CODE || '20');
      const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
      if (!parsed) throw new HttpError(400, 'INVALID_EMAIL', 'البريد الإلكتروني أو رقم الهاتف غير صحيح');
      let rows = await db.query('users', [{ field: 'email', value: parsed.value }]);
      if (!rows[0] && parsed.phone) {
        rows = await db.query('users', [{ field: 'phone_login', value: parsed.phone }]);
      }
      const user = rows[0];
      const passwordOk = await verifyPasswordAsync(password, user ? user.password_hash : DUMMY_HASH);
      if (!user || user.active === false || !passwordOk) {
        throw new HttpError(401, 'BAD_CREDENTIALS', 'بيانات الدخول غير صحيحة');
      }
      // حساب مفعّل بـ 2FA → خطوة تحدٍّ ثانية بلا توكن كامل
      if (user.mfa_enabled) {
        const mfa_token = signToken(user.id, secret(), { expiresMs: MFA_TTL, tv: user.token_version || 0, kind: 'mfa', jti: 'mfa_' + crypto.randomBytes(12).toString('hex') });
        return res.json({ mfa_required: true, mfa_token, user: { id: user.id, email: user.email, role: user.role } });
      }
      resetLogin(req);
      const { token } = await createSession(req, user);
      sendSession(req, res, token, ACCESS_TTL, {
        user: { id: user.id, email: user.email, role: user.role, must_change_password: user.must_change_password === true, mfa_enabled: false, mfa_enforced: mfaEnforcedEnv() && (user.role === 'owner' || user.role === 'platform_admin') },
      });
    })
  );

  // ---------- تسجيل كافيه جديد فوري (البند 3): من التسجيل لمنيو قابل للنشر بلا مراجعة ----------
  // يعيد الجلسة بنفس صيغة /login (كوكي للويب أو توكن للتطبيقات) ليبدأ المالك
  // خطوات الإعداد الأربع مباشرة بعد إنشاء الحساب.
  r.post(
    '/onboarding/signup',
    rateLimit({ windowMs: 10 * 60 * 1000, max: 8, keyFn: (req) => 'onsignup:' + (req.ip || 'x') }),
    h(async (req, res) => {
      const { shop } = await signupRequestsService.instantSignup(db, req.body || {}, {
        env,
        platformNotifications: ctx.platformNotifications,
      });
      const rows = await db.query('users', [{ field: 'email', value: shop.owner_email }]);
      const user = rows[0];
      if (!user) throw new HttpError(500, 'SIGNUP_FAILED', 'تعذر إنشاء حساب المالك — أعد المحاولة');
      const { token } = await createSession(req, user);
      res.status(201);
      sendSession(req, res, token, ACCESS_TTL, {
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          must_change_password: false,
          mfa_enabled: false,
          mfa_enforced: mfaEnforcedEnv() && (user.role === 'owner' || user.role === 'platform_admin'),
        },
        shop: { id: shop.id, slug: shop.slug, name: shop.name, published: shop.published === true },
      });
    })
  );

  // ---------- فحص وجود أدمن (عام — لبوابة الإعداد الأول) ----------
  r.get(
    '/admin-exists',
    h(async (req, res) => {
      const admins = await db.query('users', [{ field: 'role', value: 'platform_admin' }]);
      res.json({ exists: admins.length > 0 });
    })
  );

  // ---------- بوابة الإعداد الأول: إنشاء أول أدمن — تُغلق نهائيًا بعد أول حساب ----------
  r.post(
    '/bootstrap-admin',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => `boot:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const admins = await db.query('users', [{ field: 'role', value: 'platform_admin' }]);
      if (admins.length)
        throw new HttpError(403, 'ALREADY_INITIALIZED', 'يوجد حساب أدمن بالفعل — استخدم صفحة تسجيل الدخول');
      const email = asStr(req.body && req.body.email, { max: 120, min: 5 });
      const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
      if (!email || !isEmail(email)) throw new HttpError(400, 'INVALID_EMAIL', 'البريد الإلكتروني غير صحيح');
      if (password.length < 10)
        throw new HttpError(400, 'WEAK_PASSWORD', 'كلمة المرور 10 أحرف على الأقل (اختر كلمة قوية — أنت super admin المنصة)');
      if (await shops.emailTaken(db, email))
        throw new HttpError(400, 'EMAIL_TAKEN', 'هذا البريد مستخدم بالفعل');
      const id = 'user_platform_admin';
      // two first requests racing: only one may claim the platform admin slot
      if (await db.get('users', id))
        throw new HttpError(403, 'ALREADY_INITIALIZED', 'يوجد حساب أدمن بالفعل — استخدم صفحة تسجيل الدخول');
      if (typeof db.create === 'function') {
        try {
          await db.create('bootstrap_locks', 'platform_admin', { at: Date.now() });
        } catch (e) {
          throw new HttpError(403, 'ALREADY_INITIALIZED', 'يوجد حساب أدمن بالفعل — استخدم صفحة تسجيل الدخول');
        }
      }
      await db.set('users', id, {
        email: email.toLowerCase(),
        password_hash: hashPassword(password),
        role: 'platform_admin',
        token_version: 0,
        created_at: Date.now(),
      });
      const user = await db.get('users', id);
      const { token } = await createSession(req, user);
      res.status(201);
      sendSession(req, res, token, ACCESS_TTL, {
        user: { id, email: email.toLowerCase(), role: 'platform_admin', mfa_enabled: false, mfa_enforced: mfaEnforcedEnv() },
      });
    })
  );

  // ---------- تغيير كلمة المرور للحساب الحالي: يبطل كل الجلسات ويعيد توكنًا جديدًا ----------
  r.put(
    '/password',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `pw:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const { user, payload } = await authenticate(ctx, req);
      const current = typeof (req.body && req.body.current_password) === 'string' ? req.body.current_password : '';
      const next = typeof (req.body && req.body.new_password) === 'string' ? req.body.new_password : '';
      if (!(await verifyPasswordAsync(current, user.password_hash)))
        throw new HttpError(400, 'WRONG_PASSWORD', 'كلمة المرور الحالية غير صحيحة');
      if (next.length < 8)
        throw new HttpError(400, 'WEAK_PASSWORD', 'كلمة السر الجديدة لازم تكون 8 حروف أو أكتر');
      if (next === current) throw new HttpError(400, 'SAME_PASSWORD', 'كلمة السر الجديدة لازم تختلف عن القديمة');
      await db.update('users', user.id, { password_hash: await hashPasswordAsync(next), token_version: (user.token_version || 0) + 1, must_change_password: false });
      // تغيير كلمة المرور يرفع علم «التغيير الإجباري» من الحساب ومن كل عضوياته (BUG-02)
      const mems = await db.query('memberships', [{ field: 'user_id', value: user.id }]);
      await Promise.all(mems.filter((m) => m.must_change_password === true)
        .map((m) => db.update('memberships', m.id, { must_change_password: false, updated_at: Date.now() })));
      await revokeAllSessions(user.id, payload.jti);
      const fresh = await db.get('users', user.id);
      const { token } = await createSession(req, fresh);
      sendSession(req, res, token, ACCESS_TTL, { ok: true });
    })
  );

  // الاستعادة بالبريد ملغاة. نفس الرد لكل الحسابات، ولا تُستخدم الرموز القديمة.
  // الاستعادة الوحيدة: /recovery/* (تيليجرام أو Google Authenticator) — انظر services/passwordRecovery.js
  for (const path of ['/request-reset', '/reset-password']) {
    r.post(path, (req, res) => res.status(503).json({
      error: { code: 'EMAIL_RESET_DISABLED', message: 'استعادة كلمة المرور بالبريد غير متاحة. استخدم بوت تيليجرام أو Google Authenticator من «نسيت كلمة السر».' },
    }));
  }

  // ---------- استعادة كلمة المرور: تيليجرام أو Google Authenticator (يختار المستخدم) ----------
  const recovery = require('../services/passwordRecovery');
  const recoveryIdKey = (prefix) => (req) => prefix + crypto.createHash('sha256')
    .update(String((req.body && req.body.identifier) || '').trim().toLowerCase().slice(0, 160)).digest('hex').slice(0, 32);

  r.post(
    '/recovery/telegram/send',
    rateLimit({ windowMs: 60000, max: 5, keyFn: (req) => `recsend:${req.ip || 'x'}` }),
    rateLimit({ windowMs: 15 * 60000, max: 5, keyFn: recoveryIdKey('recsendid:') }),
    h(async (req, res) => {
      res.set('cache-control', 'no-store');
      res.json(await recovery.sendTelegramCode(db, env, ctx.notifier, req.body && req.body.identifier));
    })
  );

  r.post(
    '/recovery/reset',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `recreset:${req.ip || 'x'}` }),
    rateLimit({ windowMs: 15 * 60000, max: 10, keyFn: recoveryIdKey('recresetid:') }),
    h(async (req, res) => {
      const body = req.body || {};
      const user = await recovery.resetPassword(db, env, {
        identifier: body.identifier,
        method: body.method,
        code: body.code,
        new_password: body.new_password,
      });
      const mems = await db.query('memberships', [{ field: 'user_id', value: user.id }]);
      await Promise.all(mems.filter((m) => m.must_change_password === true)
        .map((m) => db.update('memberships', m.id, { must_change_password: false, updated_at: Date.now() })));
      await revokeAllSessions(user.id);
      if (user.telegram_recovery_chat_id && ctx.notifier && typeof ctx.notifier.sendTelegram === 'function') {
        const via = body.method === 'telegram' ? 'بوت تيليجرام' : 'Google Authenticator';
        ctx.notifier.sendTelegram(String(user.telegram_recovery_chat_id),
          `تم تغيير كلمة مرور حسابك في QR Menu عبر ${via}، وتم تسجيل الخروج من كل الأجهزة. لو لم تكن أنت، استعد الحساب فورًا وفعّل التحقق بخطوتين.`).catch(() => {});
      }
      require('../services/audit').log(db, { shop_id: (mems[0] && mems[0].shop_id) || null, role: (mems[0] && mems[0].role) || user.role || null, user_id: user.id, email: user.email }, 'password.recovered', body.method).catch(() => {});
      res.set('cache-control', 'no-store');
      res.json({ ok: true, mfa_required_on_login: user.mfa_enabled === true });
    })
  );

  // ربط/فك تيليجرام بالحساب لاستخدامه في الاستعادة (للمستخدم المسجل)
  r.post(
    '/recovery/telegram/link',
    rateLimit({ windowMs: 60000, max: 6, keyFn: bearerKey('reclink:') }),
    h(async (req, res) => {
      const user = await authUser(req);
      res.set('cache-control', 'no-store');
      res.json(await recovery.issueTelegramLink(db, env, user.id));
    })
  );
  r.delete(
    '/recovery/telegram',
    h(async (req, res) => {
      const user = await authUser(req);
      res.json(await recovery.unlinkTelegram(db, user.id));
    })
  );

  // ---------- خروج الجلسة الحالية ----------
  r.post(
    '/logout',
    h(async (req, res) => {
      const token = bearerToken(req);
      const payload = token ? verifyToken(token, secret()) : null;
      if (payload && payload.jti) {
        const row = await db.get('user_sessions', payload.jti);
        if (row) await revokeSession(ctx, payload.jti, row);
      }
      if (!req.headers.authorization) clearSession(req, res);
      res.json({ ok: true });
    })
  );

  // ---------- خروج كل الأجهزة الأخرى (تبقى الجلسة الحالية) ----------
  r.post(
    '/logout-all',
    h(async (req, res) => {
      const { user, payload } = await authenticate(ctx, req);
      await revokeAllSessions(user.id, payload.jti);
      res.json({ ok: true });
    })
  );

  // ---------- قائمة الأجهزة النشطة ----------
  r.get(
    '/sessions',
    h(async (req, res) => {
      const { user, payload } = await authenticate(ctx, req);
      const rows = await db.query('user_sessions', [{ field: 'user_id', value: user.id }]);
      const sessions = rows
        .filter((s) => !s.revoked_at)
        .sort((a, b) => b.created_at - a.created_at)
        .map((s) => ({
          id: s.id,
          current: s.id === payload.jti,
          ua: s.ua,
          ip: s.ip,
          created_at: s.created_at,
          last_seen: s.last_seen,
        }));
      res.json({ sessions });
    })
  );

  // ---------- إبطال جهاز محدد ----------
  r.delete(
    '/sessions/:id',
    h(async (req, res) => {
      const { user } = await authenticate(ctx, req);
      const row = await db.get('user_sessions', req.params.id);
      if (!row || row.user_id !== user.id) throw new HttpError(404, 'NOT_FOUND', 'الجلسة غير موجودة');
      await revokeSession(ctx, row.id, row);
      res.json({ ok: true });
    })
  );

  // ---------- 2FA: بدء الإعداد (مسموح حتى قبل التفعيل — بلا فرض هنا) ----------
  r.post(
    '/2fa/setup',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `2fa:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const user = await authUser(req);
      if (user.mfa_enabled) throw new HttpError(400, 'ALREADY_ENABLED', 'التحقق بخطوتين مفعّل بالفعل');
      // SEC-07: بدء إعداد 2FA تغيير أمني — كلمة المرور إن أُرسلت تُتحقق، وإلا نطلب جلسة حديثة
      const currentPassword = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
      if (currentPassword) {
        if (!(await verifyPasswordAsync(currentPassword, user.password_hash)))
          throw new HttpError(400, 'WRONG_PASSWORD', 'كلمة المرور الحالية غير صحيحة');
      } else {
        const payload = verifyToken(bearerToken(req) || '', secret()) || {};
        if (!isRecentAuth(payload, { windowMs: Number(env.REAUTH_WINDOW_MS) || DEFAULT_REAUTH_WINDOW_MS }))
          throw new HttpError(401, 'REAUTH_REQUIRED', 'أعد تسجيل الدخول أو أدخل كلمة المرور قبل إعداد التحقق بخطوتين');
      }
      const secret32 = totp.generateSecret();
      await db.update('users', user.id, { mfa_pending_secret: secret32 });
      res.json({ secret: secret32, otpauth: totp.otpauthUri(user.email, secret32) });
    })
  );

  // ---------- 2FA: تأكيد الإعداد — يفعّل، يولد أكواد استرداد، يبطل كل الجلسات ----------
  r.post(
    '/2fa/verify',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `2fav:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const user = await authUser(req);
      if (user.mfa_enabled) throw new HttpError(400, 'ALREADY_ENABLED', 'التحقق بخطوتين مفعّل بالفعل');
      const pending = user.mfa_pending_secret;
      if (!pending) throw new HttpError(400, 'NO_SETUP', 'ابدأ الإعداد أولًا');
      const code = typeof (req.body && req.body.code) === 'string' ? req.body.code : '';
      if (!totp.verifyTotp(pending, code)) throw new HttpError(400, 'BAD_CODE', 'الرمز غير صحيح — تأكد من تطبيق المصادق');
      const recovery = totp.generateRecoveryCodes(8);
      await db.update('users', user.id, {
        mfa_enabled: true,
        mfa_secret: pending,
        mfa_pending_secret: null,
        recovery_hashes: recovery.map((c) => totp.hashWithPepper(c, pepper())),
        token_version: (user.token_version || 0) + 1,
      });
      await revokeAllSessions(user.id);
      const fresh = await db.get('users', user.id);
      const { token } = await createSession(req, fresh);
      sendSession(req, res, token, ACCESS_TTL, {
        ok: true,
        recovery_codes: recovery,
        user: { id: fresh.id, email: fresh.email, role: fresh.role, mfa_enabled: true, mfa_enforced: mfaEnforcedEnv() && (fresh.role === 'owner' || fresh.role === 'platform_admin') },
      });
    })
  );

  // ---------- 2FA: خطوة التحقق بعد الدخول (توكن mfa مؤقت 5 دقائق) ----------
  r.post(
    '/2fa/challenge',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `mfa:${req.ip || 'x'}` }),
    // a 6 digit code: cap attempts per login attempt (mfa token), not only per IP
    rateLimit({ windowMs: 5 * 60000, max: 6, keyFn: bearerKey('mfatok:') }),
    h(async (req, res) => {
      const token = bearerToken(req);
      const payload = token ? verifyToken(token, secret()) : null;
      if (!payload || payload.kind !== 'mfa')
        throw new HttpError(401, 'UNAUTHORIZED', 'ابدأ تسجيل الدخول من جديد');
      const user = await db.get('users', payload.sub);
      if (!user || !user.mfa_enabled || user.active === false || (payload.tv || 0) !== (user.token_version || 0))
        throw new HttpError(401, 'UNAUTHORIZED', 'ابدأ تسجيل الدخول من جديد');
      // one login step = one session: a used mfa token cannot be replayed
      if (payload.jti && (await db.get('used_mfa_tokens', payload.jti)))
        throw new HttpError(401, 'UNAUTHORIZED', 'ابدأ تسجيل الدخول من جديد');
      const code = typeof (req.body && req.body.code) === 'string' ? req.body.code.trim() : '';
      let usedRecovery = false;
      let matchedStep = null;
      let ok = false;
      if (/^\d{6}$/.test(code)) {
        matchedStep = totp.matchTotpStep(user.mfa_secret, code);
        ok = matchedStep !== null;
      }
      if (!ok && /^[0-9a-f]{4}-[0-9a-f]{4}$/i.test(code)) {
        const hash = totp.hashWithPepper(code.toLowerCase(), pepper());
        // SEC-06: استهلاك كود الاسترداد ذري — طلبان متوازيان بنفس الكود ما ينجحوش مع بعض
        const consumed = await db.runTransaction(async (tx) => {
          const fresh = await tx.get('users', user.id);
          const hashes = (fresh && fresh.recovery_hashes) || [];
          const idx = hashes.indexOf(hash);
          if (idx < 0) return false;
          tx.update('users', user.id, { recovery_hashes: hashes.filter((_, i) => i !== idx) });
          return true;
        });
        if (consumed) {
          usedRecovery = true;
          ok = true;
        }
      }
      if (!ok) throw new HttpError(401, 'BAD_CODE', 'الرمز غير صحيح');
      // SEC-06: نفس كود TOTP لا يُقبل مرتين داخل نافذة ±1 خطوة (كان صالحًا ~90 ثانية)
      if (matchedStep !== null) {
        const stepFree = await claimOnce(`totp:${user.id}:${matchedStep}`, {
          user_id: user.id,
          expires_at: Date.now() + 5 * 60 * 1000,
          created_at: Date.now(),
        });
        if (!stepFree) throw new HttpError(401, 'BAD_CODE', 'الرمز مستخدم بالفعل — استخدم الرمز التالي');
      }
      // SEC-06: خطوة دخول واحدة = جلسة واحدة، بحجز ذرّي بدل فحص ثم كتابة
      if (payload.jti) {
        const fresh = await claimOnce(payload.jti, { user_id: user.id, expires_at: payload.exp, created_at: Date.now() });
        if (!fresh) throw new HttpError(401, 'UNAUTHORIZED', 'ابدأ تسجيل الدخول من جديد');
      }
      const { token: accessToken } = await createSession(req, user);
      sendSession(req, res, accessToken, ACCESS_TTL, {
        used_recovery: usedRecovery,
        recovery_left: usedRecovery ? (user.recovery_hashes || []).length - 1 : undefined,
        user: { id: user.id, email: user.email, role: user.role, must_change_password: user.must_change_password === true, mfa_enabled: true, mfa_enforced: mfaEnforcedEnv() && (user.role === 'owner' || user.role === 'platform_admin') },
      });
    })
  );

  // ---------- 2FA: الإيقاف (كلمة مرور + رمز حالي) ----------
  r.post(
    '/2fa/disable',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `2fad:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const { user } = await authenticate(ctx, req);
      if (!user.mfa_enabled) throw new HttpError(400, 'NOT_ENABLED', 'التحقق بخطوتين غير مفعّل');
      const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
      const code = typeof (req.body && req.body.code) === 'string' ? req.body.code : '';
      if (!(await verifyPasswordAsync(password, user.password_hash)))
        throw new HttpError(400, 'WRONG_PASSWORD', 'كلمة المرور الحالية غير صحيحة');
      if (!totp.verifyTotp(user.mfa_secret, code)) throw new HttpError(400, 'BAD_CODE', 'الرمز غير صحيح');
      await db.update('users', user.id, {
        mfa_enabled: false,
        mfa_secret: null,
        mfa_pending_secret: null,
        recovery_hashes: [],
        token_version: (user.token_version || 0) + 1,
      });
      await revokeAllSessions(user.id);
      const fresh = await db.get('users', user.id);
      const { token } = await createSession(req, fresh);
      sendSession(req, res, token, ACCESS_TTL, { ok: true, user: { id: fresh.id, email: fresh.email, role: fresh.role, mfa_enabled: false, mfa_enforced: mfaEnforcedEnv() && (fresh.role === 'owner' || fresh.role === 'platform_admin') } });
    })
  );

  // ---------- 2FA: توليد مجموعة أكواد استرداد جديدة ----------
  r.post(
    '/2fa/recovery-codes',
    rateLimit({ windowMs: 60000, max: 10, keyFn: (req) => `2far:${req.ip || 'x'}` }),
    h(async (req, res) => {
      const { user } = await authenticate(ctx, req);
      if (!user.mfa_enabled) throw new HttpError(400, 'NOT_ENABLED', 'التحقق بخطوتين غير مفعّل');
      const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
      if (!(await verifyPasswordAsync(password, user.password_hash)))
        throw new HttpError(400, 'WRONG_PASSWORD', 'كلمة المرور الحالية غير صحيحة');
      const recovery = totp.generateRecoveryCodes(8);
      await db.update('users', user.id, {
        recovery_hashes: recovery.map((c) => totp.hashWithPepper(c, pepper())),
        token_version: (user.token_version || 0) + 1,
      });
      await revokeAllSessions(user.id);
      const fresh = await db.get('users', user.id);
      const { token } = await createSession(req, fresh);
      sendSession(req, res, token, ACCESS_TTL, { ok: true, recovery_codes: recovery });
    })
  );

  // ---------- بيانات المستخدم الحالي + عضوياته ----------
  // عرض العضوية الواحدة — مشترك بين الجلسة العادية وجلسة الدعم المنتحلة،
  // عشان شكل الرد يفضل واحد وما تتفرعش نسختين من نفس المنطق.
  async function membershipView(m, user) {
    const shop = await db.get('shops', m.shop_id);
    if (!shop) return null;
    return {
      shop_id: m.shop_id,
      role: shops.normalizeStaffRole(m.role, m.perms),
      phone: m.phone || null,
      display_name: m.display_name || null,
      branch_id: m.branch_id || null,
      // نفس افتراض الخادم في hasPerm حتى لا تتعارض الواجهة مع الـ API (SEC-01)
      perms: m.perms || { orders: true, menu: false, settings: false, prices: false, payments: false },
      active: m.active !== false && user.active !== false,
      must_change_password: m.must_change_password === true || user.must_change_password === true,
      shop: {
        id: shop.id,
        slug: shop.slug,
        name: shop.name,
        phone: shop.phone,
        menu_language: shop.menu_language,
        table_count: shop.table_count,
        currency: shop.currency || 'EGP',
        // توقيت المحل: الواجهة بتعرض وقت الطلب المجدول بتوقيت المحل لا بتوقيت المتصفح
        timezone: require('../lib/tz').shopTz(shop),
        logo_url: shop.logo_url,
        status: shops.statusOf(shop),
        trial_ends_at: shop.trial_ends_at,
        paid_until: shop.paid_until,
        days_left: shops.daysLeft(shop),
      },
    };
  }

  r.get(
    '/me',
    h(async (req, res) => {
      // جلسة دعم منتحلة (المرحلة 3): توكنها نوعه impersonate مش access،
      // فبترجع عرض المحل الواحد بصلاحية مالك **للقراءة فقط** (الكتابة مقفولة في routes/shop.js).
      const imp = await impersonation.fromRequest(ctx, req);
      if (imp) {
        const owner = {
          id: imp.session.admin_user_id,
          email: imp.session.admin_email,
          role: 'owner',
          active: true,
          must_change_password: false,
          mfa_enabled: true,
          telegram_recovery_linked: false,
          mfa_enforced: false,
        };
        const view = await membershipView({ shop_id: imp.session.shop_id, role: 'owner', active: true }, owner);
        if (!view) throw new HttpError(404, 'SHOP_NOT_FOUND', 'المحل غير موجود');
        return res.json({
          user: owner,
          memberships: [view],
          impersonation: {
            id: imp.session.id,
            shop_id: imp.session.shop_id,
            shop_name: imp.session.shop_name || '',
            admin_email: imp.session.admin_email,
            started_at: imp.session.started_at,
            expires_at: imp.session.expires_at,
          },
        });
      }
      const user = await authUser(req);
      const mems = await db.query('memberships', [{ field: 'user_id', value: user.id }]);
      const memberships = await Promise.all(mems.map((m) => membershipView(m, user)));
      res.json({
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          must_change_password: user.must_change_password === true,
          mfa_enabled: !!user.mfa_enabled,
          telegram_recovery_linked: Boolean(user.telegram_recovery_chat_id),
          mfa_enforced: mfaEnforcedEnv() && (user.role === 'owner' || user.role === 'platform_admin'),
        },
        memberships: memberships.filter(Boolean),
      });
    })
  );

  return r;
};

