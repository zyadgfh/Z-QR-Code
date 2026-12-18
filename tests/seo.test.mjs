// SEO: robots/sitemap ديناميكيان، ورأس صفحة المحل للزواحف (PROP-11..15 + ARCH-08)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from './helpers.mjs';

const require = createRequire(import.meta.url);
const seo = require('../server/lib/seo');
const TEMPLATE = fs.readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
// مسار فريد لكل عملية: مسار ثابت كان يجعل تشغيلين متوازيين لنفس المجموعة يتخانقان على الملف
const tmp = new URL(`./.seo-template.${process.pid}.html`, import.meta.url);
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

test('sitemap.xml يضم المحلات النشطة فقط مع lastmod', async () => {
  seo._resetTemplateCache();
  const { base, db } = await startServer({ env });
  const shops = await db.query('shops', []);
  assert.ok(shops.length >= 1);
  await db.update('shops', shops[0].id, { archived: true });
  const liveShop = shops.find((s) => s.id !== shops[0].id && s.archived !== true);
  await db.update('shops', liveShop.id, { updated_at: Date.UTC(2026, 11, 9) });
  const r = await get(base, '/sitemap.xml');
  assert.equal(r.status, 200);
  assert.match(r.type, /xml/);
  assert.ok(r.text.includes('<loc>https://menu.example/</loc>'));
  assert.ok(!r.text.includes(`/${shops[0].slug}<`), 'archived shop excluded');
  for (const s of shops.slice(1).filter((x) => x.archived !== true && x.status !== 'suspended')) {
    if (require('../server/services/shops').statusOf(s) !== 'suspended') assert.ok(r.text.includes(`https://menu.example/${s.slug}<`), s.slug);
  }
  // lastmod من updated_at المحل (تاريخ فقط)
  assert.match(r.text, new RegExp(`<loc>https://menu.example/${liveShop.slug}</loc><lastmod>2026-12-09</lastmod>`));
});

