'use strict';

/**
 * عدّادات تحديد المعدل المشتركة بين كل نسخ الخادم، في قاعدة البيانات نفسها
 * (Firestore في الإنتاج) بلا أي خدمة إضافية.
 *
 * الحصة المجانية 20 ألف كتابة و50 ألف قراية في اليوم، والشاشات بتستطلع كل ثواني،
 * فكتابة مع كل طلب كانت هتوقف القاعدة. عشان كده كل نسخة بتعدّ محليًا وتزامن
 * على دفعات: الدفعة = ثُمن المتبقي من الحد (وأقلها طلب واحد).
 *   - حد لحد 15 (الدخول، أكواد التحقق، الاستعادة، 2FA): مزامنة مع كل طلب، والعدّ دقيق.
 *   - حد أكبر: الاستخدام العادي مابيوصلش لأول دفعة، فمابيلمسش القاعدة أصلًا.
 *     أقصى تجاوز ممكن: أقل من ثُمن الحد لكل نسخة إضافية.
 *
 * عطل القاعدة أو انتهاء ميزانية الساعة ← عدّاد ذاكرة النسخة (ratelimit.js) بيكمل لوحده.
 */
const crypto = require('node:crypto');
const { jwtSecret } = require('./secrets');

const COLLECTION = 'rate_limits';
const SYNC_DIVISOR = 8;
const TIMEOUT_MS = 1500;
const COOLDOWN_MS = 30_000;
const HOUR = 3600_000;
const DEFAULT_HOURLY = 300;

function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('rate_store_timeout')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function createRateStore({ db, env = {} }) {
  const windows = new Map(); // key -> { resetAt, total, inflight, pending, chain }
  const raw = env.RATE_LIMIT_DB_HOURLY;
  const parsed = raw === undefined || raw === '' ? DEFAULT_HOURLY : Number(raw);
  const hourly = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_HOURLY;
  const budget = { since: 0, spent: 0 };
  let downUntil = 0;

  // المفتاح فيه IP أو توكن جهاز: بيتخزن HMAC بس
  const docId = (key) => crypto.createHmac('sha256', jwtSecret(env)).update(`rl:${key}`).digest('hex').slice(0, 40);

  function canSync(now) {
    if (now < downUntil) return false;
    if (now - budget.since >= HOUR) {
      budget.since = now;
      budget.spent = 0;
    }
    if (budget.spent >= hourly) return false;
    budget.spent += 1;
    return true;
  }

  function add(key, delta, windowMs, max) {
    const id = docId(key);
    return db.runTransaction(async (tx) => {
      const doc = await tx.get(COLLECTION, id);
      const now = Date.now();
      const live = Boolean(doc) && doc.reset_at > now;
      const count = (live ? doc.count : 0) + delta;
      const resetAt = live ? doc.reset_at : now + windowMs;
      // الحد مليان أصلًا: الرفض مايحتاجش كتابة
      if (!live || doc.count < max) tx.set(COLLECTION, id, { count, reset_at: resetAt, expires_at: resetAt });
      return { count, resetAt };
    });
  }

  /** true = مسموح. بيتنادى بعد ما عدّاد ذاكرة النسخة يسمح. */
  async function hit(key, windowMs, max) {
    const now = Date.now();
    let win = windows.get(key);
    if (!win || now >= win.resetAt) {
      win = { resetAt: now + windowMs, total: 0, inflight: 0, pending: 0, chain: Promise.resolve() };
      windows.set(key, win);
      if (windows.size > 10000) for (const [k, w] of windows) if (now >= w.resetAt) windows.delete(k);
    }
    const known = win.total + win.inflight;
    if (known + win.pending >= max) return false;
    win.pending += 1;
    if (win.pending < Math.floor((max - known) / SYNC_DIVISOR)) return true;
    if (!canSync(now)) return true;

    const delta = win.pending;
    win.pending = 0;
    win.inflight += delta;
    // طلبات نفس المفتاح على نفس النسخة بالدور، فمابيحصلش تعارض معاملات بينها
    const run = win.chain.then(() => withTimeout(add(key, delta, windowMs, max), TIMEOUT_MS));
    win.chain = run.catch(() => {});
    try {
      const out = await run;
      win.inflight -= delta;
      win.total = out.count;
      win.resetAt = out.resetAt;
      return out.count <= max;
    } catch (err) {
      win.inflight -= delta;
      win.total += delta;
      if (Date.now() >= downUntil) console.error('[ratelimit] shared counters unavailable, using instance memory:', String((err && err.message) || err).slice(0, 160));
      downUntil = Date.now() + COOLDOWN_MS;
      return true;
    }
  }

  return { hit };
}

module.exports = { createRateStore, COLLECTION };
