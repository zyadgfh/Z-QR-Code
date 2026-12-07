'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const shopsService = require('./shops');

const ALERT_IDLE_MS = 8 * 60 * 60 * 1000; // 8 ساعات حد أقصى للتنبيهات المعلقة

function actorDisplay(actor = {}) {
  if (actor.display_name) return String(actor.display_name);
  if (actor.user && actor.user.email) return String(actor.user.email).split('@')[0];
  return actor.role === 'barista' ? 'الباريستا' : 'فريق العمل';
}

function viewerRoleOf(member = {}) {
  if (member.role === 'platform_admin' || member.role === 'owner') return 'owner';
  return shopsService.normalizeStaffRole(member.role, member.perms);
}

function viewAlert(a) {
  return {
    id: a.id,
    kind: a.kind,
    target: a.target || 'both',
    target_roles: a.target_roles || ['owner', 'cashier'],
    order_id: a.order_id || null,
    order_short: a.order_short || null,
    table_number: a.table_number ?? null,
    service: a.service || null,
    branch_id: a.branch_id || null,
    branch_name: a.branch_name || null,
    message: a.message || '',
    sender_name: a.sender_name || 'الباريستا',
    sender_role: a.sender_role || 'barista',
    ring_count: a.ring_count || 1,
    created_at: a.created_at,
    updated_at: a.updated_at || a.created_at,
  };
}

async function pruneExpired(db, shopId) {
  if (!require('../lib/throttle').shouldRun(db, 'staffalertprune:' + shopId, 60 * 1000)) return;
  const cutoff = Date.now() - ALERT_IDLE_MS;
  const rows = await db.query('staff_alerts', [{ field: 'shop_id', value: shopId }]);
  await Promise.all(
    rows
      .filter((a) => a.status !== 'pending' || (a.updated_at || a.created_at || 0) < cutoff)
      .map((a) => db.delete('staff_alerts', a.id).catch(() => {}))
  );
}

/** يكتب (أو يجدّد) تنبيه استلام الطلب الموجّه للويتر والكاشير والمالك */
async function savePickupAlert(db, shopId, order, actor = {}, senderName = null) {
  const now = Date.now();
  const alertId = `PA-${order.id}`;
  const existing = await db.get('staff_alerts', alertId);
  const shortNo = String(order.id).slice(-4);
  const where = order.table_number
    ? `ترابيزة ${order.table_number}`
    : order.service === 'delivery'
      ? 'توصيل'
      : 'تيك أواي';
  const alertDoc = {
    shop_id: shopId,
    kind: 'pickup_call',
    target: 'both',
    target_roles: ['waiter', 'cashier', 'owner'],
    order_id: order.id,
    order_short: shortNo,
    table_number: order.table_number || null,
    service: order.service || 'dine_in',
    branch_id: order.branch_id || null,
    branch_name: order.branch_name || null,
    message: `طلب #${shortNo} (${where}) جاهز عند البار — تعال استلمه`,
    sender_name: senderName || actorDisplay(actor),
    sender_role: actor.role || 'barista',
    status: 'pending',
    ring_count: existing ? (existing.ring_count || 1) + 1 : 1,
    created_at: existing ? existing.created_at : now,
    updated_at: now,
  };
  return db.set('staff_alerts', alertId, alertDoc);
}

/**
 * تنبيه الاستلام التلقائي عند إعلان الباريستا أن الطلب جاهز (ready).
 * يُنادى الويتر فورًا دون انتظار خطوة إضافية.
 */
async function createPickupAlert(db, shopId, order, actor = {}) {
  if (!order || order.status !== 'ready') return null;
  const saved = await savePickupAlert(db, shopId, order, actor, actorDisplay(actor));
  return viewAlert(saved);
}

/**
 * جرس الباريستا اليدوي: إعادة نداء الويتر والكاشير لاستلام طلب قيد التحضير أو جاهز.
 */
async function callPickup(db, shopId, orderId, actor = {}) {
  if (!['platform_admin', 'owner', 'barista', 'cashier', 'staff'].includes(actor.role)) {
    throw new HttpError(403, 'ROLE_REQUIRED', 'نداء استلام الطلب مخصص للباريستا');
  }
  if (typeof orderId !== 'string' || !orderId) {
    throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  }
  const order = await db.get('orders', orderId);
  if (!order || order.shop_id !== shopId || (actor.branch_id && order.branch_id !== actor.branch_id)) {
    throw new HttpError(404, 'NOT_FOUND', 'الطلب غير موجود');
  }
  if (order.status !== 'preparing' && order.status !== 'ready') {
    throw new HttpError(400, 'INVALID_ORDER_STATE', 'نداء الاستلام متاح للطلبات قيد التحضير أو الجاهزة فقط');
  }

  const now = Date.now();
  const senderName = actorDisplay(actor);
  const ringCount = (order.pickup_call_count || 0) + 1;
  const updatedOrder = await db.update('orders', orderId, {
    pickup_called_at: now,
    pickup_called_by: senderName,
    pickup_call_count: ringCount,
  });
  const saved = await savePickupAlert(db, shopId, order, actor, senderName);
  return { alert: viewAlert(saved), order: updatedOrder };
}

