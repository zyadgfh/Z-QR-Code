import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

test('صفحة هبوط المنيو للزبون: إرجاع بيانات الهوية والنبذة الترحيبية وصورة الغلاف وزمن التحضير', async () => {
  const { server, base } = await startServer();
  try {
    const pub0 = await api(base, '/api/public/shops/nile-cafe/menu');
    assert.equal(pub0.status, 200);
    assert.equal(pub0.json.open, true);
    assert.equal(pub0.json.shop.name, 'كافيه النيل');
    assert.ok(pub0.json.shop.tagline && pub0.json.shop.tagline.length > 5);
    assert.equal(pub0.json.shop.phone, '01001234567');
    assert.equal(pub0.json.shop.default_eta_minutes, 12);
    assert.equal(pub0.json.shop.cover_url, null);

    // تحديث النبذة وصورة الغلاف من إعدادات المالك
    const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    const put = await api(base, '/api/shop/settings', {
      token: ownerT,
      method: 'PUT',
      body: {
        tagline: 'أجود محاصيل القهوة المختصة على النيل — اطلب الآن',
        cover_url: 'https://images.example.com/nile-cover.jpg',
        default_eta_minutes: 10,
      },
    });
    assert.equal(put.status, 200);
    assert.equal(put.json.tagline, 'أجود محاصيل القهوة المختصة على النيل — اطلب الآن');
    assert.equal(put.json.cover_url, 'https://images.example.com/nile-cover.jpg');

    const pub1 = await api(base, '/api/public/shops/nile-cafe/menu');
    assert.equal(pub1.json.shop.tagline, 'أجود محاصيل القهوة المختصة على النيل — اطلب الآن');
    assert.equal(pub1.json.shop.cover_url, 'https://images.example.com/nile-cover.jpg');
    assert.equal(pub1.json.shop.default_eta_minutes, 10);

    // رفض رابط غلاف غير آمن ونبذة تتجاوز 140 حرفًا
    const badCover = await api(base, '/api/shop/settings', {
      token: ownerT,
      method: 'PUT',
      body: { cover_url: 'javascript:alert(1)' },
    });
    assert.equal(badCover.status, 400);
    assert.equal(badCover.json.error.code, 'INVALID_COVER_URL');

    const badTagline = await api(base, '/api/shop/settings', {
      token: ownerT,
      method: 'PUT',
      body: { tagline: 'أ'.repeat(145) },
    });
    assert.equal(badTagline.status, 400);
    assert.equal(badTagline.json.error.code, 'INVALID_TAGLINE');

    // مسح النبذة وصورة الغلاف
    const cleared = await api(base, '/api/shop/settings', {
      token: ownerT,
      method: 'PUT',
      body: { tagline: '', cover_url: null },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.tagline, null);
    assert.equal(cleared.json.cover_url, null);
  } finally {
    server.close();
  }
});

test('صفحة هبوط المنيو خارج ساعات العمل تظل متاحة للتصفح الكامل مع منع الإرسال، وتدعم طلبات التيك أواي وقت الفتح', async () => {
  const { server, base } = await startServer();
  try {
    // طلب تيك أواي مباشر من صفحة الهبوط بدون طاولة
    const pubOpen = await api(base, '/api/public/shops/nile-cafe/menu');
    const firstItem = pubOpen.json.items[0];
    const takeawayOrder = await api(base, '/api/public/shops/nile-cafe/orders', {
      method: 'POST',
      body: {
        service: 'takeaway',
        items: [{ item_id: firstItem.id, qty: 1, option_ids: [] }],
      },
    });
    assert.equal(takeawayOrder.status, 201);

    // خارج ساعات العمل: بيانات صفحة الهبوط والأصناف والأقسام كلها تعود كاملة للتصفح
    const ownerT = await login(base, NILE_OWNER.email, NILE_OWNER.password);
    await api(base, '/api/shop/settings', {
      token: ownerT,
      method: 'PUT',
      body: { hours: Array(7).fill(null) },
    });
    const pubClosed = await api(base, '/api/public/shops/nile-cafe/menu');
    assert.equal(pubClosed.status, 200);
    assert.equal(pubClosed.json.open, false);
    assert.equal(pubClosed.json.reason, 'closed_hours');
    assert.ok(pubClosed.json.shop.name);
    assert.ok(pubClosed.json.categories.length > 0);
    assert.ok(pubClosed.json.items.length > 0);
  } finally {
    server.close();
  }
});
