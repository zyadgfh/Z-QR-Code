'use strict';

/**
 * عدّادات HTTP في الذاكرة (المرحلة 6، البند 4): إجمالي الطلبات وردود 5xx/4xx.
 *
 * الحد المعروف: الأرقام لكل نسخة على حدة وبتتصفّر مع كل cold start على Vercel،
 * فمش بديل عن Sentry (اللي بيمسك الأثر الكامل للخطأ). وظيفتها إن «سطر اليوم»
 * يقول نسبة الأخطاء اللي شافتها النسخة اللي كتبته، بدل ما نقول «مفيش أخطاء»
 * وإحنا مش عارفين. التسجيل في app.js جنب عدّاد القرايات.
 */

const state = { requests: 0, errors_5xx: 0, errors_4xx: 0, since: Date.now() };

function middleware() {
  return (req, res, next) => {
    state.requests += 1;
    res.on('finish', () => {
      if (res.statusCode >= 500) state.errors_5xx += 1;
      else if (res.statusCode >= 400) state.errors_4xx += 1;
    });
    next();
  };
}

function snapshot(now = Date.now()) {
  const requests = state.requests;
  return {
    requests,
    errors_5xx: state.errors_5xx,
    errors_4xx: state.errors_4xx,
    error_rate: requests ? Math.round((state.errors_5xx / requests) * 10000) / 100 : 0,
    since: state.since,
    window_ms: Math.max(0, now - state.since),
  };
}

/** للاختبارات فقط: تصفير العدّادات */
function reset() {
  state.requests = 0;
  state.errors_5xx = 0;
  state.errors_4xx = 0;
  state.since = Date.now();
}

module.exports = { middleware, snapshot, reset };
