// منع التلاعب: الأسعار وطرق الدفع والسجلات — كل حاجة الخادم هو اللي بيتحقق منها،
// ومفيش رقم أو سعر ثابت في الكود. الاختبارات دي بتقفل الأبواب اللي ممكن حد يتلاعب منها.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, ADMIN, NILE_OWNER, NILE_STAFF } from './helpers.mjs';

const PNG = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32, n)]).toString('base64');
const proof = (n) => ({ filename: 'receipt.png', mime: 'image/png', base64: PNG(n) });

test('مفيش سعر افتراضي: تصفير الباقات بيمنع طلب الدفع بدل ما يخترع رقم', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const cleared = await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { plans: [] } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.monthly_price, null);

  const plan = await api(base, '/api/shop/branch-plan', { token: owner });
  assert.equal(plan.json.monthly_price, null);
  assert.deepEqual(plan.json.prices, {});

  const blocked = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: proof(1) } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'PRICE_NOT_SET');

  // الأدمن يحدد باقة → السعر يظهر فورًا في الداشبورد وفي طلب الدفع
  const set = await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { plans: [{ branches: 1, price: 450 }] } });
  assert.equal(set.status, 200);
  assert.equal(set.json.monthly_price, 450);
  assert.equal(set.json.price_2_branches, null);
  assert.equal((await api(base, '/api/shop/branch-plan', { token: owner })).json.monthly_price, 450);
  const req = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: proof(2) } });
  assert.equal(req.status, 201);
  assert.equal(req.json.amount, 450);
});

test('طرق دفع الاشتراك: السوبر أدمن بس، وأرقام التحويل مش بتتسرب للواجهة العامة', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  // المالك مش قادر يعدل طرق دفع المنصة
  const denied = await api(base, '/api/admin/settings', { token: owner, method: 'PUT', body: { payment_methods: [] } });
  assert.equal(denied.status, 403);

  const saved = await api(base, '/api/admin/settings', {
    token: admin,
    method: 'PUT',
    body: {
      payment_methods: [
        { id: 'instapay', kind: 'instapay', label_ar: 'انستاباي', label_en: 'InstaPay', values: ['01112223334', '01555667788'] },
        { id: 'vodafone', kind: 'wallet', label_ar: 'فودافون كاش', values: ['01099887766'], enabled: true },
        { id: 'bank', kind: 'other', label_ar: 'تحويل بنكي', values: ['EG380019000500000000263180002'], enabled: false },
      ],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.payment_methods.length, 3);
  assert.deepEqual(saved.json.payment_methods[0].values, ['01112223334', '01555667788']);

  // الواجهة العامة بتشوف الأسماء بس — مفيش أرقام تحويل ولا مبالغ
  const pub = await api(base, '/api/public/platform');
  assert.equal(pub.status, 200);
  const dump = JSON.stringify(pub.json);
  assert.equal(dump.includes('01112223334'), false);
  assert.equal(dump.includes('EG380019000500000000263180002'), false);
  assert.equal(pub.json.methods.some((m) => m.id === 'bank'), false, 'الطريقة المعطلة مش بتظهر');
  assert.equal(pub.json.settings_rev > 0, true);

  // طلب دفع بطريقة معطلة أو غير موجودة مرفوض
  const badMethod = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'bank', proof: proof(3) } });
  assert.equal(badMethod.status, 400);
  assert.equal(badMethod.json.error.code, 'METHOD_REQUIRED');

  // لقطة الطريقة على الطلب: تعديل الاسم بعدين مش بيغيّر الطلب القديم
  const created = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: proof(4) } });
  assert.equal(created.status, 201);
  await api(base, '/api/admin/settings', {
    token: admin,
    method: 'PUT',
    body: { payment_methods: [{ id: 'instapay', kind: 'instapay', label_ar: 'انستاباي جديد', values: ['01112223334'] }] },
  });
  const list = await api(base, '/api/shop/payment-requests', { token: owner });
  const mine = list.json.items.find((r) => r.id === created.json.id);
  assert.equal(mine.method_snapshot.label_ar, 'انستاباي');
});

