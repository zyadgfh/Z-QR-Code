'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');

function safeMessage(request, kind) {
  if (kind === 'payment_created') return `طلب دفع جديد للمحل ${request.shop_id} — ${request.amount} ${request.currency}`;
  if (kind === 'payment_reviewed') return `تمت مراجعة طلب الدفع ${request.id} — ${request.status}`;
  return `تحديث طلب الدفع ${request.id}`;
}

function createPlatformNotifications({ db, env = {} }) {
  const STALE_MS = 24 * 60 * 60 * 1000;
  async function record(adminId, type, request, extra = {}) {
    const doc = {
      id: crypto.randomUUID(),
      user_id: adminId,
      role: 'platform_admin',
      type,
      payment_request_id: request.id,
      title: type === 'payment_created' ? 'طلب دفع جديد' : 'تحديث طلب دفع',
      body: safeMessage(request, type),
      read_at: null,
      created_at: Date.now(),
      ...extra,
    };
    await db.set('platform_notifications', doc.id, doc);
    return doc;
  }

  async function registerFcmToken(adminId, token, platform = 'android') {
    const clean = String(token || '').trim();
    if (!clean || clean.length < 20 || clean.length > 4096) throw new HttpError(400, 'INVALID_FCM_TOKEN', 'FCM token غير صالح');
    const existing = await db.query('platform_fcm_tokens', [{ field: 'token', value: clean }]);
    const doc = existing[0] || { id: crypto.randomUUID(), token: clean, created_at: Date.now() };
    const saved = await db.set('platform_fcm_tokens', doc.id, {
      ...doc,
      user_id: adminId,
      role: 'platform_admin',
      platform,
      updated_at: Date.now(),
    });
    return { id: saved.id, platform: saved.platform, updated_at: saved.updated_at };
  }

  async function notifyAdmins(type, request) {
    const admins = await db.query('users', [{ field: 'role', value: 'platform_admin' }]);
    const notifications = await Promise.all(admins.map((admin) => record(admin.id, type, request)));
    const tokens = await db.query('platform_fcm_tokens', [{ field: 'role', value: 'platform_admin' }]);
    if (env.FIREBASE_SERVICE_ACCOUNT_B64 && tokens.length) {
      try {
        const { getMessaging } = require('firebase-admin/messaging');
        const messaging = getMessaging();
        await Promise.allSettled(tokens.map((t) => messaging.send({
          token: t.token,
          notification: { title: notifications[0]?.title || 'Z-QR-Code', body: notifications[0]?.body || safeMessage(request, type) },
          data: { type, payment_request_id: request.id },
        })));
      } catch (err) {
        console.error('[platform notifications] FCM unavailable:', err.message);
      }
    }
    return notifications;
  }

  async function list(adminId, { limit = 50, offset = 0 } = {}) {
    const result = await db.queryPaged('platform_notifications', [{ field: 'user_id', value: adminId }], { limit, offset, orderBy: 'created_at' });
    return result;
  }

  async function listStalePaymentRequests({ now = Date.now(), limit = 50, offset = 0 } = {}) {
    const requests = await db.query('payment_requests', [{ field: 'status', value: 'pending' }]);
    const stale = requests
      .filter((request) => now - Number(request.created_at || 0) >= STALE_MS)
      .sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));
    return { items: stale.slice(offset, offset + limit).map(({ proof_storage_key, ...item }) => item), total: stale.length };
  }

  function whatsappEscalationUrl(request, supportNumber = env.SUPPORT_WHATSAPP_NUMBER) {
    if (request.status !== 'pending' || Date.now() - Number(request.created_at || 0) < STALE_MS) return null;
    const number = String(supportNumber || '').replace(/\D/g, '');
    if (!number) return null;
    const text = `تأخر مراجعة طلب الدفع ${request.id} للمحل ${request.shop_id} — ${request.amount} ${request.currency}`;
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  }

  return { registerFcmToken, notifyAdmins, list, listStalePaymentRequests, whatsappEscalationUrl };
}

module.exports = { createPlatformNotifications };
