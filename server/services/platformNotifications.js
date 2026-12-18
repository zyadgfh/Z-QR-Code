'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../lib/errors');

function safeTitle(kind) {
  if (kind === 'payment_created') return 'طلب دفع جديد';
  if (kind === 'payment_reviewed') return 'تحديث طلب دفع';
  if (kind === 'signup_created') return 'طلب تسجيل حساب كافيه جديد';
  if (kind === 'signup_reviewed') return 'تمت مراجعة طلب تسجيل حساب';
  return 'إشعار إدارة المنصة';
}

function safeMessage(entity, kind) {
  if (kind === 'payment_created') return `طلب دفع جديد للمحل ${entity.shop_id} — ${entity.amount} ${entity.currency}`;
  if (kind === 'payment_reviewed') return `تمت مراجعة طلب الدفع ${entity.id} — ${entity.status}`;
  if (kind === 'signup_created') {
    const label = entity.identifier_kind === 'phone' ? 'هاتف' : 'بريد';
    return `طلب تسجيل جديد لكافيه «${entity.shop_name}» — المستخدم (${label}): ${entity.username_normalized}`;
  }
  if (kind === 'signup_reviewed') return `تمت مراجعة طلب حساب «${entity.shop_name}» — ${entity.status}`;
  return `تحديث في المنصة (${entity && entity.id ? entity.id : ''})`;
}

function createPlatformNotifications({ db, env = {}, notifier = null }) {
  const STALE_MS = 24 * 60 * 60 * 1000;

  async function record(adminId, type, entity, extra = {}) {
    const isPayment = type.startsWith('payment_');
    const isSignup = type.startsWith('signup_');
    const doc = {
      id: crypto.randomUUID(),
      user_id: adminId,
      role: 'platform_admin',
      type,
      ref_id: entity && entity.id ? entity.id : null,
      payment_request_id: isPayment && entity ? entity.id : null,
      signup_request_id: isSignup && entity ? entity.id : null,
      title: safeTitle(type),
      body: safeMessage(entity || {}, type),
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

  async function resolveTelegramTargets() {
    const ids = new Set();
    if (env.ADMIN_TELEGRAM_CHAT_ID) ids.add(String(env.ADMIN_TELEGRAM_CHAT_ID).trim());
    try {
      const settings = await db.get('platform_settings', 'default');
      if (settings && settings.admin_telegram_chat_id) {
        ids.add(String(settings.admin_telegram_chat_id).trim());
      }
    } catch { /* ignore */ }
    return [...ids].filter(Boolean);
  }

  /**
   * إشعار كل أدمن المنصة (تيليجرام + ويب بوش + FCM + شريط الإشعارات).
   * override اختياري: {title, body} لنص جاهز (سطر اليوم وتنبيهات التشغيل) بدل
   * النص المشتق من نوع الحدث.
   */
  async function notifyAdmins(type, entity, override = null) {
    const admins = await db.query('users', [{ field: 'role', value: 'platform_admin' }]);
    const title = (override && override.title) || safeTitle(type);
    const body = (override && override.body) || safeMessage(entity || {}, type);
    const notifications = await Promise.all(
      admins.map((admin) => record(admin.id, type, entity, override ? { title, body } : {}))
    );

    // 1) إشعار تيليجرام فوري للسوبر أدمن (إن وُجد ربط أو ADMIN_TELEGRAM_CHAT_ID)
    if (notifier && typeof notifier.sendTelegram === 'function') {
      const chatIds = await resolveTelegramTargets();
      await Promise.allSettled(
        chatIds.map((chatId) => notifier.sendTelegram(chatId, `[إدارة المنصة — ${title}]\n${body}`))
      );
    }

    // 2) إشعار شريط إشعارات المتصفح عبر Web Push لاشتراكات السوبر أدمن
    if (notifier && typeof notifier.sendPush === 'function') {
      await notifier
        .sendPush(
          '__platform_admin__',
          {
            title,
            body,
            tag: `${type}:${entity && entity.id ? entity.id : Date.now()}`,
            event: type,
            role: 'platform_admin',
            url: '/admin',
          },
          { role: 'platform_admin' }
        )
        .catch(() => {});
    }

    // 3) إشعار شريط الإشعارات في نظام Android/iOS لتطبيق السوبر أدمن عبر FCM
    const tokens = await db.query('platform_fcm_tokens', [{ field: 'role', value: 'platform_admin' }]);
    if (env.FIREBASE_SERVICE_ACCOUNT_B64 && tokens.length) {
      try {
        const { getMessaging } = require('firebase-admin/messaging');
        const messaging = getMessaging();
        const dataPayload = { type };
        if (entity && entity.id) {
          dataPayload.ref_id = String(entity.id);
          if (type.startsWith('payment_')) dataPayload.payment_request_id = String(entity.id);
          if (type.startsWith('signup_')) dataPayload.signup_request_id = String(entity.id);
        }
        await Promise.allSettled(
          tokens.map((t) =>
            messaging.send({
              token: t.token,
              notification: { title, body },
              android: {
                priority: 'high',
                notification: {
                  channelId: 'zqr_admin_alerts',
                  sound: 'default',
                },
              },
              data: dataPayload,
            })
          )
        );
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

  async function markRead(adminId, notificationId) {
    const doc = await db.get('platform_notifications', notificationId);
    if (!doc || doc.user_id !== adminId) throw new HttpError(404, 'NOT_FOUND', 'الإشعار غير موجود');
    if (doc.read_at) return doc;
    return db.update('platform_notifications', notificationId, { read_at: Date.now() });
  }

  async function markAllRead(adminId) {
    const rows = await db.query('platform_notifications', [{ field: 'user_id', value: adminId }]);
    const now = Date.now();
    const unread = rows.filter((r) => !r.read_at);
    await Promise.all(unread.map((r) => db.update('platform_notifications', r.id, { read_at: now })));
    return { updated: unread.length };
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

  return { registerFcmToken, notifyAdmins, list, markRead, markAllRead, listStalePaymentRequests, whatsappEscalationUrl };
}

module.exports = { createPlatformNotifications };
