// عدّادات تحديد المعدل في القاعدة: مشتركة بين النسخ، نفس الحدود، نفس رد 429، وبلا استهلاك للحصة المجانية.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, MemoryDB, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { createRateStore, COLLECTION } = require('../server/lib/rateStore.js');
const retention = require('../server/services/retention.js');

const RATE_BODY = { error: { code: 'RATE_LIMITED', message: 'محاولات كثيرة جدًا، انتظر قليلًا ثم أعد المحاولة' } };
const badLogin = (base, i = 0) => api(base, '/api/auth/login', { method: 'POST', body: { email: `ghost${i}@nowhere.app`, password: 'x' } });

/** بيعدّ معاملات العدّادات بس */
function countTx(db) {
  const real = db.runTransaction.bind(db);
  const seen = { n: 0 };
  db.runTransaction = (fn) => real((tx) => fn({ ...tx, get: (c, id) => { if (c === COLLECTION) seen.n += 1; return tx.get(c, id); } }));
  return seen;
}

test('حد الدخول 10/دقيقة مشترك: 6 على نسخة و4 على التانية، والـ 11 مرفوضة على الاتنين', async () => {
  const db = new MemoryDB();
  const a = await startServer({ db });
  const b = await startServer({ db });
  for (let i = 0; i < 6; i++) assert.equal((await badLogin(a.base, i)).status, 401);
  for (let i = 0; i < 4; i++) assert.equal((await badLogin(b.base, i)).status, 401);
  for (const base of [a.base, b.base]) {
    const r = await badLogin(base);
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, RATE_BODY, 'نفس شكل الرد');
  }
});

test('طلبات متوازية على 3 نسخ: المسموح 10 بالظبط', async () => {
  const db = new MemoryDB();
  const nodes = [await startServer({ db }), await startServer({ db }), await startServer({ db })];
  const out = await Promise.all(Array.from({ length: 30 }, (_, i) => badLogin(nodes[i % 3].base, i)));
  assert.equal(out.filter((r) => r.status === 401).length, 10);
  assert.equal(out.filter((r) => r.status === 429).length, 20);
});

test('النافذة بتخلص: العدّاد بيبدأ من جديد في نفس المستند', async () => {
  const db = new MemoryDB();
  const one = createRateStore({ db });
  const two = createRateStore({ db });
  assert.equal(await one.hit('k', 60, 1), true);
  assert.equal(await two.hit('k', 60, 1), false);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(await two.hit('k', 60, 1), true);
  assert.equal((await db.query(COLLECTION, [])).length, 1);
});

test('حد كبير (600): نسخة واحدة دقيقة، وكل نسخة زيادة بتعدّي أقل من ثُمن الحد', async () => {
  const db = new MemoryDB();
  const drain = async (store) => {
    let ok = 0;
    for (let i = 0; i < 700; i++) if (await store.hit('img', 60000, 600)) ok += 1;
    return ok;
  };
  assert.equal(await drain(createRateStore({ db })), 600);
  const extra = await drain(createRateStore({ db }));
  assert.ok(extra < 600 / 8, `عدّى ${extra}`);
});

test('التكلفة: استطلاع عادي مابيلمسش العدّادات، والسيل بعد الحد مابيكتبش', async () => {
  const { base, db } = await startServer();
  const tok = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const seen = countTx(db);
  // دقيقة كاملة من أسرع استطلاع على كل الشاشات (كل 3 ثواني = 20 مرة)
  for (let i = 0; i < 20; i++) {
    await api(base, '/api/shop/orders', { token: tok });
    await api(base, '/api/public/shops/nile-cafe/menu');
    await api(base, '/api/public/shops/nile-cafe/waiter-call?table=1');
  }
  assert.equal(seen.n, 0);
  for (let i = 0; i < 60; i++) await badLogin(base, i);
  assert.ok(seen.n <= 10, `معاملات: ${seen.n}`);
});

test('عطل القاعدة أو ميزانية الساعة: الطلب مايقعش، وعدّاد ذاكرة النسخة بيكمل', async () => {
  const down = await startServer();
  await down.db.ready;
  const err = console.error;
  console.error = () => {};
  try {
    down.db.runTransaction = async () => { throw new Error('RESOURCE_EXHAUSTED'); };
    for (let i = 0; i < 10; i++) assert.equal((await badLogin(down.base, i)).status, 401);
    assert.equal((await badLogin(down.base)).status, 429);
  } finally {
    console.error = err;
  }

  const off = await startServer({ env: { RATE_LIMIT_DB_HOURLY: '0' } });
  for (let i = 0; i < 10; i++) assert.equal((await badLogin(off.base, i)).status, 401);
  assert.equal((await badLogin(off.base)).status, 429);
  assert.equal((await off.db.query(COLLECTION, [])).length, 0);
});

test('المستند بلا IP، وبيتمسح مع كرون الاحتفاظ', async () => {
  const { base, db } = await startServer();
  await badLogin(base);
  const [doc] = await db.query(COLLECTION, []);
  assert.deepEqual(Object.keys(doc).sort(), ['count', 'expires_at', 'id', 'reset_at']);
  assert.match(doc.id, /^[0-9a-f]{40}$/);
  await retention.runRetention(db, { now: doc.expires_at + 1 });
  assert.equal((await db.query(COLLECTION, [])).length, 0);
  assert.ok(!/signals$/.test(COLLECTION), 'قواعد Firestore بتفتح القراية لأسماء بتخلص بـ signals');
  assert.equal((await raw(base, '/api/health')).status, 200);
});
