'use strict';

const crypto = require('crypto');

const { HttpError } = require('../lib/errors');
const { asStr, asInt } = require('../lib/validate');
const money = require('../lib/money');
const moneyView = require('../lib/moneyView');
const shops = require('./shops');
const discounts = require('./discounts');
const loyalty = require('./loyalty');
const loyaltyRewards = require('./loyaltyRewards');
const branches = require('./branches');
const adminService = require('./admin');
const plans = require('../lib/plans');
const publicSession = require('../lib/publicSession');
const finance = require('./finance');
const reversal = require('./orderReversal');
const inventory = require('./inventory');
const pmMethods = require('./paymentMethods');
const stations = require('../lib/stations');
const idempotency = require('../lib/idempotency');
const orderNumbers = require('../lib/orderNumbers');
const scheduling = require('./scheduling');
const splitBills = require('./splitBills');
const deliveryZones = require('./deliveryZones');
const { cursorFromRows } = require('../lib/cursor');
const guestSessions = require('./sessions');

/** حقول المال في ملخص الطلب (الرد المختصر) — العرض على الحدود فقط */
const ORDER_MONEY_FIELDS = ['subtotal', 'discount_amount', 'loyalty_discount', 'delivery_fee', 'tax_total', 'tip', 'total'];
function presentSummary(row) {
  const out = { ...row };
  for (const field of ORDER_MONEY_FIELDS) if (money.isMinor(out[field])) out[field] = money.toMajor(out[field]);
  return out;
}

/**
 * تسعير سطر واحد من المنيو الحالي — المصدر الوحيد لسعر السطر، بيستخدمه إنشاء الطلب
 * وتعديله بعد الإرسال. السعر من قاعدة البيانات فقط: سعر الصنف + فروق الخيارات،
 * والخيارات بتتحقق من مجموعاتها (اختيار واحد/إجباري) قبل الحساب.
 */
function priceLine({ shop, item, chosenIds = [], qty, note = '', itemGroups = [], optionsById, groupsById }) {
  if (!Array.isArray(chosenIds) || chosenIds.length > 12 || new Set(chosenIds).size !== chosenIds.length)
    throw new HttpError(400, 'INVALID_OPTIONS', 'الخيارات غير صحيحة');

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

  const unit = money.sum([item.price, ...chosen.map((c) => money.orZero(c.opt.price_delta))]);
  const lineTotal = money.mul(unit, qty);
  return {
    lineTotal,
    line: {
      item_id: item.id,
      name: item.name,
      name_en: item.name_en || null,
      qty,
      note: note || null,
      unit_price: unit,
      options: chosen.map((c) => ({
        group_name: c.grp.name,
        option_name: c.opt.name,
        price_delta: money.orZero(c.opt.price_delta),
      })),
      line_total: lineTotal,
      // المحطة بتتنسخ على السطر وقت الطلب: تعديل المنيو بعد كده ما يغيّرش تاريخ تذاكر قديمة
      station: stations.effective(shop, item.station),
      status: 'pending',
      served_at: null,
      voided_at: null,
      voided_by: null,
      voided_reason: null,
    },
  };
}

/**
 * إنشاء طلب من العميل — التحقق الكامل يقع على الخادم:
 * المحل مفتوح، رقم الترابيزة صحيح، الأصناف موجودة ومتاحة وتخص هذا المحل،
 * الخيارات صحيحة ومربوطة بالأصناف، والإجمالي يُحسب من قاعدة البيانات فقط،
 * وتسجيل الطلب وخصم الكوبون واسترداد/كسب نقاط الولاء يتم داخل معاملة ذرية واحدة.
 */
