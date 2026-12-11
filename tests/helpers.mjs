'use strict';

/**
 * مجموعة أدوات الاختبار: خادم مؤقت على منفذ عشوائي بمحوّل الذاكرة + عميل HTTP
 * مبني على node:http (لا يستخدم globalThis.fetch حتى تظل الاختبارات صالحة
 * عند تهكير fetch لاختبار نداءات الـ AI).
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import { after } from 'node:test';
const require = createRequire(import.meta.url);

const { MemoryDB } = require('../server/db/memory');
const { createApp } = require('../server/app');

const servers = [];

export async function startServer({ env = {}, seed = true, fetchImpl = null, db: givenDb = null } = {}) {
  const db = givenDb || new MemoryDB();
  const { app } = createApp({
    db,
    seed,
    fetchImpl,
    env: { DB_ADAPTER: 'memory', JWT_SECRET: 'test-secret', MFA_ENFORCED: '0', PUBLIC_MENU_CACHE_MS: '0', ...env },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  if (db.ready) await db.ready;
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, db };
}

/** يُستدعى في hook بعد كل ملف اختبار حتى تنتهي العمليات */
export function cleanupServers() {
  for (const s of servers) {
    try {
      s.closeAllConnections?.();
      s.close();
    } catch {}
  }
  servers.length = 0;
}

after(cleanupServers);

function request(base, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(base + path);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(chunks) })
        );
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

export async function api(base, path, { method = 'GET', token, clientToken, headers = {}, body } = {}) {
  const raw = await request(base, path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(clientToken ? { 'x-client-session': clientToken } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = JSON.parse(raw.buffer.toString('utf8'));
  } catch {
    /* ردود ثنائية أو فارغة */
  }
  return { status: raw.status, json };
}

export async function raw(base, path, opts = {}) {
  return request(base, path, opts);
}

export async function login(base, email, password) {
  const { status, json } = await api(base, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (status !== 200) throw new Error(`login failed for ${email}: ${status} ${JSON.stringify(json)}`);
  return json.token;
}

export const ADMIN = { email: 'admin@qrmenu.app', password: 'admin123' };
export const NILE_OWNER = { email: 'owner@nile.app', password: 'owner123' };
export const NILE_STAFF = { email: 'staff@nile.app', password: 'staff123' };
export const BURGER_OWNER = { email: 'owner@burger.app', password: 'owner123' };

// ---------- مسار إثبات ملكية رقم الولاء (SEC-09) ----------

/** بيئة تيليجرام للاختبار: الربط وإثبات الملكية من غير أي نداء شبكة حقيقي */
export const TELEGRAM_TEST_ENV = {
  TELEGRAM_BOT_TOKEN: 'bot-test-token',
  TELEGRAM_BOT_USERNAME: 'ZQrLoyaltyBot',
  TELEGRAM_WEBHOOK_SECRET: 'tg-hook-secret-123',
};

/** خادم اختبار مهيأ لتيليجرام مع تسجيل الرسائل الصادرة في مصفوفة sent */
export async function startLoyaltyServer({ env = {} } = {}) {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('api.telegram.org')) {
      try {
        sent.push(JSON.parse(init.body));
      } catch {
        sent.push({ text: '' });
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 500, json: async () => ({ ok: false }) };
  };
  const srv = await startServer({ env: { ...TELEGRAM_TEST_ENV, ...env }, fetchImpl });
  return { ...srv, sent };
}

/** إرسال تحديث ويب هوك تيليجرام كما يفعله تيليجرام نفسه */
export function telegramHook(base, update, secret = TELEGRAM_TEST_ENV.TELEGRAM_WEBHOOK_SECRET) {
  return api(base, '/api/public/notify/telegram', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': secret },
    body: update,
  });
}

/** آخر كود من 6 أرقام أُرسل عبر تيليجرام */
export function lastTelegramCode(sent = []) {
  for (let i = sent.length - 1; i >= 0; i--) {
    const m = String((sent[i] && sent[i].text) || '').match(/\b(\d{6})\b/);
    if (m) return m[1];
  }
  return null;
}

/**
 * إثبات ملكية الرقم بالمسار الخادمي الموجود (تيليجرام أولًا) وإرجاع loyalty_token موثق:
 * start-link ← /start ← مشاركة جهة الاتصال (تحقق خادمي من user_id ومطابقة الرقم) ← كود 6 أرقام ← verify
 */
export async function verifyPhoneOwnership(base, { phone, slug = 'nile-cafe', chatId = 7001, sent = [] } = {}) {
  const e164 = '+20' + String(phone).replace(/\D/g, '').replace(/^0/, '');
  const link = await api(base, `/api/public/shops/${slug}/loyalty/telegram/start-link`, { method: 'POST', body: { phone } });
  if (link.status !== 200 || !link.json.deep_link) throw new Error('telegram start-link failed: ' + JSON.stringify(link.json));
  const start = new URL(link.json.deep_link).searchParams.get('start');
  const chat = { id: chatId, type: 'private' };
  await telegramHook(base, { message: { chat, from: { id: chatId }, text: `/start ${start}` } });
  const share = await telegramHook(base, { message: { chat, from: { id: chatId }, contact: { user_id: chatId, phone_number: e164 } } });
  if (share.status !== 200) throw new Error('telegram contact share failed: ' + JSON.stringify(share.json));
  const code = lastTelegramCode(sent);
  if (!code) throw new Error('لم يصل كود تيليجرام في بيئة الاختبار');
  const ver = await api(base, `/api/public/shops/${slug}/loyalty/verify`, { method: 'POST', body: { phone, method: 'telegram', code } });
  if (ver.status !== 200) throw new Error('loyalty telegram verify failed: ' + JSON.stringify(ver.json));
  return ver.json.loyalty_token;
}

/** الرصيد الحقيقي من قاعدة البيانات (الرصيد العام مخفي بدون توثيق — SEC-09) */
export async function loyaltyPoints(db, shopId, phone) {
  const rows = await db.query('loyalty_accounts', [{ field: 'shop_id', value: shopId }]);
  const digits = String(phone).replace(/\D/g, '');
  const row = rows.find((r) => String(r.phone || '').replace(/\D/g, '') === digits);
  return row ? row.points : 0;
}

export { MemoryDB };
