// ZYAD AI proxy, hosted inside the QR Menu project so it can reuse the provider
// keys that already live in that project's environment.
//
//   GET  /ai-proxy                      health
//   POST /ai-proxy                      body.provider = groq | gemini | cloudflare
//   POST /ai-proxy/<provider>/chat      provider from the path
//
// Every request must carry   x-proxy-key: <PROXY_TOKEN>
// Request bodies, completions and keys are never logged.

export const config = { runtime: 'edge' };

const AUTH_HEADER = 'x-proxy-key';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization, ' + AUTH_HEADER,
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-max-age': '86400',
};

// Defaults verified against the live providers on 21 Dec 2026. Model ids change;
// the app can always send its own `model` and override these.
const DEFAULTS = {
  groq: 'openai/gpt-oss-20b',
  gemini: 'gemini-3.8-flash',
  cloudflare: '@cf/openai/gpt-oss-20b',
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign(
      { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      CORS
    ),
  });
}

function target(provider, env) {
  if (provider === 'groq') {
    if (!env.GROQ_API_KEY) return { error: 'GROQ_API_KEY is not set' };
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      headers: { authorization: 'Bearer ' + env.GROQ_API_KEY },
    };
  }
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) return { error: 'GEMINI_API_KEY is not set' };
    return {
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      headers: { authorization: 'Bearer ' + env.GEMINI_API_KEY },
    };
  }
  if (provider === 'cloudflare') {
    const token = env.CLOUDFLARE_AI_TOKEN || env.CLOUDFLARE_API_TOKEN;
    if (!env.CLOUDFLARE_ACCOUNT_ID) return { error: 'CLOUDFLARE_ACCOUNT_ID is not set' };
    if (!token) return { error: 'CLOUDFLARE_AI_TOKEN is not set' };
    return {
      url:
        'https://api.cloudflare.com/client/v4/accounts/' +
        encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID) +
        '/ai/v1/chat/completions',
      headers: { authorization: 'Bearer ' + token },
    };
  }
  return { error: 'unknown provider: ' + provider };
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default async function handler(req) {
  const env = process.env;
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean).map(function (p) {
    try { return decodeURIComponent(p); } catch (e) { return p; }
  });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (req.method === 'GET') {
    return json(200, {
      ok: true,
      service: 'zyad-ai-proxy',
      providers: ['groq', 'gemini', 'cloudflare'],
      auth_header: AUTH_HEADER,
      streaming: true,
    });
  }

  if (req.method !== 'POST') return json(405, { error: 'use POST /ai-proxy' });

  const expected = env.PROXY_TOKEN;
  if (!expected) return json(500, { error: 'PROXY_TOKEN is not set' });
  if (!timingSafeEqual(req.headers.get(AUTH_HEADER) || '', expected)) {
    return json(401, { error: 'missing or wrong ' + AUTH_HEADER });
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return json(400, { error: 'body must be JSON' });
  }
  if (!body || typeof body !== 'object') return json(400, { error: 'body must be a JSON object' });

  // /ai-proxy/<provider>/chat  or  body.provider
  let provider = String(body.provider || '').toLowerCase();
  if (!provider) {
    const i = parts.indexOf('ai-proxy');
    const seg = i >= 0 ? parts[i + 1] : parts[0];
    if (seg && seg !== 'chat') provider = String(seg).toLowerCase();
  }
  if (!provider) return json(400, { error: 'provider is required: groq, gemini or cloudflare' });

  const t = target(provider, env);
  if (t.error) return json(400, { error: t.error });

  const payload = Object.assign({}, body);
  delete payload.provider;
  if (!payload.model) payload.model = DEFAULTS[provider];
  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return json(400, { error: 'messages must be a non-empty array' });
  }

  let upstream;
  try {
    upstream = await fetch(t.url, {
      method: 'POST',
      headers: Object.assign(
        {
          'content-type': 'application/json',
          accept: payload.stream ? 'text/event-stream' : 'application/json',
        },
        t.headers
      ),
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return json(502, { error: 'could not reach ' + provider });
  }

  // Pass the body straight through so server-sent events keep streaming.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: Object.assign(
      {
        'content-type': upstream.headers.get('content-type') || 'application/json',
        'cache-control': 'no-store',
        'x-proxy-provider': provider,
      },
      CORS
    ),
  });
}
