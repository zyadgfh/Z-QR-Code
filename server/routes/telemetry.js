'use strict';

/**
 * مسار تلِمتري داخلي (P1): خطأ في المتصفح → Sentry.
 *
 * لماذا عبر الخادم وليس بDSN في الواجهة؟
 *   1. DSN في حزمة العميل = مفتاح كتابة علني يمكن استخدامه لحقن أحداث وهمية.
 *   2. لا نضيف SDK للمتصفح فوق ميزانية الحزمة (سقف 200KB).
 *   3. التنقية من PII تحدث في مكان واحد قابل للاختبار.
 *
 * الضمانات: حد لحجم الجسم، حد للمعدل، تقصير كل نص، تنقية PII، ورد 204 دائمًا
 * (حتى لو المزوّد غير مضبوط) كي لا يتعلم المهاجم أي شيء من الاستجابة.
 */

const express = require('express');
const { h } = require('../lib/errors');
const { rateLimit } = require('../lib/ratelimit');
const monitor = require('../lib/monitor');

const MAX_MESSAGE = 1000;
const MAX_STACK = 8000;
const MAX_ROUTE = 300;

function clampString(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

module.exports = function telemetryRoutes(ctx) {
  const { env } = ctx;
  const router = express.Router();

  // محلّل الجسم مُسجَّل في app.js بحد 32KB قبل المحلّل العام
  router.post(
    '/client-error',
    rateLimit({ windowMs: 60_000, max: 30, keyFn: (req) => `telemetry:${req.ip || 'unknown'}` }),
    h(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const message = clampString(body.message, MAX_MESSAGE);
      if (!message.trim()) {
        // جسم فارغ = لا شيء نسجّله؛ 204 بنفس المنطق (لا نعلّم المهاجم بنية الـAPI)
        return res.status(204).end();
      }
      const payload = {
        message,
        stack: clampString(body.stack, MAX_STACK),
        route: clampString(body.route, MAX_ROUTE),
        level: body.level === 'warning' ? 'warning' : 'error',
        agent: clampString(req.get('user-agent'), 200),
      };
      // لا ننتظر الإرسال في مسار المستخدم: خطأ المتصفح ليس حرجًا لتجربة الصفحة
      void monitor
        .reportClientError(payload, req, env, ctx.fetchImpl || globalThis.fetch)
        .catch(() => false);
      res.status(204).end();
    })
  );

  return router;
};
