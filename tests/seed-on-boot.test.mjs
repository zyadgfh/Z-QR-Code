import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApp } = require('../server/app');

/** محوّل وهمي بkind غير memory لاختبار مسار SEED_DEMO_ON_BOOT */
function fakeFirestoreAdapter() {
  const written = [];
  return {
    kind: 'firestore',
    written,
    async set(c, id, doc) { written.push([c, id]); },
  };
}

test('SEED_DEMO_ON_BOOT=1 يزرع الديمو على محوّل غير ذاكرة', async () => {
  const db = fakeFirestoreAdapter();
  createApp({ db, env: { SEED_DEMO_ON_BOOT: '1', DB_ADAPTER: 'firestore' } });
  await Promise.resolve(db.ready);
  assert.ok(db.written.length >= 5, `seeded ${db.written.length}`);
  const users = db.written.filter(([c]) => c === 'users').map(([, id]) => id);
  assert.ok(users.includes('user_admin'));
  assert.ok(users.includes('user_owner_nile'));
  assert.ok(users.includes('user_staff_nile'));
});

test('بدون العلم لا يُزرع شيء على محوّل غير ذاكرة', async () => {
  const db = fakeFirestoreAdapter();
  createApp({ db, env: { DB_ADAPTER: 'firestore' } });
  await Promise.resolve();
  assert.equal(db.written.length, 0);
});
