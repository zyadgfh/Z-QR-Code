import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER, BURGER_OWNER } from './helpers.mjs';

const LINKS = {
  facebook: 'https://facebook.com/nilecafe',
  instagram: 'https://instagram.com/nilecafe',
  whatsapp: 'https://wa.me/201000000000',
  google_maps: 'https://maps.app.goo.gl/nilecafe',
};

test('الحضور الرقمي: صاحب المحل يضيف روابطه ويظهر للزبائن في المنيو العام — والروابط غير الصالحة تُرفض', async () => {
  const { base } = await startServer();
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // إضافة روابط
  const put = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: LINKS } });
  assert.equal(put.status, 200);
  assert.equal(put.json.social.facebook, 'https://facebook.com/nilecafe');

  // الملخص يعيدها + المنيو العام يعرضها للزبائن
  const sum = await api(base, '/api/shop/summary', { token: ownerT });
  assert.equal(sum.json.shop.social.google_maps, 'https://maps.app.goo.gl/nilecafe');
  const menu = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu.json.shop.social.instagram, 'https://instagram.com/nilecafe');

  // تعديل حقل وحذف آخر ('' يحذف)
  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: { ...LINKS, instagram: '', tiktok: 'https://tiktok.com/@nile' } } });
  const menu2 = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu2.json.shop.social.instagram, undefined);
  assert.equal(menu2.json.shop.social.tiktok, 'https://tiktok.com/@nile');

  // رفض رابط غير صالح (ليس http) وحقل غير معروف
  const bad = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: { facebook: 'javascript:alert(1)' } } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'INVALID_SOCIAL');
  const badKey = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: { metaverse: 'https://x.com' } } });
  assert.equal(badKey.status, 400);
  assert.equal(badKey.json.error.code, 'INVALID_SOCIAL');

  // مسح الكل بـ null
  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: null } });
  const menu3 = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu3.json.shop.social, null);
});

test('تقييم جوجل: بلا مفتاح Places يبقى التعطيل صامتًا (200 وnull) — ومعرف المكان يُحفظ ويُعرض في الملخص', async () => {
  const { base } = await startServer();
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { google_place_id: 'ChIJnilecafe123' } });
  const sum = await api(base, '/api/shop/summary', { token: ownerT });
  assert.equal(sum.json.shop.google_place_id, 'ChIJnilecafe123');

  // بلا GOOGLE_PLACES_API_KEY → null صامت (وليس خطأ)
  const gr = await api(base, '/api/public/shops/nile-cafe/google-rating');
  assert.equal(gr.status, 200);
  assert.equal(gr.json.rating, null);
  assert.equal(gr.json.reviews, null);

  // محل غير موجود → 404
  const nf = await api(base, '/api/public/shops/no-such-shop/google-rating');
  assert.equal(nf.status, 404);

  // معرف طويل جدًا → 400
  const bad = await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { google_place_id: 'x'.repeat(201) } });
  assert.equal(bad.status, 400);
});

test('العزل: روابط محل لا تمس محلًا آخر — كل صاحب يعدل محلّه فقط', async () => {
  const { base } = await startServer();
  const nileT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const burgerT = await login(base, BURGER_OWNER.email, BURGER_OWNER.password);

  await api(base, '/api/shop/settings', { token: nileT, method: 'PUT', body: { social: LINKS } });
  await api(base, '/api/shop/settings', { token: burgerT, method: 'PUT', body: { social: { facebook: 'https://facebook.com/burgerspot' } } });

  const nile = await api(base, '/api/public/shops/nile-cafe/menu');
  const burger = await api(base, '/api/public/shops/burger-spot/menu');
  assert.equal(nile.json.shop.social.facebook, 'https://facebook.com/nilecafe');
  assert.equal(burger.json.shop.social.facebook, 'https://facebook.com/burgerspot');
  assert.equal(burger.json.shop.social.google_maps, undefined); // لم يتأثر برابط النيل
});