async function createPublicOrder(db, slug, payload = {}, options = {}) {
  const shop = await shops.findBySlug(db, slug);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  // مسودة إعداد (البند 3): طلبات الزبائن تبدأ بعد النشر — مسارات الكاشير (allowPos) لا تُمنع
  if (shop.published === false && !options.allowPos) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (!shops.isOpen(shop)) {
    throw new HttpError(423, 'SHOP_CLOSED', 'المنيو غير متاح مؤقتًا');
  }
  // مواعيد العمل الأسبوعية (F-05) — خارج الدوام: مرفوض على مستوى الخادم.
  // الطلب المجدول لوقت لاحق ما بيقفش على مواعيد اللحظة دي.
  const wantsScheduled = payload.scheduled_for !== undefined && payload.scheduled_for !== null && payload.scheduled_for !== '';
  if (!wantsScheduled && !shops.isOpenNow(shop)) {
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
    if (!/^[+\d][\d\s()-]{5,19}$/.test(phone)) throw new HttpError(400, 'INVALID_PHONE_ORDER', 'رقم الهاتف غير صحيح');
    customerPhone = phone;
  }
  // اسم الزبون (اختياري): يظهر في رسالة الطلب على واتساب المحل ولوحة الطلبات
  let customerName = null;
  if (payload.customer_name !== undefined && payload.customer_name !== null && payload.customer_name !== '') {
    customerName = asStr(payload.customer_name, { min: 2, max: 40 });
    if (!customerName) throw new HttpError(400, 'INVALID_NAME_ORDER', 'اسم الزبون غير صحيح');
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

  // طلب مجدول: وقت مستقبلي صريح — بيتحول لطلب شغّال في وقته (services/scheduling)
  const scheduledFor = scheduling.parseScheduledFor(payload.scheduled_for, Date.now());

  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 30)
    throw new HttpError(400, 'INVALID_ITEMS', 'الطلب فارغ أو عدد الأصناف كبير جدًا');

  // إعادة المحاولة بنفس المفتاح = نفس الرد الأصلي، بلا طلب تاني (D5)
  const idemKey = options.dryRun ? null : idempotency.normalizeKey(options.idempotencyKey);
  if (idemKey) {
    const prior = await idempotency.replay(db, 'order', shop.id, idemKey);
    if (prior) return prior;
  }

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

    // ملاحظة على الصنف نفسه («بدون بصل»، «حار زيادة») — منفصلة عن ملاحظة الطلب كله
    const lineNote = asStr(raw && raw.note, { max: 120 }) || '';

    // الخيارات المختارة: التحقق والسعر في دالة واحدة بتستخدمها إنشاء الطلب وتعديله
    const priced = priceLine({
      shop,
      item,
      chosenIds: raw.option_ids === undefined ? [] : raw.option_ids,
      qty,
      note: lineNote,
      itemGroups: groupsByItem.get(item.id) || [],
      optionsById,
      groupsById,
    });
    total = money.sum([total, priced.lineTotal]);
    snapshots.push(priced.line);
  }

  if (total <= 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');

  // البحث المبدئي عن وثيقة كود الخصم (يُعاد التحقق من حالتها وعدّادها ذريًا داخل المعاملة)
  const rawCode = typeof payload.discount_code === 'string' ? payload.discount_code : '';
  const discountCandidate = rawCode.trim() ? await discounts.findByCode(db, shop.id, rawCode) : null;

  // التحقق المسبق من الإكرامية وطريقة الدفع قبل دخول المعاملة
  let tip = 0;
  if (payload.tip !== undefined && payload.tip !== null && payload.tip !== '') {
    tip = money.parse(payload.tip);
    if (tip === null || tip > 1000 * money.MINOR_PER_MAJOR)
      throw new HttpError(400, 'INVALID_TIP', 'الإكرامية يجب أن تكون بين 0 و1000');
  }

  // طريقة الدفع بتتحقق من طرق المحل المفعّلة (مش من قائمة ثابتة في الكود)،
  // وبنحفظ لقطة (id + نوع + الاسم) على الطلب عشان تعديل الطريقة بعدين ميوهمش التقارير.
  let paymentMethod = 'unpaid';
  let paymentKind = null;
  let paymentSnapshot = null;
  if (options.allowPos) {
    const wanted = payload.payment_method === undefined || payload.payment_method === null || payload.payment_method === ''
      ? null
      : String(payload.payment_method);
    if (wanted === 'unpaid') {
      paymentMethod = 'unpaid';
    } else {
      const enabled = pmMethods.shopList(shop).filter((m) => m.enabled);
      const hit = wanted
        ? enabled.find((m) => m.id === wanted) || null
        : enabled.find((m) => m.kind === 'cash') || enabled[0] || null;
      if (!hit) throw new HttpError(400, 'INVALID_PAYMENT_METHOD', 'طريقة الدفع غير صحيحة');
      paymentMethod = hit.id;
      paymentKind = hit.kind;
      paymentSnapshot = pmMethods.snapshotOf(hit);
    }
  }
  const paymentStatus = options.allowPos && paymentMethod !== 'unpaid' ? 'paid' : 'unpaid';

  // التحقق من مصادقة رقم الولاء قبل الاسترداد
  const loyaltyCfg = await loyalty.getConfig(db, shop);
  const wantsRedeem = payload.redeem_points !== undefined && payload.redeem_points !== null && Number(payload.redeem_points) > 0;
  if (wantsRedeem) {
    if (!loyaltyCfg.enabled) throw new HttpError(400, 'LOYALTY_OFF', 'برنامج الولاء غير مفعل في هذا المحل');
    if (!customerPhone) throw new HttpError(400, 'PHONE_REQUIRED', 'الاسترداد يحتاج رقم الهاتف');
    await loyalty.requireVerifiedSession(db, customerPhone, payload.loyalty_token, options.env);
  }

  // حدود الخطة (BIZ-02) — مفرضة على مستوى الخادم من جدول lib/plans.js
  // (التسعير المسبق لا يستهلك ولا يفحص الحد)
  if (!options.dryRun) {
    const settings = await adminService.getSettings(db);
    const limitError = plans.limitError(shop, settings, 'orders_per_month', await monthOrderCount(db, shop));
    if (limitError) throw limitError;
  }

  // التوصيل: منطقة + رسومها (مناطق المحل لو موجودة، وإلا الرسوم المسطحة القديمة).
  // الحسم والتحقق قبل المعاملة: رسوم بالقروش، حد أدنى، ونطاق — كلها رسائل مفهومة للزبون.
  let deliveryFee = 0;
  let deliveryZone = null;
  let deliveryArea = null;
  if (service === 'delivery') {
    const resolved = deliveryZones.resolveForOrder(shop, payload, { subtotal: total });
    deliveryFee = resolved.fee;
    deliveryZone = resolved.zone;
    deliveryArea = resolved.area;
  }
  const deliveryWire = deliveryZone
    ? {
        id: deliveryZone.id,
        name: deliveryZone.name,
        fee: moneyView.amount(deliveryFee),
        min_order: moneyView.amount(money.orZero(deliveryZone.min_order)),
        eta_minutes: deliveryZone.eta_minutes || null,
        area: deliveryArea,
      }
    : null;
  const taxPctRaw = Number(shop.tax_percent);
  const taxPct = Number.isFinite(taxPctRaw) && taxPctRaw > 0 ? Math.min(30, Math.round(taxPctRaw * 100) / 100) : 0;

  const id = crypto.randomUUID();
  const clientToken = publicSession.issue();
  const clientSessionHash = publicSession.digest(clientToken);

  // التسعير المسبق (BUG-04/PROP-02): نفس القراءات والحساب بلا أي كتابة — معاملة وهمية تتجاهل الكتابات
  const runner = options.dryRun
    ? (fn) => fn({ get: (c, docId) => db.get(c, docId), create() {}, set() {}, update() {}, delete() {} })
    : (fn) => db.runTransaction(fn);

  // المعاملة الذرية: قراءة الكوبون ورصيد الولاء ← حساب وتحقق ← كتابة الطلب وتحديث الكوبون والرصيد معًا
  // مفتاح التكرار بيتكتب جوه نفس المعاملة، فمحاولتان متزامنتان بنفس المفتاح
  // ما ينجحوش مع بعض: واحدة بتنشئ الطلب، والتانية بتقرا الرد المخزَّن.
  let created;
  const runCreate = () => runner(async (tx) => {
    const now = Date.now();
    // 1) جميع القراءات أولًا (عقد معاملات Firestore)
    const freshDiscount = discountCandidate ? await tx.get('discounts', discountCandidate.id) : null;
    const accState = loyaltyCfg.enabled && customerPhone
      ? await loyalty.readAccountTx(tx, shop.id, customerPhone, options.env)
      : null;

    const activeShift = options.actor && paymentStatus === 'paid'
      ? await finance.readActive(tx, shop.id, options.actor) : null;

    // رقم الطلب اليومي: عدّاد (محل + فرع + يوم المحل) بيتقرا مع باقي القراءات
    // وبيتكتب في نفس المعاملة، فطلبين متزامنين ما ياخدوش نفس الرقم
    const orderDay = orderNumbers.dayFor(shop, now);
    const counterKey = orderNumbers.counterId(shop.id, branchId, orderDay);
    const counter = await tx.get(orderNumbers.COLLECTION, counterKey);

    // 2) التحقق والحسابات النقية
    const discount = discountCandidate ? discounts.validateDoc(freshDiscount, total, now, customerPhone) : null;
    let grandTotal = Math.max(0, total - (discount ? discount.amount : 0)) + deliveryFee;
    if (grandTotal < 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');

    let loyaltyUse = null;
    if (wantsRedeem) {
      loyaltyUse = loyalty.computeRedeem(
        loyaltyCfg,
        accState ? accState.doc.points : 0,
        customerPhone,
        payload.redeem_points,
        grandTotal
      );
      grandTotal = Math.max(0, grandTotal - loyaltyUse.discount);
      if (grandTotal < 0) throw new HttpError(400, 'INVALID_TOTAL', 'إجمالي الطلب غير صحيح');
    }

    let taxTotal = 0;
    if (taxPct > 0) {
      const taxable = Math.max(0, total - (discount ? discount.amount : 0) - (loyaltyUse ? loyaltyUse.discount : 0));
      taxTotal = money.percent(taxable, taxPct);
      grandTotal += taxTotal;
    }

    if (tip > 0) grandTotal += tip;

    const pointsEarned = loyaltyCfg.enabled && customerPhone
      ? loyalty.pointsFor(grandTotal, loyaltyCfg.points_per_unit)
      : 0;

    if (options.dryRun) {
      return presentSummary({
        quote: true,
        currency: shop.currency || 'EGP',
        subtotal: total,
        discount_code: discount ? discount.code : null,
        discount_amount: discount ? discount.amount : 0,
        loyalty_points_used: loyaltyUse ? loyaltyUse.points_used : 0,
        loyalty_discount: loyaltyUse ? loyaltyUse.discount : 0,
        delivery_fee: deliveryFee,
        delivery_zone: deliveryWire,
        tax_percent: taxPct,
        tax_total: taxTotal,
        tip,
        total: grandTotal,
        points_earned: pointsEarned,
        service,
      });
    }

    const floorTarget = await guestSessions.readOrderTarget(tx, shop.id, table, branchId, { paid: paymentStatus === 'paid' });
    // 3) جميع الكتابات معًا بشكل ذري
    const order = {
      shop_id: shop.id,
      table_number: table || null,
      service,
      customer_phone: customerPhone,
      customer_name: customerName,
      branch_id: branchId,
      branch_name: branchName,
      note,
      subtotal: total,
      discount_code: discount ? discount.code : null,
      discount_id: discount && freshDiscount ? freshDiscount.id : null,
      discount_amount: discount ? discount.amount : 0,
      loyalty_points_used: loyaltyUse ? loyaltyUse.points_used : 0,
      loyalty_discount: loyaltyUse ? loyaltyUse.discount : 0,
      points_earned: pointsEarned,
      loyalty_credited: pointsEarned > 0,
      delivery_fee: deliveryFee,
      delivery_zone_id: deliveryZone ? deliveryZone.id : null,
      delivery_zone_name: deliveryZone ? deliveryZone.name : null,
      delivery_area: deliveryArea,
      delivery_zone_eta_minutes: deliveryZone ? deliveryZone.eta_minutes || null : null,
      tax_percent: taxPct,
      tax_total: taxTotal,
      tip,
      payment_method: paymentMethod,
      payment_kind: paymentKind,
      payment_snapshot: paymentSnapshot,
      payment_status: paymentStatus,
      paid_at: paymentStatus === 'paid' ? now : null,
      paid_by: paymentStatus === 'paid' ? options.actor?.user_id || null : null,
      payment_shift_id: activeShift?.id || null,
      source: options.allowPos ? 'pos' : 'qr',
      total: grandTotal,
      status: scheduledFor ? 'scheduled' : 'pending',
      scheduled_for: scheduledFor,
      scheduled_state: scheduledFor ? 'scheduled' : null,
      eta_minutes: null,
      accepted_at: null,
      pickup_called_at: null,
      created_at: now,
      items: snapshots,
      client_session_hash: clientSessionHash,
    };

    if (options.actor && paymentStatus === 'paid') {
      finance.writeEvent(tx, activeShift, { shop_id: shop.id, branch_id: branchId, user_id: options.actor.user_id, user_name: options.actor.user_name, type: 'payment', order_id: id, amount: grandTotal, tax: taxTotal, tip, method: paymentMethod, method_kind: paymentKind || 'other', method_snapshot: paymentSnapshot, created_at: now });
    }
    if (floorTarget) order.guest_session_id = floorTarget.session.id;
    const seq = orderNumbers.nextSeq(counter);
    order.order_no = seq;
    order.order_day = orderDay;
    tx.create('orders', id, order);
    tx.set(orderNumbers.COLLECTION, counterKey, {
      shop_id: shop.id,
      branch_id: branchId || null,
      day: orderDay,
      next_seq: seq + 1,
      updated_at: now,
    });
    if (floorTarget) guestSessions.appendOrder(tx, floorTarget, id, now);

    if (freshDiscount) {
      tx.update('discounts', freshDiscount.id, {
        shop_id: shop.id,
        used_count: (freshDiscount.used_count || 0) + 1,
      });
    }

    if (accState) {
      loyalty.writeAccountDeltaTx(
        tx,
        shop.id,
        customerPhone,
        accState,
        {
          pointsUsed: loyaltyUse ? loyaltyUse.points_used : 0,
          pointsEarned,
        },
        now
      );
    }

    const result = {
      id,
      order_no: seq,
      order_day: orderDay,
      client_token: clientToken,
      total: grandTotal,
      subtotal: total,
      discount_amount: order.discount_amount,
      loyalty_discount: order.loyalty_discount,
      tax_total: taxTotal,
      points_earned: pointsEarned,
      delivery_fee: deliveryFee,
      delivery_zone: deliveryWire,
      tip,
      table_number: order.table_number,
      branch_name: branchName,
      service,
      payment_method: paymentMethod,
      payment_kind: paymentKind,
      payment_status: paymentStatus,
      source: order.source,
      scheduled_for: scheduledFor,
      created_at: now,
    };
    // المفتاح بيحفظ الشكل اللي بيتبعت للعميل نفسه، فإعادة المحاولة بترجع نفس الرد بالظبط
    const wire = presentSummary(result);
    idempotency.record(tx, 'order', shop.id, idemKey, wire, now);
    return wire;
  });
  try {
    created = await runCreate();
  } catch (err) {
    if (idemKey && idempotency.isAlreadyExists(err)) {
      const prior = await idempotency.replay(db, 'order', shop.id, idemKey);
      if (prior) return prior;
      throw new HttpError(409, 'ORDER_IN_FLIGHT', 'الطلب قيد التنفيذ بالفعل — أعد المحاولة بعد لحظات');
    }
    throw err;
  }

  // خصم مكونات الوصفة من المخزون بعد تثبيت الطلب: فشل الخصم لا يُفشل الطلب أبدًا
  if (!options.dryRun) {
    await inventory.applyOrderDeduction(db, shop, created.id, snapshots, {
      actor: options.actor || null,
      log: (e) => console.error('[inventory] deduction failed:', e && e.message),
    });
  }

  // تنبيه حد المكافأة (مالك + كاشير على تيليجرام) بعد تثبيت الطلب: تعثر الإشعار لا يُفشل الطلب
  if (!options.dryRun && customerPhone) {
    await loyaltyRewards.notifyThresholdSafely({
      db,
      env: options.env || process.env,
      notifier: options.notifier || null,
      shop,
      phone: customerPhone,
      customerName,
    });
  }

  return created;
}

/** إنشاء طلب من شاشة POS بعد المصادقة؛ يعيد استخدام تحقق الأسعار نفسه. */
async function createShopOrder(db, shopId, payload = {}, branchId = null, env = process.env, actor = null) {
  const shop = await db.get('shops', shopId);
  if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  if (branchId && payload.branch_id && payload.branch_id !== branchId)
    throw new HttpError(403, 'BRANCH_SCOPE', 'لا تملك صلاحية هذا الفرع');
  return createPublicOrder(
    db,
    shop.slug,
    { ...payload, branch_id: branchId || payload.branch_id, service: payload.service || 'pos' },
    { allowPos: true, env, actor, idempotencyKey: payload.idempotency_key }
  );
}

/** حالة الطلب للعميل — بدون كشف مراحل العمل الداخلية */
async function publicStatus(db, orderId) {
  if (typeof orderId !== 'string' || orderId.length < 8) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const order = await db.get('orders', orderId);
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const shop = await db.get('shops', order.shop_id);
  const state = order.status === 'cancelled' ? 'cancelled' : order.status === 'pending' ? 'waiting' : 'accepted';
  // INC-02: المرحلة التفصيلية للزبون (state يبقى للتوافق مع التطبيقات القديمة)
  const stage = { pending: 'waiting', preparing: 'preparing', ready: 'ready', done: 'done', cancelled: 'cancelled' }[order.status] || 'preparing';
  return moneyView.of('orders', {
    id: order.id,
    order_no: order.order_no || null,
    order_day: order.order_day || null,
    state,
    stage,
    cancel_reason: state === 'cancelled' ? order.cancel_reason || null : null,
    eta_minutes: state === 'accepted' ? order.eta_minutes : null,
    created_at: order.created_at,
    scheduled_for: order.scheduled_for || null,
    late: order.late === true,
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
    delivery_zone_name: order.delivery_zone_name || null,
    delivery_area: order.delivery_area || null,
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
      note: i.note || null,
      options: (i.options || []).map((o) => ({ group_name: o.group_name, option_name: o.option_name, price_delta: o.price_delta })),
      line_total: i.line_total,
      // حالة كل صنف على حدة: الزبون بيشوف اللي اتجهز واللي لسه (بلا تفاصيل داخلية زي المحطة)
      status: i.status || 'pending',
      served_at: i.served_at || null,
    })),
    progress: progressOf(order),
    note: order.note || '',
    // the status link can be shared or screenshotted: never echo the full number
    customer_phone: order.customer_phone ? '••••' + String(order.customer_phone).replace(/\D/g, '').slice(-3) : null,
    points_earned: order.points_earned || 0,
    shop: shop ? { name: shop.name, phone: shop.phone, menu_language: shop.menu_language, currency: shop.currency || 'EGP' } : null,
  });
}

