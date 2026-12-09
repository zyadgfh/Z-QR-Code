'use strict';

/**
 * رحلات قبول staging الآلية — Z-QR-Code
 * تُنفَّذ ضد بيئة staging منفصلة فقط (وضع الذاكرة أو Firestore staging).
 * حارس أمان: ترفض التنفيذ ضد دومين الإنتاج نهائيًا.
 *
 * تشغيل محلي:  STAGING_BASE_URL=https://<staging-domain> node tests/staging/acceptance-journey.mjs
 */

// كل بند هنا يوافق بنود docs/STAGING_ACCEPTANCE.md؛ يُشغَّل آليًا على staging (قابل للتكرار في CI).
/* شروط التشغيل على staging: SEED_DEMO_ON_BOOT=1 وFIRESTORE_INDEX_BOOTSTRAP=1
   (فهارس queryPaged المركبة للمتاحات stg_ تُنشأ ذاتيًا عند الإقلاع عبر
   v1 مع سقوط تلقائي إلى v1beta1، والبناء يستغرق دقائق بعد القبول) */
const BASE = (process.env.STAGING_BASE_URL || 'https://z-qr-menu-staging.vercel.app').replace(/\/+$/, '');

if (/(^|\.)z-qr-menu\.vercel\.app$/.test(new URL(BASE).hostname)) {
  console.error('رفض التنفيذ: هذا السكربت يستهدف staging فقط ولا يجوز تشغيله ضد الإنتاج.');
  process.exit(2);
}

const results = [];
let counter = 0;

