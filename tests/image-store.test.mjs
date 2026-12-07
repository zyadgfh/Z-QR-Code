'use strict';

/**
 * مخزن الصور في Firestore: تقسيم الأجزاء، والتحويل التلقائي لما Firebase Storage
 * يكون مش متاح، ومسار الخدمة العام /api/public/images/<key>.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, raw } from './helpers.mjs';

const require = createRequire(import.meta.url);
const imageStore = require('../server/db/imageStore');
const { FirestoreDB } = require('../server/db/firestore');

/** Firestore مزيّف صغير: مستندات في Map + مجموعات فرعية */
function fakeFirestore() {
  const docs = new Map();
  function docRef(path) {
    return {
      async set(data) {
        docs.set(path, data);
      },
      async get() {
        return { exists: docs.has(path), data: () => docs.get(path) };
      },
      collection(name) {
        return colRef(`${path}/${name}`);
      },
    };
  }
  function colRef(prefix) {
    return {
      doc(id) {
        return docRef(`${prefix}/${id}`);
      },
    };
  }
  return { docs, colRef };
}

/** نسخة FirestoreDB بلا مُنشئ حقيقي (بلا firebase-admin) — نفس المسار الحقيقي */
function firestoreWith(fake, bucket) {
  const db = Object.create(FirestoreDB.prototype);
  db._prefix = '';
  db._storageBroken = false;
  db.bucket = bucket;
  db._bucketName = 'missing-bucket.appspot.com';
  db._col = (name) => fake.colRef(name);
  return db;
}

test('تقسيم الصورة وإرجاعها يرجع نفس البايتات', () => {
  const big = Buffer.alloc(imageStore.CHUNK_BYTES * 2 + 1234, 7);
  const chunks = imageStore.chunkBuffer(big);
  assert.equal(chunks.length, 3);
  assert.ok(imageStore.joinChunks(chunks.map((c) => c.toString('base64'))).equals(big));
  assert.equal(imageStore.chunkBuffer(Buffer.alloc(0)).length, 1);
});

test('مفاتيح الصور عشوائية ومقبولة من الفاليديتور', () => {
  const a = imageStore.newImageKey();
  const b = imageStore.newImageKey();
  assert.notEqual(a, b);
  assert.ok(imageStore.isImageKey(a));
  assert.ok(!imageStore.isImageKey('../../etc/passwd'));
  assert.ok(!imageStore.isImageKey(''));
});

test('saveImage يقع على Firestore لما الـbucket مش موجود ويخدم الصورة من المسار العام', async () => {
  const fake = fakeFirestore();
  const brokenBucket = {
    file: () => ({
      async save() {
        throw new Error('The specified bucket does not exist.');
      },
    }),
  };
  const db = firestoreWith(fake, brokenBucket);
  const bytes = Buffer.from('jpeg-bytes-for-test');
  const url = await db.saveImage('shop-1', 'ai-item-1.jpg', bytes, 'image/jpeg');

  assert.match(url, /^\/api\/public\/images\/im[A-Za-z0-9_-]+$/);
  assert.equal(db._storageBroken, true);

  const key = url.split('/').pop();
  const stored = await db.getPublicImage(key);
  assert.equal(stored.mime, 'image/jpeg');
  assert.ok(stored.buffer.equals(bytes));

  // نداء تاني مايحاولش Storage تاني
  const second = await db.saveImage('shop-1', 'ai-item-2.jpg', bytes, 'image/jpeg');
  assert.match(second, /^\/api\/public\/images\//);
  assert.equal(fake.docs.size, 4); // مستندين + جزء لكل صورة
});

test('getPublicImage يرجّع null لمفتاح مش موجود أو مش صالح', async () => {
  const db = firestoreWith(fakeFirestore(), { file: () => ({}) });
  assert.equal(await db.getPublicImage('imNotARealKey123'), null);
  assert.equal(await db.getPublicImage('../secret'), null);
});

test('المسار العام للصورة يرد 404 لمفتاح غير موجود', async () => {
  const { base } = await startServer();
  const res = await raw(base, '/api/public/images/imdoesnotexist1234');
  assert.equal(res.status, 404);
});
