'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { asStr, asInt, roundMoney, asMoney } = require('../lib/validate');
const shops = require('./shops');
const discounts = require('./discounts');
const loyalty = require('./loyalty');
const branches = require('./branches');
const adminService = require('./admin');
const publicSession = require('../lib/publicSession');

/**
 * إنشاء طلب من العميل — التحقق الكامل يقع على الخادم:
 * المحل مفتوح، رقم الترابيزة صحيح، الأصناف موجودة ومتاحة وتخص هذا المحل،
 * الخيارات صحيحة ومربوطة بالأصناف، والإجمالي يُحسب من قاعدة البيانات فقط
 * (أي أسعار يرسلها العميل تُهمَل تمامًا).
 */
async function createPublicOrder(db, slug, payload = {}, options = {}) {
  const shop = await shops.findBySlug(db, slug);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (!shops.isOpen(shop)) {
    throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
  }
  // مواعيد العمل الأسبوعية (F-05) — خارج الدوام: مرفوض على مستوى الخادم
  if (!shops.isOpenNow(shop)) {
    throw new HttpError(423, 'SHOP_HOURS', 'المحل مغلق الآن حسب مواعيد العمل — اطلب في المواعيد المحددة');
  }

  // نوع الخدمة (F-11): طاولة = جلوس؛ بدون طاولة يلزم service صريح (تاك أوي/توصيل)
  const wantsTable = payload.table !== undefined && payload.table !== null && payload.table !== '';
  const table = asInt(payload.table, { min: 1, max: shop.table_count });
  if (wantsTable && !table)
    throw new HttpError(400, 'INVALID_TABLE', `رقم الترابيزة يجب أن يكون بين 1 و${shop.table_count}`);
  let service = 'dine_in';
  if (!wantsTable) {
    service = String(payload.service || '');
    const allowed = options.allowPos ? ['takeaway', 'delivery', 'pos'] : ['takeaway', 'delivery'];
    if (!allowed.includes(service))
      throw new HttpError(400, 'INVALID_SERVICE', 'الطلب الخارجي يحتاج نوع خدمة: takeaway أو delivery');
  }
  // الهاتف اختياري دائمًا (تاك أوي/توصيل + الولاء F-17 حتى بالجلوس)
  let customerPhone = null;
  if (payload.customer_phone !== undefined && payload.customer_phone !== null && payload.customer_phone !== '') {
    const phone = asStr(payload.customer_phone, { min: 6, max: 20 });
    if (!/^[+\d][\d\s-]{5,19}$/.test(phone)) throw new HttpError(400, 'INVALID_PHONE_ORDER', 'رقم الهاتف غير صحيح');
    customerPhone = phone;
  }
  // الفرع (F-04): اختياري — يجب أن يكون فرعًا نشطًا من فروع هذا المحل
  let branchId = null;
  let branchName = null;
  const rawBranch = typeof payload.branch_id === 'string' ? payload.branch_id : '';
  if (rawBranch) {
    const br = await branches.byId(db, shop.id, rawBranch);
    if (br.active === false) throw new HttpError(400, 'BRANCH_INACTIVE', 'هذا الفرع غير متاح حاليًا');
    branchId = br.id;
    branchName = br.name;
  }

  const note = asStr(payload.note, { max: 300 }) || '';

  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 30)
    throw new HttpError(400, 'INVALID_ITEMS', 'الطلب فارغ أو عدد الأصناف كبير جدًا');

  // تحميل بيانات المنيو للمحل مرة واحدة
  const [items, groups, menuOptions] = await Promise.all([
    db.query('items', [{ field: 'shop_id', value: shop.id }]),
    db.query('option_groups', [{ field: 'shop_id', value: shop.id }]),
    db.query('options', [{ field: 'shop_id', value: shop.id }]),
  ]);
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const groupsByItem = new Map();
  for (const g of groups) {
    if (!groupsByItem.has(g.item_id)) groupsByItem.set(g.item_id, []);
    groupsByItem.get(g.item_id).push(g);
  }
  const optionsById = new Map(menuOptions.map((o) => [o.id, o]));
  const groupsById = new Map(groups.map((g) => [g.id, g]));

  const snapshots = [];
  let total = 0;

  for (const raw of payload.items) {
    const qty = asInt(raw && raw.qty, { min: 1, max: 10 });
    if (!qty) throw new HttpError(400, 'INVALID_QTY', 'الكمية يجب أن تكون بين 1 و10');

    const item = itemsById.get(raw && raw.item_id);
    if (!item) throw new HttpError(400, 'INVALID_ITEM', 'أحد الأصناف غير موجود في هذا المحل');
    if (item.available === false) throw new HttpError(400, 'ITEM_UNAVAILABLE', `«${item.name}» غير متاح حاليًا`);
    if (item.sold_out === true) throw new HttpError(400, 'ITEM_SOLD_OUT', `«${item.name}» نفد اليوم — جرّب صنفًا آخر`);
    // المخزون (الطور 5): الصنف المتتبع — نفاد أو كمية غير كافية تُرفض خادميًا
    const stockTracked = item.stock_qty !== null && item.stock_qty !== undefined;
    if (stockTracked) {
      if (item.stock_qty <= 0) throw new HttpError(400, 'ITEM_SOLD_OUT', `«${item.name}» نفدت كميته — جرّب صنفًا آخر`);
      if (qty > item.stock_qty)
        throw new HttpError(400, 'INSUFFICIENT_STOCK', `«${item.name}» المتاح ${item.stock_qty} فقط`);
    }

    // الخيارات المختارة
    let chosenIds = raw.option_ids === undefined ? [] : raw.option_ids;
    if (!Array.isArray(chosenIds) || chosenIds.length > 12 || new Set(chosenIds).size !== chosenIds.length)
      throw new HttpError(400, 'INVALID_OPTIONS', 'الخيارات غير صحيحة');

    const itemGroups = groupsByItem.get(item.id) || [];
    const chosen = [];
    const perGroupCount = new Map();

    for (const oid of chosenIds) {
      const opt = optionsById.get(oid);
      if (!opt) throw new HttpError(400, 'INVALID_OPTIONS', 'أحد الخيارات غير صحيح');
      const grp = groupsById.get(opt.group_id);
      if (!grp || grp.item_id !== item.id)
        throw new HttpError(400, 'INVALID_OPTIONS', 'أحد الخيارات لا يتبع الصنف المطلوب');
      chosen.push({ opt, grp });
      perGroupCount.set(grp.id, (perGroupCount.get(grp.id) || 0) + 1);
    }

    for (const grp of itemGroups) {
      const count = perGroupCount.get(grp.id) || 0;
      if (grp.selection === 'single' && count > 1)
        throw new HttpError(400, 'INVALID_OPTIONS', `لا يمكن اختيار أكثر من خيار من «${grp.name}»`);
      if (grp.required && count !== 1)
        throw new HttpError(400, 'INVALID_OPTIONS', `«${grp.name}» مطلوبة`);
    }

    const unit = item.price + chosen.reduce((s, c) => s + (c.opt.price_delta || 0), 0);
    const lineTotal = roundMoney(unit * qty);
    total = roundMoney(total + lineTotal);

    snapshots.push({
      item_id: item.id,
      name: item.name,
      name_en: item.name_en || null,
      qty,
      unit_price: roundMoney(unit),
      options: chosen.map((c) => ({
        group_name: c.grp.name,
        option_name: c.opt.name,
        price_delta: c.opt.price_delta || 0,
      })),
      line_total: lineTotal,
    });
  }

  if (total <= 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');

  // كود الخصم (F-06): التحقق والحساب خادمي حصريًا ثم تُخصم من المجموع
  let discount = null;
  const rawCode = typeof payload.discount_code === 'string' ? payload.discount_code : '';
  if (rawCode.trim()) {
    discount = await discounts.validateForOrder(db, shop.id, rawCode, total);
  }

  // رسوم التوصيل (F-11): تُحدد بالمحل وتطبق على توصيل فقط
  const deliveryFee = service === 'delivery' ? Math.max(0, asMoney(shop.delivery_fee) || 0) : 0;
  let grandTotal = roundMoney(Math.max(0, total - (discount ? discount.amount : 0)) + deliveryFee);
  if (grandTotal <= 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');

  // استرداد نقاط الولاء (F-17): تحقق خادمي من الرصيد والسقف ثم الخصم والخصم الفوري من الرصيد
  let loyaltyUse = null;
  if (payload.redeem_points !== undefined && payload.redeem_points !== null && Number(payload.redeem_points) > 0) {
    loyaltyUse = await loyalty.applyRedeem(db, shop, customerPhone, payload.redeem_points, grandTotal);
    grandTotal = roundMoney(Math.max(0, grandTotal - loyaltyUse.discount));
    if (grandTotal <= 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');
  }

  // الضريبة (D8): على القيمة الخاضعة = المجموع − خصم الكود − خصم النقاط (لا على التوصيل ولا الإكرامية)
  let taxTotal = 0;
  const taxPctRaw = Number(shop.tax_percent);
  const taxPct = Number.isFinite(taxPctRaw) && taxPctRaw > 0 ? Math.min(30, Math.round(taxPctRaw * 100) / 100) : 0;
  if (taxPct > 0) {
    const taxable = Math.max(0, roundMoney(total - (discount ? discount.amount : 0) - (loyaltyUse ? loyaltyUse.discount : 0)));
    taxTotal = Math.round(taxable * taxPct) / 100;
    grandTotal = roundMoney(grandTotal + taxTotal);
  }

  // الإكرامية (D6): تُضاف آخرًا فوق كل شيء — لا تخضع للخصومات ولا سقف الاسترداد
  let tip = 0;
  if (payload.tip !== undefined && payload.tip !== null && payload.tip !== '') {
    tip = Math.round(Number(payload.tip) * 100) / 100;
    if (!Number.isFinite(tip) || tip < 0 || tip > 1000)
      throw new HttpError(400, 'INVALID_TIP', 'الإكرامية يجب أن تكون بين 0 و1000');
    grandTotal = roundMoney(grandTotal + tip);
  }

  // الدفع لا يُقبل من الطلبات العامة؛ يُسجّل فقط من شاشة POS بعد المصادقة.
  const paymentMethods = ['cash', 'card', 'instapay', 'wallet', 'unpaid'];
  if (options.allowPos && payload.payment_method !== undefined && !paymentMethods.includes(String(payload.payment_method)))
    throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'طريقة الدفع غير صحيحة');
  const paymentMethod = options.allowPos ? String(payload.payment_method || 'cash') : 'unpaid';
  const paymentStatus = options.allowPos && paymentMethod !== 'unpaid' ? 'paid' : 'unpaid';

  // حدود الخطة المجانية (BIZ-02) — مفرضة على مستوى الخادم
  if ((shop.plan || 'free') !== 'pro') {
    const settings = await adminService.getSettings(db);
    if ((await monthOrderCount(db, shop)) >= settings.free_order_limit)
      throw new HttpError(402, 'PLAN_LIMIT', 'بلغ هذا المحل حد الطلبات الشهري للخطة المجانية — تُرفض الطلبات حتى الترقية أو تجديد الدورة');
  }

  const id = crypto.randomUUID();
  const clientToken = publicSession.issue();
  const now = Date.now();
  const order = {
    shop_id: shop.id,
    table_number: table || null,
    service,
    customer_phone: customerPhone,
    branch_id: branchId,
    branch_name: branchName,
    note,
    subtotal: total,
    discount_code: discount ? discount.code : null,
    discount_amount: discount ? discount.amount : 0,
    loyalty_points_used: loyaltyUse ? loyaltyUse.points_used : 0,
    loyalty_discount: loyaltyUse ? loyaltyUse.discount : 0,
    delivery_fee: deliveryFee,
    tax_percent: taxPct,
    tax_total: taxTotal,
    tip,
    payment_method: paymentMethod,
    payment_status: paymentStatus,
    source: options.allowPos ? 'pos' : 'qr',
    total: grandTotal,
    status: 'pending',
    eta_minutes: null,
    accepted_at: null,
    created_at: now,
    items: snapshots,
    client_session_hash: publicSession.digest(clientToken),
  };
  await db.set('orders', id, order);
  // خصم المخزون (الطور 5) — بعد نجاح الإنشاء حصرًا (الطلبات المرفوضة لا تخصم)
  for (const snap of snapshots) {
    const it = itemsById.get(snap.item_id);
    if (it && it.stock_qty !== null && it.stock_qty !== undefined) {
      await db.update('items', it.id, { stock_qty: Math.max(0, it.stock_qty - snap.qty) });
    }
  }
  // كسب نقاط الولاء من الإجمالي النهائي — مرة واحدة لكل طلب (F-17)
  const pointsEarned = await loyalty.credit(db, shop, customerPhone, grandTotal);
  if (pointsEarned > 0) await db.update('orders', id, { points_earned: pointsEarned, loyalty_credited: true });
  if (discount) {
    // عدّاد الاستخدام: قراءة → كتابة (تسلسل كافٍ داخل نسخة واحدة)
    const rows = await db.query('discounts', [{ field: 'id', value: discount.id }]);
    if (rows[0]) await db.update('discounts', discount.id, { used_count: (rows[0].used_count || 0) + 1 });
  }
  return { id, client_token: clientToken, total: grandTotal, subtotal: total, discount_amount: order.discount_amount, loyalty_discount: order.loyalty_discount, tax_total: taxTotal, points_earned: pointsEarned, delivery_fee: deliveryFee, tip, table_number: order.table_number, branch_name: branchName, service, payment_method: paymentMethod, payment_status: paymentStatus, source: order.source, created_at: now };
}

/** إنشاء طلب من شاشة POS بعد المصادقة؛ يعيد استخدام تحقق الأسعار والمخزون نفسه. */
async function createShopOrder(db, shopId, payload = {}, branchId = null) {
  const shop = await db.get('shops', shopId);
  if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (branchId && payload.branch_id && payload.branch_id !== branchId)
    throw new HttpError(403, 'BRANCH_SCOPE', 'لا تملك صلاحية هذا الفرع');
  return createPublicOrder(db, shop.slug, { ...payload, branch_id: branchId || payload.branch_id, service: payload.service || 'pos' }, { allowPos: true });
}

/** حالة الطلب للعميل — بدون كشف مراحل العمل الداخلية */
async function publicStatus(db, orderId) {
  if (typeof orderId !== 'string' || orderId.length < 8) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const order = await db.get('orders', orderId);
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const shop = await db.get('shops', order.shop_id);
  const state = order.status === 'pending' ? 'waiting' : 'accepted';
  return {
    id: order.id,
    state,
    eta_minutes: state === 'accepted' ? order.eta_minutes : null,
    created_at: order.created_at,
    table_number: order.table_number,
    service: order.service || 'dine_in',
    payment_method: order.payment_method || 'unpaid',
    payment_status: order.payment_status || 'unpaid',
    source: order.source || 'qr',
    branch_name: order.branch_name || null,
    discount_code: order.discount_code || null,
    discount_amount: order.discount_amount || 0,
    loyalty_points_used: order.loyalty_points_used || 0,
    loyalty_discount: order.loyalty_discount || 0,
    delivery_fee: order.delivery_fee || 0,
    tax_percent: order.tax_percent || 0,
    tax_total: order.tax_total || 0,
    tip: order.tip || 0,
    rating: order.rating ? { stars: order.rating.stars, comment: order.rating.comment || '' } : null,
    total: order.total,
    items: (order.items || []).map((i) => ({
      name: i.name,
      name_en: i.name_en,
      qty: i.qty,
      unit_price: i.unit_price,
      options: (i.options || []).map((o) => ({ group_name: o.group_name, option_name: o.option_name, price_delta: o.price_delta })),
      line_total: i.line_total,
    })),
    note: order.note || '',
    // the status link can be shared or screenshotted: never echo the full number
    customer_phone: order.customer_phone ? '••••' + String(order.customer_phone).replace(/\D/g, '').slice(-3) : null,
    points_earned: order.points_earned || 0,
    shop: shop ? { name: shop.name, phone: shop.phone, menu_language: shop.menu_language, currency: shop.currency || 'EGP' } : null,
  };
}

/** تسجيل هاتف الزبون على طلب ترابيزة (F-17) — يكسب نقاط الولاء مرة واحدة فقط */
async function setPhone(db, orderId, phone, clientToken) {
  if (typeof orderId !== 'string' || orderId.length < 8) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  phone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';
  if (!/^[+\d][\d\s-]{5,19}$/.test(phone)) throw new HttpError(400, 'PHONE_INVALID', 'رقم الموبايل مش صحيح');
  const order = await db.get('orders', orderId);
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  publicSession.requireMatch(clientToken, order.client_session_hash);
  const firstTime = !order.customer_phone;
  await db.update('orders', orderId, { customer_phone: phone });
  let pointsEarned = order.points_earned || 0;
  if (firstTime && !order.loyalty_credited) {
    const shop = await db.get('shops', order.shop_id);
    if (shop) {
      pointsEarned = (await loyalty.credit(db, shop, phone, order.total)) || 0;
      if (pointsEarned > 0) await db.update('orders', orderId, { loyalty_credited: true, points_earned: pointsEarned });
    }
  }
  return { ok: true, points_earned: pointsEarned };
}

/** تقييم الطلب (D6) — مرة واحدة لكل طلب؛ النجوم 1..5 وتعليق اختياري */
async function rateOrder(db, orderId, payload = {}, clientToken) {
  if (typeof orderId !== 'string' || orderId.length < 8) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const stars = Math.floor(Number(payload.stars));
  if (!Number.isFinite(stars) || stars < 1 || stars > 5)
    throw new HttpError(400, 'INVALID_RATING', 'التقييم يجب أن يكون من 1 إلى 5 نجوم');
  const comment = typeof payload.comment === 'string' ? payload.comment.trim().slice(0, 300) : '';
  const order = await db.get('orders', orderId);
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  publicSession.requireMatch(clientToken, order.client_session_hash);
  if (order.rating) throw new HttpError(409, 'ALREADY_RATED', 'تم تقييم هذا الطلب من قبل');
  await db.update('orders', orderId, { rating: { stars, comment, created_at: Date.now() } });
  return { ok: true, stars };
}

/** قائمة طلبات المحل للوحة التحكم (الأحدث أولًا) */
async function listForShop(db, shopId, branchId = null) {
  const filters = [{ field: 'shop_id', value: shopId }];
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  // Indexed read of the latest 100 only; the old version read the full history on every poll.
  return db.queryOrdered('orders', filters, { orderBy: 'created_at', direction: 'desc', limit: 100 });
}

/** Orders in a time window (CSV export). Not capped at 100 like the live list. */
async function listRange(db, shopId, { from = 0, to = Infinity, limit = 10000 } = {}) {
  const filters = [{ field: 'shop_id', value: shopId }];
  if (Number.isFinite(from) && from > 0) filters.push({ field: 'created_at', op: '>=', value: from });
  if (Number.isFinite(to)) filters.push({ field: 'created_at', op: '<=', value: to });
  return db.queryOrdered('orders', filters, { orderBy: 'created_at', direction: 'desc', limit });
}

/** Start of the current month in the cafe's time zone */
function monthStartMs(shop = null, now = Date.now()) {
  const tz = require('../lib/tz');
  return tz.monthStartMs(tz.shopTz(shop), now);
}

/** Orders created this month: an aggregate count, no document reads */
async function monthOrderCount(db, shop) {
  const s = typeof shop === 'string' ? await db.get('shops', shop) : shop;
  if (!s) return 0;
  return db.count('orders', [
    { field: 'shop_id', value: s.id },
    { field: 'created_at', op: '>=', value: monthStartMs(s) },
  ]);
}

/** قبول الطلب: جديد → قيد التحضير + تحديد الوقت المتوقع */
async function accept(db, shopId, orderId, etaMinutes, actor = {}) {
  if (!['platform_admin', 'owner', 'cashier', 'staff'].includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', 'قبول الطلب يحتاج دور الكاشير');
  const order = await mustShopOrder(db, shopId, orderId, actor.branch_id || null);
  if (order.status !== 'pending')
    throw new HttpError(409, 'ALREADY_ACCEPTED', 'تم قبول هذا الطلب من قبل');
  const eta = asInt(etaMinutes, { min: 1, max: 300 });
  if (!eta) throw new HttpError(400, 'INVALID_ETA', 'الوقت المتوقع يجب أن يكون بين 1 و300 دقيقة');
  return db.update('orders', orderId, {
    status: 'preparing',
    eta_minutes: eta,
    accepted_at: Date.now(),
    accepted_by: actor.user?.email || actor.user?.id || null,
  });
}

/** تقدم المراحل: قيد التحضير → جاهز → تم */
const TRANSITIONS = { preparing: 'ready', ready: 'done' };

async function setStage(db, shopId, orderId, stage, actor = {}) {
  const allowed = stage === 'ready' ? ['platform_admin', 'owner', 'barista', 'staff'] : stage === 'done' ? ['platform_admin', 'owner', 'waiter', 'staff'] : [];
  if (!allowed.includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', stage === 'ready' ? 'تجهيز الطلب يحتاج دور الباريستا' : 'تسليم الطلب يحتاج دور النادل');
  const order = await mustShopOrder(db, shopId, orderId, actor.branch_id || null);
  const expected = TRANSITIONS[order.status];
  if (stage !== 'ready' && stage !== 'done')
    throw new HttpError(400, 'INVALID_STAGE', 'المرحلة غير صحيحة');
  if (expected !== stage)
    throw new HttpError(400, 'INVALID_TRANSITION', 'لا يمكن نقل الطلب لهذه المرحلة من حالته الحالية');
  const fields = { status: stage };
  if (stage === 'ready') { fields.ready_by = actor.user?.email || actor.user?.id || null; fields.prepared_by = fields.ready_by; fields.ready_at = Date.now(); }
  if (stage === 'done') { fields.delivered_by = actor.user?.email || actor.user?.id || null; fields.delivered_at = Date.now(); }
  return db.update('orders', orderId, fields);
}

async function mustShopOrder(db, shopId, orderId, branchId = null) {
  if (typeof orderId !== 'string' || !orderId) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const order = await db.get('orders', orderId);
  if (!order || order.shop_id !== shopId || (branchId && order.branch_id !== branchId)) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  return order;
}

module.exports = { createPublicOrder, createShopOrder, publicStatus, setPhone, rateOrder, listForShop, listRange, monthStartMs, monthOrderCount, accept, setStage };
