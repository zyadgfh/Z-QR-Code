import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FirestoreDB } = require('../server/db/firestore');

test('Firestore Telegram code consumption validates and updates within a transaction', async () => {
  const adapter = Object.create(FirestoreDB.prototype);
  const ref = { path: 'shops/shop-1' };
  let shop = { name: 'Shop', telegram_link_hash: 'hash', telegram_link_expires_at: Date.now() + 60_000 };
  let transactions = 0;
  adapter.db = {
    collection(name) {
      assert.equal(name, 'shops');
      return { doc(id) { assert.equal(id, 'shop-1'); return ref; } };
    },
    async runTransaction(callback) {
      transactions++;
      return callback({
        async get(got) { assert.equal(got, ref); return { exists: Boolean(shop), data: () => ({ ...shop }) }; },
        update(got, patch) { assert.equal(got, ref); shop = { ...shop, ...patch }; },
      });
    },
  };

  assert.equal(await adapter.consumeTelegramLink('shop-1', 'wrong', '1', Date.now()), null);
  assert.equal(shop.notify_telegram_chat_id, undefined);
  assert.deepEqual(await adapter.consumeTelegramLink('shop-1', 'hash', '1', Date.now()), { id: 'shop-1', name: 'Shop' });
  assert.equal(shop.notify_telegram_chat_id, '1');
  assert.equal(shop.notify_telegram_verified, true);
  assert.equal(shop.telegram_link_hash, null);
  assert.equal(await adapter.consumeTelegramLink('shop-1', 'hash', '2', Date.now()), null);
  shop = { name: 'Shop', telegram_link_hash: 'hash', telegram_link_expires_at: Date.now() - 1 };
  assert.equal(await adapter.consumeTelegramLink('shop-1', 'hash', '2', Date.now()), null);
  shop = { name: 'Shop', telegram_link_hash: 'hash', telegram_link_expires_at: Date.now() + 60_000, archived: true };
  assert.equal(await adapter.consumeTelegramLink('shop-1', 'hash', '2', Date.now()), null);
  assert.equal(transactions, 5);
});
