'use strict';

/**
 * عقد طبقة الذكاء الاصطناعي (Ports & Adapters).
 *
 * قاعدة المستودع: لا يعرف أي ملف خارج server/ai/adapters/ اسم مزوّد ولا رابطه
 * ولا مفتاحه. الخدمات تنادي دوالًا عالية المستوى في server/services/ai.js،
 * وهي بدورها تنادي المحوّل المختار من هنا.
 *
 * لتغيير المزوّد أو إضافته:
 *   1. أنشئ ملفًا في server/ai/adapters/<name>.js يصدّر الواجهة أدناه.
 *   2. سجّله في server/ai/index.js (PROVIDERS).
 *   3. اختره بـ AI_PROVIDER=<name> — بلا أي تعديل في بقية التطبيق.
 *
 * الواجهة المطلوبة من كل محوّل:
 *   NAME          string
 *   CAPABILITIES  { text, vision, image } — ما يستطيعه المزوّد فعلًا
 *   generateContent(opts)  نصوص/صور مدعومة بالمزوّد (Gemini style)  [مطلوب لو text أو vision]
 *   chatCompletion(opts)   نصوص متوافقة مع OpenAI chat/completions   [بديل لنصوص Groq]
 *   generateImage(opts)    توليد صورة → {mime, data}                 [مطلوب لو image]
 */

/** الدوال المرتبطة بكل قدرة معلنة */
const CAPABILITY_FUNCTIONS = {
  text: ['chatCompletion', 'generateContent'],
  vision: ['generateContent'],
  image: ['generateImage'],
};

/**
 * تحقّق من أن المحوّل يطبّق العقد المعلن في CAPABILITIES.
 * @returns {{ok: boolean, missing: string[]}}
 */
function validateAdapter(adapter) {
  const missing = [];
  if (!adapter || typeof adapter.NAME !== 'string' || !adapter.NAME) missing.push('NAME');
  const caps = adapter && adapter.CAPABILITIES;
  const hasCaps = caps && typeof caps === 'object';
  if (!hasCaps) missing.push('CAPABILITIES');

  const has = (fn) => typeof (adapter || {})[fn] === 'function';
  if (hasCaps) {
    for (const [cap, fns] of Object.entries(CAPABILITY_FUNCTIONS)) {
      if (caps[cap] && !fns.some(has)) missing.push(`${cap}:${fns.join('|')}`);
    }
  }
  return { ok: missing.length === 0, missing };
}

module.exports = { CAPABILITY_FUNCTIONS, validateAdapter };
