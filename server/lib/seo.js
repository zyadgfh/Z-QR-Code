'use strict';

const fs = require('fs');
const path = require('path');

const content = require('./seoContent');

/**
 * SEO من الخادم لصفحات المحلات (PROP-11..15 + ARCH-08):
 * الواجهة SPA، فالزواحف ومعاينات الروابط (واتساب/فيسبوك/تيليجرام) لا ترى اسم المحل ولا صورته.
 * هنا نحقن <head> خاصًا بالمحل داخل index.html المبني: عنوان، وصف، OG، canonical، JSON-LD، و lang/dir.
 * الكتلة بين <!--seo--> و<!--/seo--> في client/index.html تُستبدل بالكامل.
 */

const TEMPLATE_TTL_MS = 5 * 60 * 1000;
let cachedTemplate = null;

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON داخل <script>: يمنع إغلاق الوسم مبكرًا (</script>) */
function jsonForScript(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function baseUrl(env = {}, req = null) {
  const explicit = String(env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s]+$/.test(explicit)) return explicit;
  const prod = String(env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(prod)) return `https://${prod}`;
  const host = req ? String(req.headers.host || '') : '';
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return `${req.protocol || 'http'}://${host}`;
  return '';
}

/** index.html المبني: من القرص (خادم مستقل/تطوير)، وإلا من الأصل العام (Vercel يخدمه ثابتًا) */
async function loadTemplate(env = {}, { fetchImpl = globalThis.fetch, req = null } = {}) {
  const now = Date.now();
  if (cachedTemplate && cachedTemplate.expires > now) return cachedTemplate.html;
  let html = null;
  const candidates = [
    env.SEO_TEMPLATE_PATH,
    path.join(__dirname, '..', '..', 'client', 'dist', 'index.html'),
    path.join(process.cwd(), 'client', 'dist', 'index.html'),
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      html = fs.readFileSync(p, 'utf8');
      break;
    } catch { /* try next */ }
  }
  if (!html && typeof fetchImpl === 'function') {
    const base = baseUrl(env, req);
    if (base) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const r = await fetchImpl(`${base}/index.html`, { signal: ctrl.signal });
        if (r.ok) {
          const text = await r.text();
          if (text.includes('<div id="root">')) html = text;
        }
      } catch { /* unavailable */ } finally {
        clearTimeout(timer);
      }
    }
  }
  if (html) cachedTemplate = { html, expires: now + TEMPLATE_TTL_MS };
  return html;
}

function _resetTemplateCache() {
  cachedTemplate = null;
}

function renderHead({ title, description, url, image, lang = 'ar', siteName = 'QR Menu', type = 'website', jsonLd = null, robots = null }) {
  const locale = lang === 'en' ? 'en_US' : 'ar_EG';
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    robots ? `<meta name="robots" content="${esc(robots)}" />` : '',
    url ? `<link rel="canonical" href="${esc(url)}" />` : '',
    `<meta property="og:type" content="${esc(type)}" />`,
    `<meta property="og:site_name" content="${esc(siteName)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:locale" content="${locale}" />`,
    url ? `<meta property="og:url" content="${esc(url)}" />` : '',
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    image ? `<meta name="twitter:image" content="${esc(image)}" />` : '',
    jsonLd ? `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>` : '',
  ].filter(Boolean);
  return tags.join('\n    ');
}

function inject(template, headHtml, { lang = 'ar', bodyHtml = null } = {}) {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  let out = template.replace(/<html[^>]*>/i, `<html lang="${lang === 'en' ? 'en' : 'ar'}" dir="${dir}">`);
  // نص داخل #root: الزاحف بلا JavaScript يقرأه، وReact بيستبدله أول ما التطبيق يقوم
  if (bodyHtml) out = out.replace(/<div id="root">\s*<\/div>/i, () => `<div id="root">${bodyHtml}</div>`);
  if (/<!--seo-->[\s\S]*?<!--\/seo-->/.test(out)) {
    out = out.replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, () => `<!--seo-->\n    ${headHtml}\n    <!--/seo-->`);
  } else {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<\/head>/i, () => `    ${headHtml}\n  </head>`);
  }
  return out;
}

