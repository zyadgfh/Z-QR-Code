'use strict';

const { waitUntil } = require('@vercel/functions');

/**
 * شغل بعد الرد (إشعار مثلًا) من غير ما يأخّر الزبون ومن غير ما يضيع.
 *
 * على Vercel النسخة ممكن تتجمّد أول ما الرد يتبعت، فأي وعد متساب من غير انتظار
 * ممكن يتقطع في نصه. `waitUntil` بيخلي النسخة صاحية لحد ما الوعد يخلص (في حدود
 * maxDuration). برّه Vercel النداء ده ما بيعملش حاجة والوعد بيكمل عادي.
 *
 * الفشل بيتسجل وما بيترميش: الشغل ده عمره ما يسقّط الطلب.
 */
function runInBackground(promise, label = 'background') {
  const settled = Promise.resolve(promise).catch((err) => {
    console.error(`[${label}] failed:`, err && err.message);
  });
  waitUntil(settled);
  return settled;
}

module.exports = { runInBackground };
