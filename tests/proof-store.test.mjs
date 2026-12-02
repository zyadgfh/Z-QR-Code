import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FirestoreDB } = require('../server/db/firestore');

/** يبني محوّلًا بنقاط وصول مزيفة: db للـcollections وbucket للـStorage القديم */
function makeAdapter({ legacy } = {}) {
  const docs = new Map();
  const colNames = [];
  const deletedLegacy = [];
  const db = {
    collection(name) {
      colNames.push(name);
      return {
        doc(id) {
          return {
            async set(doc) { docs.set(id, { ...doc }); },
            async get() {
              const d = docs.get(id);
              return d ? { exists: true, data: () => ({ ...d }) } : { exists: false };
            },
          };
        },
      };
    },
  };
  const fileFor = (path) => ({
    async getMetadata() {
      const obj = legacy?.get(path);
      if (!obj) { const e = new Error('no'); e.code = 404; throw e; }
      return [{ contentType: obj.mime, metadata: {} }];
    },
    async download() { return [legacy.get(path).buffer]; },
    async delete() { deletedLegacy.push(path); },
  });
  const adapter = Object.create(FirestoreDB.prototype);
  adapter.db = db;
  adapter._prefix = '';
  adapter.bucket = { file: fileFor };
  return { adapter, docs, colNames, deletedLegacy };
}

test('حفظ الإثبات في Firestore وقراءته يفك base64 ويرجع البيانات', async () => {
  const { adapter, docs, colNames } = makeAdapter();
  const buf = Buffer.from('إثبات-تجريبي');
  await adapter.savePrivateProof('key-1', buf, 'image/png', 'receipt.png');
  assert.equal(colNames[0], 'payment_proofs');
  const stored = docs.get('key-1');
  assert.equal(stored.data, buf.toString('base64'));
  assert.equal(stored.mime, 'image/png');
  assert.equal(stored.size, buf.length);
  const out = await adapter.readPrivateProof('key-1');
  assert.deepEqual(out.buffer, buf);
  assert.equal(out.mime, 'image/png');
  assert.equal(out.filename, 'receipt.png');
});

test('رفض الحفظ فوق سقف 700KB قبل أي كتابة', async () => {
  const { adapter, docs } = makeAdapter();
  await assert.rejects(
    () => adapter.savePrivateProof('big', Buffer.alloc(FirestoreDB.PROOF_MAX_STORED_BYTES + 1), 'image/png', 'x.png'),
    /سقف التخزين/
  );
  assert.equal(docs.size, 0);
});

test('الترحيل الكسول: أصل قديم على Storage يُقرأ ويُنقل إلى Firestore ويُحذف', async () => {
  const legacyPath = 'private-payment-proofs/legacy-1';
  const legacyBuf = Buffer.from('legacy-proof');
  const { adapter, docs, deletedLegacy } = makeAdapter({
    legacy: new Map([[legacyPath, { buffer: legacyBuf, mime: 'application/pdf' }]]),
  });
  const out = await adapter.readPrivateProof('legacy-1');
  assert.deepEqual(out.buffer, legacyBuf);
  assert.equal(out.mime, 'application/pdf');
  assert.ok(docs.get('legacy-1'), 'تم النقل إلى Firestore');
  assert.deepEqual(deletedLegacy, [legacyPath], 'حُذف من Storage');
});

test('غياب الأصل في المصورين يعيد null', async () => {
  const { adapter } = makeAdapter();
  assert.equal(await adapter.readPrivateProof('nothing'), null);
});

test('سقف الخدمة 700000 وvalidateProof يرفض ما فوقه', async () => {
  const { validateProof, MAX_PROOF_BYTES } = require('../server/services/paymentRequests');
  assert.equal(MAX_PROOF_BYTES, 700_000);
  assert.throws(
    () => validateProof({ filename: 'r.pdf', mime: 'application/pdf', buffer: Buffer.alloc(MAX_PROOF_BYTES + 1) }),
    /يتجاوز الحد/
  );
});
