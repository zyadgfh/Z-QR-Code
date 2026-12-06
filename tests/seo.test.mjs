// SEO: robots/sitemap ديناميكيان، ورأس صفحة المحل للزواحف (PROP-11..15 + ARCH-08)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from './helpers.mjs';

const require = createRequire(import.meta.url);
const seo = require('../server/lib/seo');
const TEMPLATE = fs.readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
const tmp = new URL('./.seo-template.html', import.meta.url);
fs.writeFileSync(tmp, TEMPLATE.replace('/src/main.tsx', '/assets/index-abc.js'));
const env = { PUBLIC_BASE_URL: 'https://menu.example', SEO_TEMPLATE_PATH: tmp.pathname };

async function get(base, path, headers = {}) {
  const r = await fetch(base + path, { headers });
  return { status: r.status, type: r.headers.get('content-type') || '', cache: r.headers.get('cache-control') || '', text: await r.text() };
}

test('index.html فيه وصف وOG افتراضيان داخل كتلة seo', () => {
  assert.match(TEMPLATE, /<!--seo-->[\s\S]*name="description"[\s\S]*property="og:title"[\s\S]*<!--\/seo-->/);
});

test('robots.txt يحجب اللوحات ويسمح ببيانات المنيو العامة ويشير لـ sitemap', async () => {
  seo._resetTemplateCache();
  const { base } = await startServer({ env });
  const r = await get(base, '/robots.txt');
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/plain/);
  for (const l of ['Disallow: /dash', 'Disallow: /admin', 'Disallow: /api/', 'Allow: /api/public/', 'Sitemap: https://menu.example/sitemap.xml']) assert.ok(r.text.includes(l), l);
});

test('sitemap.xml يضم المحلات النشطة فقط', async () => {
  seo._resetTemplateCache();
  const { base, db } = await startServer({ env });
  const shops = await db.query('shops', []);
  assert.ok(shops.length >= 1);
  await db.update('shops', shops[0].id, { archived: true });
  const r = await get(base, '/sitemap.xml');
  assert.equal(r.status, 200);
  assert.match(r.type, /xml/);
  assert.ok(r.text.includes('<loc>https://menu.example/</loc>'));
  assert.ok(!r.text.includes(`/${shops[0].slug}<`), 'archived shop excluded');
  for (const s of shops.slice(1).filter((x) => x.archived !== true && x.status !== 'locked')) {
    if (require('../server/services/shops').statusOf(s) !== 'locked') assert.ok(r.text.includes(`https://menu.example/${s.slug}<`), s.slug);
  }
});

test('صفحة المحل: عنوان/وصف/OG/canonical/JSON-LD و lang بحسب لغة المنيو، والقالب سليم', async () => {
  seo._resetTemplateCache();
  const { base, db } = await startServer({ env });
  const shop = (await db.query('shops', [])).find((s) => s.archived !== true && require('../server/services/shops').statusOf(s) !== 'locked');
  await db.update('shops', shop.id, { menu_language: 'en', name: 'Nile </script><b>Cafe', cover_url: 'https://img.example/c.jpg' });
  const r = await get(base, `/${shop.slug}`, { 'user-agent': 'WhatsApp/2.23' });
  assert.equal(r.status, 200);
  assert.match(r.type, /html/);
  assert.match(r.cache, /s-maxage=300/);
  assert.match(r.text, /<html lang="en" dir="ltr">/);
  assert.ok(r.text.includes('<title>Nile &lt;/script&gt;&lt;b&gt;Cafe | Menu &amp; ordering</title>'));
  assert.ok(r.text.includes(`<link rel="canonical" href="https://menu.example/${shop.slug}" />`));
  assert.ok(r.text.includes('<meta property="og:image" content="https://img.example/c.jpg" />'));
  assert.ok(!r.text.includes('</script><b>'), 'name is escaped everywhere, including JSON-LD');
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(r.text)[1]);
  assert.equal(ld['@type'], 'Restaurant');
  assert.equal(ld.name, 'Nile </script><b>Cafe');
  assert.equal(ld.hasMenu['@type'], 'Menu');
  assert.ok(ld.hasMenu.hasMenuSection.some((s) => s.hasMenuItem.length > 0 && s.hasMenuItem[0].offers.priceCurrency));
  assert.ok(r.text.includes('<div id="root"></div>') && r.text.includes('/assets/index-abc.js'), 'SPA still boots');
  assert.equal((r.text.match(/<title>/g) || []).length, 1, 'default title replaced, not duplicated');

  const t = await get(base, `/${shop.slug}/t/3`);
  assert.ok(t.text.includes('noindex, follow'), 'table pages point to canonical menu');
});

test('محل غير موجود → 404 noindex مع القالب، والمسارات المحجوزة تعيد القالب كما هو', async () => {
  seo._resetTemplateCache();
  const { base } = await startServer({ env });
  const r = await get(base, '/no-such-cafe');
  assert.equal(r.status, 404);
  assert.ok(r.text.includes('noindex') && r.text.includes('<div id="root"></div>'));
  const d = await get(base, '/dash');
  assert.equal(d.status, 200);
  assert.ok(d.text.includes('QR Menu | منيو QR'));
  const api404 = await fetch(`${base}/api/nope`);
  assert.equal(api404.status, 404);
  assert.match(api404.headers.get('content-type'), /json/);
});

test('vercel.json: الزواحف فقط تُوجَّه للخادم، robots/sitemap للخادم، واللوحات noindex، وSPA آخر قاعدة', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const rw = cfg.rewrites;
  const slug = rw.find((x) => x.source === '/:slug');
  assert.equal(slug.destination, '/api/index');
  const re = new RegExp(slug.has[0].value);
  for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1', 'WhatsApp/2.23.20', 'TelegramBot (like TwitterBot)', 'Twitterbot/1.0', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'Slackbot-LinkExpanding 1.0']) assert.ok(re.test(ua), ua);
  for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36']) assert.ok(!re.test(ua), ua);
  assert.ok(rw.some((x) => x.source === '/robots.txt' && x.destination === '/api/index'));
  assert.ok(rw.some((x) => x.source === '/sitemap.xml' && x.destination === '/api/index'));
  assert.deepEqual(rw[rw.length - 1], { source: '/(.*)', destination: '/index.html' });
  assert.ok(cfg.headers.some((h) => h.source === '/dash/:path*' && h.headers[0].key === 'X-Robots-Tag'));
  assert.ok(!fs.existsSync(new URL('../client/public/manus-routes.json', import.meta.url)), 'JUNK-03');
});

test.after(() => { try { fs.unlinkSync(tmp); } catch { /* */ } });

test('JUNK-01/02/04/07: .vercelignore يستبعد ما لا يلزم البناء، والوسائط مضغوطة', () => {
  const ign = fs.readFileSync(new URL('../.vercelignore', import.meta.url), 'utf8');
  for (const d of ['mobile/', 'video/', 'skills/', 'audit/', 'tests/']) assert.ok(ign.split('\n').includes(d), d);
  for (const keep of ['client/', 'server/', 'api/', 'scripts/']) assert.ok(!ign.split('\n').includes(keep), keep);
  assert.ok(fs.statSync(new URL('../client/public/media/z-qr-film.mp4', import.meta.url)).size < 15 * 1024 * 1024);
  assert.ok(fs.statSync(new URL('../client/public/branding/Z-QR-Menu-logo.png', import.meta.url)).size < 150 * 1024);
});
