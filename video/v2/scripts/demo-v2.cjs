// Isolated, in-memory demo for the v2 film. Never connects to production services.
// Two fictional cafés with realistic-looking but entirely invented data:
//   • ركن البُن  (/rokn-elbon)  — Arabic, EGP — the main journey
//   • Mocha Lane (/mocha-lane)  — English LTR, SAR — multi-shop / language / currency
// Run from the repository root after `npm run build`:  node video/v2/scripts/demo-v2.cjs
'use strict';
const path = require('path');
const root = path.resolve(__dirname, '../../..');
const express = require(path.join(root, 'node_modules/express'));
const { createApp } = require(path.join(root, 'server/app'));
const { createDB } = require(path.join(root, 'server/db'));
const { seedDemo } = require(path.join(root, 'server/seed'));
const { hashPassword } = require(path.join(root, 'server/lib/auth'));
const loyalty = require(path.join(root, 'server/services/loyalty'));

const env = { NODE_ENV: 'development', DB_ADAPTER: 'memory', MFA_ENFORCED: '0', ALLOW_PREVIEW_EMBED: '1' };
const PORT = Number(process.env.DEMO_PORT) || 8080;
const MIN = 60000, DAY = 86400000;
const photo = (n) => `/film-food/${n}.jpg`;

// Deterministic RNG so every capture run produces identical analytics.
let seed = 20261204;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];

async function wipeShop(db, shopId) {
  for (const c of ['categories', 'items', 'option_groups', 'options', 'orders']) {
    const rows = await db.query(c, [{ field: 'shop_id', value: shopId }]);
    for (const r of rows) await db.delete(c, r.id);
  }
}

async function buildMenu(db, shopId, prefix, menu, now) {
  const items = [];
  let cs = 0;
  for (const cat of menu) {
    const cid = `${prefix}cat_${++cs}`;
    await db.set('categories', cid, { shop_id: shopId, name: cat.ar, name_en: cat.en, sort_order: cs, created_at: now });
    let is = 0;
    for (const it of cat.items) {
      const iid = `${prefix}it_${it.key}`;
      await db.set('items', iid, {
        shop_id: shopId, category_id: cid, name: it.ar, name_en: it.en, description: it.desc || null,
        price: it.price, photo_url: it.photo ? photo(it.photo) : null, available: it.available !== false,
        stock_qty: it.stock ?? null, sort_order: ++is, created_at: now,
      });
      items.push({ id: iid, ...it });
      let gs = 0;
      for (const g of it.groups || []) {
        const gid = `${iid}_g${++gs}`;
        await db.set('option_groups', gid, { shop_id: shopId, item_id: iid, name: g.ar, name_en: g.en, selection: g.multi ? 'multi' : 'single', required: !g.multi, sort_order: gs, created_at: now });
        let os = 0;
        for (const [ar, en, delta] of g.opts) {
          await db.set('options', `${gid}_o${++os}`, { shop_id: shopId, group_id: gid, item_id: null, name: ar, name_en: en, price_delta: delta, sort_order: os });
        }
      }
    }
  }
  return items;
}

const SIZE = (m, l) => ({ ar: 'الحجم', en: 'Size', opts: [['وسط', 'Medium', 0], ['كبير', 'Large', m], ...(l ? [['جامبو', 'Jumbo', l]] : [])] });
const MILK = { ar: 'نوع اللبن', en: 'Milk', opts: [['لبن عادي', 'Regular', 0], ['لبن شوفان', 'Oat milk', 15], ['لبن لوز', 'Almond milk', 15]] };
const EXTRAS = { ar: 'إضافات', en: 'Extras', multi: true, opts: [['شوت إسبريسو زيادة', 'Extra shot', 12], ['كراميل', 'Caramel', 8], ['فانيليا', 'Vanilla', 8]] };

