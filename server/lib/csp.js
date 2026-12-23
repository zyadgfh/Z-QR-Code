'use strict';

/**
 * سياسة المحتوى (SEC-12). صفحات الويب بتتخدم من Vercel، فنفس النص مكتوب في
 * vercel.json، واختبار tests/csp.test.mjs بيمنع إنهم يختلفوا.
 *
 * - style-src 'unsafe-inline': نوافذ طباعة الإيصال بتكتب <style> جوه الصفحة.
 * - connect-src: الإشارات اللحظية بتسمع من Firestore مباشرة، وجسر طابعة المطبخ
 *   عنوانه بيكتبه المحل على شبكته، وCSP مابيعرفش يوصف «شبكة محلية»، فالمسموح منفذ 9100 بس.
 * - img-src https: صور الأصناف والشعارات ممكن تكون روابط خارجية بيكتبها صاحب المحل.
 */
function contentSecurityPolicy({ frameAncestors = "'none'" } = {}) {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://firestore.googleapis.com http://*:9100",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join('; ');
}

module.exports = { contentSecurityPolicy };
