'use strict';

const express = require('express');
const seo = require('../lib/seo');
const { memo } = require('../lib/memo');
const { isSlug } = require('../lib/validate');

/**
 * مسارات SEO (PROP-12/13/14 + ARCH-08):
 * - /robots.txt و /sitemap.xml ديناميكيان (الدومين والمحلات النشطة).
 * - /:slug و /:slug/t/:table: index.html مع رأس خاص بالمحل. على Vercel تُوجَّه للزواحف فقط
 *   (vercel.json rewrites بشرط user-agent)، فالزبائن يبقون على الملف الثابت من الـ CDN بلا أي تكلفة إضافية.
 */
module.exports = function seoRoutes(ctx) {
  const { db, env = {} } = ctx;
  const fetchImpl = ctx.fetchImpl || globalThis.fetch;
  const r = express.Router();
  const shops = require('../services/shops');
  const menu = require('../services/menu');

  r.get('/robots.txt', (req, res) => {
    const base = seo.baseUrl(env, req);
    res.type('text/plain').set('cache-control', 'public, max-age=3600');
    res.send([
      'User-agent: *',
      'Allow: /',
      'Disallow: /dash',
      'Disallow: /admin',
      'Disallow: /api/',
      // بيانات المنيو تُجلب من هنا عند تصيير الصفحة؛ حجبها يجعل الصفحة فارغة للزاحف
      'Allow: /api/public/',
      'Disallow: /*/cart',
      'Disallow: /*/o/',
      base ? `Sitemap: ${base}/sitemap.xml` : '',
      '',
    ].filter((l, i, a) => l !== '' || i === a.length - 1).join('\n'));
  });

  r.get('/sitemap.xml', async (req, res, next) => {
    try {
      const base = seo.baseUrl(env, req);
      const slugs = await memo(db, 'seo:sitemap', 60 * 60 * 1000, async () => {
        const rows = await db.query('shops', []);
        return rows
          .filter((s) => s.archived !== true && s.slug && shops.statusOf(s) !== 'locked')
          .map((s) => s.slug)
          .sort();
      });
      const urls = [`${base}/`, `${base}/privacy`, `${base}/terms`, ...slugs.map((s) => `${base}/${encodeURIComponent(s)}`)];
      res.type('application/xml').set('cache-control', 'public, max-age=0, s-maxage=3600');
      res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${seo.esc(u)}</loc></url>`)
        .join('\n')}\n</urlset>\n`);
    } catch (err) {
      next(err);
    }
  });

  async function shopPage(req, res) {
    const slug = String(req.params.slug || '').toLowerCase();
    const table = req.params.table || null;
    const base = seo.baseUrl(env, req);
    let status = 200;
    let head = null;
    let lang = 'ar';
    if (isSlug(slug)) {
      try {
        const m = await memo(db, `seo:menu:${slug}`, 60 * 1000, () => menu.publicMenu(db, slug));
        if (m && m.shop && m.open !== false) {
          ({ head, lang } = seo.shopHead(m, base, { table }));
        } else if (m && m.shop) {
          // محل موقوف: يظهر للزائر لكنه لا يُفهرس
          head = seo.renderHead({ title: `${m.shop.name} | QR Menu`, description: m.shop.name, robots: 'noindex' });
        }
      } catch (err) {
        if (err && err.status === 404) {
          status = 404;
          head = seo.renderHead({ title: 'QR Menu', description: 'QR Menu', robots: 'noindex' });
        }
      }
    }
    const template = await seo.loadTemplate(env, { fetchImpl, req });
    res.set('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
    res.type('html').status(status);
    if (!template) {
      // لا قالب متاح (نادر): وثيقة مختصرة بالرأس نفسه تكفي للزواحف ومعاينات الروابط
      return res.send(`<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="UTF-8" />${head || ''}</head><body><a href="/${seo.esc(slug)}">${seo.esc(slug)}</a></body></html>`);
    }
    return res.send(head ? seo.inject(template, head, { lang }) : template);
  }

  r.get('/:slug', shopPage);
  r.get('/:slug/t/:table', shopPage);
  return r;
};
