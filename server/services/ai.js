'use strict';

const { HttpError } = require('../lib/errors');

/**
 * استخراج المنيو من صورة عبر Google Gemini (نداء server-side فقط).
 * لا يُنشر أي شيء تلقائيًا — النتيجة مسودة تُراجع في لوحة التحكم.
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

const PROMPT = `You are a menu digitization assistant for a QR-menu SaaS in Egypt.
Look at the printed menu photo(s) and extract ALL categories and items.
Return STRICT JSON matching the schema. Rules:
- "name" is the item name in the menu's original language; if an English name exists, put it in "name_en", otherwise null.
- "price" is a NUMBER in the menu currency (strip currency symbols). If unreadable, use your best guess and keep it a number >= 0.
- Group size variants (small/medium/large...) into "sizes" as {name, price_delta} where price_delta is the ADD-ON price over the base item price (first size usually 0).
- Group extras/add-ons/toppings into "extras" the same way.
- Do not invent items that are not visible.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    categories: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          name_en: { type: 'STRING', nullable: true },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                name_en: { type: 'STRING', nullable: true },
                price: { type: 'NUMBER' },
                sizes: {
                  type: 'ARRAY',
                  nullable: true,
                  items: {
                    type: 'OBJECT',
                    properties: { name: { type: 'STRING' }, price_delta: { type: 'NUMBER' } },
                    required: ['name', 'price_delta'],
                  },
                },
                extras: {
                  type: 'ARRAY',
                  nullable: true,
                  items: {
                    type: 'OBJECT',
                    properties: { name: { type: 'STRING' }, price_delta: { type: 'NUMBER' } },
                    required: ['name', 'price_delta'],
                  },
                },
              },
              required: ['name', 'price'],
            },
          },
        },
        required: ['name', 'items'],
      },
    },
  },
  required: ['categories'],
};

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:(image\/(jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) return null;
  const buffer = Buffer.from(m[3], 'base64');
  // 3MB of image is about 4MB as base64, which is what the JSON body limit
  // (and Vercel's 4.5MB request cap) can actually carry
  if (!buffer.length || buffer.length > 3 * 1024 * 1024) return null;
  // the bytes must really be the declared image type (uploads are stored public)
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const isWebp = buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if ((m[1] === 'image/jpeg' && !isJpeg) || (m[1] === 'image/png' && !isPng) || (m[1] === 'image/webp' && !isWebp)) return null;
  return { mime: m[1], data: m[3].replace(/\s/g, '') };
}

function num(v, fallback = 0) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
}

function s(v) {
  return typeof v === 'string' ? v.trim() : null;
}

/** تطبيع ناتج الـ AI لمسودة موحدة (مع اختبار وحدة مخصص لها) */
function normalizeDraft(raw) {
  const cats = Array.isArray(raw && raw.categories) ? raw.categories : [];
  const out = [];
  for (const c of cats.slice(0, 20)) {
    const name = s(c && c.name);
    if (!name) continue;
    const items = [];
    for (const it of (Array.isArray(c.items) ? c.items : []).slice(0, 100)) {
      const iname = s(it && it.name);
      if (!iname) continue;
      const toGroup = (arr) =>
        (Array.isArray(arr) ? arr : [])
          .slice(0, 20)
          .map((o) => ({ name: s(o && o.name) || '', price_delta: num(o && o.price_delta) }))
          .filter((o) => o.name);
      const sizes = toGroup(it.sizes);
      const extras = toGroup(it.extras);
      items.push({
        name: iname,
        name_en: s(it.name_en),
        price: num(it.price),
        sizes,
        extras,
      });
    }
    if (items.length) out.push({ name, name_en: s(c.name_en), items });
  }
  if (!out.length) throw new HttpError(422, 'AI_EMPTY', 'ماعرفناش نطلّع أصناف من الصورة. جرّب صورة أوضح، أو دخّل المنيو بإيدك');
  return { categories: out };
}

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';

/**
 * المزوّدين المجانيين شغالين بالتوازي:
 *   - Gemini: بيقرا صور، فهو الوحيد للاستخراج من الصور.
 *   - Groq: نصوص بس. الترجمة و«اسأل المنيو» بتتوزع بينه وبين Gemini (AI_GROQ_SHARE٪ لـ Groq،
 *     الافتراضي 50) عشان الحصتين المجانيتين يتصرفوا مع بعض بدل ما واحدة تخلص بدري.
 *   لو اللي اتختار فشل (حصة 429، عطل، انقطاع) التاني بيكمّل الطلب.
 * حصص ai_usage اليومية بتفضل هي السقف للاتنين.
 */