test('طرق دفع الكاشير: المالك بيعدل، والكاشير محتاج صلاحية payments', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  // الكاشير يشوف القائمة (محتاجها في شاشة البيع) بس مايعدلهاش
  const read = await api(base, '/api/shop/payment-methods', { token: staff });
  assert.equal(read.status, 200);
  assert.equal(read.json.can_edit, false);

  const methods = [
    { id: 'cash', kind: 'cash', label_ar: 'كاش' },
    { id: 'instapay', kind: 'instapay', label_ar: 'انستاباي', values: ['01000000000'] },
    { id: 'talabat', kind: 'other', label_ar: 'تالبات' },
  ];
  const denied = await api(base, '/api/shop/payment-methods', { token: staff, method: 'PUT', body: { methods } });
  assert.equal(denied.status, 403);

  // لازم طريقة كاش واحدة على الأقل — عشان درج الوردية مايبقاش بلا مرجع
  const noCash = await api(base, '/api/shop/payment-methods', { token: owner, method: 'PUT', body: { methods: [{ id: 'instapay', kind: 'instapay', label_ar: 'انستاباي' }] } });
  assert.equal(noCash.status, 400);
  assert.equal(noCash.json.error.code, 'CASH_REQUIRED');

  const saved = await api(base, '/api/shop/payment-methods', { token: owner, method: 'PUT', body: { methods } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.methods.map((m) => m.id), ['cash', 'instapay', 'talabat']);

  // المالك يدّي الكاشير صلاحية payments → يقدر يعدل
  const staffList = await api(base, '/api/shop/staff', { token: owner });
  const staffArr = Array.isArray(staffList.json) ? staffList.json : staffList.json.items || [];
  const cashier = staffArr.find((s) => s.email === NILE_STAFF.email);
  assert.ok(cashier, 'الموظف موجود');
  const grant = await api(base, `/api/shop/staff/${cashier.id}/perms`, { token: owner, method: 'PUT', body: { payments: true } });
  assert.equal(grant.status, 200);
  assert.equal(grant.json.perms.payments, true);
  const allowed = await api(base, '/api/shop/payment-methods', { token: staff, method: 'PUT', body: { methods: methods.map((m) => ({ ...m, sort: m.id === 'talabat' ? 1 : 2 })) } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.json.methods[0].id, 'talabat');

  // كل تعديل بيتسجل في الأوديت مع قبل/بعد
  const logs = await db.query('audit_log', [{ field: 'shop_id', value: 'shop_nile' }]);
  const entry = logs.filter((l) => l.action === 'shop.payment_methods').sort((a, b) => b.created_at - a.created_at)[0];
  assert.ok(entry, 'فيه سجل تعديل لطرق الدفع');
  assert.ok(entry.before && entry.after, 'السجل فيه قبل وبعد');
  assert.equal(JSON.parse(entry.after)[0].id, 'talabat');
});

test('الطلب بياخد لقطة طريقة الدفع، وطريقة غير مسجلة مرفوضة', async () => {
  const { base, db } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const staff = await login(base, NILE_STAFF.email, NILE_STAFF.password);

  await api(base, '/api/shop/payment-methods', {
    token: owner,
    method: 'PUT',
    body: { methods: [{ id: 'cash', kind: 'cash', label_ar: 'كاش' }, { id: 'instapay', kind: 'instapay', label_ar: 'انستاباي' }] },
  });

  // طريقة مش موجودة في قائمة المحل = مرفوضة (مش بنثق في الواجهة)
  const fake = await api(base, '/api/shop/orders/pos', {
    token: staff,
    method: 'POST',
    body: { payment_method: 'free-money', items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(fake.status, 400);
  assert.equal(fake.json.error.code, 'INVALID_PAYMENT_METHOD');

  const ok = await api(base, '/api/shop/orders/pos', {
    token: staff,
    method: 'POST',
    body: { payment_method: 'instapay', items: [{ item_id: 'nit_tea', qty: 1, option_ids: [] }] },
  });
  assert.equal(ok.status, 201);
  const stored = await db.get('orders', ok.json.id);
  assert.equal(stored.payment_method, 'instapay');
  assert.equal(stored.payment_kind, 'instapay');
  assert.equal(stored.payment_snapshot.label_ar, 'انستاباي');

  // المالك يغيّر اسم الطريقة → الطلب القديم محتفظ بلقطته
  await api(base, '/api/shop/payment-methods', {
    token: owner,
    method: 'PUT',
    body: { methods: [{ id: 'cash', kind: 'cash', label_ar: 'كاش' }, { id: 'instapay', kind: 'instapay', label_ar: 'انستاباي فوري' }] },
  });
  const after = await db.get('orders', ok.json.id);
  assert.equal(after.payment_snapshot.label_ar, 'انستاباي');
});

test('نفس إثبات الدفع مايتقبلش مرتين، والمبلغ الجاي من الواجهة لازم يطابق المحسوب', async () => {
  const { base } = await startServer();
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const wrongAmount = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', amount: 100, proof: proof(5) } });
  assert.equal(wrongAmount.status, 400);
  assert.equal(wrongAmount.json.error.code, 'AMOUNT_MISMATCH');

  const first = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: proof(6) } });
  assert.equal(first.status, 201);
  const dup = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { method_id: 'instapay', proof: proof(6) } });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, 'PROOF_REUSED');
});