const ROKN_MENU = [
  { ar: 'قهوة ساخنة', en: 'Hot coffee', items: [
    { key: 'latte', ar: 'لاتيه', en: 'Latte', price: 55, photo: 'latte', desc: 'إسبريسو مزدوج ولبن مبخّر ناعم', groups: [SIZE(10), MILK, EXTRAS] },
    { key: 'cappuccino', ar: 'كابتشينو', en: 'Cappuccino', price: 50, photo: 'cappuccino', desc: 'رغوة كثيفة ورشة كاكاو', groups: [SIZE(10), MILK] },
    { key: 'turkish', ar: 'قهوة تركي', en: 'Turkish coffee', price: 35, photo: 'turkish', desc: 'محوّجة ومحضّرة على الرمل', groups: [{ ar: 'السكر', en: 'Sugar', opts: [['سادة', 'No sugar', 0], ['مظبوط', 'Medium', 0], ['زيادة', 'Sweet', 0]] }] },
  ] },
  { ar: 'مشروبات باردة', en: 'Cold drinks', items: [
    { key: 'iced_latte', ar: 'آيس لاتيه', en: 'Iced latte', price: 65, photo: 'iced-latte', groups: [SIZE(12), MILK, EXTRAS] },
    { key: 'mango', ar: 'عصير مانجو فريش', en: 'Fresh mango', price: 60, photo: 'mango', stock: 6, groups: [SIZE(15)] },
    { key: 'mojito', ar: 'موهيتو نعناع', en: 'Mint mojito', price: 55, photo: 'mojito', groups: [SIZE(10)] },
  ] },
  { ar: 'شاي وأعشاب', en: 'Tea', items: [
    { key: 'mint_tea', ar: 'شاي بالنعناع', en: 'Mint tea', price: 25, photo: 'mint-tea' },
  ] },
  { ar: 'حلويات ومخبوزات', en: 'Desserts & bakery', items: [
    { key: 'kunafa', ar: 'كنافة بالمانجو', en: 'Mango kunafa', price: 85, photo: 'kunafa', desc: 'كنافة مقرمشة بالقشطة والمانجو' },
    { key: 'cheesecake', ar: 'تشيز كيك فراولة', en: 'Strawberry cheesecake', price: 90, photo: 'cheesecake' },
    { key: 'croissant', ar: 'كرواسون شوكولاتة', en: 'Chocolate croissant', price: 45, photo: 'croissant', stock: 3 },
  ] },
];

const MOCHA_MENU = [
  { ar: 'إسبريسو بار', en: 'Espresso bar', items: [
    { key: 'flat_white', ar: 'فلات وايت', en: 'Flat white', price: 18, photo: 'latte', groups: [MILK] },
    { key: 'cappuccino', ar: 'كابتشينو', en: 'Cappuccino', price: 16, photo: 'cappuccino', groups: [SIZE(3), MILK] },
  ] },
  { ar: 'باردة', en: 'Iced', items: [
    { key: 'iced_latte', ar: 'آيس لاتيه', en: 'Iced latte', price: 19, photo: 'iced-latte', groups: [SIZE(4), EXTRAS] },
    { key: 'mojito', ar: 'موهيتو', en: 'Virgin mojito', price: 17, photo: 'mojito' },
  ] },
  { ar: 'مخبوزات', en: 'Bakery', items: [
    { key: 'croissant', ar: 'كرواسون', en: 'Pain au chocolat', price: 12, photo: 'croissant' },
    { key: 'cheesecake', ar: 'تشيز كيك', en: 'Cheesecake', price: 22, photo: 'cheesecake' },
  ] },
];

function line(it, qty, opt) {
  const delta = opt ? opt[2] : 0;
  return { item_id: it.id, name: it.ar, name_en: it.en, qty, unit_price: it.price + delta, options: opt ? [{ group_name: 'الحجم', option_name: opt[0], price_delta: delta }] : [], line_total: (it.price + delta) * qty };
}

