import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

async function owner(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_OWNER });
  return r.json.token;
}
async function staff(base) {
  const r = await api(base, '/api/auth/login', { method: 'POST', body: NILE_STAFF });
  return r.json.token;
}

// ================= توليد صورة الصنف: اتشال من الجذر (قرار التكلفة، مفيش نسخة مجانية) =================

test('D7: توليد صور الأصناف اتشال — المسار مش موجود، ومفيش نموذج صور في الكود', async () => {
  const { base } = await startServer({ env: { GEMINI_API_KEY: 'k', GEMINI_IMAGE_MODEL: 'x' } });
  const t = await owner(base);
  const r = await api(base, '/api/shop/items/nit_tea/generate-image', { method: 'POST', token: t });
  assert.equal(r.status, 404);
  const ai = await import('../server/services/ai.js');
  const mod = ai.default || ai;
  assert.equal(mod.generateItemImage, undefined);
  assert.equal(mod.DEFAULT_IMAGE_MODEL, undefined);
});

