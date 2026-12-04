// Captures real product screens from the ISOLATED local film demo (video/v2/scripts/demo-v2.cjs).
// Never point this at production: it places a real test order and moves it through every state.
import {browser} from '../../scripts/browser.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../assets/ui');
await fs.mkdir(out, {recursive: true});
const base = process.env.DEMO_URL || 'http://127.0.0.1:8080';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const b = await browser();
const log = [];
const PHONE = {viewport: {width: 430, height: 932}, deviceScaleFactor: 2, locale: 'ar-EG', reducedMotion: 'reduce', hasTouch: true, isMobile: true};
const DESK = {viewport: {width: 1440, height: 900}, deviceScaleFactor: 1.5, locale: 'ar-EG', reducedMotion: 'reduce'};
const customer = await b.newContext(PHONE);
const owner = await b.newContext(DESK);
// The product loads Cairo from Google Fonts; the sandbox is offline, so serve the same
// family from the pinned @fontsource/cairo package to reproduce the real look.
const fontDir = path.resolve(here, '../../node_modules/@fontsource/cairo/files');
const fontCss = [400, 600, 700, 800].flatMap((w) => [
  ['arabic', 'U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC'],
  ['latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
].map(([sub, range]) => `@font-face{font-family:'Cairo';font-style:normal;font-weight:${w};font-display:block;src:url(https://fonts.gstatic.com/film/cairo-${sub}-${w}-normal.woff2) format('woff2');unicode-range:${range};}`)).join('\n');
for (const ctx of [customer, owner]) {
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({contentType: 'text/css', body: fontCss}));
  await ctx.route('https://fonts.gstatic.com/film/**', (r) => r.fulfill({contentType: 'font/woff2', path: path.join(fontDir, r.request().url().split('/').pop())}));
}
const c = await customer.newPage();
const d = await owner.newPage();
const wait = (p, ms = 900) => p.waitForTimeout(ms);
async function shot(p, name, {full = false, clip} = {}) {
  await wait(p, 700);
  if (!only || only.includes(name)) await p.screenshot({path: path.join(out, `${name}.png`), fullPage: full, clip});
  const text = (await p.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 600);
  log.push({name, url: p.url().replace(base, ''), capturedAt: new Date().toISOString(), viewport: p.viewportSize(), text});
  console.log(`ok ${name}  ${text.slice(0, 160)}`);
}
const buttons = async (p) => console.log('   BUTTONS:', (await p.getByRole('button').allTextContents()).map((s) => s.trim()).filter(Boolean).join(' · ').slice(0, 900));

// ---- Owner session (token in localStorage, same as the real login form stores it) ----
const login = async (ctx, page, email) => {
  const r = await ctx.request.post(base + '/api/auth/login', {data: {email, password: 'film-demo-2026'}});
  const {token} = await r.json(); if (!token) throw Error('demo login failed');
  await page.goto(base + '/dash/login'); await page.evaluate((t) => localStorage.setItem('qm-token', t), token);
};
await login(owner, d, 'owner@rokn-elbon.demo');

const step = process.env.STEP || 'all';
const run = (s) => step === 'all' || step.split(',').includes(s);

