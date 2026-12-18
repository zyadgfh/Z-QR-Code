'use strict';

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');

/**
 * تذاكر الدعم (المرحلة 3، البند 4 من docs/IMPLEMENTATION_PLAN.md).
 *
 * صاحب الكافيه يفتح تذكرة من لوحته، أدمن المنصة يشوف الطابور ويردّ ويقفل.
 * الملاحظات الداخلية للمنصة فقط: **الفلترة في الخادم** مش في الواجهة، فحتى لو
 * حد نادى الـAPI مباشرة بتوكن المالك مايشوفش الملاحظة الداخلية.
 *
 * التكلفة: تذكرة = وثيقة واحدة + رسايلها. القائمة صفحة واحدة بحد أقصى،
 * ومفيش استطلاع ولا كرون — كل حاجة من اللي اتخزن خلاص.
 * اسم المحل متخزن على التذكرة (denormalized) عشان طابور المنصة ما يدفعش
 * قراءة محل لكل صف.
 */

const STATUSES = ['open', 'closed'];
const MAX_SUBJECT = 140;
const MAX_BODY = 4000;
const MAX_MESSAGES = 300; // سقف لكل تذكرة: يمنع تذكرة تتحول لسجل لا نهائي
const MAX_LIMIT = 50;

function newId(prefix) {
  return prefix + crypto.randomUUID();
}

function text(raw, { max, min = 1 }) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s.length < min || s.length > max) return null;
  return s;
}

function limitOf(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.min(MAX_LIMIT, Math.floor(n));
}

function authorOf(user) {
  return { id: (user && user.id) || null, email: (user && user.email) || null };
}

async function insertMessage(db, ticket, { body, authorType, user, internal = false }) {
  const msg = {
    id: newId('msg_'),
    ticket_id: ticket.id,
    shop_id: ticket.shop_id,
    body,
    author_type: authorType, // owner | platform
    author_user_id: authorOf(user).id,
    author_email: authorOf(user).email,
    internal: internal === true,
    created_at: Date.now(),
  };
  await db.set('support_messages', msg.id, msg);
  return msg;
}

/** رسالة جديدة: تحدّث عدّاد الرسائل وآخر تحديث (وبالتالي ترتيب الطابور) */
function touchWithMessage(db, ticket, patch) {
  return db.update('support_tickets', ticket.id, {
    ...patch,
    updated_at: Date.now(),
    message_count: (Number(ticket.message_count) || 0) + 1,
  });
}

/** تغيير حالة فقط (إغلاق/إعادة فتح) بلا رسالة جديدة */
function touch(db, ticket, patch) {
  return db.update('support_tickets', ticket.id, { ...patch, updated_at: Date.now() });
}

function validBody(raw, field = 'BAD_MESSAGE') {
  const b = text(raw, { max: MAX_BODY, min: 3 });
  if (!b) throw new HttpError(400, field, 'اكتب نصًا من 3 أحرف على الأقل (وأقصى 4000 حرف)');
  return b;
}

/** فتح تذكرة جديدة — أول رسالة هي وصف المشكلة */
async function createTicket(db, { shop, user, subject, body }) {
  const s = text(subject, { max: MAX_SUBJECT, min: 3 });
  if (!s) throw new HttpError(400, 'BAD_SUBJECT', 'اكتب موضوعًا للتذكرة من 3 إلى 140 حرفًا');
  const b = validBody(body);
  const now = Date.now();
  const ticket = {
    id: newId('tkt_'),
    shop_id: shop.id,
    shop_name: shop.name || '',
    shop_slug: shop.slug || '',
    subject: s,
    status: 'open',
    // مين عليه الدور: platform = مستني رد المنصة، owner = مستني رد صاحب الكافيه
    awaiting: 'platform',
    created_by: authorOf(user).id,
    created_by_email: authorOf(user).email,
    created_at: now,
    updated_at: now,
    closed_at: null,
    closed_by: null,
    message_count: 1,
  };
  await db.set('support_tickets', ticket.id, ticket);
  await insertMessage(db, ticket, { body: b, authorType: 'owner', user });
  return ticket;
}

function filtersFor({ shopId, status, awaiting } = {}) {
  const filters = [];
  if (shopId) filters.push({ field: 'shop_id', value: shopId });
  if (STATUSES.includes(status)) filters.push({ field: 'status', value: status });
  if (awaiting === 'platform' || awaiting === 'owner') filters.push({ field: 'awaiting', value: awaiting });
  return filters;
}

function listTickets(db, { shopId, status, awaiting, limit } = {}) {
  return db.queryOrdered('support_tickets', filtersFor({ shopId, status, awaiting }), {
    orderBy: 'updated_at',
    direction: 'desc',
    limit: limitOf(limit),
  });
}