/** تسجيل هاتف الزبون على طلب ترابيزة (F-17) — ذري ويكسب نقاط الولاء مرة واحدة فقط */
async function setPhone(db, orderId, phone, clientToken, env = process.env, notifier = null) {
  if (typeof orderId !== 'string' || orderId.length < 8) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  phone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';
  if (!/^[+\d][\d\s()-]{5,19}$/.test(phone)) throw new HttpError(400, 'PHONE_INVALID', 'رقم الموبايل مش صحيح');

  const result = await db.runTransaction(async (tx) => {
    const order = await tx.get('orders', orderId);
    if (!order) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
    publicSession.requireMatch(clientToken, order.client_session_hash);
    // الطلب الملغى/المعكوس لا يمنح نقاطًا لاحقًا (MISS-01 + FUNC-03)
    if (order.status === 'cancelled' || order.benefits_reversed === true)
      throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');

    const firstTime = !order.customer_phone && !order.loyalty_credited;
    const shop = firstTime ? await tx.get('shops', order.shop_id) : null;
    const cfg = shop ? await loyalty.getConfig(db, shop) : null;
    const accState = firstTime && cfg && cfg.enabled
      ? await loyalty.readAccountTx(tx, order.shop_id, phone, env)
      : null;

    let pointsEarned = order.points_earned || 0;
    const now = Date.now();
    const patch = { shop_id: order.shop_id, customer_phone: phone };
    if (firstTime && cfg && cfg.enabled && accState) {
      const earned = loyalty.pointsFor(money.orZero(order.total), cfg.points_per_unit);
      if (earned > 0) {
        pointsEarned = earned;
        patch.loyalty_credited = true;
        patch.points_earned = earned;
        loyalty.writeAccountDeltaTx(tx, order.shop_id, phone, accState, { pointsUsed: 0, pointsEarned: earned }, now);
      }
    }
    tx.update('orders', orderId, patch);
    return {
      ok: true,
      points_earned: pointsEarned,
      notify_shop: firstTime && cfg && cfg.enabled && accState ? shop : null,
      customer_name: order.customer_name || null,
    };
  });

  if (result.notify_shop) {
    await loyaltyRewards.notifyThresholdSafely({
      db,
      env,
      notifier,
      shop: result.notify_shop,
      phone,
      customerName: result.customer_name,
    });
  }
  return { ok: true, points_earned: result.points_earned };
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

/**
 * قائمة طلبات المحل للوحة التحكم (الأحدث أولًا).
 * `limit` بين 1 وORDER_PAGE_MAX، و`cursor` موقع في الفهرس بدل offset:
 * offset في Firestore بيتحسب قراءات لكل وثيقة متخطّاة.
 */
const ORDER_PAGE_DEFAULT = 100;
const ORDER_PAGE_MAX = 200;

function orderPageSize(limit) {
  const n = Math.floor(Number(limit));
  if (!Number.isFinite(n) || n <= 0) return ORDER_PAGE_DEFAULT;
  return Math.min(ORDER_PAGE_MAX, n);
}

/** صفحة واحدة + مؤشر الصفحة التالية (null = آخر صفحة) */
async function listForShopPage(db, shopId, branchId = null, { limit, cursor = null } = {}) {
  const size = orderPageSize(limit);
  const filters = [{ field: 'shop_id', value: shopId }];
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  // size + 1 عشان نعرف إن فيه صفحة تالية من غير استعلام عدّ إضافي
  const rows = await db.queryOrdered('orders', filters, {
    orderBy: 'created_at',
    direction: 'desc',
    limit: size + 1,
    after: cursor || undefined,
  });
  const page = rows.slice(0, size);
  return { items: moneyView.list('orders', page), next_cursor: cursorFromRows(rows, 'created_at', size), limit: size };
}

/** قائمة الطلبات كاملة-بالصفحة الأولى (توافق خلفي: الواجهة والموبايل بيقروا مصفوفة) */
async function listForShop(db, shopId, branchId = null, opts = {}) {
  const page = await listForShopPage(db, shopId, branchId, opts);
  return page.items;
}

/** تقييمات الزباين للمحل: آخر التقييمات + المتوسط والتوزيع على آخر 30 يوم */
async function listRatings(db, shopId, { limit = 100 } = {}) {
  const rows = await db.queryOrdered('orders', [{ field: 'shop_id', value: shopId }], {
    orderBy: 'created_at',
    direction: 'desc',
    limit: 500,
  });
  const rated = rows.filter((o) => o && o.rating && Number.isFinite(Number(o.rating.stars)));
  const recent = rated.slice(0, Math.max(1, Math.min(200, Number(limit) || 100))).map((o) => ({
    order_id: o.id,
    stars: Number(o.rating.stars),
    comment: o.rating.comment || '',
    at: o.rating.created_at || o.created_at,
    table_number: o.table_number || null,
    service: o.service || null,
    total: money.isMinor(o.total) ? money.toMajor(o.total) : o.total || 0,
    items: (o.items || []).map((i) => i.name).slice(0, 6),
  }));
  const since = Date.now() - 30 * 86400000;
  const last30 = rated.filter((o) => (o.rating.created_at || o.created_at) >= since);
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const o of last30) {
    const k = Math.max(1, Math.min(5, Math.round(Number(o.rating.stars))));
    distribution[k] += 1;
  }
  const average = last30.length
    ? Math.round((last30.reduce((sum, o) => sum + Number(o.rating.stars), 0) / last30.length) * 10) / 10
    : null;
  return { count: rated.length, last30_count: last30.length, average, distribution, recent };
}