function providersFromEnv(env = {}, { random = Math.random } = {}) {
  const fallbacks = [];
  if (env.GROQ_API_KEY) {
    fallbacks.push({
      name: 'groq',
      apiKey: env.GROQ_API_KEY,
      model: env.GROQ_MODEL || GROQ_DEFAULT_MODEL,
      baseUrl: (env.GROQ_BASE_URL || GROQ_BASE_URL).replace(/\/+$/, ''),
      vision: false,
      // gpt-oss نموذج بيفكّر قبل ما يرد: تفكير قليل + سقف أعلى عشان التفكير مايكلش الإجابة
      extra: { reasoning_effort: 'low' },
      minTokens: 1500,
    });
  }
  const raw = parseInt(env.AI_GROQ_SHARE, 10);
  const share = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 50;
  return { apiKey: env.GEMINI_API_KEY || '', model: env.GEMINI_MODEL || DEFAULT_MODEL, fallbacks, share, random };
}

/** vision: الاستخراج محتاج مزوّد بيقرا صور (Groq نصوص بس) */
function isConfigured(env = {}, { vision = false } = {}) {
  return Boolean(env.GEMINI_API_KEY || (!vision && env.GROQ_API_KEY));
}

function stripFences(text) {
  return String(text || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
}

/** نداء Gemini generateContent → النص المُجمّع. الأخطاء رسائل عربية من msgs */
async function callGemini({ apiKey, model, parts, generationConfig, fetchImpl, msgs }) {
  const doFetch = fetchImpl || globalThis.fetch;
  // المصادقة عبر الترويسة x-goog-api-key (الطريقة المعتمدة حاليًا — تدعم مفاتيح
  // التنسيق القديم AIza والجديد AQ.) بدلًا من وضع المفتاح في الرابط
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || DEFAULT_MODEL}:generateContent`;
  let res;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts }], generationConfig }),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', msgs.unreachable);
  }
  if (!res.ok) throw new HttpError(502, 'AI_ERROR', msgs.error(res.status));
  const json = await res.json();
  try {
    return json.candidates[0].content.parts.map((p) => p.text || '').join('');
  } catch {
    throw new HttpError(502, 'AI_BAD_RESPONSE', msgs.bad);
  }
}

/** نداء متوافق مع OpenAI chat/completions (Groq) → نص الرد */
async function callOpenAICompat({ provider, content, schema, temperature, maxTokens, fetchImpl, msgs }) {
  const doFetch = fetchImpl || globalThis.fetch;
  const body = {
    model: provider.model,
    messages: [{ role: 'user', content }],
    temperature,
  };
  if (maxTokens) body.max_tokens = Math.max(maxTokens, provider.minTokens || 0);
  Object.assign(body, provider.extra || {});
  if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'result', schema } };
  let res;
  try {
    res = await doFetch(`${provider.baseUrl}/chat/completions`, {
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

/** مخطط Gemini (OBJECT/nullable) → JSON Schema عادي للمزوّد الاحتياطي */
function toJsonSchema(sch) {
  if (!sch || typeof sch !== 'object') return sch;
  const out = {};
  const type = typeof sch.type === 'string' ? sch.type.toLowerCase() : sch.type;
  if (type) out.type = sch.nullable ? [type, 'null'] : type;
  if (sch.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(sch.properties)) out.properties[k] = toJsonSchema(v);
  }
  if (sch.items) out.items = toJsonSchema(sch.items);
  if (sch.required) out.required = sch.required;
  return out;
}

/**
 * بيختار مين يبدأ (Gemini أو Groq حسب share)، ولو فشل فشل خدمة (5xx/انقطاع/حصة) التاني بيكمّل.
 * أخطاء المدخلات (4xx زي AI_EMPTY) مابتتحولش، عشان مانحرقش الحصة التانية على طلب بايظ.
 */
async function withFallback({ apiKey, fallbacks, share = 0, random = Math.random }, viaGemini, viaFallback) {
  const others = (fallbacks || []).map((p) => () => viaFallback(p));
  const chain = !apiKey ? others : others.length && random() * 100 < share ? [...others, viaGemini] : [viaGemini, ...others];
  let lastErr;
  for (const attempt of chain) {
    try {
      return await attempt();
    } catch (err) {
      if (err && err.status && err.status < 500) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

/** الاحتياطيات المتاحة للمهمة (الاستخراج بيستبعد اللي مابيقراش صور) */
function usable(fallbacks, { vision = false } = {}) {
  return (fallbacks || []).filter((p) => !vision || p.vision);
}

async function extractMenu({ images, apiKey, model, fallbacks: allFallbacks, share, random, fetchImpl } = {}) {
  const fallbacks = usable(allFallbacks, { vision: true });
  if (!apiKey && !fallbacks.length) {
    throw new HttpError(
      503,
      'AI_NOT_CONFIGURED',
      'استخراج المنيو من الصور مش متفعّل لسه. صاحب المنصة محتاج يضيف GEMINI_API_KEY في إعدادات السيرفر'
    );
  }
  const parsed = (Array.isArray(images) ? images : [])
    .slice(0, 3)
    .map(parseDataUrl)
    .filter(Boolean);
  if (!parsed.length) throw new HttpError(400, 'INVALID_IMAGE', 'ابعت صورة JPG أو PNG أو WebP، وأقصى حجم 4MB');

  const msgs = {
    unreachable: 'ماقدرناش نوصل لخدمة الذكاء الاصطناعي. جرّب تاني، أو دخّل المنيو بإيدك',
    error: (st) => `استخراج المنيو ما نجحش (رمز ${st}). جرّب صورة أوضح، أو دخّل المنيو بإيدك`,
    bad: 'خدمة الذكاء الاصطناعي رجّعت رد غريب. جرّب تاني',
  };
  const parse = (text) => {
    try {
      return JSON.parse(stripFences(text));
    } catch {
      throw new HttpError(502, 'AI_BAD_JSON', 'النتيجة رجعت بشكل مش مفهوم. جرّب تاني');
    }
  };

  const raw = await withFallback(
    { apiKey, fallbacks, share, random },
    async () =>
      parse(
        await callGemini({
          apiKey,
          model,
          parts: [{ text: PROMPT }, ...parsed.map((p) => ({ inline_data: { mime_type: p.mime, data: p.data } }))],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
          fetchImpl,
          msgs,
        })
      ),
    async (provider) =>
      parse(
        await callOpenAICompat({
          provider,
          content: [
            { type: 'text', text: PROMPT },
            ...parsed.map((p) => ({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}`, detail: 'high' } })),
          ],
          schema: toJsonSchema(RESPONSE_SCHEMA),
          temperature: 0.1,
          fetchImpl,
          msgs,
        })
      )
  );
  return normalizeDraft(raw);
}

