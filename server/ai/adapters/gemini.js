'use strict';

/**
 * محوّل Google Gemini — المكان الوحيد في المستودع المسموح له بمعرفة رابط
 * generativelanguage.googleapis.com أو ترويسة x-goog-api-key.
 *
 * اختبار tests/ai-port.test.mjs يفشل إذا ظهر الرابط في أي ملف خارج server/ai/adapters/.
 */

const { HttpError } = require('../../lib/errors');
const { DEFAULT_TEXT_MODEL, DEFAULT_IMAGE_MODEL } = require('../config');

const NAME = 'gemini';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const CAPABILITIES = { text: true, vision: true, image: true };

const DEFAULT_PROVIDER_ERRORS = {
  unreachable: 'ماقدرناش نوصل لخدمة الذكاء الاصطناعي. جرّب تاني.',
  bad: 'خدمة الذكاء الاصطناعي رجّعت رد غير متوقع. جرّب تاني.',
  error: (status) => `خدمة الذكاء الاصطناعي رجّعت خطأ (رمز ${status}). جرّب تاني.`,
};

function endpoint(model) {
  return `${API_BASE}/models/${model}:generateContent`;
}

/** POST JSON لمزوّد Gemini مع تحويل انقطاع الشبكة لخطأ 502 عربي */
async function postJson({ model, apiKey, body, fetchImpl, msgs }) {
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(endpoint(model), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', msgs.unreachable);
  }
  return res;
}

/** generateContent → النص المُجمّع */
async function generateContent({ apiKey, model, parts, generationConfig, fetchImpl, msgs = DEFAULT_PROVIDER_ERRORS } = {}) {
  const res = await postJson({ model: model || DEFAULT_TEXT_MODEL, apiKey, body: { contents: [{ parts }], generationConfig }, fetchImpl, msgs });
  if (!res.ok) throw new HttpError(502, 'AI_ERROR', msgs.error(res.status));
  const json = await res.json();
  try {
    return json.candidates[0].content.parts.map((p) => p.text || '').join('');
  } catch {
    throw new HttpError(502, 'AI_BAD_RESPONSE', msgs.bad);
  }
}

/**
 * توليد صورة → { mime, data(base64) }.
 * msgs.billing(status) تُستخدم للرسالة الأخص عند 403/429 (المفتاح على النسخة المجانية).
 */
async function generateImage({ apiKey, model, prompt, fetchImpl, msgs = DEFAULT_PROVIDER_ERRORS, billing } = {}) {
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '1:1', imageSize: '1K' },
    },
  };
  const res = await postJson({ model: model || DEFAULT_IMAGE_MODEL, apiKey, body, fetchImpl, msgs });

  if (!res.ok) {
    const isBillingIssue = res.status === 403 || res.status === 429;
    throw new HttpError(
      502,
      'AI_ERROR',
      isBillingIssue && typeof billing === 'function'
        ? billing(res.status)
        : `الصورة ما اتعملتش (رمز ${res.status}). جرّب تاني`
    );
  }

  const json = await res.json();
  let img = null;
  try {
    img = (json.candidates[0].content.parts || []).find((p) => p.inlineData && p.inlineData.data) || null;
  } catch {
    img = null;
  }
  if (!img) throw new HttpError(502, 'AI_NO_IMAGE', 'الخدمة ما رجّعتش صورة. جرّب كمان شوية');
  const mime = /^image\/[\w.+-]+$/.test(String(img.inlineData.mimeType || '')) ? img.inlineData.mimeType : 'image/png';
  return { mime, data: String(img.inlineData.data) };
}

module.exports = {
  NAME,
  API_BASE,
  CAPABILITIES,
  DEFAULT_TEXT_MODEL,
  DEFAULT_IMAGE_MODEL,
  endpoint,
  generateContent,
  generateImage,
};
