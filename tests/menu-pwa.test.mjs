// منيو الزبون كتطبيق: البيان، وقاعدة الـservice worker الأهم — ولا رد API بيتخزن أبدًا.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startServer, api, raw } from './helpers.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ORIGIN = 'https://menu.example.com';
const HTML = '<html><script type="module" src="/assets/index-A1.js"></script><link href="/assets/index-B2.css"><a href="/privacy"></a></html>';

/** يشغّل sw-menu.js الحقيقي في بيئة وهمية: كاش في الذاكرة وشبكة نتحكم فيها */
function worker() {
  const stores = new Map();
  const listeners = {};
  const net = { online: true, calls: [], body: () => null };
  const abs = (k) => new URL(typeof k === 'string' ? k : k.url, ORIGIN).href;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (k) => m.get(abs(k))?.clone(),
      put: async (k, res) => { m.set(abs(k), res); },
      delete: async (k) => m.delete(abs(k)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
    };
  };
  const fetchStub = async (input) => {
    const url = abs(input);
    net.calls.push(url);
    if (!net.online) throw new TypeError('offline');
    const path = new URL(url).pathname;
    const html = !path.startsWith('/assets/') && !path.startsWith('/icons/');
    const res = new Response(net.body(path) ?? (html ? HTML : `file:${path}`), { headers: { 'content-type': net.type?.(path) || (html ? 'text/html' : 'text/javascript') } });
    return typed(res);
  };
  const typed = (res) => {
    Object.defineProperty(res, 'type', { value: 'basic' });
    const clone = res.clone.bind(res);
    res.clone = () => typed(clone());
    return res;
  };
  const self = {
    location: new URL(`${ORIGIN}/sw-menu.js`),
    registration: { scope: `${ORIGIN}/nile-cafe` },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  vm.runInNewContext(read('client/public/sw-menu.js'), {
    self, URL, Promise, fetch: fetchStub,
    caches: { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
  });
  const fire = async (type, event = {}) => {
    const waits = [];
    let answer = null;
    listeners[type]({ waitUntil: (p) => waits.push(p), respondWith: (p) => { answer = p; }, ...event });
    const response = answer ? await answer.catch((e) => e) : null;
    await Promise.all(waits);
    return { handled: Boolean(answer), response };
  };
  const get = (path, over = {}) => fire('fetch', { request: { method: 'GET', mode: 'cors', url: new URL(path, ORIGIN).href, ...over } });
  const paths = () => [...stores.values()].flatMap((m) => [...m.keys()]).map((u) => new URL(u).pathname + new URL(u).search);
  return { fire, get, net, stores, paths };
}

test('أي طلب API مابيلمسوش الـworker ومابيتخزنش، أونلاين وأوفلاين', async () => {
  const sw = worker();
  await sw.fire('install');
  const urls = ['/api/public/shops/nile-cafe/menu', '/api/public/sessions/cs_1?slug=nile-cafe', '/api/public/orders/o1', '/api/public/images/k1', '/api/public/shops/nile-cafe/manifest.webmanifest', '/api/assets/x.js'];
  for (const online of [true, false]) {
    sw.net.online = online;
    for (const u of urls) {
      assert.equal((await sw.get(u)).handled, false, u);
      assert.equal((await sw.get(u, { mode: 'navigate' })).handled, false, u);
    }
    assert.equal((await sw.get('/api/public/shops/nile-cafe/orders', { method: 'POST' })).handled, false);
  }
  sw.net.online = true;
  await sw.fire('message', { data: { type: 'qm-warm', urls: urls.map((u) => ORIGIN + u) } });
  assert.deepEqual(sw.paths().filter((p) => p.startsWith('/api')), []);
});

test('القشرة بتتخزن مع التثبيت، والمنيو بيفتح أوفلاين من غير بيانات', async () => {
  const sw = worker();
  await sw.fire('install');
  assert.deepEqual(sw.paths().sort(), ['/assets/index-A1.js', '/assets/index-B2.css', '/index.html']);
  sw.net.online = false;
  const page = await sw.get('/nile-cafe/t/3', { mode: 'navigate' });
  assert.equal(await page.response.text(), HTML);
  assert.equal((await (await sw.get('/assets/index-A1.js')).response.text()), 'file:/assets/index-A1.js');
});

test('الصفحة من الشبكة الأول، وصفحة المحل نفسها (ممكن فيها أسعار) مابتتخزنش', async () => {
  const sw = worker();
  await sw.fire('install');
  sw.net.body = (p) => (p === '/nile-cafe' ? '<h1>لاتيه 55 ج.م</h1>' : null);
  const page = await sw.get('/nile-cafe', { mode: 'navigate' });
  assert.equal(await page.response.text(), '<h1>لاتيه 55 ج.م</h1>');
  assert.equal(sw.paths().includes('/nile-cafe'), false);
  sw.net.online = false;
  assert.equal(await (await sw.get('/nile-cafe', { mode: 'navigate' })).response.text(), HTML);
});

test('نشر جديد: القشرة بتتحدّث مع أول فتحة أونلاين', async () => {
  const sw = worker();
  await sw.fire('install');
  const next = HTML.replace('A1', 'C3');
  sw.net.body = (p) => (p === '/index.html' ? next : null);
  await sw.get('/nile-cafe', { mode: 'navigate' });
  sw.net.online = false;
  assert.equal(await (await sw.get('/nile-cafe', { mode: 'navigate' })).response.text(), next);
  assert.ok(sw.paths().includes('/assets/index-C3.js'));
});

test('ملفات البناء من الكاش الأول، وHTML متنكر في ملف JS مابيتخزنش', async () => {
  const sw = worker();
  await sw.get('/assets/menu-Z9.js');
  const calls = sw.net.calls.length;
  await sw.get('/assets/menu-Z9.js');
  assert.equal(sw.net.calls.length, calls, 'التانية من غير شبكة');
  sw.net.type = () => 'text/html';
  await sw.get('/assets/missing-X1.js');
  assert.equal(sw.paths().includes('/assets/missing-X1.js'), false);
  for (const u of ['/media/z-qr-film.mp4', '/assets/a.js?v=1', 'https://cdn.example.org/assets/a.js']) assert.equal((await sw.get(u)).handled, false, u);
});

test('الكاش له سقف، والإصدارات القديمة بس هي اللي بتتمسح', async () => {
  const sw = worker();
  for (let i = 0; i < 160; i += 1) await sw.get(`/assets/chunk-${i}.js`);
  assert.equal(sw.paths().length, 150);
  assert.ok(sw.paths().includes('/assets/chunk-159.js'));
  sw.stores.set('qm-menu-shell-v0', new Map());
  sw.stores.set('another-app', new Map());
  await sw.fire('activate');
  assert.deepEqual([...sw.stores.keys()].sort(), ['another-app', 'qm-menu-shell-v1']);
});

test('البيان: باسم المحل، بيفتح المنيو من غير رقم ترابيزة، وأيقوناته موجودة بمقاسها', async () => {
  const { base } = await startServer();
  const res = await raw(base, '/api/public/shops/nile-cafe/manifest.webmanifest');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/manifest\+json/);
  const m = JSON.parse(res.buffer.toString('utf8'));
  assert.equal(m.name, 'كافيه النيل');
  assert.equal(m.start_url, '/nile-cafe');
  assert.equal(m.scope, '/nile-cafe');
  assert.equal(m.display, 'standalone');
  assert.deepEqual(m.icons.map((i) => `${i.sizes} ${i.purpose}`), ['192x192 any', '512x512 any', '512x512 maskable']);
  for (const icon of m.icons) {
    const png = fs.readFileSync(new URL(`../client/public${icon.src}`, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
  assert.equal((await api(base, '/api/public/shops/no-such-cafe/manifest.webmanifest')).status, 404);
});

test('التسجيل على نطاق المنيو بس: worker إشعارات اللوحة على / مابيتشالش', () => {
  assert.match(read('client/src/lib/menuApp.ts'), /register\(WORKER, \{ scope: `\/\$\{slug\}` \}\)/);
  assert.match(read('client/src/lib/push.ts'), /register\('\/sw-push\.js'\)/);
  assert.match(read('client/src/pages/customer/CustomerMenu.tsx'), /\/menu`, \{ cache: 'no-cache' \}/);
});

test('خادم مستقل: ملف الـworker مابيترّدش عليه بصفحة HTML', async () => {
  const { base } = await startServer();
  for (const path of ['/sw-menu.js', '/sw-push.js']) {
    const res = await raw(base, path);
    assert.equal(/text\/html/.test(res.headers['content-type'] || '') && res.status === 200, false, path);
  }
});