test('صفحة المحل: عنوان/وصف/OG/canonical/JSON-LD و lang بحسب لغة المنيو، والقالب سليم', async () => {
  seo._resetTemplateCache();
  const { base, db } = await startServer({ env });
  const shop = (await db.query('shops', [])).find((s) => s.archived !== true && require('../server/services/shops').statusOf(s) !== 'suspended');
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
  assert.ok(r.text.includes('id="root"') && r.text.includes('/assets/index-abc.js'), 'SPA still boots');
  assert.ok(/<h1>Nile &lt;\/script&gt;&lt;b&gt;Cafe<\/h1>/.test(r.text), 'h1 باسم المحل داخل جسم الصفحة');
  assert.ok(r.text.includes('href="https://menu.example/"'), 'رابط داخلي راجع للمنصة');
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
  assert.ok(d.text.includes('برنامج منيو إلكتروني وطلبات للكافيهات'), 'العنوان الافتراضي عربي وموجّه لصاحب الكافيه');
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

test('الصفحة الرئيسية: عنوان ووصف عربيان، canonical، صورة مشاركة، وبيانات منظمة كاملة', async () => {
  seo._resetTemplateCache();
  const { base } = await startServer({ env });
  const r = await get(base, '/', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' });
  assert.equal(r.status, 200);
  assert.match(r.type, /html/);
  const content = require('../server/lib/seoContent');
  assert.ok(r.text.includes(`<title>${content.TITLE}</title>`), 'عنوان عربي موجّه للباير');
  assert.ok(r.text.includes(`<link rel="canonical" href="https://menu.example/" />`));
  assert.ok(r.text.includes('<meta property="og:image" content="https://menu.example/og/og-default.jpg" />'));
  assert.ok(r.text.includes('summary_large_image'));
  assert.equal((r.text.match(/<title>/g) || []).length, 1, 'عنوان واحد فقط');

  // نص للزاحف بلا JavaScript: h1 واحد، وعناوين h2/h3 مرتّبة، وروابط داخلية حقيقية
  const body = /<div id="root">([\s\S]*?)<\/div>\s*<script/.exec(r.text) || /<div id="root">([\s\S]*)<\/div>/.exec(r.text);
  assert.ok(body, 'نص داخل #root');
  const text = body[1];
  assert.equal((text.match(/<h1/g) || []).length, 1, 'h1 واحد');
  assert.ok(text.includes(content.H1.replace(/&/g, '&amp;')), 'نفس عنوان الصفحة المرئي');
  assert.ok((text.match(/<h2/g) || []).length >= 4 && (text.match(/<h3/g) || []).length >= 3, 'h2 ثم h3');
  assert.ok(text.includes('href="/privacy"') && text.includes('href="/terms"'), 'روابط داخلية');
  assert.ok(!/<main[^>]*>[\s\S]*<main/.test(text), 'main واحد');

  // البيانات المنظمة: Organization + WebSite + SoftwareApplication + FAQPage
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(r.text)[1]);
  const types = (Array.isArray(ld) ? ld : [ld]).map((x) => x['@type']);
  for (const t of ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']) assert.ok(types.includes(t), t);
  const faq = (Array.isArray(ld) ? ld : [ld]).find((x) => x['@type'] === 'FAQPage');
  assert.equal(faq.mainEntity.length, content.FAQS.length);
  assert.equal(faq.mainEntity[0].name, content.FAQS[0][0]);
});

test('الصفحات القانونية: عنوانها وcanonical خاص بها ولا تُعامَل كاسم محل', async () => {
  seo._resetTemplateCache();
  const { base } = await startServer({ env });
  const p = await get(base, '/privacy', { 'user-agent': 'WhatsApp/2.23' });
  assert.equal(p.status, 200);
  assert.ok(p.text.includes('<title>سياسة الخصوصية | QR Menu</title>'));
  assert.ok(p.text.includes('<link rel="canonical" href="https://menu.example/privacy" />'));
  const t = await get(base, '/terms', { 'user-agent': 'WhatsApp/2.23' });
  assert.ok(t.text.includes('<title>الشروط والأحكام | QR Menu</title>'));
  assert.ok(t.text.includes('<link rel="canonical" href="https://menu.example/terms" />'));
  assert.ok(!p.text.includes('noindex'), 'الصفحات العامة قابلة للفهرسة');
});

test('لا انحراف بين نص الهبوط المرئي والنص الذي يُرسل للزواحف', () => {
  const content = require('../server/lib/seoContent');
  const landing = fs.readFileSync(new URL('../client/src/pages/Landing.tsx', import.meta.url), 'utf8');
  assert.ok(landing.includes('منيو QR لكافيهك،') && landing.includes('والطلب يوصلك على طول.'), 'h1 المرئي');
  // الصفحة المرئية تقسّم العنوان على سطرين داخل JSX، فنقارن نصفيه
  for (const part of content.H1.split('،').map((x) => x.trim()).filter(Boolean)) assert.ok(landing.includes(part), part);
  assert.ok(landing.includes(content.FAQS[0][0].slice(0, 20)), 'أول سؤال شائع موجود في المرئي');
  assert.ok(landing.includes(content.FAQS[0][1].slice(0, 40)), 'أول إجابة موجودة في المرئي');
  for (const [, t] of content.STEPS) assert.ok(landing.includes(t), t);
  // العنوان الذي يضبطه العميل لازم يطابق عنوان الخادم حرفيًا (Googlebot يشغّل JS فيقرأ عنوان العميل)
  assert.ok(landing.includes("'برنامج منيو إلكتروني وطلبات للكافيهات | ' + BRAND"), 'عنوان العميل مطابق');
  assert.ok(content.TITLE === 'برنامج منيو إلكتروني وطلبات للكافيهات | QR Menu', 'عنوان الخادم بنفس الترتيب');
});

test('روابط داخلية: صفحة الهبوط تعرض الكافيهات الحية وتربط بمنيو كل واحد', async () => {
  seo._resetTemplateCache();
  const { base, db } = await startServer({ env });
  const shop = (await db.query('shops', [])).find((s) => s.archived !== true);
  const home = await get(base, '/', { 'user-agent': 'Googlebot/2.1' });
  assert.ok(home.text.includes('كافيهات على المنصة'), 'قسم الكافيهات');
  assert.ok(home.text.includes(`href="https://menu.example/${shop.slug}"`), 'رابط داخلي للمحل');
  const sm = await get(base, '/sitemap.xml');
  assert.ok(sm.text.includes(`https://menu.example/${shop.slug}<`), 'والمحل في الـsitemap');
});

test('vercel.json: الصفحات القانونية للزواحف قبل /:slug، وllms.txt وملف الصورة موجودان', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const srcs = cfg.rewrites.map((x) => x.source);
  for (const p of ['/privacy', '/terms']) {
    const i = srcs.indexOf(p);
    assert.ok(i >= 0, p);
    assert.ok(i < srcs.indexOf('/:slug'), `${p} قبل /:slug`);
    assert.equal(cfg.rewrites[i].destination, '/api/index');
  }
  const og = new URL('../client/public/og/og-default.jpg', import.meta.url);
  assert.ok(fs.existsSync(og), 'صورة المشاركة موجودة');
  assert.ok(fs.statSync(og).size < 200 * 1024, 'صورة المشاركة خفيفة');
});

test('بناء: حقن رأس الهبوط وllms.txt في dist بلا تكرار عنوان', async () => {
  const { injectInto, llmsTxt } = await import('../scripts/seo-html.mjs');
  const out = injectInto(TEMPLATE, { base: 'https://menu.example' });
  assert.equal((out.match(/<title>/g) || []).length, 1);
  assert.ok(out.includes('<link rel="canonical" href="https://menu.example/" />'));
  assert.ok(out.includes('https://menu.example/og/og-default.jpg'));
  assert.ok(out.includes('application/ld+json') && out.includes('FAQPage'));
  assert.ok(out.includes('/src/main.tsx'), 'SPA ما زال يعمل');
  const txt = llmsTxt('https://menu.example');
  assert.ok(txt.startsWith('# QR Menu') && txt.includes('https://menu.example/privacy'));
});

test.after(() => { try { fs.unlinkSync(tmp); } catch { /* */ } });

test('JUNK-01/02/04/07: .vercelignore يستبعد ما لا يلزم البناء، والوسائط مضغوطة', () => {
  const ign = fs.readFileSync(new URL('../.vercelignore', import.meta.url), 'utf8');
  for (const d of ['mobile/', 'video/', 'skills/', 'audit/', 'tests/']) assert.ok(ign.split('\n').includes(d), d);
  for (const keep of ['client/', 'server/', 'api/', 'scripts/']) assert.ok(!ign.split('\n').includes(keep), keep);
  assert.ok(fs.statSync(new URL('../client/public/media/z-qr-film.mp4', import.meta.url)).size < 15 * 1024 * 1024);
  assert.ok(fs.statSync(new URL('../client/public/branding/Z-QR-Menu-logo.png', import.meta.url)).size < 150 * 1024);
});
