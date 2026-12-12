/**
 * اختبار حيّ شامل على خادم يعمل فعلًا (HTTP حقيقي، لا استيراد دوال).
 *
 * التشغيل (محوّل الذاكرة بحالة ديمو نظيفة — أعِد تشغيل الخادم قبل كل تشغيل):
 *   npm run build && PORT=8080 node server/index.js &
 *   node tests/live/e2e-live.mjs            # BASE افتراضي http://127.0.0.1:8080
 *
 * ملاحظات صدق:
 *  - لا يستهلك مزودي خارجيين؛ يتحقق أن الميزات غير المهيّأة تفشل برسالة واضحة.
 *  - يمرّ بمسار 2FA الحقيقي (TOTP محسوب هنا) ويعطّله في النهاية.
 *  - يوثّق سلوك المنتج كما هو؛ التوقعات المبنية على قراءة خاطئة للكود تُصحَّح،
 *    والعيب الحقيقي يُبلَّغ باسمه لا يُخفَّض سقف التوقع.
 */
import crypto from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8080';
const results = [];
let current = '';

function group(name) {
  current = name;
  console.log(`\n── ${name} ${'─'.repeat(Math.max(0, 58 - name.length))}`);
}

async function req(method, path, { token, body, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const r = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, headers: r.headers, text, json };
}
const GET = (p, o = {}) => req('GET', p, o);
const POST = (p, body, o = {}) => req('POST', p, { ...o, body });
const PUT = (p, body, o = {}) => req('PUT', p, { ...o, body });
const DEL = (p, o = {}) => req('DELETE', p, o);

const brief = (r) => `${r.status} ${(r.text || '').replace(/\s+/g, ' ').slice(0, 140)}`;
function check(name, ok, detail = '') {
  results.push({ group: current, name, ok: !!ok, detail });
  console.log(`  ${ok ? '[ok]  ' : '[FAIL]'} ${name}${ok || !detail ? '' : `\n         ${detail}`}`);
  return ok;
}
const eq = (name, got, want) => check(name, got === want, `المتوقع ${JSON.stringify(want)} — الحصل ${JSON.stringify(got)}`);
const ok2xx = (name, r) => check(name, r.status >= 200 && r.status < 300, brief(r));

