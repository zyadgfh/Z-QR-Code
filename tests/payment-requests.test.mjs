import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, ADMIN, NILE_OWNER, login, raw } from './helpers.mjs';
import { createPaymentRequest, validateProof } from '../server/services/paymentRequests.js';

test('طلب الدفع يثبت السعر الحالي 399 ويقبل صورة صحيحة خاصة', async () => {
  const { db } = await startServer();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const out = await createPaymentRequest(db, 'shop_nile', {
    amount: 399,
    currency: 'EGP',
    method_id: 'instapay',
    proof: { filename: 'receipt.png', mime: 'image/png', buffer: png },
  });
  assert.equal(out.status, 'pending');
  assert.equal(out.amount, 399);
  assert.equal(out.currency, 'EGP');
  assert.equal(out.proof_mime, 'image/png');
  assert.equal(out.proof_filename, 'receipt.png');
  assert.equal(out.proof_url, undefined);
  const saved = await db.readPrivateProof((await db.get('payment_requests', out.id)).proof_storage_key);
  assert.equal(saved.buffer.length, png.length);
});

test('إثبات PDF صالح، وMIME مزيف أو حجم أكبر من 10MB مرفوضان', () => {
  const pdf = Buffer.from('%PDF-1.7\n');
  assert.doesNotThrow(() => validateProof({ filename: 'receipt.pdf', mime: 'application/pdf', buffer: pdf }));
  assert.throws(() => validateProof({ filename: 'receipt.png', mime: 'image/png', buffer: pdf }), /MIME|نوع/);
  assert.throws(() => validateProof({ filename: 'receipt.pdf', mime: 'application/pdf', buffer: Buffer.alloc(700_000 + 1) }), /يتجاوز الحد/);
});

test('ملف polyglot بصمة سليمة مع حاوية أرشيف مدمجة يُرفض', () => {
  const gifZip = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.from('PK\x03\x04', 'ascii'), Buffer.alloc(64, 0)]);
  assert.throws(() => validateProof({ filename: 'poly.gif', mime: 'image/gif', buffer: gifZip }), /DANGEROUS|حاوية/);
  const pngRar = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('Rar!\x1a\x07', 'ascii'), Buffer.alloc(32, 0)]);
  assert.throws(() => validateProof({ filename: 'poly.png', mime: 'image/png', buffer: pngRar }), /DANGEROUS|حاوية/);
  const pdf7z = Buffer.concat([Buffer.from('%PDF-1.4\n', 'ascii'), Buffer.from('7z\xbc\xaf\x27\x1c', 'ascii'), Buffer.alloc(32, 0)]);
  assert.throws(() => validateProof({ filename: 'poly.pdf', mime: 'application/pdf', buffer: pdf7z }), /DANGEROUS|حاوية/);
  const pngZipFar = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(4096, 0x42), Buffer.from('PK\x03\x04', 'ascii')]);
  assert.doesNotThrow(() => validateProof({ filename: 'far.png', mime: 'image/png', buffer: pngZipFar }));
  assert.doesNotThrow(() => validateProof({ filename: 'ok.png', mime: 'image/png', buffer: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2048, 0x42)]) }));
});

test('المسارات: المالك ينشئ، أدمن يرى ويراجع، والرفض نهائي ثم طلب جديد', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  // كل طلب لازم إثبات مختلف: نفس الصورة مرفوضة (PROOF_REUSED) لأنها بتفتح باب تكرار الدفع
  const pngX = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, n)]).toString('base64');
  const created = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: {
    method_id: 'instapay',
    proof: { filename: 'receipt.png', mime: 'image/png', base64: pngX(1) },
  }});
  assert.equal(created.status, 201);
  assert.equal(created.json.amount, 399);
  assert.equal(created.json.method_id, 'instapay');
  assert.equal(created.json.method_snapshot.label_ar, 'انستاباي');
  assert.equal(created.json.status, 'pending');
  assert.equal(created.json.proof_url, undefined);

  const list = await api(base, '/api/admin/payment-requests', { token: admin });
  assert.equal(list.status, 200);
  assert.equal(list.json.items.length, 1);
  assert.equal(list.json.items[0].proof_bytes, undefined);

  const rejected = await api(base, `/api/admin/payment-requests/${created.json.id}/review`, { token: admin, method: 'POST', body: { decision: 'rejected', reason: 'إثبات غير واضح' } });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.status, 'rejected');
  const repeat = await api(base, `/api/admin/payment-requests/${created.json.id}/review`, { token: admin, method: 'POST', body: { decision: 'approved' } });
  assert.equal(repeat.status, 409);

  const second = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: {
    method_id: 'instapay',
    proof: { filename: 'receipt.png', mime: 'image/png', base64: pngX(2) },
  }});
  assert.equal(second.status, 201);
  assert.notEqual(second.json.id, created.json.id);
});

test('إثبات الدفع لا يُكشف لغير أدمن المنصة', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  // كل طلب لازم إثبات مختلف: نفس الصورة مرفوضة (PROOF_REUSED) لأنها بتفتح باب تكرار الدفع
  const pngX = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, n)]).toString('base64');
  const created = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: {
    method_id: 'instapay',
    proof: { filename: 'receipt.png', mime: 'image/png', base64: pngX(3) },
  }});
  const forbidden = await api(base, `/api/admin/payment-requests/${created.json.id}/proof`, { token: owner });
  assert.equal(forbidden.status, 403);
  const proof = await raw(base, `/api/admin/payment-requests/${created.json.id}/proof`, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal(proof.status, 200);
  assert.equal(proof.headers['content-type'], 'image/png');
  assert.deepEqual(proof.buffer, Buffer.from(pngX(3), 'base64'));
});
