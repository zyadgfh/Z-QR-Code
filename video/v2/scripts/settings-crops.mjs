import {browser} from '../../scripts/browser.mjs';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const out = path.resolve(here, '../assets/ui');
const base = 'http://127.0.0.1:8080';
const b = await browser(); const ctx = await b.newContext({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1.5, locale: 'ar-EG', reducedMotion: 'reduce'});
const fontDir = path.resolve(here, '../../node_modules/@fontsource/cairo/files');
const css = [400,600,700,800].flatMap(w=>['arabic','latin'].map(s=>`@font-face{font-family:'Cairo';font-weight:${w};src:url(https://fonts.gstatic.com/film/cairo-${s}-${w}-normal.woff2)format('woff2');unicode-range:${s==='arabic'?'U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFC,U+200C-200E':'U+0000-00FF,U+2000-206F,U+20AC,U+2212'}}`)).join('');
await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({contentType: 'text/css', body: css}));
await ctx.route('https://fonts.gstatic.com/film/**', r => r.fulfill({contentType: 'font/woff2', path: path.join(fontDir, r.request().url().split('/').pop())}));
const p = await ctx.newPage();
const r = await ctx.request.post(base + '/api/auth/login', {data: {email: 'owner@rokn-elbon.demo', password: 'film-demo-2026'}});
const {token} = await r.json();
await p.goto(base + '/dash/login'); await p.evaluate(t => localStorage.setItem('qm-token', t), token);
await p.goto(base + '/dash/settings'); await p.waitForTimeout(2500);
const heads = await p.locator('h2,h3').evaluateAll(els => els.map(e => e.textContent.trim()));
console.log(heads.join(' | '));
const want = {'بيانات الكافيه': 's-identity', 'السوشيال': 's-social', 'المظهر': 's-theme', 'الفروع': 's-branches', 'الولاء': 's-loyalty', 'الخصم': 's-discounts', 'العملة': 's-currency'};
for (const [k, f] of Object.entries(want)) {
  const h = p.locator('h2,h3', {hasText: k}).first();
  if (!await h.count()) { console.log('missing', k); continue; }
  const card = h.locator('xpath=ancestor::*[contains(@class,"group-card") or contains(@class,"rounded-")][1]');
  await card.scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
  await card.screenshot({path: path.join(out, f + '.png')}); console.log('ok', k);
}
await b.close();
