'use strict';

/**
 * Google Drive — أقل صلاحية ممكنة: drive.file فقط.
 *
 * drive.file صلاحية non-sensitive في تصنيف جوجل: التطبيق يشوف وينشئ الملفات اللي
 * هو نفسه عملها، ومش بيقدر يقرأ باقي درايف المستخدم. يعني مفيش مراجعة أمنية من
 * جوجل (ولا CASA)، ومفيش طلب صلاحية واسعة على بيانات الكافيه.
 *
 * الشرط التشغيلي المهم: الـOAuth consent screen لازم يكون In production. مشروع
 * في وضع Testing توكن التحديث بتاعه بيخلص بعد 7 أيام (موثّق في دوكس جوجل)،
 * فالنسخ التلقائي كان هيقف من غير ما حد ياخد باله.
 *
 * كل الدوال بتاخد fetchImpl للاختبار من غير شبكة.
 */

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function oauthConfigured(env = {}) {
  return Boolean(String(env.GOOGLE_OAUTH_CLIENT_ID || '').trim() && String(env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim());
}

function redirectUri(env = {}) {
  const explicit = String(env.GOOGLE_OAUTH_REDIRECT_URL || '').trim();
  if (explicit) return explicit;
  const base = String(env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}/api/backup/drive/callback` : '';
}

function authorizeUrl({ clientId, redirect, state }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `${AUTH_URL}?${q.toString()}`;
}

async function readJson(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 200) };
  }
}

function apiError(what, res, body) {
  const msg = (body && body.error && (body.error.message || body.error)) || (body && body.raw) || '';
  const err = new Error(`${what}: HTTP ${res.status}${msg ? ` — ${String(msg).slice(0, 200)}` : ''}`);
  err.status = res.status;
  err.code = body && body.error && body.error.status ? String(body.error.status) : null;
  return err;
}

async function exchangeCode({ code, clientId, clientSecret, redirect, fetchImpl }) {
  const f = fetchImpl || fetch;
  const body = new URLSearchParams({
    code: String(code || ''),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirect,
    grant_type: 'authorization_code',
  });
  const res = await f(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const json = await readJson(res);
  if (!res.ok || !json.access_token) throw apiError('تبديل كود جوجل', res, json);
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token || null,
    expires_in: Number(json.expires_in) || 0,
    scope: json.scope || '',
    token_type: json.token_type || 'Bearer',
  };
}

async function refreshAccessToken({ refreshToken, clientId, clientSecret, fetchImpl }) {
  const f = fetchImpl || fetch;
  const body = new URLSearchParams({
    refresh_token: String(refreshToken || ''),
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  });
  const res = await f(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const json = await readJson(res);
  if (!res.ok || !json.access_token) {
    const err = apiError('تجديد توكن جوجل', res, json);
    // invalid_grant = المستخدم سحب الصلاحية أو التوكن اتلغي
    if (String(json.error || '') === 'invalid_grant') err.code = 'RECONNECT_REQUIRED';
    throw err;
  }
  return { access_token: json.access_token, expires_in: Number(json.expires_in) || 0, scope: json.scope || '' };
}

async function ensureFolder({ accessToken, name, fetchImpl }) {
  const f = fetchImpl || fetch;
  const q = `name = '${String(name).replace(/'/g, "\\'")}' and mimeType = '${FOLDER_MIME}' and trashed = false and 'root' in parents`;
  const listUrl = `${DRIVE_API}/files?${new URLSearchParams({ q, fields: 'files(id,name)', pageSize: '5', spaces: 'drive' })}`;
  const res = await f(listUrl, { headers: { authorization: `Bearer ${accessToken}` } });
  const json = await readJson(res);
  if (!res.ok) throw apiError('قراءة مجلد درايف', res, json);
  const hit = (json.files || [])[0];
  if (hit) return hit.id;
  const create = await f(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: ['root'] }),
  });
  const created = await readJson(create);
  if (!create.ok || !created.id) throw apiError('إنشاء مجلد درايف', create, created);
  return created.id;
}

async function uploadFile({ accessToken, name, buffer, mimeType = 'application/gzip', folderId, fetchImpl }) {
  const f = fetchImpl || fetch;
  const boundary = `zqrmenu${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const meta = { name, mimeType, ...(folderId ? { parents: [folderId] } : {}) };
  const head = Buffer.from(
    `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([head, Buffer.from(buffer), tail]);
  const res = await f(`${DRIVE_UPLOAD}?uploadType=multipart&fields=id,name,size,createdTime`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const json = await readJson(res);
  if (!res.ok || !json.id) throw apiError('رفع النسخة على درايف', res, json);
  return { id: json.id, name: json.name || name, size: Number(json.size) || buffer.length, createdTime: json.createdTime || null };
}

async function listFiles({ accessToken, folderId, namePrefix = 'z-qr-menu-backup', fetchImpl }) {
  const f = fetchImpl || fetch;
  const q = `'${folderId}' in parents and trashed = false and name contains '${namePrefix}'`;
  const url = `${DRIVE_API}/files?${new URLSearchParams({ q, fields: 'files(id,name,size,createdTime)', orderBy: 'createdTime desc', pageSize: '100' })}`;
  const res = await f(url, { headers: { authorization: `Bearer ${accessToken}` } });
  const json = await readJson(res);
  if (!res.ok) throw apiError('قراءة ملفات النسخ', res, json);
  return (json.files || []).map((x) => ({ id: x.id, name: x.name, size: Number(x.size) || 0, createdTime: x.createdTime || null }));
}

async function downloadFile({ accessToken, fileId, fetchImpl }) {
  const f = fetchImpl || fetch;
  const res = await f(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const json = await readJson(res).catch(() => ({}));
    throw apiError('تنزيل النسخة من درايف', res, json);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

async function revokeToken({ token, fetchImpl }) {
  const f = fetchImpl || fetch;
  try {
    const res = await f(`${REVOKE_URL}?token=${encodeURIComponent(String(token || ''))}`, { method: 'POST' });
    return res.ok;
  } catch {
    return false;
  }
}

module.exports = {
  DRIVE_SCOPE,
  FOLDER_MIME,
  oauthConfigured,
  redirectUri,
  authorizeUrl,
  exchangeCode,
  refreshAccessToken,
  ensureFolder,
  uploadFile,
  listFiles,
  downloadFile,
  revokeToken,
};