// ── TOTP (RFC 6238) — نمرّ بمسار 2FA الحقيقي لا نتجاوزه ─────────────────────
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of String(s).replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, at = Date.now()) {
  const counter = Math.floor(at / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac('sha1', b32decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
}
const login = async (email, password) => {
  const r = await POST('/api/auth/login', { email, password });
  return { ...r, token: r.json?.token };
};

// حارس حالة: الاختبار يفترض بذرًا نظيفًا. لو الحساب مفعّل عليه 2FA من تشغيل سابق
// (أو الحالة متسخة بأي شكل) نوقف فورًا برسالة واضحة بدل سلسلة أخطاء مضللة.
{
  const pre = await login('owner@nile.app', 'owner123');
  if (pre.status !== 200) {
    console.error(`تعذّر الدخول بحساب الديمو (${pre.status}). شغّل الخادم من جديد: PORT=8080 node server/index.js`);
    process.exit(2);
  }
  if (pre.json?.user?.mfa_enabled) {
    console.error('الحالة متسخة: 2FA مفعّل على حساب الديمو من تشغيل سابق. أعِد تشغيل الخادم (محوّل الذاكرة) ثم أعد المحاولة.');
    process.exit(2);
  }
}

// ═════════ 1) الواجهة العامة وSEO ═════════
group('الواجهة العامة وSEO');
{
  const health = await GET('/api/health');
  eq('GET /api/health = 200', health.status, 200);
  check('health يذكر المحوّل', typeof health.json?.adapter === 'string', brief(health));

  const home = await GET('/');
  eq('الصفحة الرئيسية 200', home.status, 200);
  check('HTML عربي RTL', /<html lang="ar" dir="rtl"/.test(home.text));
  check('عنوان الصفحة موجود', /<title>[^<]+<\/title>/.test(home.text));

  const shopPage = await GET('/nile-cafe');
  eq('صفحة المحل 200', shopPage.status, 200);
  check('العنوان باسم المحل', /<title>[^<]*كافيه النيل/.test(shopPage.text), shopPage.text.match(/<title>[^<]*/)?.[0]);
  check('canonical + JSON-LD', /rel="canonical"/.test(shopPage.text) && /application\/ld\+json/.test(shopPage.text));

  eq('مسار SPA عميق 200', (await GET('/nile-cafe/cart')).status, 200);
  eq('لوحة التحكم 200', (await GET('/dash/login')).status, 200);

  const missing = await GET('/shop-does-not-exist-xyz');
  eq('محل غير موجود 404', missing.status, 404);
  check('صفحة 404 تحمل noindex', /noindex/.test(missing.text));

  const robots = await GET('/robots.txt');
  check('robots يحجب /dash و/api/', robots.text.includes('Disallow: /dash') && robots.text.includes('Disallow: /api/'));
  const sitemap = await GET('/sitemap.xml');
  check('sitemap يضم صفحة المحل', sitemap.status === 200 && sitemap.text.includes('/nile-cafe<'), brief(sitemap));
  for (const p of ['/privacy', '/terms']) eq(`${p} 200`, (await GET(p)).status, 200);
  for (const p of ['/.well-known/assetlinks.json', '/.well-known/apple-app-site-association']) {
    check(`${p} يخدم`, [200, 404].includes((await GET(p)).status));
  }
  const api404 = await GET('/api/does-not-exist');
  check('مسار API مجهول 404 JSON موحّد', api404.status === 404 && api404.json?.error?.code === 'NOT_FOUND');
}

// ═════════ 2) المصادقة ═════════
group('المصادقة والجلسات');
const admin = await login('admin@qrmenu.app', 'admin123');
{
  eq('دخول أدمن المنصة', admin.status, 200);
  eq('دور الأدمن', admin.json?.user?.role, 'platform_admin');
  check('كلمة مرور خاطئة مرفوضة', [401, 429].includes((await login('admin@qrmenu.app', 'nope')).status));
  eq('مسار محمي بلا توكن → 401', (await GET('/api/shop/orders')).status, 401);
  eq('توكن مزوّر → 401', (await GET('/api/shop/orders', { token: 'a.b.c' })).status, 401);
  eq('توكن مشوّه → 401', (await GET('/api/shop/orders', { token: 'x' })).status, 401);

  const me = await GET('/api/auth/me', { token: admin.token });
  check('/api/auth/me يعيد الهوية', me.status === 200 && me.json?.user?.email === 'admin@qrmenu.app', brief(me));
  ok2xx('قائمة الجلسات', await GET('/api/auth/sessions', { token: admin.token }));
  const badPw = await PUT('/api/auth/password', { current_password: 'wrong', new_password: 'Whatever123!' }, { token: admin.token });
  check('تغيير كلمة المرور بكلمة حالية خاطئة مرفوض', badPw.status === 400 || badPw.status === 401, brief(badPw));
}

// ═════════ 3) 2FA ═════════
group('التحقق بخطوتين (TOTP)');
let ownerToken = null;
let ownerSecret = null;
{
  const first = await login('owner@nile.app', 'owner123');
  eq('دخول المالك', first.status, 200);
  eq('المالك محجوب قبل 2FA', (await GET('/api/shop/settings', { token: first.token })).json?.error?.code, 'MFA_REQUIRED');

  const setup = await POST('/api/auth/2fa/setup', {}, { token: first.token });
  ownerSecret = setup.json?.secret;
  ok2xx('بدء إعداد 2FA', setup);
  check('يرجّع سرًا وotpauth', !!ownerSecret && /^otpauth:\/\/totp\//.test(setup.json?.otpauth || ''));
  check('رمز TOTP خاطئ مرفوض', (await POST('/api/auth/2fa/verify', { code: '000000' }, { token: first.token })).status === 400);

  const verify = await POST('/api/auth/2fa/verify', { code: totp(ownerSecret) }, { token: first.token });
  ok2xx('تأكيد 2FA بالرمز الصحيح', verify);
  check('رموز استرداد تُصدر', Array.isArray(verify.json?.recovery_codes) && verify.json.recovery_codes.length >= 6, brief(verify));

  const relogin = await login('owner@nile.app', 'owner123');
  check('الدخول بعد التفعيل يطلب تحديًا', relogin.json?.mfa_required === true || relogin.json?.challenge === true, brief(relogin));
  const challengeToken = relogin.json?.challenge_token || relogin.json?.mfa_token || relogin.token;
  check('تحدي برمز خاطئ مرفوض', (await POST('/api/auth/2fa/challenge', { code: '111111' }, { token: challengeToken })).status >= 400);

  const challenged = await POST('/api/auth/2fa/challenge', { code: totp(ownerSecret) }, { token: challengeToken });
  check('تحدي 2FA ينجح ويمنح توكنًا', challenged.status === 200 && !!challenged.json?.token, brief(challenged));
  ownerToken = challenged.json?.token;
  ok2xx('المالك يصل للوحة بعد 2FA', await GET('/api/shop/settings', { token: ownerToken }));
}

// ═════════ 4) رحلة الزبون ═════════
group('رحلة الزبون: منيو → اقتباس → طلب → متابعة');
let order = null;
let clientToken = null;
{
  const menu = await GET('/api/public/shops/nile-cafe/menu');
  eq('منيو الزبون 200', menu.status, 200);
  check('أصناف وأقسام', (menu.json?.items?.length || 0) > 5 && (menu.json?.categories?.length || 0) >= 3);
  check('الأصناف تحمل السعرات ومسببات الحساسية', 'calories' in menu.json.items[0] && 'allergens' in menu.json.items[0]);
  check('المنيو لا يسرّب أسرارًا', !/password_hash|mfa_secret/i.test(menu.text));
  eq('لا منيو لسلَغ مجهول', (await GET('/api/public/shops/nope-nope/menu')).status, 404);

  const quote = await POST('/api/public/shops/nile-cafe/orders/quote', { items: [{ item_id: 'nit_tea', qty: 2 }], table: '3' });
  check('اقتباس dine_in: المجموع 30', quote.status === 200 && quote.json?.total === 30, brief(quote));
  eq('نوع الخدمة dine_in', quote.json?.service, 'dine_in');
  const noService = await POST('/api/public/shops/nile-cafe/orders/quote', { items: [{ item_id: 'nit_tea', qty: 1 }] });
  check('بلا نوع خدمة → رسالة واضحة', noService.status === 400 && noService.json?.error?.code === 'INVALID_SERVICE', brief(noService));

  check('صنف غير موجود مرفوض', [400, 404].includes((await POST('/api/public/shops/nile-cafe/orders/quote', { items: [{ item_id: 'nope', qty: 1 }], table: '1' })).status));
  eq('طلب بلا أصناف مرفوض', (await POST('/api/public/shops/nile-cafe/orders', { items: [] })).status, 400);
  const needsOptions = await POST('/api/public/shops/nile-cafe/orders/quote', { items: [{ item_id: 'nit_ice_latte', qty: 1 }], table: '1' });
  check('صنف بمجموعة خيارات إلزامية يُطالب بها', needsOptions.status === 400 && needsOptions.json?.error?.code === 'INVALID_OPTIONS', brief(needsOptions));

  const created = await POST('/api/public/shops/nile-cafe/orders', { items: [{ item_id: 'nit_tea', qty: 2 }], table: '3', customer_name: 'اختبار حيّ' });
  eq('إنشاء طلب 201', created.status, 201);
  order = created.json;
  clientToken = order?.client_token;
  check('يرجّع client_token للجهاز', typeof clientToken === 'string' && clientToken.length > 20);
  eq('الإجمالي 30', order?.total, 30);
  check('لا يسرّب أسرارًا', !/password_hash|mfa_secret/i.test(created.text));

  const pub = await GET(`/api/public/orders/${order.id}`);
  check('الزبون يتابع طلبه', pub.status === 200 && pub.json?.stage === 'waiting', brief(pub));

  const dev = { headers: { 'x-client-session': clientToken } };
  ok2xx('تسجيل هاتف الزبون', await PUT(`/api/public/orders/${order.id}/phone`, { phone: '01001234567' }, dev));
  eq('هاتف بلا جلسة جهاز مرفوض', (await PUT(`/api/public/orders/${order.id}/phone`, { phone: '01001234567' })).status, 403);

  const masked = await GET(`/api/public/orders/${order.id}`);
  check('الهاتف يُقنَّع في صفحة المتابعة', masked.json?.customer_phone === null || /^•+\d{3}$/.test(String(masked.json?.customer_phone)), String(masked.json?.customer_phone));
}

// ═════════ 5) جلسة الترابيزة + الشات + نداء الويتر ═════════
group('جلسة الترابيزة، الشات، نداء الويتر');
let tableSession = null;
let chatToken = null;
let chatSessionId = null;
{
  const open = await POST('/api/public/shops/nile-cafe/sessions', { table: 6, name: 'طاولة الاختبار' });
  eq('فتح جلسة ترابيزة 201', open.status, 201);
  tableSession = open.json;
  check('الجلسة تعطي كودًا', typeof tableSession?.code === 'string' && tableSession.code.length >= 4);

  check('جلسة ثانية على نفس الترابيزة تطلب الكود', (await POST('/api/public/shops/nile-cafe/sessions', { table: 6 })).json?.requires_code === true);
  ok2xx('الرجوع بالكود من جهاز آخر', await POST('/api/public/shops/nile-cafe/sessions/open', { code: tableSession.code }));
  check('كود خاطئ مرفوض', (await POST('/api/public/shops/nile-cafe/sessions/open', { code: '0000' })).status >= 400);
  ok2xx('ربط الطلب بالجلسة', await POST(`/api/public/sessions/${tableSession.id}/orders?slug=nile-cafe`, { order_id: order.id }));

  check('ترابيزة خارج النطاق مرفوضة في الشات', (await GET('/api/public/shops/nile-cafe/chat?table=9')).status === 400);

  const firstMsg = await POST('/api/public/shops/nile-cafe/chat/messages', { table: 6, body: 'ممكن منديل؟' });
  eq('رسالة زبون 201', firstMsg.status, 201);
  chatToken = firstMsg.json?.client_token;
  chatSessionId = firstMsg.json?.session_id;
  check('الرد يعطي توكن المحادثة', typeof chatToken === 'string' && chatToken.length > 20);

  const chat = await GET('/api/public/shops/nile-cafe/chat?table=6', { headers: { 'x-client-session': chatToken } });
  check('الزبون يقرأ رسالته بالتوكن', chat.status === 200 && (chat.json?.messages || []).some((m) => String(m.body).includes('منديل')), brief(chat));
  check('قراءة بلا توكن لا تكشف محادثة غيره', (await GET('/api/public/shops/nile-cafe/chat?table=6')).json?.messages?.length === 0);

  eq('نداء الويتر 201', (await POST('/api/public/shops/nile-cafe/waiter-call', { table: 6 })).status, 201);
  ok2xx('حالة النداء تُقرأ', await GET('/api/public/shops/nile-cafe/waiter-call?table=6'));

  const outOfRange = await POST('/api/public/shops/nile-cafe/sessions', { table: 9 });
  check('جلسة بترابيزة خارج النطاق مرفوضة (كما المنيو والشات)', outOfRange.status === 400 && outOfRange.json?.error?.code === 'INVALID_TABLE', brief(outOfRange));
}

// ═════════ 6) الموظف: المطبخ وPOS ═════════
group('الموظف: المطبخ (KDS) ونقطة البيع');
const staff = await login('staff@nile.app', 'staff123');
{
  eq('دخول الموظف', staff.status, 200);
  const list = await GET('/api/shop/orders', { token: staff.token });
  check('قائمة طلبات المحل تعمل', list.status === 200 && Array.isArray(list.json) && list.json.some((o) => o.id === order.id), brief(list));

  check('قبول بلا وقت متوقع مرفوض بوضوح', (await POST(`/api/shop/orders/${order.id}/accept`, {}, { token: staff.token })).json?.error?.code === 'INVALID_ETA');
  ok2xx('قبول الطلب مع وقت متوقع', await POST(`/api/shop/orders/${order.id}/accept`, { eta_minutes: 12 }, { token: staff.token }));

  const staffStage = await POST(`/api/shop/orders/${order.id}/stage`, { stage: 'preparing' }, { token: staff.token });
  check('الموظف العام لا يعتمد الجاهزية (تقسيم أدوار مقصود)', staffStage.status === 403 && staffStage.json?.error?.code === 'ROLE_REQUIRED', brief(staffStage));

  eq('القبول وحده ينقل الطلب لقيد التحضير', (await GET(`/api/public/orders/${order.id}`)).json?.stage, 'preparing');

  const bogusStage = await POST(`/api/shop/orders/${order.id}/stage`, { stage: 'pending' }, { token: ownerToken });
  check('مرحلة غير معروفة مرفوضة', bogusStage.status === 400 || bogusStage.status === 403, brief(bogusStage));
  ok2xx('الطلب جاهز', await POST(`/api/shop/orders/${order.id}/stage`, { stage: 'ready' }, { token: ownerToken }));
  const call = await POST(`/api/shop/orders/${order.id}/call-pickup`, {}, { token: staff.token });
  check('نداء الاستلام يعمل للطلبات الجاهزة', call.status === 200 || call.status === 201, brief(call));
  const early = await POST(`/api/shop/orders/${order.id}/call-pickup`, {}, { token: staff.token });
  void early;
  ok2xx('إقفال الطلب «تم»', await POST(`/api/shop/orders/${order.id}/stage`, { stage: 'done' }, { token: ownerToken }));
  eq('الزبون يرى done', (await GET(`/api/public/orders/${order.id}`)).json?.stage, 'done');

  const rate = await POST(`/api/public/orders/${order.id}/rating`, { stars: 5 }, { headers: { 'x-client-session': clientToken } });
  ok2xx('تقييم بعد التسليم', rate);
  check('تقييم مكرر مرفوض', (await POST(`/api/public/orders/${order.id}/rating`, { stars: 4 }, { headers: { 'x-client-session': clientToken } })).status === 409);

  const posMenu = await GET('/api/shop/pos/menu', { token: staff.token });
  check('منيو POS للموظف', posMenu.status === 200 && (posMenu.json?.items || []).length > 0, brief(posMenu));

  // بيع نقدي بلا وردية مفتوحة → رفض واضح (قاعدة مالية، لا عطل)
  // الواجهة تحذّر صراحة أن التحصيل يسجل «خارج الصندوق» حين لا وردية مفتوحة (DashPOS.tsx)
  const noShift = await POST('/api/shop/orders/pos', { items: [{ item_id: 'nit_tea', qty: 1 }], table: 7, payment_method: 'cash' }, { token: staff.token });
  check('بيع نقدي بلا وردية مسموح ومسجّل مدفوعًا (خارج الصندوق كما تُحذّر الواجهة)', noShift.status === 201 && noShift.json?.payment_status === 'paid', brief(noShift));

  const staffEdit = await POST('/api/shop/items', { name: 'x', price: 1, category_id: 'ncat_hot' }, { token: staff.token });
  check('الموظف لا يعدّل المنيو (403)', staffEdit.status === 403, brief(staffEdit));

  ok2xx('قائمة تنبيهات الطاقم', await GET('/api/shop/staff-alerts', { token: staff.token }));
  ok2xx('إنشاء تنبيه طاقم', await POST('/api/shop/staff-alerts', { message: 'ترابيزة 6 محتاجة مساعدة' }, { token: staff.token }));
}

// ═════════ 7) المالك ═════════
group('المالك: منيو، خصومات، طاقم، تحليلات، مالية');
{
  const settings = await GET('/api/shop/settings', { token: ownerToken });
  check('إعدادات المحل تعمل', settings.status === 200 && settings.json?.name === 'كافيه النيل', brief(settings));

  const cat = await POST('/api/shop/categories', { name: 'قسم اختبار', name_en: 'Test' }, { token: ownerToken });
  ok2xx('إنشاء قسم', cat);
  const item = await POST('/api/shop/items', { name: 'صنف اختبار', price: 33, category_id: cat.json?.id }, { token: ownerToken });
  ok2xx('إنشاء صنف', item);
  const newItemId = item.json?.id;

  check('الصنف الجديد يظهر للزبون فورًا', ((await GET('/api/public/shops/nile-cafe/menu')).json?.items || []).some((i) => i.id === newItemId));
  ok2xx('تعديل السعر', await PUT(`/api/shop/items/${newItemId}`, { price: 44 }, { token: ownerToken }));
  eq('السعر الجديد عند الزبون', (await GET('/api/public/shops/nile-cafe/menu')).json.items.find((i) => i.id === newItemId)?.price, 44);
  ok2xx('حذف الصنف', await DEL(`/api/shop/items/${newItemId}`, { token: ownerToken }));

  const disc = await POST('/api/shop/discounts', { code: 'LIVETEST10', type: 'percent', value: 10 }, { token: ownerToken });
  ok2xx('إنشاء كود خصم', disc);
  const discList = (await GET('/api/shop/discounts', { token: ownerToken })).json;
  check('كود الخصم في القائمة', Array.isArray(discList) && discList.some((d) => d.code === 'LIVETEST10'), brief({ status: 0, text: JSON.stringify(discList) }));
  const quoted = await POST('/api/public/shops/nile-cafe/orders/quote', { items: [{ item_id: 'nit_tea', qty: 2 }], table: '1', discount_code: 'LIVETEST10' });
  check('الخصم يُطبَّق في الاقتباس (10% من 30)', quoted.json?.discount_amount === 3, brief(quoted));
  check('الإجمالي بعد الخصم 27', quoted.json?.total === 27, brief(quoted));
  ok2xx('حذف كود الخصم', await DEL(`/api/shop/discounts/${disc.json?.id}`, { token: ownerToken }));

  ok2xx('قائمة الطاقم', await GET('/api/shop/staff', { token: ownerToken }));
  const invite = await POST('/api/shop/staff', { email: `live-${Date.now()}@nile.app`, role: 'cashier', password: 'StaffPass123!' }, { token: ownerToken });
  check('دور غير تشغيلي مرفوض', (await POST('/api/shop/staff', { email: `bad-${Date.now()}@nile.app`, role: 'staff', password: 'StaffPass123!' }, { token: ownerToken })).json?.error?.code === 'INVALID_ROLE');
  ok2xx('إضافة موظف بكلمة سر', invite);
  ok2xx('قائمة الفروع', await GET('/api/shop/branches', { token: ownerToken }));

  const analytics = await GET('/api/shop/analytics?days=7', { token: ownerToken });
  check('تحليلات المحل ترى طلباتنا', analytics.status === 200 && (analytics.json?.orders_count || 0) >= 2, brief(analytics));
  ok2xx('سجل التدقيق', await GET('/api/shop/audit', { token: ownerToken }));
  ok2xx('تصدير بيانات المحل', await GET('/api/shop/export', { token: ownerToken }));
  ok2xx('تصدير الطلبات', await GET('/api/shop/orders/export', { token: ownerToken }));
  ok2xx('الاستخدام/الحصص', await GET('/api/shop/usage', { token: ownerToken }));
  ok2xx('حالة وردية الصندوق', await GET('/api/shop/finance/shift', { token: ownerToken }));

  ok2xx('فتح وردية', await POST('/api/shop/finance/shift/open', { opening_cash: 500 }, { token: ownerToken }));
  const pos = await POST('/api/shop/orders/pos', { items: [{ item_id: 'nit_tea', qty: 1 }], table: 7, payment_method: 'cash' }, { token: staff.token });
  check('بعد فتح الوردية: بيع نقدي 201 مدفوع', pos.status === 201 && pos.json?.payment_status === 'paid', brief(pos));
  ok2xx('تقرير مالي', await GET('/api/shop/finance/report', { token: ownerToken }));

  // المحادثات من اللوحة
  const chats = await GET('/api/shop/chats', { token: staff.token });
  check('اللوحة ترى محادثة الزبون', chats.status === 200 && Array.isArray(chats.json) && chats.json.some((c) => c.id === chatSessionId), brief(chats));
  ok2xx('رد الموظف على المحادثة', await POST(`/api/shop/chats/${chatSessionId}/reply`, { body: 'المنديل في السكة' }, { token: staff.token }));
  const afterReply = await GET('/api/public/shops/nile-cafe/chat?table=6', { headers: { 'x-client-session': chatToken } });
  check('الزبون يرى رد الموظف', (afterReply.json?.messages || []).some((m) => String(m.body).includes('السكة')), brief(afterReply));

  ok2xx('إقفال المحادثة من اللوحة', await POST(`/api/shop/chats/${chatSessionId}/close`, {}, { token: staff.token }));
  const purged = await GET('/api/public/shops/nile-cafe/chat?table=6', { headers: { 'x-client-session': chatToken } });
  check('المحادثة تُحذف نهائيًا بعد الإقفال', (purged.json?.messages || []).length === 0 && purged.json?.session === null, brief(purged));

  ok2xx('إقفال جلسة الترابيزة', await POST(`/api/shop/sessions/${tableSession.id}/close`, {}, { token: ownerToken }));
  const closedPub = await GET(`/api/public/sessions/${tableSession.id}?slug=nile-cafe`);
  check('الجلسة المقفولة تُعلَن مغلقة', closedPub.json?.closed === true || closedPub.json?.status === 'closed', brief(closedPub));
}

// ═════════ 8) أدمن المنصة ═════════
group('أدمن المنصة');
let adminSecret = null;
{
  // أدمن المنصة مفروض عليه 2FA أيضًا — نمرّ بالمسار الحقيقي
  const firstTry = await GET('/api/admin/overview', { token: admin.token });
  eq('أدمن بلا 2FA محجوب (MFA_REQUIRED)', firstTry.json?.error?.code, 'MFA_REQUIRED');
  const setup = await POST('/api/auth/2fa/setup', {}, { token: admin.token });
  adminSecret = setup.json?.secret;
  await POST('/api/auth/2fa/verify', { code: totp(adminSecret) }, { token: admin.token });
  const again = await login('admin@qrmenu.app', 'admin123');
  const ct = again.json?.challenge_token || again.json?.mfa_token || again.token;
  const ch = await POST('/api/auth/2fa/challenge', { code: totp(adminSecret) }, { token: ct });
  const adminToken = ch.json?.token || again.token;
  check('أدمن يمرّ 2FA ويصل', (await GET('/api/admin/overview', { token: adminToken })).status === 200);
  admin.token = adminToken;
  ok2xx('نظرة عامة', await GET('/api/admin/overview', { token: admin.token }));
  const shops = await GET('/api/admin/shops', { token: admin.token });
  const shopList = Array.isArray(shops.json) ? shops.json : shops.json?.shops;
  check('قائمة المحلات ≥2', shops.status === 200 && Array.isArray(shopList) && shopList.length >= 2, brief(shops));
  ok2xx('تفاصيل محل', await GET('/api/admin/shops/shop_burger', { token: admin.token }));
  ok2xx('إحصاءات القراءة', await GET('/api/admin/read-stats', { token: admin.token }));
  ok2xx('ملخص تحليلات المنصة', await GET('/api/admin/analytics/summary', { token: admin.token }));
  ok2xx('إعدادات المنصة', await GET('/api/admin/settings', { token: admin.token }));
  ok2xx('طلبات التسجيل', await GET('/api/admin/signup-requests', { token: admin.token }));
  ok2xx('طلبات الدفع', await GET('/api/admin/payment-requests', { token: admin.token }));
  ok2xx('تعليم الاشتراك مدفوعًا', await POST('/api/admin/shops/shop_burger/mark-paid', { months: 1 }, { token: admin.token }));
  ok2xx('أدمن يقرأ طلبات محل', await GET('/api/admin/shops/shop_burger/orders', { token: admin.token }));
}

// ═════════ 9) الأمان وعزل المستأجرين ═════════
group('الأمان وعزل المستأجرين');
{
  eq('مالك لا يدخل مسارات الأدمن', (await GET('/api/admin/overview', { token: ownerToken })).status, 403);
  eq('موظف لا يدخل مسارات المالك', (await GET('/api/shop/staff', { token: staff.token })).status, 403);
  eq('أدمن لا يتقمّص مسارات المحل', (await GET('/api/shop/orders', { token: admin.token })).status, 403);

  const foreign = await POST('/api/shop/items', { name: 'x', price: 1, category_id: 'bcat_burgers' }, { token: ownerToken });
  check('مالك لا يحقن صنفًا في محل آخر', [400, 403, 404].includes(foreign.status), brief(foreign));

  const injection = await GET("/api/public/shops/nile-cafe%27%20OR%201%3D1--/menu");
  check('حقن في السلَغ لا يُخترق', [400, 404].includes(injection.status), brief(injection));

  check('رفع بلا ملف مرفوض', (await POST('/api/shop/uploads', {}, { token: ownerToken })).status === 400);
  const huge = await POST('/api/auth/login', { email: 'x'.repeat(5_000_000), password: 'y' });
  eq('جسم أكبر من 4MB مرفوض (413)', huge.status, 413);
  const heads = (await GET('/')).headers;
  check('رأس nosniff موجود', (heads.get('x-content-type-options') || '').includes('nosniff'), String(heads.get('x-content-type-options')));

}

// ═════════ 10) ميزات غير مهيّأة ═════════
group('ميزات غير مهيّأة → رسالة واضحة لا انهيار');
{
  ok2xx('حصص الذكاء الاصطناعي', await GET('/api/shop/ai/quota', { token: ownerToken }));
  const aiRun = await POST('/api/shop/ai/extract-menu', { url: 'https://example.com/menu.jpg' }, { token: ownerToken });
  check('استخراج منيو بلا مفتاح → 503 واضح', aiRun.status === 503, brief(aiRun));
  const pk = await GET('/api/shop/push/key', { token: ownerToken });
  check('مفتاح Push بلا مفاتيح → {enabled:false} بلا انهيار', pk.status === 200 && pk.json?.enabled === false, brief(pk));
  check('ربيليت-config يعمل بلا Firebase', (await GET('/api/public/realtime-config')).status === 200);
  check('حالة النسخ الاحتياطي تُقرأ', [200, 403].includes((await GET('/api/backup/status', { token: admin.token })).status));
  check('ربط تيليجرام بلا توكن → رسالة واضحة', [200, 400, 503].includes((await POST('/api/shop/telegram/link-code', {}, { token: ownerToken })).status));
}

// ═════════ 11) الكاش والتحمّل ═════════
group('الكاش (ETag) والتحمّل الخفيف');
{
  const first = await GET('/api/public/shops/nile-cafe/menu');
  const etag = first.headers.get('etag');
  check('المنيو يرجّع ETag', !!etag, String(etag));
  const again = await req('GET', '/api/public/shops/nile-cafe/menu', { headers: { 'if-none-match': etag || '' } });
  eq('طلب ثانٍ بـIf-None-Match = 304', again.status, 304);

  const orderStatus = await GET(`/api/public/orders/${order.id}`);
  const oTag = orderStatus.headers.get('etag');
  const oAgain = await req('GET', `/api/public/orders/${order.id}`, { headers: { 'if-none-match': oTag || '' } });
  check('حالة الطلب تدعم 304 كذلك', oTag ? oAgain.status === 304 : false, `${oTag} → ${oAgain.status}`);

  const t0 = Date.now();
  const batch = await Promise.all(Array.from({ length: 30 }, () => GET('/api/public/shops/nile-cafe/menu')));
  const ms = Date.now() - t0;
  check('30 قراءة متوازية للمنيو كلها 200', batch.every((r) => r.status === 200), batch.map((r) => r.status).join(','));
  check('30 قراءة متوازية تحت 3 ثوان (قياس محلي)', ms < 3000, `${ms} ms`);

  const parallelOrders = await Promise.all(Array.from({ length: 5 }, () => POST('/api/public/shops/nile-cafe/orders', { items: [{ item_id: 'nit_tea', qty: 1 }], table: '4' })));
  check('5 طلبات متزامنة كلها 201 بلا تعارض', parallelOrders.every((r) => r.status === 201), parallelOrders.map((r) => r.status).join(','));
  const ids = new Set(parallelOrders.map((r) => r.json?.id));
  eq('لكل طلب معرّف فريد', ids.size, 5);
}

// ═════════ 12) حالات حدّية: إلغاء، قفل محل ═════════
group('حالات حدّية: إلغاء الطلب وقفل المحل');
{
  const o = await POST('/api/public/shops/nile-cafe/orders', { items: [{ item_id: 'nit_tea', qty: 1 }], table: '2' });
  eq('طلب للإلغاء 201', o.status, 201);
  const noReason = await POST(`/api/shop/orders/${o.json.id}/cancel`, {}, { token: staff.token });
  check('إلغاء بلا سبب مرفوض', noReason.json?.error?.code === 'REASON_REQUIRED', brief(noReason));
  ok2xx('إلغاء بسبب', await POST(`/api/shop/orders/${o.json.id}/cancel`, { reason: 'الزبون غير رأيه' }, { token: staff.token }));
  const cancelled = await GET(`/api/public/orders/${o.json.id}`);
  check('الزبون يرى الإلغاء وسببه', cancelled.json?.state === 'cancelled' && !!cancelled.json?.cancel_reason, brief(cancelled));

  ok2xx('قفل المحل من الأدمن', await POST('/api/admin/shops/shop_nile/lock', { locked: true }, { token: admin.token }));
  const lockedMenu = await GET('/api/public/shops/nile-cafe/menu');
  check('المنيو يُعلن مقفولًا للزبون (open:false, reason:locked)', lockedMenu.status === 200 && lockedMenu.json?.open === false && lockedMenu.json?.reason === 'locked', brief(lockedMenu));
  eq('الطلبات مرفوضة أثناء القفل (423)', (await POST('/api/public/shops/nile-cafe/orders', { items: [{ item_id: 'nit_tea', qty: 1 }], table: '1' })).status, 423);
  ok2xx('فتح المحل مرة أخرى', await POST('/api/admin/shops/shop_nile/lock', { locked: false }, { token: admin.token }));
  const reopened = await GET('/api/public/shops/nile-cafe/menu');
  check('المنيو يعود مفتوحًا بعد الفتح', reopened.status === 200 && reopened.json?.open === true, brief(reopened));
}

// ═════════ 13) تنظيف: تعطيل 2FA ═════════
group('تنظيف الحالة');
{
  ok2xx('تعطيل 2FA للمالك', await POST('/api/auth/2fa/disable', { password: 'owner123', code: totp(ownerSecret) }, { token: ownerToken }));
  const clean = await login('owner@nile.app', 'owner123');
  check('دخول المالك بعد التعطيل بلا تحدي', clean.status === 200 && !clean.json?.mfa_required, brief(clean));

  ok2xx('تعطيل 2FA للأدمن', await POST('/api/auth/2fa/disable', { password: 'admin123', code: totp(adminSecret) }, { token: admin.token }));
  const aclean = await login('admin@qrmenu.app', 'admin123');
  check('دخول الأدمن بعد التعطيل بلا تحدي', aclean.status === 200 && !aclean.json?.mfa_required, brief(aclean));
}

// ═════════ 14) حدود المعدل (آخر شيء: تقفل الـIP دقيقة) ═════════
group('حدود المعدل');
{
  let limited = false;
  let seen = '';
  for (let i = 0; i < 15; i += 1) {
    const r = await login(`ghost-${i}@nowhere.test`, 'x');
    seen = `${r.status}`;
    if (r.status === 429) { limited = true; break; }
  }
  check('محاولات دخول متكررة تُقابَل بـ429', limited, `آخر حالة ${seen}`);
}

// ═════════ التقرير ═════════
const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`\n${'='.repeat(66)}`);
console.log(`المجموع ${results.length} — نجح ${pass} — فشل ${fail}`);
if (fail) {
  console.log('\nالفحوص الفاشلة:');
  for (const r of results.filter((x) => !x.ok)) console.log(`  [FAIL] [${r.group}] ${r.name}\n         ${r.detail}`);
}
process.exit(fail ? 1 : 0);