/**
 * إرسال تنبيه نصي مخصص من الباريستا إلى المدير (owner) أو الكاشير (cashier) أو كليهما.
 */
async function createNote(db, shopId, body = {}, actor = {}) {
  if (!['platform_admin', 'owner', 'barista', 'cashier', 'waiter', 'staff'].includes(actor.role)) {
    throw new HttpError(403, 'ROLE_REQUIRED', 'لا تملك صلاحية إرسال التنبيه');
  }
  const message = asStr(body.message, { min: 2, max: 400 });
  if (!message) {
    throw new HttpError(400, 'INVALID_MESSAGE', 'اكتب نص التنبيه (من حرفين حتى 400 حرف)');
  }
  const target = body.target === undefined || body.target === null || body.target === '' ? 'both' : String(body.target);
  if (!['owner', 'cashier', 'both'].includes(target)) {
    throw new HttpError(400, 'INVALID_TARGET', 'الجهة المستهدفة غير صحيحة');
  }
  const target_roles = target === 'owner' ? ['owner'] : target === 'cashier' ? ['cashier'] : ['owner', 'cashier'];
  const now = Date.now();
  const id = 'SA-' + crypto.randomBytes(8).toString('hex').toUpperCase();
  const doc = {
    shop_id: shopId,
    kind: 'barista_note',
    target,
    target_roles,
    order_id: null,
    order_short: null,
    table_number: null,
    service: null,
    branch_id: actor.branch_id || null,
    branch_name: null,
    message,
    sender_name: actorDisplay(actor),
    sender_role: actor.role || 'barista',
    status: 'pending',
    ring_count: 1,
    created_at: now,
    updated_at: now,
  };
  const saved = await db.set('staff_alerts', id, doc);
  return viewAlert(saved);
}

/**
 * قائمة التنبيهات النشطة الموجهة لدور المستخدم الحالي (أحدث تحديث أولًا).
 */
async function listActive(db, shopId, member = {}) {
  await pruneExpired(db, shopId);
  const cutoff = Date.now() - ALERT_IDLE_MS;
  const role = viewerRoleOf(member);
  const rows = await db.query('staff_alerts', [{ field: 'shop_id', value: shopId }]);
  return rows
    .filter((a) => {
      if (a.status !== 'pending') return false;
      if ((a.updated_at || a.created_at || 0) < cutoff) return false;
      if (member.branch_id && a.branch_id && a.branch_id !== member.branch_id) return false;
      const targets = Array.isArray(a.target_roles) ? a.target_roles : ['owner', 'cashier'];
      return targets.includes(role);
    })
    .sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0))
    .map(viewAlert);
}

/**
 * إنهاء/تأكيد استلام التنبيه من قِبل الجهة المستقبلة.
 */
async function resolve(db, shopId, alertId, member = {}) {
  if (typeof alertId !== 'string' || (!alertId.startsWith('PA-') && !alertId.startsWith('SA-'))) {
    throw new HttpError(404, 'NOT_FOUND', 'التنبيه غير موجود');
  }
  const alert = await db.get('staff_alerts', alertId);
  if (!alert || alert.shop_id !== shopId || (member.branch_id && alert.branch_id && alert.branch_id !== member.branch_id)) {
    throw new HttpError(404, 'NOT_FOUND', 'التنبيه غير موجود');
  }
  const role = viewerRoleOf(member);
  const targets = Array.isArray(alert.target_roles) ? alert.target_roles : ['owner', 'cashier'];
  if (!targets.includes(role)) {
    throw new HttpError(403, 'ROLE_REQUIRED', 'هذا التنبيه موجّه لجهة أخرى');
  }
  if (alert.kind === 'pickup_call' && alert.order_id) {
    const order = await db.get('orders', alert.order_id);
    if (order && order.shop_id === shopId && order.pickup_called_at) {
      await db.update('orders', alert.order_id, { pickup_called_at: null }).catch(() => {});
    }
  }
  await db.delete('staff_alerts', alertId).catch(() => {});
  return { ok: true, deleted: true };
}

async function resolveForOrder(db, shopId, orderId) {
  if (!orderId) return;
  const alertId = `PA-${orderId}`;
  const alert = await db.get('staff_alerts', alertId);
  if (alert && alert.shop_id === shopId) {
    await db.delete('staff_alerts', alertId).catch(() => {});
  }
}

module.exports = {
  callPickup,
  createPickupAlert,
  createNote,
  listActive,
  resolve,
  resolveForOrder,
  ALERT_IDLE_MS,
};
