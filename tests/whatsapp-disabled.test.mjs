import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createNotifier } = require('../server/lib/notifier');

test('WhatsApp Cloud API remains disabled even with legacy credentials; Telegram still works', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return { ok: true, status: 200 };
  };
  try {
    const notifier = createNotifier({
      WHATSAPP_TOKEN: 'legacy-token',
      WHATSAPP_PHONE_ID: 'legacy-phone-id',
      TELEGRAM_BOT_TOKEN: 'telegram-token',
    }, {});
    const shop = { id: 'shop', name: 'Shop', phone: '01234567890', notify_telegram_chat_id: '123', notify_telegram_verified: true };
    const order = { id: 'order1234', table_number: 1, total: 10, customer_phone: '01234567890', eta_minutes: 5 };
    await notifier.orderCreated(shop, order);
    await notifier.orderAccepted(shop, order);
    await notifier.orderReady(shop, order);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.telegram.org/bottelegram-token/sendMessage');
    assert.equal(JSON.parse(calls[0].options.body).chat_id, '123');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