/**
 * تصدير CSV: سقف صريح + قراءة على دفعات بدل 10 آلاف وثيقة في طلب واحد.
 * طلب التصدير القديم كان بيقرا لحد 10000 وثيقة مرة واحدة: خطر مهلة 60 ثانية
 * على Vercel، وحصة قراءات كاملة لو اتفتح مرتين.
 */
const EXPORT_BATCH = 500;
const EXPORT_MAX_DEFAULT = 5000;

function exportLimits(env = process.env) {
  const raw = Math.floor(Number(env && env.ORDERS_EXPORT_MAX_ROWS));
  const maxRows = Number.isFinite(raw) && raw > 0 ? Math.min(20000, Math.max(10, raw)) : EXPORT_MAX_DEFAULT;
  return { maxRows, batch: Math.min(EXPORT_BATCH, maxRows) };
}

/** فلاتر نافذة زمنية لطلبات محل (تُستخدم في التصدير والعدّ) */
function rangeFilters(shopId, { from = 0, to = Infinity, branchId = null } = {}) {
  const filters = [{ field: 'shop_id', value: shopId }];
  if (branchId) filters.push({ field: 'branch_id', value: branchId });
  if (Number.isFinite(from) && from > 0) filters.push({ field: 'created_at', op: '>=', value: from });
  if (Number.isFinite(to)) filters.push({ field: 'created_at', op: '<=', value: to });
  return filters;
}

/** عدد طلبات النافذة — قراءة واحدة لكل 1000 مدخل فهرس، بلا وثائق */
async function countRange(db, shopId, opts = {}) {
  return db.count('orders', rangeFilters(shopId, opts));
}

/**
 * دفعات طلبات النافذة (الأحدث أولًا) للتصدير المتدفق.
 * كل دفعة بتقرا صفحتها بس؛ السقف بيمنع أي طلب من قراءة تاريخ محل كامل.
 */
async function* listRangeBatches(db, shopId, { from = 0, to = Infinity, branchId = null, maxRows = EXPORT_MAX_DEFAULT, batch = EXPORT_BATCH } = {}) {
  const filters = rangeFilters(shopId, { from, to, branchId });
  const size = Math.max(1, Math.min(EXPORT_BATCH, Number(batch) || EXPORT_BATCH));
  const cap = Math.max(1, Number(maxRows) || EXPORT_MAX_DEFAULT);
  let cursor = null;
  let sent = 0;
  while (sent < cap) {
    const take = Math.min(size, cap - sent);
    const rows = await db.queryOrdered('orders', filters, {
      orderBy: 'created_at',
      direction: 'desc',
      limit: take,
      after: cursor || undefined,
    });
    if (!rows.length) return;
    yield moneyView.list('orders', rows);
    sent += rows.length;
    if (rows.length < take) return;
    const last = rows[rows.length - 1];
    cursor = { value: last.created_at, id: last.id };
  }
}

