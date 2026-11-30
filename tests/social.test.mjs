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
  assert.equal(menu.json.shop.social.google_maps, LINKS.google_maps);

  // تعديل حقل وحذف آخر ('' يحذف)
  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: { ...LINKS, instagram: '', tiktok: 'https://tiktok.com/@nile' } } });
  const menu2 = await api(base, '/api/public/shops/nile-cafe/menu');
  assert.equal(menu2.json.shop.social.instagram, undefined);
  assert.equal(menu2.json.shop.social.tiktok, 'https://tiktok.com/@nile');
  assert.equal(menu2.json.shop.social.google_maps, LINKS.google_maps);

  // تعديل رابط المكان ثم حذفه دون المساس بباقي الروابط
  const updatedLinks = { ...LINKS, google_maps: 'https://maps.google.com/?q=updated' };
  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: updatedLinks } });
  assert.equal((await api(base, '/api/public/shops/nile-cafe/menu')).json.shop.social.google_maps, updatedLinks.google_maps);
  await api(base, '/api/shop/settings', { token: ownerT, method: 'PUT', body: { social: { ...updatedLinks, google_maps: '' } } });
  const withoutMaps = (await api(base, '/api/public/shops/nile-cafe/menu')).json.shop.social;
  assert.equal(withoutMaps.google_maps, undefined);
  assert.equal(withoutMaps.facebook, LINKS.facebook);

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

test('إلغاء Google Places: حتى مع مفتاح ومعرف قديمين لا توجد طلبات للتقييم أو تحديث المعرف', async () => {
  const { base, db } = await startServer();
  const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await db.update('shops', 'shop_nile', { google_place_id: 'legacy-place' });
  const originalKey = process.env.GOOGLE_PLACES_API_KEY;
  const originalFetch = globalThis.fetch;
  const calls = [];
  process.env.GOOGLE_PLACES_API_KEY = 'legacy-key';
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error('Unexpected external fetch'); };
  try {
    const put = await api(base, '/api/shop/settings', {
      token: ownerT, method: 'PUT', body: { google_place_id: 'new-place', social: LINKS },
    });
    assert.equal(put.status, 200);
    assert.equal((await db.get('shops', 'shop_nile')).google_place_id, 'legacy-place');
    assert.equal((await api(base, '/api/shop/summary', { token: ownerT })).json.shop.google_place_id, undefined);
    const menu = await api(base, '/api/public/shops/nile-cafe/menu');
    assert.equal(menu.json.shop.social.google_maps, LINKS.google_maps);
    assert.equal((await api(base, '/api/public/shops/nile-cafe/google-rating')).status, 404);
    assert.deepEqual(calls, []);
  } finally {
    if (originalKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  }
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
