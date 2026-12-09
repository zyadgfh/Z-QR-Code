// ربط تيليجرام بنقرة واحدة: رابط فتح البوت مع الرمز + رد البوت بدل الصمت
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const SECRET = 'S1';
const hook = (base, text, chatId = 900, type = 'private') => api(base, '/api/public/notify/telegram', {
  method: 'POST',
  headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: { message: { chat: { id: chatId, type }, from: { id: chatId }, text } },
});

test('رمز الربط بيرجع رابط تيليجرام جاهز للمالك ولعضو الفريق', async () => {
  const { base } = await startServer({ env: { TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: 'T1', TELEGRAM_BOT_USERNAME: '@Z_QR_Menu_bot' } });
  const owner = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  const link = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner.json.token });
  assert.equal(link.status, 200);
  assert.equal(link.json.bot_username, 'Z_QR_Menu_bot');
  assert.equal(link.json.deep_link, `https://t.me/Z_QR_Menu_bot?start=${link.json.code}`);

  const staff = await api(base, '/api/auth/login', { method: 'POST', body: NILE_STAFF });
  const staffLink = await api(base, '/api/shop/telegram/staff-link-code', { method: 'POST', token: staff.json.token });
  assert.equal(staffLink.status, 200);
  assert.equal(staffLink.json.deep_link, `https://t.me/Z_QR_Menu_bot?start=${staffLink.json.code}`);
});

test('فتح البوت بالرابط بيربط المحادثة، وفتحه بلا رابط بيرد بتعليمات بدل الصمت', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : {};
    sent.push({ url: String(url), chat_id: body.chat_id, text: body.text });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
  });
  const { base, db } = await startServer({ env: { TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: 'T1', TELEGRAM_BOT_USERNAME: 'Z_QR_Menu_bot' } });
  const owner = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  const link = await api(base, '/api/shop/telegram/link-code', { method: 'POST', token: owner.json.token });
  const startParam = new URL(link.json.deep_link).searchParams.get('start');
  assert.equal(startParam, link.json.code);

  // بلا رابط: تعليمات واضحة، ولا ربط
  await hook(base, '/start', 900);
  assert.match(sent.at(-1).text, /إنشاء رمز الربط/);
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, undefined);

  // بالرابط: الربط يتم والرد يوصله
  await hook(base, `/start ${startParam}`, 901);
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '901');
  assert.match(sent.at(-1).text, /تم ربط هذه المحادثة/);
  assert.equal(String(sent.at(-1).chat_id), '901');

  // رابط مستهلك: رد بأنه منتهي لا صمت
  await hook(base, `/start ${startParam}`, 902);
  assert.match(sent.at(-1).text, /منتهي|already used/);
  assert.equal((await db.get('shops', 'shop_nile')).notify_telegram_chat_id, '901');
});
