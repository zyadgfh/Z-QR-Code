// عدّاد قرايات Firestore لكل مسار + هيدر كاش المنيو
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, raw, login, ADMIN, NILE_OWNER } from './helpers.mjs';
const require = createRequire(import.meta.url);
const readStats = require('../server/lib/readStats');

test('المنيو العام: كاش حافة 60 ثانية', async () => {
  const { base } = await startServer();
  const r = await raw(base, '/api/public/shops/nile-cafe/menu');
  assert.match(r.headers['cache-control'], /s-maxage=60, stale-while-revalidate=30/);
});

test('العدّاد بيجمع القرايات على المسار اللي عملها وبيتعرض للأدمن بس', async () => {
  const { base } = await startServer();
  // الطلب جوه النطاق: record بيزوّد، والمسار بيتسجل لما الرد يخلص
  const app = require('express')();
  app.use(readStats.middleware());
  app.get('/probe/:id', (req, res) => { readStats.record(3); readStats.record(2); res.json({ ok: true }); });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/probe/abc`);
  await res.json();
  await new Promise((r) => setTimeout(r, 20));
  srv.close();
  const row = readStats.snapshot().routes.find((x) => x.route === 'GET /probe/:id');
  assert.ok(row, 'المسار لازم يظهر باسمه الموحّد');
  assert.equal(row.reads, 5);
  assert.equal(row.requests, 1);

  assert.equal((await api(base, '/api/admin/read-stats')).status, 401);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  assert.equal((await api(base, '/api/admin/read-stats', { token: owner })).status, 403);
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const ok = await api(base, '/api/admin/read-stats', { token: admin });
  assert.equal(ok.status, 200);
  assert.ok(Array.isArray(ok.json.routes));
});
