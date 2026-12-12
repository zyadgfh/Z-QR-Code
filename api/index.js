// Vercel entry point: يصدّر تطبيق Express كـ serverless function.
// كل نداءات /api/* بتتحوّل لهنا عن طريق vercel.json (rewrites).
// في إنتاج Vercel يكون DB_ADAPTER=firestore فلا حاجة للانتظار على البذر.
const { assertEnv } = require('../server/lib/env');
const { createApp } = require('../server/app');

// بوابة إعدادات البيئة: تفشل برسالة عربية واضحة بدل 500 غامض أول طلب
assertEnv(process.env);

const { app } = createApp();

module.exports = app;
