'use strict';

/**
 * محوّل Groq (متوافق مع OpenAI chat/completions) — المكان الوحيد المسموح له
 * بمعرفة api.groq.com. نصوص فقط: لا يقرأ صورًا، لذا لا يُستخدم لاستخراج المنيو.
 */

const { HttpError } = require('../../lib/errors');
const { DEFAULT_GROQ_MODEL } = require('../config');

const NAME = 'groq';
const API_BASE = 'https://api.groq.com/openai/v1';
const CAPABILITIES = { text: true, vision: false, image: false };

const DEFAULT_PROVIDER_ERRORS = {
  unreachable: 'ماقدرناش نوصل لخدمة الذكاء الاصطناعي. جرّب تاني.',
  bad: 'خدمة الذكاء الاصطناعي رجّعت رد غير متوقع. جرّب تاني.',
  error: (status) => `خدمة الذكاء الاصطناعي رجّعت خطأ (رمز ${status}). جرّب تاني.`,
};

/**
 * chat/completions → نص الرد.
 * provider: { apiKey, model, baseUrl, extra, minTokens }
 */
async function chatCompletion({ provider, content, schema, temperature, maxTokens, fetchImpl, msgs = DEFAULT_PROVIDER_ERRORS } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const body = {
    model: provider.model || DEFAULT_GROQ_MODEL,
    messages: [{ role: 'user', content }],
    temperature,
  };
  if (maxTokens) body.max_tokens = Math.max(maxTokens, provider.minTokens || 0);
  Object.assign(body, provider.extra || {});
  if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'result', schema } };

  const baseUrl = String(provider.baseUrl || API_BASE).replace(/\/+$/, '');
  let res;
  try {
    res = await doFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', msgs.unreachable);
  }
  if (!res.ok) throw new HttpError(502, 'AI_ERROR', msgs.error(res.status));

  const json = await res.json();
  const text = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
  if (typeof text !== 'string') throw new HttpError(502, 'AI_BAD_RESPONSE', msgs.bad);
  return text;
}

/** شكل المزوّد الاحتياطي كما يقرأه بقية التطبيق */
function providerFromConfig(env = {}) {
  return {
    name: NAME,
    apiKey: env.GROQ_API_KEY,
    model: env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
    baseUrl: (env.GROQ_BASE_URL || API_BASE).replace(/\/+$/, ''),
    vision: false,
    // gpt-oss نموذج بيفكّر قبل ما يرد: تفكير قليل + سقف أعلى عشان التفكير مايكلش الإجابة
    extra: { reasoning_effort: 'low' },
    minTokens: 1500,
  };
}

module.exports = {
  NAME,
  API_BASE,
  CAPABILITIES,
  DEFAULT_GROQ_MODEL,
  chatCompletion,
  providerFromConfig,
};
