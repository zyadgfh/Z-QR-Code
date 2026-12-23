'use strict';

/**
 * جلسة لوحة الويب في كوكي HttpOnly بدل localStorage (SEC-14).
 *
 * - الويب بيطلبها صراحةً بهيدر `x-session-mode: cookie`، وساعتها التوكن بيتحط في
 *   الكوكي وما بيرجعش في JSON خالص، فأي سكربت في الصفحة مايقدرش يقراه.
 * - أي عميل تاني (تطبيقات الموبايل، سكربتات) ما بيبعتش الهيدر، فبياخد نفس الرد
 *   القديم بالتوكن، وبيكمل بـ Authorization زي ما هو.
 * - البادئة __Host- بتلزم المتصفح بـ Secure وPath=/ وبلا Domain.
 *
 * الكوكي بيتبعت لوحده مع كل طلب، فلازم حماية CSRF: SameSite=Lax + الطلب لازم يكون
 * من نفس الأصل أو من أصل مسموح في CORS_ORIGIN (دالة trustedOrigin).
 */
const COOKIE = '__Host-qm_session';
const MODE_HEADER = 'x-session-mode';
const ATTRS = 'Path=/; HttpOnly; Secure; SameSite=Lax';

const get = (req, name) => String((req.headers && req.headers[name]) || '');

function readCookie(req) {
  for (const part of get(req, 'cookie').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim() || null;
  }
  return null;
}

function trustedOrigin(req) {
  const origin = get(req, 'origin');
  const allowed = (req.app && req.app.get('qm_cors_origins')) || [];
  if (origin && allowed.includes(origin)) return true;
  // المتصفح بيحدد العلاقة بنفسه، والقيمة دي ما بتتأثرش بالبروكسي ولا بتتكتب من JS
  const site = get(req, 'sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';
  // متصفح قديم بلا Sec-Fetch-Site: Origin لازم يطابق Host
  if (origin) {
    try {
      return new URL(origin).host === get(req, 'host');
    } catch {
      return false;
    }
  }
  // بلا أي دليل على المصدر: القراءة بس (المتصفح دايمًا بيبعت Origin مع الكتابة)
  return ['GET', 'HEAD'].includes(String(req.method || 'GET').toUpperCase());
}

/** توكن الكوكي لو الطلب من مصدر موثوق، وإلا null (كأن مفيش جلسة) */
function cookieToken(req) {
  const token = readCookie(req);
  return token && trustedOrigin(req) ? token : null;
}

/** هل الرد يحط الجلسة في كوكي؟ طلب صريح، أو الطلب نفسه جاي بجلسة كوكي */
function usesCookie(req) {
  if (get(req, MODE_HEADER) === 'cookie') return true;
  return !get(req, 'authorization') && Boolean(cookieToken(req));
}

/** رد بجلسة جديدة: كوكي للويب، وتوكن في JSON لغيره (نفس الشكل القديم) */
function sendSession(req, res, token, maxAgeMs, body = {}) {
  res.set('cache-control', 'no-store');
  if (!usesCookie(req)) return res.json({ ...body, token });
  res.append('set-cookie', `${COOKIE}=${token}; Max-Age=${Math.floor(maxAgeMs / 1000)}; ${ATTRS}`);
  return res.json({ ...body, session: 'cookie' });
}

function clearSession(req, res) {
  if (trustedOrigin(req)) res.append('set-cookie', `${COOKIE}=; Max-Age=0; ${ATTRS}`);
}

module.exports = { COOKIE, cookieToken, sendSession, clearSession };
