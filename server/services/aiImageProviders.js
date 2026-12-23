'use strict';

const { HttpError } = require('../lib/errors');

/**
 * مزودو صور الأصناف — كل مزود بيتفعّل من متغيرات بيئته لوحده:
 *   CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_TOKEN → Cloudflare Workers AI (١٠ آلاف نيورون/يوم مجانًا)
 *   BYTEPLUS_API_KEY (+ BYTEPLUS_IMAGE_MODEL)   → BytePlus ModelArk (٢٠٠ صورة مجانية)
 *   GEMINI_API_KEY                              → Google Gemini (مدفوع)
 * الأول في الترتيب هو الافتراضي، واللي بعده بديل لو فشل.
 */

const CF_DEFAULT_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const BYTEPLUS_DEFAULT_MODEL = 'seedream-4-5-251128';
const BYTEPLUS_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations';

function cloudflareConfigured(env = {}) {
  return Boolean(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_AI_TOKEN);
}

function byteplusConfigured(env = {}) {
  return Boolean(env.BYTEPLUS_API_KEY);
}

/** المزودون الشغالون بالترتيب */
function activeProviders(env = {}) {
  const out = [];
  if (cloudflareConfigured(env)) out.push('cloudflare');
  if (byteplusConfigured(env)) out.push('byteplus');
  return out;
}

async function generateWithCloudflare({ prompt, env = {}, fetchImpl } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const account = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const model = env.CLOUDFLARE_IMAGE_MODEL || CF_DEFAULT_MODEL;
  const steps = Math.max(1, Math.min(8, Number(env.CLOUDFLARE_IMAGE_STEPS || 4)));
  if (!account) throw new HttpError(503, 'AI_NOT_CONFIGURED', 'CLOUDFLARE_ACCOUNT_ID مش متظبط');
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`;

  let res;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.CLOUDFLARE_AI_TOKEN}` },
      body: JSON.stringify({ prompt, steps }),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', 'ماقدرناش نوصل لخدمة الصور. جرّب كمان شوية');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.success === false) {
    // SEC-18: نص المزوّد يبقى في السجل — العميل ياخد الرمز والحالة بس
    const first = json && Array.isArray(json.errors) && json.errors[0];
    const detail = first && first.message ? String(first.message).slice(0, 160) : '';
    if (detail) require('../lib/monitor').logServerError('ai-image:cloudflare', new Error(detail));
    throw new HttpError(502, 'AI_ERROR', `تعذر توليد الصورة من Cloudflare (${res.status}) — جرّب تاني`);
  }
  const b64 = json.result && json.result.image;
  if (!b64) throw new HttpError(502, 'AI_NO_IMAGE', 'الخدمة ما رجّعتش صورة. جرّب كمان شوية');
  return { mime: 'image/jpeg', data: String(b64), provider: 'cloudflare' };
}

async function generateWithBytePlus({ prompt, env = {}, fetchImpl } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const model = env.BYTEPLUS_IMAGE_MODEL || BYTEPLUS_DEFAULT_MODEL;
  const size = env.BYTEPLUS_IMAGE_SIZE || '1024x1024';

  let res;
  try {
    res = await doFetch(BYTEPLUS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.BYTEPLUS_API_KEY}` },
      body: JSON.stringify({ model, prompt, size, response_format: 'b64_json', watermark: false }),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', 'ماقدرناش نوصل لخدمة الصور. جرّب كمان شوية');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) {
    // SEC-18: نفس القاعدة — التفاصيل في السجل، والرد رسالة عربية عامة
    const detail = json && json.error && json.error.message ? String(json.error.message).slice(0, 160) : '';
    if (detail) require('../lib/monitor').logServerError('ai-image:byteplus', new Error(detail));
    throw new HttpError(502, 'AI_ERROR', `تعذر توليد الصورة من BytePlus (${res.status}) — جرّب تاني`);
  }
  const first = Array.isArray(json.data) ? json.data[0] : null;
  if (first && first.b64_json) return { mime: 'image/jpeg', data: String(first.b64_json), provider: 'byteplus' };
  if (first && first.url) {
    const imgRes = await doFetch(first.url);
    if (!imgRes.ok) throw new HttpError(502, 'AI_ERROR', `تعذر تنزيل الصورة من BytePlus (${imgRes.status}) — جرّب تاني`);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (!buf.length) throw new HttpError(502, 'AI_NO_IMAGE', 'الخدمة ما رجّعتش صورة. جرّب كمان شوية');
    const mime = String(imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0];
    return { mime, data: buf.toString('base64'), provider: 'byteplus' };
  }
  throw new HttpError(502, 'AI_NO_IMAGE', 'الخدمة ما رجّعتش صورة. جرّب كمان شوية');
}

/**
 * يولّد الصورة من أول مزود شغال. geminiFallback اختياري — بيتنادى لو كل المزودين الجداد فشلوا.
 */
async function generateItemImage({ prompt, env = {}, fetchImpl, geminiFallback } = {}) {
  const order = activeProviders(env);
  let lastError = null;
  for (const id of order) {
    try {
      if (id === 'cloudflare') return await generateWithCloudflare({ prompt, env, fetchImpl });
      if (id === 'byteplus') return await generateWithBytePlus({ prompt, env, fetchImpl });
    } catch (err) {
      lastError = err;
    }
  }
  if (typeof geminiFallback === 'function') return await geminiFallback();
  if (lastError) throw lastError;
  throw new HttpError(503, 'AI_NOT_CONFIGURED', 'توليد الصور مش متفعّل. محتاج مفتاح Cloudflare أو BytePlus أو Gemini');
}

module.exports = {
  CF_DEFAULT_MODEL,
  BYTEPLUS_DEFAULT_MODEL,
  cloudflareConfigured,
  byteplusConfigured,
  activeProviders,
  generateWithCloudflare,
  generateWithBytePlus,
  generateItemImage,
};