/** Orders in a time window (CSV export), bounded — kept for callers that want an array */
async function listRange(db, shopId, { from = 0, to = Infinity, limit = EXPORT_MAX_DEFAULT, branchId = null } = {}) {
  const filters = rangeFilters(shopId, { from, to, branchId });
  const rows = await db.queryOrdered('orders', filters, { orderBy: 'created_at', direction: 'desc', limit });
  return moneyView.list('orders', rows);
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

/**
 * آلة حالات الطلب (FUNC-10 / ARCH-07 / MISS-01) — المصدر الوحيد للانتقالات المسموحة.
 *   pending → preparing (accept) → ready → done
 *   pending | preparing | ready → cancelled
 * كل انتقال يُفحص ويُكتب داخل معاملة واحدة، فنقرتان متزامنتان لا تنجحان معًا.
 */
const ORDER_STATUSES = ['scheduled', 'pending', 'preparing', 'ready', 'done', 'cancelled'];
const NEXT = { scheduled: ['pending', 'cancelled'], pending: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['done', 'cancelled'], done: [], cancelled: [] };
function canTransition(from, to) {
  return (NEXT[from] || []).includes(to);
}

/** يقرأ الطلب داخل المعاملة ويطبق نفس قيود المحل/الفرع */
async function txShopOrder(tx, shopId, orderId, branchId = null) {
  if (typeof orderId !== 'string' || !orderId) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const order = await tx.get('orders', orderId);
  if (!order || order.shop_id !== shopId || (branchId && order.branch_id !== branchId)) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  return order;
}

/** قبول الطلب: جديد → قيد التحضير + تحديد الوقت المتوقع */
async function accept(db, shopId, orderId, etaMinutes, actor = {}) {
  if (!['platform_admin', 'owner', 'cashier', 'staff'].includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', 'قبول الطلب يحتاج دور الكاشير');
  const eta = asInt(etaMinutes, { min: 1, max: 300 });
  return db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');
    if (order.status !== 'pending')
      throw new HttpError(409, 'ALREADY_ACCEPTED', 'تم قبول هذا الطلب من قبل');
    if (!eta) throw new HttpError(400, 'INVALID_ETA', 'الوقت المتوقع يجب أن يكون بين 1 و300 دقيقة');
    const patch = {
      shop_id: shopId,
      status: 'preparing',
      eta_minutes: eta,
      accepted_at: Date.now(),
      accepted_by: actor.user?.email || actor.user?.id || null,
    };
    tx.update('orders', orderId, patch);
    return moneyView.of('orders', { ...order, ...patch });
  });
}

/**
 * تقدم المراحل: قيد التحضير → جاهز → تم.
 * الباريستا هو من يعلن «جاهز» بعد انتهاء التحضير، فيظهر الطلب جاهزًا في كل الشاشات
 * ويُنشأ تنبيه استلام تلقائي للويتر، ثم يؤكد الويتر (أو الكاشير) التسليم.
 */
const STAGE_ROLES = {
  ready: ['platform_admin', 'owner', 'cashier', 'barista', 'staff', 'waiter'],
  done: ['platform_admin', 'owner', 'cashier', 'staff', 'waiter'],
};

async function setStage(db, shopId, orderId, stage, actor = {}) {
  const allowed = STAGE_ROLES[stage] || [];
  if (!allowed.includes(actor.role)) {
    throw new HttpError(
      403,
      'ROLE_REQUIRED',
      stage === 'done' ? 'تسليم الطلب يحتاج دور الويتر أو الكاشير' : 'اعتماد جاهزية الطلب مخصص لفريق البار أو الكاشير'
    );
  }
  return db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    if (stage !== 'ready' && stage !== 'done')
      throw new HttpError(400, 'INVALID_STAGE', 'المرحلة غير صحيحة');
    if (!canTransition(order.status, stage))
      throw new HttpError(400, 'INVALID_TRANSITION', 'لا يمكن نقل الطلب لهذه المرحلة من حالته الحالية');
    // الأصناف بتتحرك مع الطلب: «جاهز» على مستوى الطلب = كل سطر جاهز، و«تم» = كل سطر اتسلّم،
    // فالحالتان تفضلان متسقتين وما يبقاش سطر معلّق جوه طلب مقفول.
    const fields = { shop_id: shopId, status: stage, pickup_called_at: null, items: linesForStage(order.items, stage) };
    if (stage === 'ready') {
      // إعلان الجاهزية نفسه هو نداء الويتر: يُسجَّل وقت النداء وعدّاده
      fields.pickup_called_at = Date.now();
      fields.pickup_called_by = actor.display_name || actor.user?.email || actor.user?.id || null;
      fields.pickup_call_count = (order.pickup_call_count || 0) + 1;
      fields.ready_by = actor.user?.email || actor.user?.id || null;
      fields.prepared_by = fields.pickup_called_by || fields.ready_by;
      fields.ready_at = Date.now();
    }
    if (stage === 'done') {
      fields.delivered_by = actor.user?.email || actor.user?.id || null;
      fields.delivered_at = Date.now();
    }
    tx.update('orders', orderId, fields);
    return moneyView.of('orders', { ...order, ...fields });
  });
}

/**
 * إلغاء/رفض الطلب من الكاشير (MISS-01): أي حالة قبل «تم».
 * الطلب المدفوع يُسترد أولًا من شاشة المالية حتى يبقى الصندوق والوردية متطابقين.
 * يعكس نقاط الولاء وعدّاد كود الخصم ذريًا مع تغيير الحالة (FUNC-03).
 */
async function cancelOrder(db, shopId, orderId, reason, actor = {}, env = process.env) {
  if (!['platform_admin', 'owner', 'cashier', 'staff'].includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', 'إلغاء الطلب يحتاج دور الكاشير');
  const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
  if (why.length < 2) throw new HttpError(400, 'REASON_REQUIRED', 'اكتب سبب الإلغاء (حرفان على الأقل)');
  const pre = await mustShopOrder(db, shopId, orderId, actor.branch_id || null);
  const prepared = await reversal.prepare(db, pre);
  const cancelled = await db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    const state = await reversal.readTx(tx, order, prepared, env);
    if (order.status === 'cancelled') throw new HttpError(409, 'ALREADY_CANCELLED', 'الطلب ملغى بالفعل');
    if (!canTransition(order.status, 'cancelled'))
      throw new HttpError(409, 'INVALID_TRANSITION', 'لا يمكن إلغاء طلب تم تسليمه');
    if (order.payment_status === 'paid')
      throw new HttpError(409, 'REFUND_FIRST', 'الطلب مدفوع — استرده من شاشة المالية أولًا ثم ألغِه');
    const now = Date.now();
    const patch = {
      shop_id: shopId,
      status: 'cancelled',
      cancelled_at: now,
      cancelled_by: actor.user?.email || actor.user?.id || null,
      cancel_reason: why,
      pickup_called_at: null,
      // الأسطر المفتوحة بتتسجل ملغاة بنفس سبب الإلغاء — السطر بيتسجل مش بيتشال
      items: linesForCancel(order.items, why, actorName(actor), now),
      ...reversal.writeTx(tx, order, state, now),
    };
    tx.update('orders', orderId, patch);
    return moneyView.of('orders', { ...order, ...patch });
  });

  // رجّع مكونات الوصفة للمخزون — مرة واحدة، وفشلها لا يُفشل الإلغاء
  try {
    const shop = await db.get('shops', shopId);
    if (shop) {
      await inventory.restoreOrderStock(db, shop, cancelled, {
        actor: { user_id: actor.user?.id || null, user_name: actor.user?.email || null },
        log: (e) => console.error('[inventory] restore failed:', e && e.message),
      });
    }
  } catch (e) {
    console.error('[inventory] restore failed:', e && e.message);
  }

  // الطلب الملغي بيخرج من فاتورة الجلسة: أي تقسيم عليها بيتحسب من جديد
  await splitBills
    .reconcileOrder(db, shopId, orderId)
    .catch((e) => console.error('[split] reconcile failed:', e && e.message));

  return cancelled;
}