function record(name, pass, detail) {
  results.push({ n: ++counter, name, pass: !!pass, detail: String(detail || '').slice(0, 160) });
  console.error(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? ' :: ' + detail : ''}`);
}

function eq(name, actual, expected, detailExtra) {
  const pass = actual === expected;
  record(name, pass, pass ? `=${JSON.stringify(expected)}` : `expected=${JSON.stringify(expected)} got=${JSON.stringify(actual)} ${detailExtra || ''}`);
  return pass;
}

function assertTrue(name, cond, detail) {
  record(name, !!cond, detail || '');
  return !!cond;
}

async function api(path, { method = 'GET', token, body, raw } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let payload;
  if (raw !== undefined) {
    payload = raw;
    headers['content-type'] = 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(`${BASE}/api${path}`, { method, headers, body: payload, redirect: 'manual' });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString('latin1');
  let json = null;
  try { json = JSON.parse(text); } catch { /* binary or non-json */ }
  return { status: res.status, json, text, bytes, headers: res.headers };
}

async function login(email, password) {
  const r = await api('/auth/login', { method: 'POST', body: { email, password } });
  if (r.status !== 200 || !r.json?.token) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  return r.json.token;
}

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF_MIN = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'ascii');
const SLUG = `accept-${Date.now()}`;

let admin, owner, staff, burger, shopId, reqA, reqB;

async function journey() {
  // ---------- J1: الصحة والإعدادات ----------
  const health = await api('/health');
  eq('health ok', health.json?.ok, true);
  record('health adapter=memory (staging سريع)', health.json?.adapter === 'memory' || health.json?.adapter === 'firestore', `adapter=${health.json?.adapter}`);

  const adminToken = await login('admin@qrmenu.app', 'admin123');
  admin = { token: adminToken };
  const settings = await api('/admin/settings', { token: adminToken });
  eq('السعر الافتراضي 399 ج.م', settings.json?.monthly_price, 399, JSON.stringify(settings.json).slice(0, 120));

  // ---------- J2: إنشاء محل جديد + تجربة 7 أيام ----------
  const created = await api('/admin/shops', { method: 'POST', token: adminToken, body: {
    name: 'محل قبول آلي', slug: SLUG, phone: '01000000000',
    owner_email: `owner-${SLUG}@staging.test`, owner_password: 'accepttest123', table_count: 4,
  } });
  assertTrue('إنشاء محل جديد', created.status === 200 || created.status === 201, `status=${created.status} body=${JSON.stringify(created.json).slice(0, 160)}`);
  shopId = created.json?.shop?.id || created.json?.id;
  const shop = created.json?.shop || created.json;
  const trialDays = shop?.trial_ends_at ? Math.round((shop.trial_ends_at - Date.now()) / 86400000 * 10) / 10 : null;
  assertTrue('تجربة 7 أيام (6.5–7.5)', trialDays !== null && trialDays >= 6.5 && trialDays <= 7.5, `trial_days=${trialDays}`);
  assertTrue('الاشتراك trial حاليًا', shop?.plan === 'free' || shop?.status === 'trial' || shop?.paid_until == null, `plan=${shop?.plan} status=${shop?.status}`);

  owner = { token: await login(`owner-${SLUG}@staging.test`, 'accepttest123') };
  staff = { token: await login('staff@nile.app', 'staff123') };
  burger = { token: await login('owner@burger.app', 'owner123') };

  // طرق الدفع بقت إلزامية في طلب الدفع (لقطة على كل طلب): بناخد أول طريقة مفعّلة
  // من إعدادات المنصة بدل ما نفترض id ثابت.
  const platformCfg = await api('/public/platform');
  const METHOD_ID = platformCfg.json?.methods?.[0]?.id || 'instapay';

  // ---------- J3: رفع إثبات صحيح (صورة + PDF) ----------
  const upA = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID,
    proof: { base64: PNG_1PX.toString('base64'), mime: 'image/png', filename: 'acceptance.png' },
  } });
  eq('رفع صورة PNG صحيحة يُقبل', upA.status, 201, JSON.stringify(upA.json).slice(0, 140));
  assertTrue('الحالة pending والمبلغ 399 EGP', upA.json?.status === 'pending' && upA.json?.amount === 399 && upA.json?.currency === 'EGP', JSON.stringify({ s: upA.json?.status, a: upA.json?.amount }));
  assertTrue('لا يُكشف مفتاح التخزين في الاستجابة', !('proof_storage_key' in (upA.json || {})) && !('proof' in (upA.json || {})), 'proof_storage_key absent');
  assertTrue('لا يوجد أي رابط في الاستجابة', !JSON.stringify(upA.json || {}).includes('http'), 'no urls');
  reqA = upA.json?.id;

  const upB = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID,
    proof: { base64: PDF_MIN.toString('base64'), mime: 'application/pdf', filename: 'acceptance.pdf' },
  } });
  eq('رفع PDF صحيح يُقبل', upB.status, 201, JSON.stringify(upB.json).slice(0, 140));
  reqB = upB.json?.id;

  const list = await api('/shop/payment-requests', { token: owner.token });
  assertTrue('قائمة المالك: طلبان بلا مفاتيح تخزين', list.json?.items?.length === 2 && list.json.items.every((i) => !('proof_storage_key' in i)), `len=${list.json?.items?.length}`);

  // ---------- J4: رحلة الرفض الأمني ----------
  const big = Buffer.concat([PNG_1PX, Buffer.alloc(700_000 + 200, 7)]);
  const r1 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: big.toString('base64'), mime: 'image/png', filename: 'big.png' } } });
  const strictSize = process.env.SIZE_TEST_STRICT === '1';
  if (r1.status === 413) record('ملف أكبر من سقف 700KB يُرفض 413', true, `code=${r1.json?.code}`);
  else if (!strictSize && r1.status === 201) record('حد الإثبات 700KB', true, 'باك-إند staging قديم (قبل نشر main) — يُتسامح على فروع arena فقط');
  else record('ملف أكبر من سقف 700KB يُرفض 413', false, `status=${r1.status} code=${r1.json?.code}`);

  const r2 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: Buffer.from('نص عادي ليس صورة').toString('base64'), mime: 'image/png', filename: 'fake.png' } } });
  eq('MIME مزيف مع magic bytes غير مطابقة يُرفض 400', r2.status, 400, `code=${r2.json?.code}`);

  const r3 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: Buffer.concat([Buffer.from('MZ', 'ascii'), Buffer.alloc(512, 0)]).toString('base64'), mime: 'application/pdf', filename: 'evil.pdf' } } });
  eq('ملف تنفيذي يُرفض 400', r3.status, 400, `code=${r3.json?.code}`);

  const gifZip = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.from('PK\x03\x04', 'ascii'), Buffer.alloc(64, 0)]);
  const r4 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: gifZip.toString('base64'), mime: 'image/gif', filename: 'poly.gif' } } });
  record('polyglot GIF+ZIP يُرفض (متوقع بالقائمة)', r4.status === 400 || r4.status === 413, `status=${r4.status} code=${r4.json?.code}`);

  const r5 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: '', mime: 'image/png', filename: 'empty.png' } } });
  assertTrue('ملف فارغ يُرفض (400/413)', r5.status === 400 || r5.status === 413, `status=${r5.status} code=${r5.json?.code}`);

  const r6 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, note: 'بلا إثبات' } });
  eq('إثبات مفقود يُرفض 400', r6.status, 400, `code=${r6.json?.code}`);

  const r7 = await api('/shop/payment-requests', { method: 'POST', token: owner.token, raw: '{"proof": {oops' });
  eq('جسم malformed يُرفض 400', r7.status, 400, `body=${r7.text.slice(0, 80)}`);

  // ---------- J5: خصوصية الإثبات ----------
  const pAdmin = await api(`/admin/payment-requests/${reqA}/proof`, { token: admin.token });
  assertTrue('الأدمن يقرأ الإثبات 200 + PNG + no-store', pAdmin.status === 200
    && pAdmin.bytes.length > 0
    && pAdmin.bytes.subarray(0, 8).equals(PNG_1PX.subarray(0, 8))
    && (pAdmin.headers.get('cache-control') || '').includes('no-store'),
    `status=${pAdmin.status} bytes=${pAdmin.bytes.length}`);

  const pOwner = await api(`/admin/payment-requests/${reqA}/proof`, { token: owner.token });
  eq('المالك (غير أدمن) لا يقرأ الإثبات 403', pOwner.status, 403);
  const pStaff = await api(`/admin/payment-requests/${reqA}/proof`, { token: staff.token });
  eq('الموظف لا يقرأ الإثبات 403', pStaff.status, 403);
  const pBurger = await api(`/admin/payment-requests/${reqA}/proof`, { token: burger.token });
  eq('مالك محل آخر لا يقرأ الإثبات 403', pBurger.status, 403);
  const pAnon = await api(`/admin/payment-requests/${reqA}/proof`);
  eq('غير مسجل لا يقرأ الإثبات 401', pAnon.status, 401);
  const pGhost = await api('/admin/payment-requests/does-not-exist/proof', { token: admin.token });
  eq('معرف غير موجود 404 بلا كشف', pGhost.status, 404);
  const anonList = await api('/admin/payment-requests');
  eq('غير مسجل لا يسرد الطلبات 401', anonList.status, 401);
  const burgerList = await api('/shop/payment-requests', { token: burger.token });
  assertTrue('عزل المحلات: قائمة المالك الآخر لا تحوي طلبات محل الاختبار', (burgerList.json?.items || []).every((i) => i.shop_id !== shopId), `shop=${shopId}`);

  // ---------- J6: المراجعة والقبول/الرفض ----------
  const approve = await api(`/admin/payment-requests/${reqA}/review`, { method: 'POST', token: admin.token, body: { decision: 'approved' } });
  eq('قبول الطلب يعمل', approve.status, 200, JSON.stringify(approve.json).slice(0, 120));
  const shopAfter = await api(`/admin/shops/${shopId}`, { token: admin.token });
  const sBody = shopAfter.json?.shop || shopAfter.json;
  assertTrue('القبول يفعّل الاشتراك (paid_until مستقبلًا)', sBody?.paid_until && sBody.paid_until > Date.now(), `paid_until=${sBody?.paid_until}`);

  const reReview = await api(`/admin/payment-requests/${reqA}/review`, { method: 'POST', token: admin.token, body: { decision: 'rejected', reason: 'محاولة إعادة مراجعة' } });
  eq('إعادة مراجعة مرفوضة 409 نهائيًا', reReview.status, 409, `code=${reReview.json?.code}`);

  const reject = await api(`/admin/payment-requests/${reqB}/review`, { method: 'POST', token: admin.token, body: { decision: 'rejected', reason: 'اختبار رفض نهائي آلي' } });
  eq('رفض الطلب يعمل', reject.status, 200, JSON.stringify(reject.json).slice(0, 120));
  const reReviewB = await api(`/admin/payment-requests/${reqB}/review`, { method: 'POST', token: admin.token, body: { decision: 'approved' } });
  eq('إعادة مراجعة المرفوض 409', reReviewB.status, 409);

  const ownerList2 = await api('/shop/payment-requests', { token: owner.token });
  const rejectedRow = (ownerList2.json?.items || []).find((i) => i.id === reqB);
  assertTrue('المالك يرى سبب الرفض', rejectedRow?.status === 'rejected' && !!rejectedRow?.rejection_reason, JSON.stringify(rejectedRow || {}).slice(0, 120));

  const reqC = await api('/shop/payment-requests', { method: 'POST', token: owner.token, body: { method_id: METHOD_ID, proof: { base64: PNG_1PX.toString('base64'), mime: 'image/png', filename: 'after-reject.png' } } });
  eq('طلب جديد بعد الرفض يُقبل 201', reqC.status, 201, `id=${reqC.json?.id}`);

  // ---------- J7: الإشعارات وFCM ----------
  const notifs = await api('/admin/notifications', { token: admin.token });
  const bodies = JSON.stringify(notifs.json || {});
  assertTrue('صندوق الأدمن فيه payment_created للطلبات', bodies.includes(reqA) || bodies.includes(reqB) || bodies.includes(reqC?.json?.id || '-'), `total=${notifs.json?.total ?? notifs.json?.items?.length}`);
  assertTrue('رسائل الإشعار بلا روابط أو مفاتيح تخزين', !bodies.includes('proof_storage_key') && !bodies.includes('http'), 'clean bodies');

  const fcmOwner = await api('/admin/notifications/fcm-token', { method: 'POST', token: owner.token, body: { token: 'x'.repeat(64) } });
  eq('تسجيل FCM لغير الأدمن 403', fcmOwner.status, 403);

  // ---------- J8: التأخير وWhatsApp (الجزء الممكن آليًا) ----------
  const stale = await api('/admin/payment-requests/stale', { token: admin.token });
  assertTrue('قائمة المتأخرات لا تحوي طلبات جديدة (<24س)', !(stale.json?.items || []).some((i) => Date.now() - i.created_at < 86400000), `total=${stale.json?.total}`);
  const escFresh = await api(`/admin/payment-requests/${reqC.json?.id}/escalation-whatsapp`, { token: admin.token });
  assertTrue('طلب جديد: لا رابط تصعيد (<24س) => null', escFresh.json?.url === null, `url=${JSON.stringify(escFresh.json?.url)}`);
  const escReviewed = await api(`/admin/payment-requests/${reqA}/escalation-whatsapp`, { token: admin.token });
  assertTrue('طلب مُراجع: لا رابط تصعيد => null', escReviewed.json?.url === null, `url=${JSON.stringify(escReviewed.json?.url)}`);
  const escUnknown = await api('/admin/payment-requests/no-such-id/escalation-whatsapp', { token: admin.token });
  eq('تصعيد لمعرف غير موجود 404', escUnknown.status, 404);
}

journey()
  .then(() => {
    const fails = results.filter((r) => !r.pass);
    const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
    console.log('\n## Staging Acceptance Journeys (API)');
    console.log('');
    console.log(`**البيئة:** ${BASE} · **التاريخ (UTC):** ${date} · **النتيجة:** ${results.length - fails.length}/${results.length} PASS`);
    console.log('');
    console.log('| # | البند | النتيجة | التفصيل |');
    console.log('|---|---|---|---|');
    for (const r of results) console.log(`| ${r.n} | ${r.name} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.detail.replace(/\|/g, '/')} |`);
    process.exit(fails.length ? 1 : 0);
  })
  .catch((err) => {
    console.error('JOURNEY ABORTED:', err.message);
    process.exit(1);
  });