test('mark-paid بدون سعر محدد بيرفض بدل ما يخترع رقم', async () => {
  const { base } = await startServer();
  const admin = await login(base, ADMIN.email, ADMIN.password);
  await api(base, '/api/admin/settings', { token: admin, method: 'PUT', body: { plans: [] } });
  const paid = await api(base, '/api/admin/shops/shop_nile/mark-paid', { token: admin, method: 'POST', body: { months: 1 } });
  assert.equal(paid.status, 400);
  assert.equal(paid.json.error.code, 'PRICE_NOT_SET');
});

test('ترحيل الإعدادات القديمة: أسعار 399/599/799 وطريقة دفع واحدة تفضل شغالة بعد النشر', async () => {
  const { base, db } = await startServer();
  // وثيقة إنتاج قديمة: أسعار كأرقام منفصلة + تعليمات فيها الأرقام، من غير plans/methods
  await db.set('platform_settings', 'default', {
    monthly_price: 399,
    price_2_branches: 599,
    price_3_branches: 799,
    payment_instructions: 'حوّل على 01001234567',
    updated_at: Date.now(),
  });
  const owner = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const plan = await api(base, '/api/shop/branch-plan', { token: owner });
  assert.equal(plan.json.monthly_price, 399);
  assert.deepEqual(plan.json.prices, { 1: 399, 2: 599, 3: 799 });

  const pub = await api(base, '/api/public/platform');
  assert.deepEqual(pub.json.plans, [
    { branches: 1, price: 399 },
    { branches: 2, price: 599 },
    { branches: 3, price: 799 },
  ]);
  assert.equal(pub.json.methods.length, 1);
  assert.equal(pub.json.methods[0].id, 'legacy');

  // طريقة واحدة بس مفعّلة → الطلب بيمشي من غير اختيار، واللقطة بتتسجل
  const req = await api(base, '/api/shop/payment-requests', { token: owner, method: 'POST', body: { proof: proof(7) } });
  assert.equal(req.status, 201);
  assert.equal(req.json.amount, 399);
  assert.equal(req.json.method_snapshot.label_ar, 'الطريقة المعتادة');

  // والأدمن يقدر يسجل الدفع بالسعر القديم
  const admin = await login(base, ADMIN.email, ADMIN.password);
  const paid = await api(base, '/api/admin/shops/shop_nile/mark-paid', { token: admin, method: 'POST', body: { months: 1 } });
  assert.equal(paid.status, 200);
});