// ---------- حالة الأصناف داخل الطلب (المرحلة ١) ----------

/**
 * آلة حالات سطر الطلب — المصدر الوحيد للانتقالات المسموحة:
 *   pending → preparing → ready → served   (للأمام فقط؛ الخطوة الواحدة أو أكثر مسموحة)
 *   أي سطر غير مسلَّم → voided              (بسبب مكتوب وصاحبه مسجّل)
 * «served» و«voided» نهائيتان: المسلَّم ما يتلغيش، والملغي ما بيرجعش.
 */
const LINE_STATUSES = ['pending', 'preparing', 'ready', 'served', 'voided'];
const LINE_RANK = { pending: 0, preparing: 1, ready: 2, served: 3 };

const LINE_ROLES = {
  preparing: ['platform_admin', 'owner', 'cashier', 'staff', 'barista'],
  ready: ['platform_admin', 'owner', 'cashier', 'staff', 'barista'],
  served: ['platform_admin', 'owner', 'cashier', 'staff', 'waiter'],
  voided: ['platform_admin', 'owner', 'cashier'],
};

function canLineTransition(from, to) {
  const a = from || 'pending';
  if (!LINE_STATUSES.includes(to)) return false;
  if (a === 'voided' || a === 'served') return false;
  if (to === 'voided') return true;
  const ra = LINE_RANK[a];
  const rb = LINE_RANK[to];
  return ra !== undefined && rb !== undefined && rb > ra;
}

const actorName = (actor = {}) =>
  (actor && actor.display_name) || (actor && actor.user && (actor.user.email || actor.user.id)) || null;

/** حالة الطلب مشتقة من أسطره: جاهز لما كل سطر جاهز، ومقفول لما كلها اتسلّمت أو اتلغت */
function deriveOrderStatus(order) {
  const lines = Array.isArray(order.items) ? order.items : [];
  if (order.status === 'cancelled') return 'cancelled';
  if (order.status === 'scheduled') return 'scheduled';
  if (!lines.length) return order.status;
  const live = lines.filter((l) => (l.status || 'pending') !== 'voided');
  if (!live.length) return 'done';
  if (live.every((l) => l.status === 'served')) return 'done';
  if (live.every((l) => l.status === 'ready' || l.status === 'served')) return 'ready';
  if (live.some((l) => l.status === 'preparing' || l.status === 'ready' || l.status === 'served')) return 'preparing';
  return order.status === 'pending' ? 'pending' : order.status;
}

/** عدّادات الأسطر — للزبون وشاشة الكاشير */
function progressOf(order) {
  const out = { total: 0, pending: 0, preparing: 0, ready: 0, served: 0, voided: 0 };
  for (const line of order.items || []) {
    const s = line.status || 'pending';
    out.total += 1;
    if (out[s] === undefined) out.pending += 1;
    else out[s] += 1;
  }
  return out;
}

/** آثار الانتقال على مستوى الطلب: نداء الويتر عند الجاهزية، ووقت التسليم عند الإقفال */
function orderStatusPatch(order, next, actor, now) {
  const patch = { status: next };
  if (next === 'ready' && order.status !== 'ready') {
    patch.ready_at = now;
    patch.pickup_called_at = now;
    patch.pickup_called_by = actorName(actor);
    patch.pickup_call_count = (order.pickup_call_count || 0) + 1;
    patch.ready_by = actorName(actor);
    patch.prepared_by = actorName(actor);
  }
  if (next === 'done') {
    patch.delivered_at = now;
    patch.delivered_by = actorName(actor);
    patch.pickup_called_at = null;
  }
  if (next === 'preparing' && !order.accepted_at) patch.accepted_at = now;
  return patch;
}

/** أسطر الطلب بعد انتقال على مستوى الطلب: «جاهز» = كل الأسطر الحية جاهزة، «تم» = كلها مسلَّمة */
function linesForStage(items, stage, now = Date.now()) {
  const out = [];
  for (const line of items || []) {
    const next = { ...line };
    const cur = next.status || 'pending';
    if (cur !== 'voided') {
      if (stage === 'ready' && (cur === 'pending' || cur === 'preparing')) next.status = 'ready';
      if (stage === 'done' && cur !== 'served') {
        next.status = 'served';
        next.served_at = now;
      }
    }
    out.push(next);
  }
  return out;
}

/** إلغاء الطلب بيسدّ الأسطر المفتوحة كملغاة بنفس السبب — السطر بيتسجل مش بيتشال */
function linesForCancel(items, reason, by, now) {
  return (items || []).map((line) => {
    const cur = line.status || 'pending';
    if (cur === 'served' || cur === 'voided') return { ...line };
    return { ...line, status: 'voided', voided_at: now, voided_by: by, voided_reason: reason };
  });
}

/**
 * تحريك سطر واحد: الكاشير أو المطبخ بيقدّم صنفًا بعينه، والطلب بيتحرك معه
 * (جاهز لما كل أسطره جاهزة، ومقفول لما كلها اتسلّمت أو اتلغت) داخل معاملة واحدة،
 * فنقرتان متزامنتان على نفس السطر ما ينجحوش مع بعض.
 */
async function setLineStatus(db, shopId, orderId, lineIndex, status, actor = {}, reason = '') {
  const target = String(status || '');
  if (!LINE_STATUSES.includes(target)) throw new HttpError(400, 'INVALID_LINE_STATUS', 'حالة الصنف غير صحيحة');
  const idx = Number(lineIndex);
  if (!Number.isInteger(idx) || idx < 0) throw new HttpError(400, 'INVALID_LINE', 'رقم الصنف في الطلب غير صحيح');
  let why = '';
  if (target === 'voided') {
    why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why.length < 2) throw new HttpError(400, 'REASON_REQUIRED', 'اكتب سبب إلغاء الصنف (حرفان على الأقل)');
  }

  const result = await db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');
    if (order.status === 'done') throw new HttpError(409, 'ORDER_CLOSED', 'هذا الطلب مقفول — التعديل على طلب مفتوح فقط');
    const lines = (order.items || []).map((l) => ({ ...l }));
    const line = lines[idx];
    if (!line) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود في هذا الطلب');
    const from = line.status || 'pending';
    if (from === target)
      throw new HttpError(409, 'INVALID_LINE_TRANSITION', `الصنف «${line.name}» في هذه الحالة بالفعل`);
    // الانتقال غير الممكن بيتمنع قبل فحص الدور: الرجوع للخلف مش سؤال صلاحية
    if (!canLineTransition(from, target))
      throw new HttpError(409, 'INVALID_LINE_TRANSITION', `لا يمكن نقل الصنف من «${from}» إلى «${target}»`);
    const allowed = LINE_ROLES[target] || [];
    if (!allowed.includes(actor.role))
      throw new HttpError(403, 'ROLE_REQUIRED', target === 'voided' ? 'إلغاء صنف يحتاج دور الكاشير' : 'تحديث حالة الصنف مش مسموح لدورك');
    if (target === 'voided' && order.payment_status === 'paid')
      throw new HttpError(409, 'REFUND_FIRST', 'الطلب مدفوع — استرد قيمة الصنف من شاشة المالية أولًا ثم ألغِه');
    const now = Date.now();
    line.status = target;
    if (target === 'served') line.served_at = now;
    if (target === 'voided') {
      line.voided_at = now;
      line.voided_by = actorName(actor);
      line.voided_reason = why;
    }
    const patch = { shop_id: shopId, items: lines };
    const next = deriveOrderStatus({ ...order, items: lines });
    if (next !== order.status) Object.assign(patch, orderStatusPatch(order, next, actor, now));
    tx.update('orders', orderId, patch);
    return moneyView.of('orders', { ...order, ...patch });
  });
  // السطر الملغي بيخرج من أي تقسيم على الجلسة: الأجزاء بتتحسب من جديد فورًا
  // عشان الفاتورة ما تفضلش بأرقام قديمة (ولو الحساب فشل، التحصيل والإقفال بيعيدوا الحساب بنفسهم)
  if (target === 'voided') {
    await splitBills
      .reconcileOrder(db, shopId, orderId)
      .catch((e) => console.error('[split] reconcile failed:', e && e.message));
  }
  return result;
}

