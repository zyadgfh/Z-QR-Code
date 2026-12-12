# server/ai — طبقة الذكاء الاصطناعي (Ports & Adapters)

## الفكرة
التطبيق لا يعرف مزوّدًا بالاسم. الخدمات تنادي دوالًا عالية المستوى في
`server/services/ai.js` (استخراج منيو، ترجمة، سؤال، صورة)، والاختيار الفعلي
للمزوّد يحدث في هذه الطبقة حسب `AI_PROVIDER`.

```
routes -> services/ai.js (منطق + حصص + تحقق مخطط)
                  |
                  v
           ai/index.js  (اختيار المحوّل)
                  |
     +------------+-------------+
     v            v             v
 gemini.js    groq.js       noop.js     <- الوحيدة التي تعرف الروابط والمفاتيح
```

## إضافة مزوّد جديد (3 خطوات)
1. أنشئ `server/ai/adapters/<name>.js` يصدّر:
   `NAME`, `CAPABILITIES{text,vision,image}`, و`generateContent`/`chatCompletion`/`generateImage`
   حسب ما تعلنه في `CAPABILITIES`.
2. سجّله في `PROVIDERS` داخل `server/ai/index.js`.
3. شغّل بـ`AI_PROVIDER=<name>`. لا تعدّل أي ملف آخر.

## ضمانات مفروضة باختبار
- `tests/ai-port.test.mjs`: كل محوّل يطبّق عقده، والاختيار من البيئة يعمل،
  و**الروابط والمفاتيح لا تظهر خارج `server/ai/adapters/`**.
- `tests/ai.test.mjs`: سلوك الاستخراج/الترجمة/السؤال/الصور نفسه لم يتغير.

## ما لا تفعله هذه الطبقة
الحصص اليومية (`services/aiQuota.js`)، تحقق مخطط JSON، تنقية المدخلات،
تسجيل الاستخدام، أو نشر النتائج — كلها فوقها في الخدمات.