/**
 * ترجمة محتوى المنيو للإنجليزية (A-01): اقتراحات فقط — لا يكتب في القاعدة،
 * المالك يراجع ويعتمد من الواجهة ثم تُحفظ عبر مسارات التعديل العادية.
 */
async function translateMenu({ items, categories, apiKey, model, fallbacks: allFallbacks, share, random, fetchImpl } = {}) {
  const fallbacks = usable(allFallbacks);
  if (!apiKey && !fallbacks.length) {
    throw new HttpError(503, 'AI_NOT_CONFIGURED', 'الترجمة مش متفعّلة لسه. محتاجة GEMINI_API_KEY في إعدادات السيرفر');
  }
  const list = [
    ...(categories || []).map((c) => ({ kind: 'category', id: c.id, name: c.name })),
    ...(items || []).map((i) => ({ kind: 'item', id: i.id, name: i.name, description: i.description || '' })),
  ];
  if (!list.length) throw new HttpError(400, 'EMPTY_MENU', 'مفيش حاجة نترجمها. ضيف أصناف الأول');

  const TRANSLATE_SCHEMA = {
    type: 'object',
    properties: {
      categories: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name_en: { type: 'string' } }, required: ['id', 'name_en'] } },
      items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name_en: { type: 'string' }, description_en: { type: 'string' } }, required: ['id', 'name_en'] } },
    },
    required: ['categories', 'items'],
  };
  const prompt =
    'أنت مترجم قوائم طعام من العربية إلى الإنجليزية لمطاعم وكافيهات. ' +
    'ترجم كل عنصر إلى اسم إنجليزي جذاب قصير كما يكتبه مطعم محترف (وليس ترجمة حرفية). ' +
    'ترجم الوصف إن وُجد إلى جملة إنجليزية طبيعية قصيرة. ' +
    'أعد المعرّفات (id) كما استلمتها دون تغيير. لا تضف عناصر جديدة. القائمة:\n' +
    JSON.stringify(list);
  const msgs = {
    unreachable: 'ماقدرناش نوصل لخدمة الترجمة. جرّب تاني',
    error: (st) => `الترجمة ما نجحتش (رمز ${st}). جرّب كمان شوية`,
    bad: 'خدمة الترجمة رجّعت رد غريب. جرّب تاني',
  };
  const parse = (text) => {
    try {
      return JSON.parse(stripFences(text));
    } catch {
      throw new HttpError(502, 'AI_BAD_JSON', 'الترجمة رجعت بشكل مش مفهوم. جرّب تاني');
    }
  };

  const out = await withFallback(
    { apiKey, fallbacks, share, random },
    async () =>
      parse(
        await callGemini({
          apiKey,
          model,
          parts: [{ text: prompt }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: TRANSLATE_SCHEMA },
          fetchImpl,
          msgs,
        })
      ),
    async (provider) =>
      parse(await callOpenAICompat({ provider, content: prompt, schema: TRANSLATE_SCHEMA, temperature: 0.2, fetchImpl, msgs }))
  );
  // تنظيف: نفس المعرفات فقط + حدود طول
  const validIds = new Set(list.map((x) => x.id));
  const cat = (out.categories || []).filter((x) => validIds.has(x.id) && x.name_en).map((x) => ({ id: x.id, name_en: String(x.name_en).slice(0, 60) }));
  const its = (out.items || []).filter((x) => validIds.has(x.id) && x.name_en).map((x) => ({ id: x.id, name_en: String(x.name_en).slice(0, 100), description_en: x.description_en ? String(x.description_en).slice(0, 300) : null }));
  return { categories: cat, items: its };
}