async function seedFilm(db) {
  await seedDemo(db);
  const now = Date.now();

  // ---- Users: fictional emails only ----
  await db.set('users', 'user_owner_nile', { email: 'owner@rokn-elbon.demo', password_hash: hashPassword('film-demo-2026'), role: 'owner', created_at: now });
  await db.set('users', 'user_staff_nile', { email: 'cashier@rokn-elbon.demo', password_hash: hashPassword('film-demo-2026'), role: 'staff', created_at: now });
  await db.set('users', 'user_owner_burger', { email: 'owner@mocha-lane.demo', password_hash: hashPassword('film-demo-2026'), role: 'owner', created_at: now });

  // ---- Café 1: ركن البُن ----
  const rokn = 'shop_nile';
  await wipeShop(db, rokn);
  const prev = await db.get('shops', rokn);
  await db.set('shops', rokn, {
    ...prev, slug: 'rokn-elbon', name: 'ركن البُن', phone: '01000000000', menu_language: 'ar', table_count: 12,
    currency: 'EGP', brand_color: '#9a5b2c', default_eta_minutes: 10, tax_percent: 0,
    receipt_note: 'شكرًا لزيارتك ركن البُن — نورتنا', created_at: now - 40 * DAY, trial_ends_at: now - 33 * DAY, paid_until: now + 26 * DAY,
    social: { instagram: 'https://instagram.com/', facebook: 'https://facebook.com/', tiktok: 'https://tiktok.com/', google_maps: 'https://maps.google.com/' },
    loyalty: loyalty.normalizeConfig({ enabled: true, points_per_unit: 0.5, redeem_value: 0.5, max_percent: 20 }),
  });
  const ri = await buildMenu(db, rokn, 'r', ROKN_MENU, now);
  const R = Object.fromEntries(ri.map((i) => [i.key, i]));

  // Live board: one order per state (the film's "new" order is placed live during capture).
  const order = (id, shop, table, status, items, note, minAgo, extra = {}) => db.set('orders', id, {
    shop_id: shop, table_number: table, note: note || '', total: items.reduce((s, i) => s + i.line_total, 0), status,
    eta_minutes: null, accepted_at: null, created_at: now - minAgo * MIN, items, ...extra,
  });
  await order('ord_1041', rokn, 4, 'preparing', [line(R.cappuccino, 2), line(R.croissant, 2)], '', 9, { eta_minutes: 10, accepted_at: now - 7 * MIN });
  await order('ord_1042', rokn, 9, 'preparing', [line(R.mango, 1, ['كبير', 'Large', 15]), line(R.cheesecake, 1)], 'من غير تلج لو سمحت', 6, { eta_minutes: 12, accepted_at: now - 5 * MIN });
  await order('ord_1043', rokn, 2, 'ready', [line(R.turkish, 2), line(R.mint_tea, 1)], '', 16, { eta_minutes: 8, accepted_at: now - 14 * MIN });

  // Discounts + branches through the real services (validation included).
  const discounts = require(path.join(root, 'server/services/discounts'));
  const branches = require(path.join(root, 'server/services/branches'));
  await discounts.create(db, rokn, { code: 'AHLAN15', type: 'percent', value: 15, max_uses: 100, min_total: 100 });
  await discounts.create(db, rokn, { code: 'STUDENT', type: 'fixed', value: 20, max_uses: 50 });
  await branches.create(db, rokn, { name: 'فرع المعادي', address: 'شارع 9، المعادي', phone: '01000000002' });
  await branches.create(db, rokn, { name: 'فرع مدينة نصر', address: 'عباس العقاد', phone: '01000000003' });

  // 14 days of history for analytics (invented, deterministic).
  const pool = [R.latte, R.cappuccino, R.turkish, R.iced_latte, R.mango, R.mojito, R.mint_tea, R.kunafa, R.cheesecake, R.croissant];
  let n = 0;
  for (let d = 14; d >= 1; d--) {
    const count = 14 + Math.floor(rnd() * 12) + (d % 7 === 2 || d % 7 === 3 ? 10 : 0);
    for (let k = 0; k < count; k++) {
      const hour = pick([9, 10, 11, 13, 16, 17, 18, 19, 19, 20, 20, 21, 21, 22]);
      const at = now - d * DAY + (hour - 12) * 60 * MIN + Math.floor(rnd() * 50) * MIN;
      const items = [line(pick(pool), 1 + Math.floor(rnd() * 2))];
      if (rnd() > 0.45) items.push(line(pick(pool), 1));
      await order(`r_hist_${++n}`, rokn, 1 + Math.floor(rnd() * 12), 'done', items, '', 0, { created_at: at, accepted_at: at + 2 * MIN, eta_minutes: 10, payment_method: pick(['cash', 'cash', 'card', 'instapay', 'wallet']), ...(rnd() > 0.4 ? { rating: { stars: pick([5, 5, 5, 4, 4, 3]), created_at: at + 40 * MIN } } : {}) });
    }
  }

  // ---- Café 2: Mocha Lane (English, SAR) ----
  const mocha = 'shop_burger';
  await wipeShop(db, mocha);
  const prevM = await db.get('shops', mocha);
  await db.set('shops', mocha, {
    ...prevM, slug: 'mocha-lane', name: 'Mocha Lane', phone: '01000000001', menu_language: 'en', table_count: 8,
    currency: 'SAR', brand_color: '#7c3aed', theme: 'dark', created_at: now - 3 * DAY, trial_ends_at: now + 4 * DAY,
  });
  await buildMenu(db, mocha, 'm', MOCHA_MENU, now);

  await db.set('platform_settings', 'default', { monthly_price: 399, payment_instructions: 'حوّل الاشتراك على InstaPay أو فودافون كاش، ثم ابعت صورة التحويل للدعم على واتساب.', updated_at: now });
  console.log(`Film seed ready: ${ri.length} items, ${n} history orders`);
}

const db = createDB(env);
db.seeded = true;
db.ready = seedFilm(db);
const { app } = createApp({ env, db, seed: false });
// Serve food photos same-origin so the product's CSP keeps working.
app.use('/film-food', express.static(path.join(__dirname, '../assets/food')));
app.use(express.static(path.join(root, 'client/dist')));
app.get(/.*/, (req, res) => res.sendFile(path.join(root, 'client/dist/index.html')));
db.ready.then(() => app.listen(PORT, '0.0.0.0', () => console.log(`Film demo :${PORT}`)));
