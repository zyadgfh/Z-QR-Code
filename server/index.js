'use strict';

// تحميل .env إن وجد (تشغيل محلي) — في الإنتاج تُدار المتغيرات من لوحة المنصة
try { process.loadEnvFile(); } catch { /* لا يوجد ملف .env — طبيعي في الإنتاج */ }

/**
 * نقطة تشغيل الخادم كخدمة واحدة (Render / أي سيرفر Node):
 * يقدّم الـ API + ملفات العميل المبنية من client/dist.
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const { assertEnv } = require('./lib/env');
const { createApp } = require('./app');

// مخطط البيئة: خطأ = توقف فوري برسالة عربية واضحة قبل فتح المنفذ
assertEnv(process.env);

const { app } = createApp();

const dist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { maxAge: '1h', index: false }));
  // SPA fallback لأي مسار ليس /api أو /.well-known
  app.get(/^\/(?!api\/|\.well-known\/).*/, (req, res) => {
    res.sendFile(path.join(dist, 'index.html'));
  });
}

// SEC-18: شبكة أمان أخيرة لأي خطأ بيحصل خارج مسارات الـAPI (الملفات الثابتة/SPA).
// بدونها يتولى Express الافتراضي الأمر، وهو يطبع تتبّع المكدس في أي بيئة NODE_ENV غير production.
// هذه الطبقة تُرجع نصًا عامًا وتُسجّل التفاصيل على السيرفر، مهما كانت قيمة NODE_ENV.
app.use((err, req, res, next) => {
  require('./lib/monitor').logServerError('http:unhandled', err, req);
  if (res.headersSent) return next(err);
  res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ غير متوقع. جرّب تحديث الصفحة.');
});

const port = Number(process.env.PORT) || 8080;
// فتحات المنيو المتجمّعة في الذاكرة (أقل من دقيقة) بتتكتب قبل ما العملية تقف
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    const done = () => process.exit(0);
    setTimeout(done, 3000).unref();
    require('./services/menuViews').flushAll().then(done, done);
  });
}

app.listen(port, '0.0.0.0', () => {
  console.log(`QR Menu server listening on http://0.0.0.0:${port}`);
});
