'use strict';

/**
 * تأخير متزايد بدل القفل الصلب لمحاولات الدخول (SEC-04).
 *
 * قبل كده: حد ٢٠ محاولة لكل مفتاح، والمفتاح على النص الخام. يعني 0101… و+20101… و20101…
 * كل واحد له ٢٠ محاولة لوحده على نفس الحساب، وأي حد يعرف بريد/رقم المالك يقدر يستهلكهم
 * ويقفل الدخول عنه ١٥ دقيقة.
 *
 * دلوقتي: المفتاح موحّد بـparseUserIdentifier (كل صيغ نفس الرقم = مفتاح واحد)، والمحاولات
 * بقت تضيف تأخير متزايد بدل قفل. صاحب الحساب بيدخل بكلمة السر الصح دايمًا، وغالب الكلمات
 * بيمشي ببطء متزايد. العدّاد في ذاكرة النسخة زي عدّاد المعدل العادي (بدون Redis)، ومفيش
 * سقف بيمنع الدخول الصحيح.
 */
const { parseUserIdentifier } = require('./validate');

/** مفتاح موحّد لمحاولات الدخول: بريد lowercase أو رقم في صيغة E.164 */
function loginAccountKey(raw, fallbackCountry = '20') {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return 'loginacct:';
  const parsed = parseUserIdentifier(s, fallbackCountry);
  const value = parsed ? parsed.value : s.toLowerCase();
  return 'loginacct:' + String(value).slice(0, 120);
}

const FREE_ATTEMPTS = 3;

/** كام مللي نستنى قبل ما نرد؟ أول ٣ محاولات بلا تأخير، بعدها يتضاعف لحد maxMs */
function delayMsFor(attempts, { baseMs = 250, maxMs = 4000 } = {}) {
  const n = Math.max(0, Number(attempts) || 0);
  if (n <= FREE_ATTEMPTS) return 0;
  return Math.min(maxMs, baseMs * 2 ** Math.min(n - FREE_ATTEMPTS - 1, 6));
}

const hits = new Map();
const scopedKey = (appId, key) => `${appId || 'app'}:${key}`;

function bump(appId, key, windowMs) {
  const k = scopedKey(appId, key);
  const now = Date.now();
  const arr = hits.get(k) || [];
  while (arr.length && now - arr[0] >= windowMs) arr.shift();
  arr.push(now);
  hits.set(k, arr);
  if (hits.size > 5000) {
    for (const [kk, v] of hits) {
      if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(kk);
    }
  }
  return arr.length;
}

function reset(appId, key) {
  hits.delete(scopedKey(appId, key));
}

/**
 * ميدلوير قبل مسار الدخول: يحسب المحاولات على المفتاح الموحّد ويؤخر الرد تأخيرًا متزايدًا.
 * بيسيب المفتاح على req.loginAccountKey عشان النجاح يصفّر العدّاد.
 */
function loginDelay({ windowMs = 15 * 60 * 1000, baseMs = 250, maxMs = 4000, country = '20' } = {}) {
  return (req, res, next) => {
    const raw = (req.body && (req.body.email ?? req.body.username ?? req.body.identifier)) || '';
    const key = loginAccountKey(raw, country);
    req.loginAccountKey = key;
    const wait = delayMsFor(bump(req.app.get('qm_app_id'), key, windowMs), { baseMs, maxMs });
    if (!wait) return next();
    setTimeout(next, wait);
  };
}

/** بعد دخول ناجح: صفّر عدّاد المحاولات لنفس الحساب */
function resetLogin(req) {
  if (req && req.loginAccountKey) reset(req.app.get('qm_app_id'), req.loginAccountKey);
}

module.exports = { loginAccountKey, delayMsFor, loginDelay, resetLogin, FREE_ATTEMPTS };
