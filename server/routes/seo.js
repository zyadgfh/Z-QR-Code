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
      const entries = await memo(db, 'seo:sitemap', 60 * 60 * 1000, async () => {
        const rows = await db.query('shops', []);
        return rows
          .filter((s) => s.archived !== true && s.slug && !require('../lib/subscriptionState').isBlocked(shops.statusOf(s)))
          .map((s) => ({ slug: s.slug, lastmod: s.updated_at || s.created_at || null }))
          .sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
      });
      // lastmod يساعد جوجل يعيد الزحف بعد تعديل المنيو أو بيانات المحل
      const day = (ts) => {
        const n = Number(ts);
        if (!Number.isFinite(n) || n <= 0) return null;
        return new Date(n).toISOString().slice(0, 10);
      };
      const urls = [
        { loc: `${base}/`, lastmod: null },
        { loc: `${base}/privacy`, lastmod: null },
        { loc: `${base}/terms`, lastmod: null },
        ...entries.map((s) => ({ loc: `${base}/${encodeURIComponent(s.slug)}`, lastmod: day(s.lastmod) })),
      ];
      res.type('application/xml').set('cache-control', 'public, max-age=0, s-maxage=3600');
      res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${seo.esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`)
        .join('\n')}\n</urlset>\n`);
    } catch (err) {
      next(err);
    }
  });

  async function shopPage(req, res, next) {
    const slug = String(req.params.slug || '').toLowerCase();
    // ملفات الجذر (sw-menu.js وsw-push.js والأيقونة) مش محلات: على خادم مستقل المسار ده
    // كان بيرد عليها HTML قبل ما الملف الثابت يتخدم، فالمتصفح يرفض تسجيل الـworker.
    if (/\.(?:js|svg)$/.test(slug)) return next();
    const table = req.params.table || null;
    const base = seo.baseUrl(env, req);
    let status = 200;
    let head = null;
    let lang = 'ar';
    let menuForBody = null;
    if (isSlug(slug)) {
      try {
        const m = await memo(db, `seo:menu:${slug}`, 60 * 1000, () => menu.publicMenu(db, slug));
        if (m && m.shop && m.open !== false) {
          ({ head, lang } = seo.shopHead(m, base, { table }));
          // صفحة الترابيزة نسخة من المنيو: نفس الجسم، وcanonical يشير للمنيو
          menuForBody = m;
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
    if (!head) return res.send(template);
    // نص المنيو نفسه للزاحف بلا JavaScript (h1 باسم المحل + قسم لكل تصنيف) بدل رأس بلا جسم
    const body = menuForBody ? seo.shopBody(menuForBody, { base }) : null;
    return res.send(seo.inject(template, head, { lang, bodyHtml: body }));
  }

  /**
   * صفحة الهبوط للزواحف: على Vercel تُوجَّه للخادم من الزواحف فقط (vercel.json)،
   * وعلى خادم مستقل تخدم الجميع. الرأس والنص الاتنين من الخادم لأن محتوى الـSPA
   * لا يراه أي زاحف بلا JavaScript.
   */
  async function homePage(req, res, next) {
    try {
      const base = seo.baseUrl(env, req);
      const info = await memo(db, 'seo:home', 5 * 60 * 1000, async () => {
        const settings = await require('../services/admin').getSettings(db);
        const plans = Array.isArray(settings.plans) ? settings.plans : [];
        const one = plans.find((pl) => Number(pl.branches) === 1) || plans[0] || null;
        const rows = await db.query('shops', []);
        const live = rows
          .filter((sh) => sh.archived !== true && sh.slug && !require('../lib/subscriptionState').isBlocked(shops.statusOf(sh)))
          .sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
        return {
          price: one && Number.isFinite(Number(one.price)) ? Number(one.price) : null,
          demoSlug: live[0] ? live[0].slug : null,
          supportWhatsapp: String(settings.support_whatsapp || '').replace(/\D/g, '') || null,
          shops: live.map((sh) => ({ slug: sh.slug, name: sh.name || sh.slug })),
        };
      });
      const template = await seo.loadTemplate(env, { fetchImpl, req });
      const head = seo.landingHead(base, { price: info.price });
      const body = seo.landingBody({ base, demoSlug: info.demoSlug, price: info.price, supportWhatsapp: info.supportWhatsapp, shops: info.shops });
      res.set('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
      res.type('html');
      if (!template) {
        return res.send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" />${head}</head><body>${body}</body></html>`);
      }
      return res.send(seo.inject(template, head, { lang: 'ar', bodyHtml: body }));
    } catch (err) {
      next(err);
    }
  }

  /** الصفحات القانونية: عنوان ووصف وcanonical خاص بكل صفحة بدل عنوان الموقع الافتراضي */
  function legalPage(kind) {
    return async (req, res, next) => {
      try {
        const base = seo.baseUrl(env, req);
        const template = await seo.loadTemplate(env, { fetchImpl, req });
        const head = seo.legalHead(base, kind);
        res.set('cache-control', 'public, max-age=0, s-maxage=600');
        res.type('html');
        if (!template) return res.send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" />${head || ''}</head><body></body></html>`);
        return res.send(head ? seo.inject(template, head, { lang: 'ar' }) : template);
      } catch (err) {
        next(err);
      }
    };
  }

  // الترتيب مهم: الصفحات القانونية قبل /:slug حتى لا تُعامَل كاسم محل
  r.get('/', homePage);
  r.get('/privacy', legalPage('privacy'));
  r.get('/terms', legalPage('terms'));
  r.get('/:slug', shopPage);
  r.get('/:slug/t/:table', shopPage);
  return r;
};