/** إلغاء سطر بسبب مكتوب — اختصار لـsetLineStatus بحالة voided */
async function voidLine(db, shopId, orderId, lineIndex, reason, actor = {}) {
  return setLineStatus(db, shopId, orderId, lineIndex, 'voided', actor, reason);
}

/**
 * إقفال الطلب: يُرفض ما دام فيه سطر مش مسلَّم ولا ملغي — ده حارس «ما تقفلش طلب فيه صنف لسه».
 * المخرج من السطر المعلّق هو التسليم أو الإلغاء، مش الإقفال على حسابه.
 */
async function closeOrder(db, shopId, orderId, actor = {}) {
  if (!['platform_admin', 'owner', 'cashier', 'staff', 'waiter'].includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', 'إقفال الطلب يحتاج دور الكاشير أو الويتر');
  return db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');
    if (order.status === 'done') throw new HttpError(409, 'ALREADY_DONE', 'هذا الطلب مقفول بالفعل');
    const open = (order.items || []).filter((l) => {
      const s = l.status || 'pending';
      return s !== 'served' && s !== 'voided';
    });
    if (open.length)
      throw new HttpError(409, 'LINES_NOT_SERVED', `فيه ${open.length} صنف لسه ما اتسلّمش — سلّمه أو الغِه الأول`);
    const now = Date.now();
    const patch = { shop_id: shopId, status: 'done', delivered_at: now, delivered_by: actorName(actor), pickup_called_at: null };
    tx.update('orders', orderId, patch);
    return moneyView.of('orders', { ...order, ...patch });
  });
}

// ---------- تعديل الطلب بعد الإرسال ----------

const EDIT_MAX_OPS = 10;
const EDIT_ROLES = ['platform_admin', 'owner', 'cashier', 'staff'];

/**
 * تعديل الطلب بعد إرساله: كميات، إلغاء سطر، أو إضافة صنف من المنيو.
 * القواعد:
 *  - طلب مفتوح فقط (مش ملغي ولا مقفول)، وغير مدفوع — التحصيل بعد التعديل يحتاج استردادًا.
 *  - سطر اتسلّم ما يتعدلش ولا يتشالش؛ المخرج هو الإلغاء بسبب مسجّل.
 *  - السعر بيتحسب من المنيو الحالي على الخادم، والملخص (المجموع الفرعي، الخصم،
 *    الضريبة، الإكرامية، الإجمالي) بيتحسب من جديد بالقرش داخل نفس المعاملة.
 *  - كل تعديل بيتسجل على الطلب (مين، إمتى، إيه اللي اتغيّر، الإجمالي قبل وبعد)
 *    وفي audit_log من الراوتر، فمافيش تعديل صامت على فلوس.
 */
function normalizeEditOps(body) {
  const ops = body && body.operations;
  if (!Array.isArray(ops) || ops.length < 1)
    throw new HttpError(400, 'INVALID_EDIT', 'التعديل لازم يكون فيه عملية واحدة على الأقل');
  if (ops.length > EDIT_MAX_OPS)
    throw new HttpError(400, 'INVALID_EDIT', `أقصى عدد عمليات في التعديل الواحد ${EDIT_MAX_OPS}`);
  return ops.map((raw) => {
    const kind = String((raw && raw.op) || '');
    if (kind === 'set_qty') {
      const index = Number(raw.index);
      if (!Number.isInteger(index) || index < 0) throw new HttpError(400, 'INVALID_LINE', 'رقم الصنف في الطلب غير صحيح');
      const qty = asInt(raw.qty, { min: 1, max: 10 });
      if (!qty) throw new HttpError(400, 'INVALID_QTY', 'الكمية يجب أن تكون بين 1 و10');
      return { op: 'set_qty', index, qty };
    }
    if (kind === 'remove') {
      const index = Number(raw.index);
      if (!Number.isInteger(index) || index < 0) throw new HttpError(400, 'INVALID_LINE', 'رقم الصنف في الطلب غير صحيح');
      const reason = asStr(raw.reason, { max: 120 }) || '';
      return { op: 'remove', index, reason };
    }
    if (kind === 'add') {
      const item_id = asStr(raw.item_id, { max: 80 });
      if (!item_id) throw new HttpError(400, 'INVALID_ITEM', 'الصنف المطلوب إضافته غير صحيح');
      const qty = asInt(raw.qty, { min: 1, max: 10 });
      if (!qty) throw new HttpError(400, 'INVALID_QTY', 'الكمية يجب أن تكون بين 1 و10');
      return {
        op: 'add',
        item_id,
        qty,
        option_ids: raw.option_ids === undefined ? [] : raw.option_ids,
        note: asStr(raw.note, { max: 120 }) || '',
      };
    }
    throw new HttpError(400, 'INVALID_EDIT_OP', 'نوع التعديل غير معروف (set_qty أو remove أو add)');
  });
}

/** وصف قصير للعملية يتخزن على الطلب للعرض */
function describeEditOp(op) {
  if (op.op === 'set_qty') return `qty #${op.index} -> ${op.qty}`;
  if (op.op === 'remove') return `remove #${op.index}${op.reason ? ': ' + op.reason : ''}`;
  return `add ${op.item_id} x${op.qty}`;
}

/**
 * إعادة حساب فلوس الطلب بعد التعديل — قروش صحيحة، ومن غير أي عوم.
 * الخصم الثابت بيتحافظ على قيمته ما لم يتعدَّ المجموع الفرعي الجديد،
 * والخصم بالنسبة بيتحسب من جديد على المجموع الجديد، وحد أدنى للطلب بيتفحص.
 */
function recomputeTotals(order, lines, discountDoc) {
  const live = (lines || []).filter((l) => (l.status || 'pending') !== 'voided');
  const subtotal = money.sum(live.map((l) => money.orZero(l.line_total)));
  let discountAmount = 0;
  if (order.discount_id) {
    if (discountDoc) {
      const min = discountDoc.min_total === undefined ? null : discountDoc.min_total;
      if (min !== null && subtotal < money.orZero(min))
        throw new HttpError(409, 'EDIT_BELOW_DISCOUNT', 'الطلب بعد التعديل أقل من الحد الأدنى لكود الخصم — الغِ الكود أو راجع الكمية');
      discountAmount = discountDoc.type === 'percent'
        ? money.percent(subtotal, discountDoc.value)
        : Math.min(money.orZero(discountDoc.value), subtotal);
    } else {
      // الكود نفسه اتشال من المحل: نحافظ على قيمة الخصم اللي اتخصمت فعلًا، بحد المجموع
      discountAmount = Math.min(money.orZero(order.discount_amount), subtotal);
    }
  }
  const loyaltyDiscount = money.orZero(order.loyalty_discount);
  if (loyaltyDiscount > subtotal - discountAmount)
    throw new HttpError(409, 'EDIT_BELOW_LOYALTY', 'نقاط الولاء المستخدمة أكبر من قيمة الطلب بعد التعديل — قلّل التعديل أو ألغِ الطلب');
  const deliveryFee = money.orZero(order.delivery_fee);
  const taxPct = Number(order.tax_percent) > 0 ? Number(order.tax_percent) : 0;
  const taxable = Math.max(0, subtotal - discountAmount - loyaltyDiscount);
  const taxTotal = taxPct > 0 ? money.percent(taxable, taxPct) : 0;
  const tip = money.orZero(order.tip);
  const total = subtotal - discountAmount - loyaltyDiscount + deliveryFee + taxTotal + tip;
  if (total < 0) throw new HttpError(409, 'INVALID_TOTAL', 'إجمالي الطلب بعد التعديل غير صحيح');
  return { subtotal, discount_amount: discountAmount, loyalty_discount: loyaltyDiscount, tax_total: taxTotal, total };
}

