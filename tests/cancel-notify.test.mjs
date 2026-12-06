// إشعار الزبون بإلغاء الطلب: Telegram Bot + رسالة واتساب جاهزة — بلا SMS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const TEA = { item_id: 'nit_tea', qty: 1, option_ids: [] };
const PHONE = '01150000077';
const E164 = '+201150000077';
const CHAT = '777000111';

function telegramMock({ ok = true } = {}) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(init.body));
      return { ok, status: ok ? 200 : 403, json: async () => ({ ok }) };
    }
    throw new Error('unexpected fetch: ' + url);
  };
  return { sent, fetchImpl };
}

async function linkTelegram(db, e164 = E164, chatId = CHAT) {
  const id = `lid_${crypto.createHash('sha256').update(e164).digest('hex').slice(0, 24)}`;
  await db.set('loyalty_identities', id, { phone_e164: e164, telegram_verified: true, telegram_chat_id: chatId, created_at: Date.now() });
}

async function orderAndCancel(base, body, reason = 'نفد الصنف') {
  const o = await api(base, '/api/public/shops/nile-cafe/orders', { method: 'POST', body: { table: 2, items: [TEA], ...body } });
  assert.equal(o.status, 201, JSON.stringify(o.json));
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const c = await api(base, `/api/shop/orders/${o.json.id}/cancel`, { token: t, method: 'POST', body: { reason } });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  return { id: o.json.id, res: c.json };
}

test('الإلغاء يصل الزبون المرتبط ببوت Telegram تلقائيًا، مع رابط واتساب جاهز يُحفظ على الطلب', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'tok' }, fetchImpl: tg.fetchImpl });
  await linkTelegram(db);
  const { id, res } = await orderAndCancel(base, { customer_phone: PHONE });

  assert.equal(res.notice.telegram, 'sent');
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.sent[0].chat_id, CHAT);
  assert.match(tg.sent[0].text, /تم إلغاء طلبك/);
  assert.match(tg.sent[0].text, /نفد الصنف/);
  assert.equal(tg.sent[0].text, res.notice.text);

  assert.ok(res.notice.whatsapp_url.startsWith('https://wa.me/201150000077?text='));
  assert.equal(decodeURIComponent(res.notice.whatsapp_url.split('?text=')[1]), res.notice.text);
  const stored = await db.get('orders', id);
  assert.equal(stored.cancel_whatsapp_url, res.notice.whatsapp_url);
  assert.equal(stored.cancel_telegram, 'sent');
});

test('زبون غير مرتبط بالبوت أو بلا رقم: لا رسالة Telegram، ورابط واتساب متاح دائمًا', async () => {
  const tg = telegramMock();
  const { base } = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'tok' }, fetchImpl: tg.fetchImpl });
  const notLinked = await orderAndCancel(base, { customer_phone: PHONE });
  assert.equal(notLinked.res.notice.telegram, 'not_linked');
  assert.ok(notLinked.res.notice.whatsapp_url.startsWith('https://wa.me/201150000077?text='));

  const noPhone = await orderAndCancel(base, {});
  assert.equal(noPhone.res.notice.telegram, 'no_phone');
  assert.ok(noPhone.res.notice.whatsapp_url.startsWith('https://wa.me/?text='));
  assert.equal(tg.sent.length, 0);
});

test('بوت غير مهيأ أو رفض تيليجرام الرسالة: الحالة صحيحة والإلغاء ينجح', async () => {
  const { base, db } = await startServer();
  await linkTelegram(db);
  assert.equal((await orderAndCancel(base, { customer_phone: PHONE })).res.notice.telegram, 'not_configured');

  const tg = telegramMock({ ok: false });
  const s2 = await startServer({ env: { TELEGRAM_BOT_TOKEN: 'tok' }, fetchImpl: tg.fetchImpl });
  await linkTelegram(s2.db);
  const failed = await orderAndCancel(s2.base, { customer_phone: PHONE });
  assert.equal(failed.res.notice.telegram, 'failed');
  assert.equal(tg.sent.length, 1);
});

test('مسار SMS للإلغاء أُزيل، والرسالة بلغة المنيو', () => {
  const { createNotifier } = require('../server/lib/notifier.js');
  const n = createNotifier({}, null);
  assert.equal(n.orderCancelled, undefined);
  const { cancelText } = require('../server/services/customerNotify.js');
  const order = { id: 'abcd1234', cancel_reason: 'Sold out' };
  assert.match(cancelText({ name: 'Cafe', menu_language: 'en', phone: '0100' }, order), /order #1234 has been cancelled/);
  assert.match(cancelText({ name: 'كافيه', menu_language: 'ar' }, order), /تم إلغاء طلبك رقم 1234/);
});
