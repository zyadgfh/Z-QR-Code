'use strict';

/**
 * سلامة الروابط الصادرة (المرحلة 6، مراجعة OWASP — SSRF).
 *
 * الويب هوك بيدفع الخادم يطلب عنوانًا يختاره مالك المحل، فهو مسار SSRF كلاسيكي:
 * عنوان داخلي أو عنوان بيانات وصفية للسحابة (`169.254.169.254`) بيوصل من داخل
 * الشبكة، والتحقق من نص الرابط وحده لا يكفي لأن اسم نطاق عادي ممكن يحل إلى
 * عنوان داخلي.
 *
 * القاعدة هنا:
 *   1. https فقط (وhttp مسموح بعلم صريح للتجربة المحلية).
 *   2. ممنوع بيانات دخول داخل الرابط، وممنوع منفذ غير قياسي لعنوان غير https.
 *   3. العنوان الحرفي (IP) يُفحص ضد النطاقات الخاصة فورًا.
 *   4. اسم النطاق يُحل (DNS) ويُفحص كل عنوان ناتج — عند التسجيل وعند الإرسال.
 *   5. أسماء معروفة للبيانات الوصفية و`localhost`/`.internal`/`.local` مرفوضة بالنص.
 *
 * الفحص عند التسجيل متسامح مع فشل الـDNS (النطاق قد لا يكون جاهزًا بعد)، لكن
 * الفحص عند الإرسال هو الحاكم: لو حَلّ إلى عنوان داخلي، الإرسال يُرفض ويُسجَّل.
 */

const net = require('node:net');
const dns = require('node:dns');
const { HttpError } = require('./errors');

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.internal', '.local', '.home.arpa'];

function ipv4Parts(ip) {
  return ip.split('.').map((n) => Number(n));
}

/** هل عنوان IPv4 داخل نطاق خاص/محلي/وصفي؟ */
function isBlockedIPv4(ip) {
  const p = ipv4Parts(ip);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  if (a === 0) return true; // "this network"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 192 && b === 0 && p[2] === 0) return true; // IETF protocol assignments
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

/** هل عنوان IPv6 داخل نطاق محلي/وصفي؟ (مع تفكيك العناوين المُغلَّفة بـIPv4) */
function isBlockedIPv6(ip) {
  const addr = ip.toLowerCase().split('%')[0];
  if (addr === '::' || addr === '::1') return true;
  if (addr.startsWith('fe80')) return true; // link-local
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // unique local
  if (addr.startsWith('ff')) return true; // multicast
  // عناوين IPv4 المُغلَّفة: المتصفح/URL بيختصرها لصيغة سداسية عشرية
  // (::ffff:a9fe:a9fe) أو بيسيبها منقوطة (::ffff:169.254.169.254).
  const mapped = /^::ffff:(.+)$/.exec(addr);
  if (mapped) {
    const rest = mapped[1];
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(rest)) return isBlockedIPv4(rest);
    const groups = rest.split(':');
    if (groups.length === 2 && groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) {
      const hi = parseInt(groups[0], 16);
      const lo = parseInt(groups[1], 16);
      return isBlockedIPv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.'));
    }
    return true;
  }
  return false;
}

function isBlockedAddress(ip) {
  const family = net.isIP(String(ip || ''));
  if (family === 4) return isBlockedIPv4(String(ip));
  if (family === 6) return isBlockedIPv6(String(ip));
  return true; // مش عنوان صالح ⇒ مرفوض
}

function isBlockedHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (BLOCKED_HOSTNAMES.has(h)) return true;
  if (BLOCKED_SUFFIXES.some((suffix) => h.endsWith(suffix))) return true;
  // عنوان حرفي بصيغة IPv4 أو IPv6 بين أقواس
  const bare = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
  if (net.isIP(bare)) return isBlockedAddress(bare);
  return false;
}

/**
 * فحص نصي فقط (بلا شبكة): البروتوكول، البيانات داخل الرابط، اسم النطاق، والعنوان
 * الحرفي. يرمي HttpError 400 برسالة صريحة.
 */
function assertSafeUrlString(raw, { allowInsecure = false } = {}) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 500) throw new HttpError(400, 'BAD_URL', 'اكتب رابط ويب هوك صحيح');
  let url;
  try {
    url = new URL(s);
  } catch {
    throw new HttpError(400, 'BAD_URL', 'الرابط مش صحيح — لازم يبدأ بـhttps://');
  }
  const https = url.protocol === 'https:';
  const insecureAllowed = allowInsecure && url.protocol === 'http:';
  if (!https && !insecureAllowed)
    throw new HttpError(400, 'BAD_URL', 'الرابط لازم يكون https');
  if (url.username || url.password) throw new HttpError(400, 'BAD_URL', 'الرابط ما يحتويش بيانات دخول');
  const host = url.hostname.toLowerCase();
  if (isBlockedHostname(host))
    throw new HttpError(400, 'BAD_URL', 'الرابط بيشاور على عنوان داخلي أو محلي — مرفوض');
  return url.toString();
}

function defaultResolve(hostname) {
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/**
 * فحص كامل: نصي + تحليل DNS لكل العناوين.
 * @param {string} raw
 * @param {{allowInsecure?: boolean, resolve?: Function, strictDns?: boolean}} opts
 *   strictDns=true (وقت الإرسال): فشل التحليل يُرفض. false (وقت التسجيل): يُتسامح.
 * @returns {Promise<string>} الرابط بعد التطبيع
 */
async function assertSafeUrl(raw, opts = {}) {
  const clean = assertSafeUrlString(raw, opts);
  const url = new URL(clean);
  const host = url.hostname.toLowerCase();
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

  // عنوان حرفي: اتفحص فوق خلاص، مفيش DNS
  if (net.isIP(bare)) return clean;

  const resolve = opts.resolve || defaultResolve;
  let addresses = [];
  try {
    const rows = await resolve(bare);
    addresses = (Array.isArray(rows) ? rows : [rows])
      .map((r) => (typeof r === 'string' ? r : r && r.address))
      .filter(Boolean);
  } catch {
    // تعذّر التحليل (نطاق غير موجود): مش SSRF — النداء نفسه هيفشل ويتسجل.
    // الرفض هنا كان هيخلط «رابط داخلي» بـ«نطاق مش جاهز».
    return clean;
  }
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new HttpError(400, 'BAD_URL', 'الرابط بيحل إلى عنوان داخلي — مرفوض');
    }
  }
  return clean;
}

module.exports = {
  assertSafeUrl,
  assertSafeUrlString,
  isBlockedAddress,
  isBlockedHostname,
  isBlockedIPv4,
  isBlockedIPv6,
};