async function editOrder(db, shopId, orderId, body, actor = {}, env = process.env) {
  if (!EDIT_ROLES.includes(actor.role))
    throw new HttpError(403, 'ROLE_REQUIRED', 'تعديل الطلب يحتاج دور الكاشير');
  const ops = normalizeEditOps(body);
  const shop = await db.get('shops', shopId);
  if (!shop || shop.archived === true) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');

  // بيانات المنيو مرة واحدة للأسطر المضافة فقط
  let itemsById = new Map();
  let groupsByItem = new Map();
  let optionsById = new Map();
  let groupsById = new Map();
  if (ops.some((o) => o.op === 'add')) {
    const [items, groups, menuOptions] = await Promise.all([
      db.query('items', [{ field: 'shop_id', value: shop.id }]),
      db.query('option_groups', [{ field: 'shop_id', value: shop.id }]),
      db.query('options', [{ field: 'shop_id', value: shop.id }]),
    ]);
    itemsById = new Map(items.map((i) => [i.id, i]));
    groupsByItem = new Map();
    for (const g of groups) {
      if (!groupsByItem.has(g.item_id)) groupsByItem.set(g.item_id, []);
      groupsByItem.get(g.item_id).push(g);
    }
    optionsById = new Map(menuOptions.map((o) => [o.id, o]));
    groupsById = new Map(groups.map((g) => [g.id, g]));
  }

  const pre = await mustShopOrder(db, shopId, orderId, actor.branch_id || null);
  if (pre.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');
  if (pre.status === 'done') throw new HttpError(409, 'ORDER_CLOSED', 'هذا الطلب مقفول — التعديل على طلب مفتوح فقط');
  if (pre.payment_status === 'paid')
    throw new HttpError(409, 'PAYMENT_LOCKED', 'الطلب مدفوع — استرد المبلغ من شاشة المالية قبل تعديله');

  const out = await db.runTransaction(async (tx) => {
    const order = await txShopOrder(tx, shopId, orderId, actor.branch_id || null);
    if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'هذا الطلب ملغى');
    if (order.status === 'done') throw new HttpError(409, 'ORDER_CLOSED', 'هذا الطلب مقفول — التعديل على طلب مفتوح فقط');
    if (order.payment_status === 'paid')
      throw new HttpError(409, 'PAYMENT_LOCKED', 'الطلب مدفوع — استرد المبلغ من شاشة المالية قبل تعديله');

    const discountDoc = order.discount_id ? await tx.get('discounts', order.discount_id) : null;
    const lines = (order.items || []).map((l) => ({ ...l }));
    const added = [];
    const removed = [];
    const now = Date.now();
    const by = actorName(actor);

    for (const op of ops) {
      if (op.op === 'add') {
        const item = itemsById.get(op.item_id);
        if (!item) throw new HttpError(400, 'INVALID_ITEM', 'أحد الأصناف غير موجود في هذا المحل');
        if (item.available === false) throw new HttpError(400, 'ITEM_UNAVAILABLE', `«${item.name}» غير متاح حاليًا`);
        if (item.sold_out === true) throw new HttpError(400, 'ITEM_SOLD_OUT', `«${item.name}» نفد اليوم`);
        const priced = priceLine({
          shop,
          item,
          chosenIds: op.option_ids,
          qty: op.qty,
          note: op.note,
          itemGroups: groupsByItem.get(item.id) || [],
          optionsById,
          groupsById,
        });
        lines.push(priced.line);
        added.push(priced.line);
        continue;
      }
      const line = lines[op.index];
      if (!line) throw new HttpError(404, 'NOT_FOUND', 'الصنف غير موجود في هذا الطلب');
      const status = line.status || 'pending';
      if (status === 'voided') throw new HttpError(409, 'LINE_VOIDED', `الصنف «${line.name}» ملغى بالفعل`);
      if (status === 'served') throw new HttpError(409, 'LINE_SERVED', `الصنف «${line.name}» اتسلّم — ما ينفعش يتعدل`);
      if (op.op === 'set_qty') {
        const delta = op.qty - (Number(line.qty) || 0);
        if (delta === 0) continue;
        line.qty = op.qty;
        line.line_total = money.mul(money.orZero(line.unit_price), op.qty);
        if (delta > 0) added.push({ ...line, qty: delta });
        else removed.push({ ...line, qty: -delta });
        continue;
      }
      // remove: السطر بيتسجل ملغي، مش بيتشال من الطلب
      line.status = 'voided';
      line.voided_at = now;
      line.voided_by = by;
      line.voided_reason = op.reason || 'اتشال في تعديل الطلب';
      removed.push({ ...line, qty: Number(line.qty) || 1 });
    }

    const totals = recomputeTotals(order, lines, discountDoc);
    const editCount = (Number(order.edit_count) || 0) + 1;
    const patch = {
      shop_id: shopId,
      items: lines,
      subtotal: totals.subtotal,
      discount_amount: totals.discount_amount,
      loyalty_discount: totals.loyalty_discount,
      tax_total: totals.tax_total,
      total: totals.total,
      edit_count: editCount,
      edited_at: now,
      edited_by: by,
      // سجل التعديلات على الطلب نفسه (آخر 20) — audit_log فيه التفصيل الكامل
      edits: [
        ...(Array.isArray(order.edits) ? order.edits : []),
        {
          seq: editCount,
          at: now,
          by,
          ops: ops.map(describeEditOp),
          before_total: money.orZero(order.total),
          after_total: totals.total,
        },
      ].slice(-20),
    };
    const nextStatus = deriveOrderStatus({ ...order, items: lines });
    if (nextStatus !== order.status) Object.assign(patch, orderStatusPatch(order, nextStatus, actor, now));
    tx.update('orders', orderId, patch);
    return {
      order: { ...order, ...patch },
      added,
      removed,
      editSeq: editCount,
      before: { subtotal: money.orZero(order.subtotal), discount_amount: money.orZero(order.discount_amount), tax_total: money.orZero(order.tax_total), total: money.orZero(order.total) },
      after: totals,
    };
  });

  // المخزون: الصافي بين المضاف والملغى/المنقوص، مرة واحدة لكل رقم تعديل
  await inventory.applyOrderEdit(db, shop, out.order, { added: out.added, removed: out.removed }, {
    editSeq: out.editSeq,
    actor: { user_id: actor.user?.id || null, user_name: actorName(actor) },
    log: (e) => console.error('[inventory] edit failed:', e && e.message),
  });

  // الفاتورة/التقسيم على الجلسة بتتحسب من جديد بعد تغيّر الإجمالي
  await splitBills
    .reconcileOrder(db, shopId, orderId)
    .catch((e) => console.error('[split] reconcile failed:', e && e.message));

  return { order: moneyView.of('orders', out.order), before: out.before, after: out.after };
}

async function mustShopOrder(db, shopId, orderId, branchId = null) {
  if (typeof orderId !== 'string' || !orderId) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  const order = await db.get('orders', orderId);
  if (!order || order.shop_id !== shopId || (branchId && order.branch_id !== branchId)) throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  return order;
}

module.exports = {
  createPublicOrder,
  createShopOrder,
  publicStatus,
  setPhone,
  rateOrder,
  listForShop,
  listForShopPage,
  orderPageSize,
  ORDER_PAGE_DEFAULT,
  ORDER_PAGE_MAX,
  listRange,
  listRangeBatches,
  countRange,
  exportLimits,
  EXPORT_BATCH,
  EXPORT_MAX_DEFAULT,
  listRatings,
  monthStartMs,
  monthOrderCount,
  accept,
  setStage,
  cancelOrder,
  setLineStatus,
  voidLine,
  closeOrder,
  editOrder,
  normalizeEditOps,
  recomputeTotals,
  progressOf,
  deriveOrderStatus,
  canTransition,
  canLineTransition,
  ORDER_STATUSES,
  LINE_STATUSES,
  LINE_ROLES,
};