function absolute(u, base) {
  if (!u) return null;
  const s = String(u);
  if (/^https:\/\//i.test(s)) return s;
  if (s.startsWith('/') && base) return base + s;
  return null;
}

function truncate(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** رأس صفحة منيو المحل + JSON-LD من نوع Restaurant مع Menu (PROP-14) */
function shopHead(menu, base, { table = null } = {}) {
  const shop = menu.shop || {};
  const lang = shop.menu_language === 'en' ? 'en' : 'ar';
  const url = base ? `${base}/${shop.slug}` : null;
  const items = Array.isArray(menu.items) ? menu.items : [];
  const cats = Array.isArray(menu.categories) ? menu.categories : [];
  const sample = items.slice(0, 6).map((i) => i.name).filter(Boolean).join('، ');
  const title = lang === 'en' ? `${shop.name} | Menu & ordering` : `${shop.name} | المنيو والطلب`;
  const description = truncate(
    shop.tagline ||
      (lang === 'en'
        ? `Browse the ${shop.name} menu${sample ? `: ${sample}` : ''} and order from your table.`
        : `تصفح منيو ${shop.name}${sample ? `: ${sample}` : ''} واطلب من ترابيزتك.`),
    160
  );
  const image = absolute(shop.cover_url, base) || absolute(shop.logo_url, base);
  const currency = shop.currency || 'EGP';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: shop.name,
    ...(url ? { url } : {}),
    ...(image ? { image } : {}),
    ...(shop.phone ? { telephone: shop.phone } : {}),
    ...(shop.tagline ? { description: truncate(shop.tagline, 300) } : {}),
    ...(url ? { hasMenu: {
      '@type': 'Menu',
      url,
      inLanguage: lang,
      hasMenuSection: cats.slice(0, 30).map((c) => ({
        '@type': 'MenuSection',
        name: c.name,
        hasMenuItem: items
          .filter((i) => i.category_id === c.id)
          .slice(0, 50)
          .map((i) => ({
            '@type': 'MenuItem',
            name: i.name,
            ...(i.description ? { description: truncate(i.description, 200) } : {}),
            ...(Number.isFinite(Number(i.price)) ? { offers: { '@type': 'Offer', price: Number(i.price), priceCurrency: currency } } : {}),
          })),
      })),
    } } : {}),
  };
  // صفحة الترابيزة نسخة من المنيو: canonical للمنيو ولا تُفهرس منفصلة
  return {
    lang,
    head: renderHead({ title, description, url, image, lang, siteName: shop.name || 'QR Menu', type: 'restaurant', jsonLd, robots: table ? 'noindex, follow' : null }),
  };
}

/** رابط صورة المشاركة الافتراضية (1200×630) — تُستخدم لكل صفحة ليس لها صورة خاصة */
function defaultImage(base) {
  return base ? `${base}/og/og-default.jpg` : null;
}

/**
 * رأس صفحة الهبوط: عنوان ووصف بالعربي بلغة صاحب الكافيه، canonical، OG بالصورة،
 * وبيانات منظمة (Organization + WebSite + SoftwareApplication + FAQPage).
 */
function landingHead(base, { price = null, priceCurrency = 'EGP' } = {}) {
  const url = base ? `${base}/` : null;
  const image = defaultImage(base);
  const app = {
    '@type': 'SoftwareApplication',
    name: 'QR Menu',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Restaurant menu and ordering',
    operatingSystem: 'Web, Android',
    inLanguage: 'ar',
    description: content.DESCRIPTION,
    ...(url ? { url } : {}),
    ...(image ? { image } : {}),
    offers: {
      '@type': 'Offer',
      priceCurrency,
      ...(Number.isFinite(Number(price)) && Number(price) > 0 ? { price: Number(price) } : {}),
      description: 'اشتراك شهري لكل فرع، من غير عمولة على الطلبات',
    },
  };
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'QR Menu',
      ...(url ? { url, logo: `${base}/branding/Z-QR-Menu-logo.png` } : {}),
      description: 'منيو QR وطلبات للكافيهات والمطاعم في مصر',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'QR Menu',
      ...(url ? { url } : {}),
      inLanguage: 'ar',
    },
    { '@context': 'https://schema.org', ...app },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: content.FAQS.map(([q, a]) => ({
        '@type': 'Question',
        name: q,
        acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    },
  ];
  return renderHead({
    title: content.TITLE,
    description: content.DESCRIPTION,
    url,
    image,
    lang: 'ar',
    jsonLd,
  });
}

/**
 * نص صفحة الهبوط كما يراه الزاحف بلا JavaScript: نفس كلام الصفحة المرئية
 * (h1 واحد، ثم h2/h3 بالترتيب)، مع روابط داخلية حقيقية.
 */
function landingBody({ base = '', demoSlug = null, price = null, supportWhatsapp = null, shops = [] } = {}) {
  const e = esc;
  const link = (href, text) => `<a href="${e(href)}">${e(text)}</a>`;
  const priceLine =
    Number.isFinite(Number(price)) && Number(price) > 0
      ? `الاشتراك ${Number(price)} ج.م في الشهر لكل فرع.`
      : content.PRICE_FALLBACK;
  const parts = [
    '<main id="seo-main">',
    `<h1>${e(content.H1)}</h1>`,
    `<p>${e(content.INTRO)}</p>`,
    '<h2>من الترابيزة للمطبخ في تلات خطوات</h2>',
    ...content.STEPS.map(([t, d], i) => `<h3>${e(`${i + 1}. ${t}`)}</h3><p>${e(d)}</p>`),
    '<h2>كل حاجة في الكافيه قدامك</h2>',
    `<ul>${content.FEATURES.map((f) => `<li>${e(f)}</li>`).join('')}</ul>`,
    '<h2>سعر واضح، من غير مفاجآت</h2>',
    `<p>${e(content.PRICE_NOTE)} ${e(priceLine)}</p>`,
    '<h2>أسئلة بتتسأل كتير</h2>',
    `<dl>${content.FAQS.map(([q, a]) => `<dt>${e(q)}</dt><dd>${e(a)}</dd>`).join('')}</dl>`,
    '<h2>ابدأ من هنا</h2>',
    '<ul>',
    `<li>${link('/?signup=1', 'تسجيل حساب جديد لكافيهك')}</li>`,
    `<li>${link('/dash', 'دخول الكافيهات')}</li>`,
    demoSlug ? `<li>${link(`/${demoSlug}`, 'افتح منيو تجريبي على موبايلك')}</li>` : '',
    `<li>${link('/privacy', 'سياسة الخصوصية')}</li>`,
    `<li>${link('/terms', 'الشروط والأحكام')}</li>`,
    '</ul>',
    cafesList(base, shops),
    supportWhatsapp
      ? `<p>للتواصل مع المبيعات على واتساب: <a href="https://wa.me/${e(supportWhatsapp)}">${e(supportWhatsapp)}</a></p>`
      : '',
    '</main>',
  ].filter(Boolean);
  return parts.join('\n');
}

/** رأس الصفحات القانونية: عنوان ووصف وcanonical بلا تكرار نصها في الخادم */
function legalHead(base, kind) {
  const c = content.LEGAL[kind];
  if (!c) return null;
  return renderHead({
    title: c.title,
    description: c.description,
    url: base ? `${base}/${kind}` : null,
    image: defaultImage(base),
    lang: 'ar',
  });
}

/**
 * نص صفحة منيو المحل للزاحف: h1 باسم المحل، ثم h2 لكل قسم وأصنافه بأسعاره،
 * ورابط رجوع للمنصة. نفس بيانات المنيو التي يراها الزبون، بلا أي كتابة.
 */
function shopBody(menu, { base = '' } = {}) {
  const shop = menu.shop || {};
  const e = esc;
  const items = Array.isArray(menu.items) ? menu.items : [];
  const cats = Array.isArray(menu.categories) ? menu.categories : [];
  const currency = shop.currency || 'EGP';
  const priceOf = (i) => (Number.isFinite(Number(i.price)) ? `${Number(i.price)} ${currency}` : '');
  const sections = cats.map((c) => {
    const rows = items.filter((i) => i.category_id === c.id);
    if (!rows.length) return '';
    return [
      `<h2>${e(c.name)}</h2>`,
      '<ul>',
      ...rows.map((i) => `<li>${e(i.name)}${priceOf(i) ? ` — ${e(priceOf(i))}` : ''}${i.description ? `. ${e(i.description)}` : ''}</li>`),
      '</ul>',
    ].join('\n');
  }).filter(Boolean);
  return [
    '<main id="seo-main">',
    `<h1>${e(shop.name || '')}</h1>`,
    shop.tagline ? `<p>${e(shop.tagline)}</p>` : '',
    shop.phone ? `<p>هاتف: ${e(shop.phone)}</p>` : '',
    ...sections,
    '<h2>عن المنصة</h2>',
    `<p>هذا المنيو يعمل بمنيو QR: ${base ? `<a href="${e(base)}/">` : ''}اعمل منيو لكافيهك ووصلك الطلبات على اللوحة${base ? '</a>' : ''}.</p>`,
    '</main>',
  ].filter(Boolean).join('\n');
}

/** روابط داخلية من صفحة الهبوط إلى الكافيهات الحية */
function cafesList(base, shops = []) {
  const rows = (Array.isArray(shops) ? shops : []).filter((sh) => sh && sh.slug);
  if (!rows.length) return '';
  return [
    '<h2>كافيهات على المنصة</h2>',
    '<ul>',
    ...rows.slice(0, 40).map((sh) => `<li><a href="${esc(base)}/${esc(sh.slug)}">${esc(sh.name || sh.slug)}</a></li>`),
    '</ul>',
  ].join('\n');
}

const BOT_UA = /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|whatsapp|telegram|twitter|slack|linkedin|discord|pinterest|embedly|skypeuripreview|vkshare|redditbot|applebot|bingpreview|google-inspectiontool/i;

module.exports = {
  esc,
  jsonForScript,
  baseUrl,
  loadTemplate,
  renderHead,
  inject,
  shopHead,
  landingHead,
  landingBody,
  shopBody,
  cafesList,
  legalHead,
  defaultImage,
  BOT_UA,
  _resetTemplateCache,
};