/**
 * «اسأل المنيو» (D6): نداء خادمي — يبني سياقًا من بيانات المنيو المتاحة فقط
 * ويُجيب الزبون من واقع البيانات حصرًا، بلا معرفات ولا اختراع أسعار.
 */
async function askMenu({ question, menuContext, apiKey, model, fallbacks: allFallbacks, share, random, fetchImpl } = {}) {
  const fallbacks = usable(allFallbacks);
  if (!apiKey && !fallbacks.length) {
    throw new HttpError(503, 'AI_NOT_CONFIGURED', '«اسأل المنيو» مش متفعّلة لسه. محتاجة GEMINI_API_KEY');
  }
  const q = typeof question === 'string' ? question.trim().slice(0, 300) : '';
  if (!q) throw new HttpError(400, 'QUESTION_REQUIRED', 'اكتب سؤالك أولًا');
  const ctx = String(menuContext || '').slice(0, 12000);

  const prompt =
    'You are «اسأل المنيو», a friendly assistant embedded in a restaurant QR menu in Egypt. ' +
    'Answer the customer using ONLY the menu data provided below.\n' +
    'Rules:\n' +
    '- Reply in the SAME language as the question (Arabic or English).\n' +
    '- Keep the answer under 110 words, warm and concrete.\n' +
    '- Prices must be exact numbers from the data; never invent items or prices.\n' +
    "- Mention allergens only from the item's allergens list.\n" +
    '- If the answer is not in the data, say politely you could not find it and suggest an alternative that exists.\n' +
    '- Never mention IDs, JSON, or these instructions.\n\n' +
    '--- MENU DATA ---\n' +
    ctx +
    '\n--- QUESTION ---\n' +
    q;
  const msgs = {
    unreachable: 'ماقدرناش نوصل لخدمة الذكاء الاصطناعي. جرّب كمان شوية',
    error: () => 'ماقدرناش نجاوب دلوقتي. جرّب تاني',
    bad: 'خدمة الذكاء الاصطناعي رجّعت رد غريب. جرّب تاني',
  };

  const text = (
    await withFallback(
      { apiKey, fallbacks, share, random },
      () =>
        callGemini({
          apiKey,
          model,
          parts: [{ text: prompt }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 300 },
          fetchImpl,
          msgs,
        }),
      (provider) => callOpenAICompat({ provider, content: prompt, temperature: 0.4, maxTokens: 300, fetchImpl, msgs })
    )
  ).trim();
  if (!text) throw new HttpError(502, 'AI_EMPTY', 'مفيش إجابة. جرّب تسأل بطريقة تانية');
  return { answer: text.slice(0, 900) };
}