async function messagesFor(db, ticketId, { includeInternal }) {
  const rows = await db.queryOrdered(
    'support_messages',
    [{ field: 'ticket_id', value: ticketId }],
    { orderBy: 'created_at', direction: 'asc', limit: MAX_MESSAGES }
  );
  return includeInternal ? rows : rows.filter((m) => m.internal !== true);
}

/** تذكرة من منظور المحل: أي تذكرة مش بتاعت المحل ده = 404 (مش 403، عشان ما نأكدش وجودها) */
async function requireShopTicket(db, shopId, ticketId) {
  const ticket = await db.get('support_tickets', String(ticketId));
  if (!ticket || ticket.shop_id !== shopId) throw new HttpError(404, 'TICKET_NOT_FOUND', 'التذكرة غير موجودة');
  return ticket;
}

async function requireTicket(db, ticketId) {
  const ticket = await db.get('support_tickets', String(ticketId));
  if (!ticket) throw new HttpError(404, 'TICKET_NOT_FOUND', 'التذكرة غير موجودة');
  return ticket;
}

async function getForShop(db, shopId, ticketId) {
  const ticket = await requireShopTicket(db, shopId, ticketId);
  return { ticket, messages: await messagesFor(db, ticket.id, { includeInternal: false }) };
}

async function getForPlatform(db, ticketId) {
  const ticket = await requireTicket(db, ticketId);
  return { ticket, messages: await messagesFor(db, ticket.id, { includeInternal: true }) };
}

/** رد صاحب الكافيه: بيفتح التذكرة تاني لو كانت مقفولة، والدور يروح للمنصة */
async function replyAsOwner(db, { shopId, ticketId, user, body }) {
  const ticket = await requireShopTicket(db, shopId, ticketId);
  if ((Number(ticket.message_count) || 0) >= MAX_MESSAGES)
    throw new HttpError(409, 'TICKET_FULL', 'التذكرة وصلت حدها من الرسائل — افتح تذكرة جديدة');
  const b = validBody(body);
  const msg = await insertMessage(db, ticket, { body: b, authorType: 'owner', user });
  const next = await touchWithMessage(db, ticket, {
    status: 'open',
    awaiting: 'platform',
    closed_at: null,
    closed_by: null,
  });
  return { ticket: next, message: msg };
}

/** رد المنصة: داخلي (المالك مايشوفهوش) أو رد عادي يروح للمالك */
async function replyAsPlatform(db, { ticketId, admin, body, internal = false }) {
  const ticket = await requireTicket(db, ticketId);
  if ((Number(ticket.message_count) || 0) >= MAX_MESSAGES)
    throw new HttpError(409, 'TICKET_FULL', 'التذكرة وصلت حدها من الرسائل — اقفلها واطلب من الكافيه يفتح جديدة');
  const b = validBody(body);
  const msg = await insertMessage(db, ticket, { body: b, authorType: 'platform', user: admin, internal });
  const patch = internal
    ? { status: ticket.status === 'closed' ? 'open' : ticket.status }
    : { status: 'open', awaiting: 'owner', closed_at: null, closed_by: null };
  const next = await touchWithMessage(db, ticket, patch);
  return { ticket: next, message: msg };
}

async function closeTicket(db, { ticketId, admin }) {
  const ticket = await requireTicket(db, ticketId);
  if (ticket.status === 'closed') return ticket;
  return touch(db, ticket, {
    status: 'closed',
    awaiting: null,
    closed_at: Date.now(),
    closed_by: authorOf(admin).email,
  });
}

async function reopenTicket(db, { ticketId }) {
  const ticket = await requireTicket(db, ticketId);
  if (ticket.status === 'open') return ticket;
  return touch(db, ticket, { status: 'open', awaiting: 'platform', closed_at: null, closed_by: null });
}

/** أرقام الشارات: طابور المنصة */
async function countsForPlatform(db) {
  const [open, awaitingPlatform] = await Promise.all([
    db.count('support_tickets', [{ field: 'status', value: 'open' }]),
    db.count('support_tickets', [{ field: 'status', value: 'open' }, { field: 'awaiting', value: 'platform' }]),
  ]);
  return { open, awaiting_platform: awaitingPlatform };
}

/** أرقام المحل: كم تذكرة مستنية رد المالك */
async function countsForShop(db, shopId) {
  const [open, awaitingOwner] = await Promise.all([
    db.count('support_tickets', [{ field: 'shop_id', value: shopId }, { field: 'status', value: 'open' }]),
    db.count('support_tickets', [
      { field: 'shop_id', value: shopId },
      { field: 'status', value: 'open' },
      { field: 'awaiting', value: 'owner' },
    ]),
  ]);
  return { open, awaiting_owner: awaitingOwner };
}

module.exports = {
  STATUSES,
  MAX_BODY,
  MAX_SUBJECT,
  createTicket,
  listTickets,
  getForShop,
  getForPlatform,
  replyAsOwner,
  replyAsPlatform,
  closeTicket,
  reopenTicket,
  countsForPlatform,
  countsForShop,
};