if (run('customer')) {
  await c.goto(base + '/rokn-elbon/t/7'); await wait(c, 1500);
  await shot(c, 'c01-menu');
  await c.getByRole('button', {name: /^لاتيه/}).first().click(); await wait(c);
  await shot(c, 'c02-item-sheet');
  await c.getByRole('button', {name: /^كبير/}).click();
  await c.getByRole('button', {name: /^لبن شوفان/}).click();
  await c.getByRole('button', {name: /^كراميل/}).click();
  await shot(c, 'c03-item-options');
  await c.getByRole('button', {name: /أضف للسلة/}).click(); await wait(c);
  await shot(c, 'c04-menu-cartbar');
  await c.getByRole('button', {name: /^كنافة بالمانجو/}).first().click(); await wait(c);
  await shot(c, 'c05-kunafa-sheet');
  await c.getByRole('button', {name: /أضف للسلة/}).click(); await wait(c);
  await shot(c, 'c06-menu-cartbar2'); await buttons(c);
  await c.goto(base + '/rokn-elbon/cart?t=7'); await wait(c, 1200);
  await shot(c, 'c07-cart'); await buttons(c);
  await c.locator('textarea').fill('الترابيزة اللي جنب الشباك لو سمحت');
  await c.getByRole('button', {name: /^10$/}).click();
  await shot(c, 'c08-cart-filled');
  // Slide-to-send gesture (RTL: drag the knob toward the left edge).
  const send = c.getByRole('button', {name: /إرسال الطلب/});
  const box = await send.boundingBox();
  console.log('   send box', JSON.stringify(box));
  const y = box.y + box.height / 2;
  await c.mouse.move(box.x + box.width / 2, y); await c.mouse.down();
  await c.mouse.move(215, y, {steps: 12});
  await shot(c, 'c09-slide-mid');
  await c.mouse.move(12, y, {steps: 18}); await c.mouse.up();
  await c.waitForURL(/\/o\//, {timeout: 8000});
  await wait(c, 1500);
  await shot(c, 'c10-status-new'); await buttons(c);
  await fs.writeFile(path.join(out, 'order-id.txt'), c.url().split('/o/')[1].split('?')[0]);
}

if (run('dash-order')) {
  const orderId = (await fs.readFile(path.join(out, 'order-id.txt'), 'utf8')).trim();
  await c.goto(base + '/rokn-elbon/o/' + orderId); await wait(c, 1200);
  await d.goto(base + '/dash'); await wait(d, 2000);
  const snd = d.getByRole('button', {name: /فعّل صوت التنبيه/}).first();
  if (await snd.count()) { await snd.click(); await wait(d, 600); }
  await shot(d, 'd01-orders-new'); await buttons(d);
  await d.getByRole('button', {name: /قبول الطلب/}).first().click(); await wait(d);
  await d.locator('input[type=number]').fill('10');
  await shot(d, 'd02-accept-modal');
  await d.getByRole('button', {name: /تأكيد القبول/}).click(); await wait(d, 1500);
  await shot(d, 'd03-orders-preparing');
  await wait(c, 3500); await c.reload(); await wait(c, 1800);
  await shot(c, 'c11-status-preparing');
  // waiter call from the table
  await c.getByRole('button', {name: 'نداء النادل'}).first().click(); await wait(c, 1500);
  await shot(c, 'c12-waiter-called');
  await d.reload(); await wait(d, 2500);
  await shot(d, 'd04-waiter-call');
  const ack = d.getByRole('button', {name: /قادم إليك/}).first();
  if (await ack.count()) { await ack.click(); await wait(d, 1200); }
  await wait(c, 3500);
  await shot(c, 'c13-waiter-coming');
  // chat
  await c.getByRole('button', {name: 'نداء النادل'}).last().click(); await wait(c);
  await c.getByPlaceholder(/اكتب رسالتك/).fill('ممكن مية ساقعة مع الطلب؟');
  await c.getByPlaceholder(/اكتب رسالتك/).press('Enter'); await wait(c, 1500);
  await shot(c, 'c14-chat-sent');
  await d.reload(); await wait(d, 2500);
  await d.locator('button', {hasText: 'طاولة 7'}).last().click(); await wait(d, 1200);
  await shot(d, 'd05-chat-open'); await buttons(d);
  await d.getByPlaceholder(/اكتب ردك/).fill('أكيد، جاية مع الطلب حالًا');
  await d.getByPlaceholder(/اكتب ردك/).press('Enter'); await wait(d, 1500);
  await shot(d, 'd06-chat-replied');
  await wait(c, 3500);
  await shot(c, 'c15-chat-reply');
  // ready + delivered through the same API the buttons call
  const tok = await d.evaluate(() => localStorage.getItem('qm-token'));
  const stage = (st) => d.request.post(`${base}/api/shop/orders/${orderId}/stage`, {headers: {authorization: 'Bearer ' + tok}, data: {stage: st}});
  await stage('ready'); await d.reload(); await wait(d, 2200);
  await shot(d, 'd07-orders-ready');
  await c.reload(); await wait(c, 1800);
  await shot(c, 'c16-status-ready');
  await stage('done'); await c.reload(); await wait(c, 1800);
  await shot(c, 'c17-status-done');
}
if (run('rate')) {
  const orderId = (await fs.readFile(path.join(out, 'order-id.txt'), 'utf8')).trim();
  await c.goto(base + '/rokn-elbon/o/' + orderId); await wait(c, 1800);
  const star = c.locator('[aria-label="5 / 5"]').first();
  await star.scrollIntoViewIfNeeded(); await star.click(); await wait(c, 600);
  await shot(c, 'c18-rating');
  await c.getByRole('button', {name: /إرسال التقييم/}).click(); await wait(c, 1200);
  await shot(c, 'c19-rated');
}
if (run('dash-tour')) {
  const go = async (u, ms = 2200) => { await d.goto(base + u); await wait(d, ms); };
  await go('/dash'); await shot(d, 't01-orders', {full: true});
  await go('/dash/kds'); await shot(d, 't02-kds'); await buttons(d);
  await go('/dash/display'); await shot(d, 't03-display');
  await go('/dash/pos'); await shot(d, 't04-pos'); await buttons(d);
  for (const n of [/^لاتيه/, /^لاتيه/, /^كرواسون/, /^تشيز كيك/]) {
    const b = d.getByRole('button', {name: n}).first();
    if (await b.count()) { await b.click(); await wait(d, 500);
      const add = d.getByRole('button', {name: /أضف|إضافة/}).last();
      if (await d.getByRole('dialog').count() && await add.count()) { await add.click(); await wait(d, 400); } }
  }
  const insta = d.getByRole('button', {name: /InstaPay/}).first(); if (await insta.count()) await insta.click();
  await shot(d, 't05-pos-cart'); await buttons(d);
  await go('/dash/menu'); await shot(d, 't06-menu', {full: true}); await buttons(d);
  for (const [name, file] of [[/استيراد CSV/, 't07-menu-csv'], [/استيراد من صورة/, 't08-menu-photo'], [/ترجمة المنيو/, 't09-menu-translate'], [/إضافة صنف/, 't10-menu-additem']]) {
    const b = d.getByRole('button', {name}).first();
    if (await b.count()) { await b.click(); await wait(d, 900); await shot(d, file); await d.keyboard.press('Escape'); await wait(d, 400); await go('/dash/menu', 1200); }
  }
  await go('/dash/tables'); await shot(d, 't11-tables', {full: true}); await buttons(d);
  for (const [name, file] of [[/بارز/, 't12-tables-bold'], [/مينيمال/, 't13-tables-minimal']]) {
    const b = d.getByRole('button', {name}).first(); if (await b.count()) { await b.click(); await wait(d, 900); await shot(d, file); }
  }
  await go('/dash/settings'); await shot(d, 't14-settings', {full: true}); await buttons(d);
  await go('/dash/staff'); await shot(d, 't15-staff', {full: true}); await buttons(d);
  await go('/dash/analytics', 3500); await shot(d, 't16-analytics', {full: true});
}

if (run('mocha')) {
  await c.goto(base + '/mocha-lane/t/3'); await wait(c, 1800);
  await shot(c, 'm01-mocha-menu');
  await c.getByRole('button', {name: /^Flat white/}).first().click(); await wait(c);
  await shot(c, 'm02-mocha-item');
  await c.keyboard.press('Escape');
  await c.goto(base + '/rokn-elbon/t/7'); await wait(c, 1500);
  await c.getByRole('button', {name: /^EN$/}).first().click(); await wait(c, 1200);
  await shot(c, 'm03-rokn-english');
  await c.getByRole('button', {name: /^ع$/}).first().click().catch(() => {});
  await c.goto(base + '/'); await wait(c, 1800); await shot(c, 'm04-landing-mobile');
  await d.goto(base + '/'); await wait(d, 2200); await shot(d, 'm05-landing-desk');
}

await fs.writeFile(path.join(out, `capture-log-${step}.json`), JSON.stringify(log, null, 2));
await b.close();