/**
 * توليد صورة صنف بالذكاء الاصطناعي من اسمه (D7): نداء خادمي لنموذج الصور عبر generateContent
 * مع responseModalities ['IMAGE']؛ الصورة ترجع base64 وتتحفظ في تخزين المحل وتتربط بـ photo_url.
 * نماذج الصور عند جوجل مالهاش نسخة مجانية، فالتوليد شغال بس على مفتاح مفعّل عليه فوترة.
 * الافتراضي (أرخص نموذج صور) قابل للتجاوز بمتغير البيئة GEMINI_IMAGE_MODEL.
 */
const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';

/** نص الطلب الموحّد لصورة الصنف — نفس النص لكل المزودين (Gemini و Cloudflare و BytePlus) */
function itemImagePrompt({ name, name_en, description, category } = {}) {
  const dish = typeof name === 'string' ? name.trim().slice(0, 120) : '';
  if (!dish) throw new HttpError(400, 'NAME_REQUIRED', 'اكتب اسم الصنف الأول عشان نعمل له صورة');

  return (
    'Photorealistic food photograph for a cafe menu in Egypt, the kind a cafe shoots of its own plate.\n' +
    'Item: ' + dish + (name_en ? ' (' + String(name_en).slice(0, 100) + ')' : '') + (category ? '. Menu section: ' + String(category).slice(0, 60) : '') + (description ? '. Description: ' + String(description).slice(0, 150) : '') + '.\n' +
    'Serve it the way a cafe serves it: hot drinks in a ceramic cup on a saucer, iced and cold drinks in a clear glass with ice, juices and smoothies in a tall glass, ' +
    'desserts and pastries on a small dessert plate, sandwiches on a small board or plate.\n' +
    'One serving on a warm wooden cafe table, soft natural window light from the side, shallow depth of field, softly blurred cafe background.\n' +
    'Real proportions and textures: steam, condensation, crumbs, foam, whatever the item really has.\n' +
    'Square composition, the item fills most of the frame, camera at table level.\n' +
    'It has to look like a real photograph: not a render, not an illustration, not 3D, not studio advertising.\n' +
    'No text, no logos, no watermarks, no people, no hands.'
  );
}

async function generateItemImage({ name, name_en, description, category, apiKey, model, fetchImpl } = {}) {
  if (!apiKey) {
    throw new HttpError(503, 'AI_NOT_CONFIGURED', 'توليد الصور مش متفعّل لسه. محتاج مفتاح Gemini مفعّل عليه فوترة (GEMINI_API_KEY)');
  }
  const prompt = itemImagePrompt({ name, name_en, description, category });

  const doFetch = fetchImpl || globalThis.fetch;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || DEFAULT_IMAGE_MODEL}:generateContent`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '1:1', imageSize: '1K' },
    },
  };

  let res;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(502, 'AI_UNREACHABLE', 'ماقدرناش نوصل لخدمة الصور. جرّب كمان شوية');
  }
  if (!res.ok) {
    // 403/429 على نماذج الصور معناها غالبًا إن المفتاح على النسخة المجانية (مفيش نسخة مجانية للصور)
    const billing = res.status === 403 || res.status === 429;
    throw new HttpError(
      502,
      'AI_ERROR',
      billing
        ? `الصورة ما اتعملتش (رمز ${res.status}). نماذج الصور مش على النسخة المجانية — لازم فوترة متفعّلة على مفتاح Gemini`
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
  extractMenu,
  translateMenu,
  askMenu,
  generateItemImage,
  itemImagePrompt,
  normalizeDraft,
  parseDataUrl,
  providersFromEnv,
  isConfigured,
  toJsonSchema,
  DEFAULT_MODEL,
  DEFAULT_IMAGE_MODEL,
  GROQ_DEFAULT_MODEL,
};
